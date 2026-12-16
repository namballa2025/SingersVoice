// SingersVoice sample-accurate recorder — AudioWorklet 'sv-recorder'.
//
// Captures the voice on the audio-render thread: input 0 is the voice as it leaves the chain (the take's vocal; it is
// passed through to the output so the node can sit inline), input 1 the microphone before anything touched it (the dry
// original — 15 Dec; connected by the engine, absent in a bare node). Every 4096 frames a chunk goes out: both channels
// in one buffer ([wet | dry], planar), with its sequence number and its first frame on the take's own timeline.
//
// Real-time safety (15 Dec): nothing is allocated while recording. The chunk buffers come from a pool filled once in the
// constructor; a chunk leaves by transfer and comes back with 'recycle' (the writer's acknowledgement). A pool that runs
// dry — the writer behind by POOL_SIZE chunks, several seconds — never overwrites a chunk still unacknowledged: the frames
// are counted into the timeline as silence and reported as a discontinuity ('overrun'); the take's timeline stays exact.
//
// A render quantum the browser skipped (currentFrame jumping past the frame expected: 'xrun') is reported with its size
// and the timeline left as captured — no silence put in: the browser's capture FIFO holds the microphone's frames through
// a skip and hands them over in order after it, so the voice captured next belongs exactly where the file puts it, and a
// silence inserted for the skip would push it late by the skip. (A skip longer than that FIFO loses frames; the record
// says how long the skip was, so a later alignment can judge.)
//
// A stall of the audio thread itself (the browser fell behind real time — the mark of an audible glitch, and of input
// the browser had to drop) does not show in currentFrame: the thread catches up and the frames keep counting. It shows
// against the wall clock: the browser renders in bursts (one hardware callback: several quanta in no time, then a wait
// of one callback period — 2.7 ms on a Mac, 10 ms on Windows, 20 ms on many phones), so the wall-clock gap between two
// process() calls is either nothing (inside a burst) or the period; a gap STALL_MS longer than the period the device
// has been keeping is a stall. The period is learnt as it goes (a slow follower, a millisecond a step, so a stall never
// teaches it), the stall's depth is the gap less the period, and it is reported as a discontinuity ('stall') — the
// timeline is not changed, since nothing says where in it the browser's input buffer lost frames; the page tells the
// singer the take had a dropout.
//
// Where the chunks go: a 'link' message hands the worklet a MessagePort (the take writer, a worker that keeps the take
// on disk as it is sung); chunks, gaps, truncations and the stop go there. Without a link they go to the node's own
// port, as before (audio/recorder.ts keeps them in memory). Levels, 'started' and discontinuities always go to the node.
// A 'start' with `hold` captures from this very moment but keeps the chunks in the pool (2.7 s of it) until the writer
// is linked — or 'release' says there will be none — then sends them on in order: the take's first frame never waits
// for a worker to start.
//
// On 'start' the exact audio-clock time of the first captured frame is reported so the vocal can be aligned to the
// backing track's scheduled start (audio/recorder.ts). 'pause' / 'resume' carry an audio-clock time: frames are dropped
// from `at` until the resume instant, so the recording stays on the backing track's timeline across a pause. 'seek'
// carries an audio-clock time and a frame delta: at `at` the song jumped on its own timeline — forward, that many
// silent frames are written ('gap'); backward, the take is cut back to the new position ('truncate'), and the singing
// that follows replaces what was there.

const CHUNK_FRAMES = 4096;
const POOL_SIZE = 32; // 32 × 85 ms ≈ 2.7 s of slack before an overrun
const LEVEL_EVERY_S = 0.05;
const STALL_MS = 40; // a wait between two render bursts this much longer than the device's own period: a glitch
const BURST_GAP_MS = 1; // calls closer than this are one burst (one hardware callback)
// A brand-new context's first device callback jumps the frame counter (Chromium: 1024 frames after quantum 0, every
// time — probed 15 Dec; never on a context already running): not a skip of anything captured, so the first 85 ms of a
// context's life are not watched for one.
const CONTEXT_WARMUP_FRAMES = 4096;

class SvRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.recording = false;
    this.pendingStart = false;
    this.pauseAt = Infinity;
    this.resumeAt = Infinity;
    this.seeks = [];
    this.pool = [];
    for (let i = 0; i < POOL_SIZE; i++) this.pool.push(new Float32Array(2 * CHUNK_FRAMES));
    this.chunk = this.pool.pop();
    this.fill = 0;
    this.seq = 0;
    this.chunkFirstFrame = 0;
    this.framesCaptured = 0;
    this.expectedFrame = -1;
    this.overrunFrames = 0;
    this.overruns = 0;
    this.overrunPending = null;
    this.xruns = 0;
    this.xrunFrames = 0;
    this.stalls = 0;
    this.stallMs = 0;
    this.lastWall = -1;
    this.periodRef = -1;
    this.peak = 0;
    this.peakFrames = 0;
    this.sink = null;
    this.holding = false;
    this.held = [];
    this.port.onmessage = (e) => this.onMessage(e.data || {});
  }

  /** A message for the writer (or the node, unlinked): kept back while the start holds, sent on in order after. */
  emit(msg, transfer) {
    if (this.holding) this.held.push({ msg, transfer });
    else if (transfer) (this.sink || this.port).postMessage(msg, transfer);
    else (this.sink || this.port).postMessage(msg);
  }

  /** The hold is over: what was kept back goes where the chunks go now. */
  release() {
    this.holding = false;
    const held = this.held;
    this.held = [];
    for (const h of held) this.emit(h.msg, h.transfer);
  }

  recycle(buffer) {
    if (buffer instanceof ArrayBuffer && buffer.byteLength === 2 * CHUNK_FRAMES * 4) this.pool.push(new Float32Array(buffer));
  }

  onMessage(msg) {
    if (msg.type === 'link') {
      // The take writer's port: chunks go straight to it, bypassing the main thread.
      this.sink = msg.port;
      this.sink.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'recycle') this.recycle(m.buffer);
      };
      if (this.holding) this.release();
    } else if (msg.type === 'release') {
      if (this.holding) this.release();
    } else if (msg.type === 'unlink') {
      if (this.sink) this.sink.onmessage = null;
      this.sink = null;
    } else if (msg.type === 'recycle') {
      this.recycle(msg.buffer);
    } else if (msg.type === 'start') {
      this.recording = true;
      this.pendingStart = true;
      this.framesCaptured = 0;
      this.fill = 0;
      this.seq = 0;
      this.chunkFirstFrame = 0;
      this.expectedFrame = -1;
      this.overrunFrames = 0;
      this.overruns = 0;
      this.overrunPending = null;
      this.xruns = 0;
      this.xrunFrames = 0;
      this.stalls = 0;
      this.stallMs = 0;
      this.lastWall = -1;
      this.periodRef = -1;
      this.pauseAt = Infinity;
      this.resumeAt = Infinity;
      this.seeks = [];
      this.holding = Boolean(msg.hold);
      this.held = [];
      if (!this.chunk) this.chunk = this.pool.pop() || null;
    } else if (msg.type === 'pause') {
      this.pauseAt = typeof msg.at === 'number' ? msg.at : currentTime;
      this.resumeAt = Infinity;
    } else if (msg.type === 'resume') {
      this.resumeAt = typeof msg.at === 'number' ? msg.at : currentTime;
    } else if (msg.type === 'seek') {
      this.seeks.push({ at: typeof msg.at === 'number' ? msg.at : currentTime, frames: msg.frames | 0 });
      this.seeks.sort((a, b) => a.at - b.at);
    } else if (msg.type === 'stop') {
      this.recording = false;
      this.flush();
      if (this.holding) this.release(); // a stop before the writer came: everything to the node
      const done = {
        type: 'stopped',
        frames: this.framesCaptured,
        contextTime: currentTime,
        overruns: this.overruns,
        overrunFrames: this.overrunFrames,
        xruns: this.xruns,
        xrunFrames: this.xrunFrames,
        stalls: this.stalls,
        stallMs: this.stallMs,
      };
      this.emit(done);
      if (this.sink) this.port.postMessage(done);
    }
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    const src = input && input[0];
    const dryIn = inputs[1] && inputs[1][0];
    // Pass-through so the node can sit inline in a chain.
    if (src && output && output[0]) {
      for (let ch = 0; ch < output.length; ch++) output[ch].set(input[Math.min(ch, input.length - 1)]);
    }
    if (!src) return true;
    // Level meter.
    let peak = this.peak;
    for (let i = 0; i < src.length; i++) {
      const a = src[i] < 0 ? -src[i] : src[i];
      if (a > peak) peak = a;
    }
    this.peak = peak;
    this.peakFrames += src.length;
    if (this.peakFrames >= sampleRate * LEVEL_EVERY_S) {
      this.port.postMessage({ type: 'level', peak: this.peak });
      this.peak = 0;
      this.peakFrames = 0;
    }
    if (!this.recording) return true;
    const wall = Date.now();
    if (this.pendingStart) {
      this.pendingStart = false;
      this.expectedFrame = currentFrame;
      this.lastWall = wall;
      this.port.postMessage({ type: 'started', contextTime: currentTime, frame: currentFrame, sampleRate, dry: Boolean(dryIn) });
    }
    // The wait since the last call: nothing inside a burst, the device's period between bursts — or a stall.
    const gap = wall - this.lastWall;
    this.lastWall = wall;
    if (gap > BURST_GAP_MS) {
      if (this.periodRef < 0) this.periodRef = gap;
      else if (gap < this.periodRef + STALL_MS) this.periodRef += Math.max(-1, Math.min(1, gap - this.periodRef));
      else {
        const depth = gap - this.periodRef;
        this.stalls += 1;
        this.stallMs += depth;
        const frames = Math.round((depth / 1000) * sampleRate);
        this.emit({ type: 'mark', kind: 'stall', atFrame: this.framesCaptured, frames, seq: this.seq });
        this.port.postMessage({ type: 'discontinuity', kind: 'stall', atFrame: this.framesCaptured, frames, ms: Math.round(depth) });
      }
    }
    // A render quantum the browser skipped (the frame counter jumped): reported with its size at the frame where it fell;
    // the timeline is left as captured (see the note at the top).
    if (this.expectedFrame >= 0 && currentFrame > this.expectedFrame && this.pauseAt === Infinity && currentFrame >= CONTEXT_WARMUP_FRAMES) {
      const missed = currentFrame - this.expectedFrame;
      this.xruns += 1;
      this.xrunFrames += missed;
      this.emit({ type: 'mark', kind: 'xrun', atFrame: this.framesCaptured, frames: missed, seq: this.seq });
      this.port.postMessage({ type: 'discontinuity', kind: 'xrun', atFrame: this.framesCaptured, frames: missed });
    }
    this.expectedFrame = currentFrame + src.length;
    // Paused window [pauseAt, resumeAt): drop whole frames inside it (sub-quantum precision at the edges).
    const blockStart = currentTime;
    const blockEnd = currentTime + src.length / sampleRate;
    let from = 0;
    let to = src.length;
    if (this.pauseAt !== Infinity) {
      if (blockEnd <= this.pauseAt) {
        /* before the pause: keep all */
      } else if (blockStart >= this.resumeAt) {
        this.pauseAt = Infinity;
        this.resumeAt = Infinity;
      } else if (blockStart >= this.pauseAt && blockEnd <= this.resumeAt) {
        return true; // fully inside the pause
      } else if (blockStart < this.pauseAt) {
        to = Math.max(0, Math.min(src.length, Math.round((this.pauseAt - blockStart) * sampleRate)));
      } else {
        from = Math.max(0, Math.min(src.length, Math.round((this.resumeAt - blockStart) * sampleRate)));
        this.pauseAt = Infinity;
        this.resumeAt = Infinity;
      }
    }
    // A jump on the track timeline inside this block: capture up to its instant, apply it, then the rest.
    let seekAtFrame = -1;
    let seekFrames = 0;
    if (this.seeks.length && this.seeks[0].at < blockEnd) {
      const sk = this.seeks.shift();
      seekAtFrame = Math.max(from, Math.min(to, Math.round((sk.at - blockStart) * sampleRate)));
      seekFrames = sk.frames;
    }
    this.capture(src, dryIn, from, seekAtFrame < 0 ? to : seekAtFrame);
    if (seekAtFrame >= 0) {
      this.flush();
      if (seekFrames > 0) {
        this.emit({ type: 'gap', frames: seekFrames, firstFrame: this.framesCaptured, seq: this.seq, reason: 'seek' });
        this.framesCaptured += seekFrames;
      } else if (seekFrames < 0) {
        this.framesCaptured = Math.max(0, this.framesCaptured + seekFrames);
        this.emit({ type: 'truncate', frames: this.framesCaptured, seq: this.seq });
      }
      this.chunkFirstFrame = this.framesCaptured;
      this.capture(src, dryIn, seekAtFrame, to);
    }
    return true;
  }

  capture(src, dry, from, to) {
    let i = from;
    while (i < to) {
      if (!this.chunk) {
        this.chunk = this.pool.pop() || null;
        if (!this.chunk) {
          // The pool is empty: the writer has not acknowledged a chunk in POOL_SIZE chunks. Nothing unacknowledged is
          // ever overwritten; these frames become silence on the timeline, counted and reported when a buffer returns.
          const n = to - i;
          this.overrunFrames += n;
          if (!this.overrunPending) {
            this.overruns += 1;
            this.overrunPending = { atFrame: this.framesCaptured, frames: 0 };
          }
          this.overrunPending.frames += n;
          this.framesCaptured += n;
          return;
        }
        if (this.overrunPending) this.endOverrun();
      }
      const n = Math.min(to - i, CHUNK_FRAMES - this.fill);
      this.chunk.set(src.subarray(i, i + n), this.fill);
      if (dry) this.chunk.set(dry.subarray(i, i + n), CHUNK_FRAMES + this.fill);
      else this.chunk.fill(0, CHUNK_FRAMES + this.fill, CHUNK_FRAMES + this.fill + n);
      this.fill += n;
      i += n;
      this.framesCaptured += n;
      if (this.fill === CHUNK_FRAMES) this.ship(CHUNK_FRAMES);
    }
  }

  /** An overrun ended: the silent stretch is written as a gap, so the file's timeline stays whole. */
  endOverrun() {
    const o = this.overrunPending;
    this.overrunPending = null;
    if (!o || !o.frames) return;
    this.emit({ type: 'gap', frames: o.frames, firstFrame: o.atFrame, seq: this.seq, reason: 'overrun' });
    this.port.postMessage({ type: 'discontinuity', kind: 'overrun', atFrame: o.atFrame, frames: o.frames });
    this.chunkFirstFrame = this.framesCaptured;
    this.fill = 0;
  }

  /** Send the current chunk (its first `frames` of each channel) and take the next buffer from the pool. */
  ship(frames) {
    const out = this.chunk;
    this.emit({ type: 'chunk', seq: this.seq, firstFrame: this.chunkFirstFrame, frames, buffer: out.buffer }, [out.buffer]);
    this.seq += 1;
    this.chunk = this.pool.pop() || null;
    this.fill = 0;
    this.chunkFirstFrame = this.framesCaptured;
  }

  flush() {
    if (this.chunk && this.fill > 0) {
      // A partial chunk: the frames after `fill` are stale; the receiver reads `frames` of each channel only.
      this.ship(this.fill);
    }
    if (this.overrunPending) this.endOverrun();
    this.chunkFirstFrame = this.framesCaptured;
  }
}

registerProcessor('sv-recorder', SvRecorderProcessor);
