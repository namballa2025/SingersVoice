/**
 * Sample-accurate PCM capture through the 'sv-recorder' worklet, with a level meter.
 *
 * 15 Dec: the worklet captures two channels — the vocal as it leaves the chain (input 0) and the dry microphone
 * (input 1, where the engine connects it) — into pooled buffers it never allocates while recording, and sends them
 * either to the take writer (takeStore.ts: on disk as the take is sung, recoverable after a closed page) when `start`
 * is given one, or to this class, which keeps them in memory (the sync check, the count-in). Either way the worklet
 * reports what went wrong on the way — a writer that fell behind, a skipped render quantum, a stall of the audio
 * thread — and the take carries the list.
 */
import { signal } from '@preact/signals';
import { concatFloat32, encodeWav, encodeWav24 } from '../lib/wav.ts';
import { CHUNK_FRAMES, type CaptureCounts, type Discontinuity, type TakeMeta } from './takeJournal.ts';
import type { TakeStore } from './takeStore.ts';

export interface Take {
  /** The vocal as it left the chain. */
  pcm: Float32Array;
  /** The microphone before the chain — the lossless original; null when the recorder had no dry input. */
  dry: Float32Array | null;
  sampleRate: number;
  /** AudioContext time of the first captured frame, and of the stop (the render time the worklet stopped at). */
  startCtxTime: number;
  endCtxTime: number;
  frames: number;
  /** The vocal, 16-bit. */
  wav: Blob;
  /** The dry original, 24-bit; null without a dry input. */
  dryWav: Blob | null;
  /** Where silence stood in for the voice, and the stalls measured: empty for a clean take. */
  discontinuities: Discontinuity[];
  capture: CaptureCounts;
  /** The writer's record when the take was written as it was sung (its id is what `forget` takes), else null. */
  stored: TakeMeta | null;
  /** Whether the take was on disk while it was sung. */
  persistent: boolean;
}

/** What `start` is given to write the take as it is sung: the writer and the take's meta, less what the recorder fills in. */
export interface TakeStart {
  store: TakeStore;
  meta: Omit<TakeMeta, 'status' | 'heartbeatAt' | 'frames' | 'discontinuities' | 'capture' | 'startCtxTime' | 'dry' | 'stoppedAtEpochMs'>;
}

const EMPTY_COUNTS: CaptureCounts = { overruns: 0, overrunFrames: 0, xruns: 0, xrunFrames: 0, stalls: 0, stallMs: 0 };

export class PcmRecorder {
  readonly node: AudioWorkletNode;
  readonly level = signal(0);
  /** The discontinuities of the take in progress, as the worklet reports them (a page may show a dropout at once). */
  readonly discontinuities = signal<Discontinuity[]>([]);
  /** Captured audio in order (the in-memory path); a number is a run of silent frames (a jump forward on the track timeline). */
  private wetParts: (Float32Array | number)[] = [];
  private dryParts: (Float32Array | number)[] = [];
  private startCtxTime = 0;
  private endCtxTime = 0;
  private hasDry = false;
  private counts: CaptureCounts = EMPTY_COUNTS;
  private startedResolve: ((t: number) => void) | null = null;
  private stoppedResolve: ((frames: number) => void) | null = null;
  private linked: { store: TakeStore; persistent: boolean } | null = null;
  private startedSeen = false;
  private pendingPatch: Partial<TakeMeta> | null = null;
  recording = false;

  constructor(private ctx: AudioContext) {
    this.node = new AudioWorkletNode(ctx, 'sv-recorder', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [1] });
    this.node.port.onmessage = (e: MessageEvent) => {
      const m = e.data as {
        type: string;
        buffer?: ArrayBuffer;
        frames?: number;
        contextTime?: number;
        peak?: number;
        dry?: boolean;
        kind?: Discontinuity['kind'];
        atFrame?: number;
        ms?: number;
        overruns?: number;
        overrunFrames?: number;
        xruns?: number;
        xrunFrames?: number;
        stalls?: number;
        stallMs?: number;
      };
      switch (m.type) {
        case 'chunk': {
          // The in-memory path: copy the two channels out and give the buffer straight back to the audio thread.
          if (!m.buffer) break;
          const n = m.frames ?? 0;
          const all = new Float32Array(m.buffer);
          this.wetParts.push(all.slice(0, n));
          this.dryParts.push(all.slice(CHUNK_FRAMES, CHUNK_FRAMES + n));
          this.node.port.postMessage({ type: 'recycle', buffer: m.buffer }, [m.buffer]);
          break;
        }
        case 'gap':
          if (m.frames) {
            this.wetParts.push(m.frames);
            this.dryParts.push(m.frames);
          }
          break;
        case 'mark':
          break; // the node hears the same as 'discontinuity' below; the files are not touched by a mark
        case 'truncate':
          this.wetParts = truncateCaptured(this.wetParts, m.frames ?? 0);
          this.dryParts = truncateCaptured(this.dryParts, m.frames ?? 0);
          break;
        case 'started':
          this.startCtxTime = m.contextTime ?? ctx.currentTime;
          this.hasDry = Boolean(m.dry);
          this.startedSeen = true;
          this.linked?.store.annotate({ startCtxTime: this.startCtxTime, dry: this.hasDry });
          this.startedResolve?.(this.startCtxTime);
          this.startedResolve = null;
          break;
        case 'discontinuity':
          if (m.kind && typeof m.atFrame === 'number' && typeof m.frames === 'number') {
            const d: Discontinuity = { atFrame: m.atFrame, frames: m.frames, kind: m.kind };
            if (typeof m.ms === 'number') d.ms = m.ms;
            this.discontinuities.value = [...this.discontinuities.value, d];
          }
          break;
        case 'stopped':
          this.endCtxTime = m.contextTime ?? ctx.currentTime;
          this.counts = {
            overruns: m.overruns ?? 0,
            overrunFrames: m.overrunFrames ?? 0,
            xruns: m.xruns ?? 0,
            xrunFrames: m.xrunFrames ?? 0,
            stalls: m.stalls ?? 0,
            stallMs: m.stallMs ?? 0,
          };
          this.stoppedResolve?.(m.frames ?? 0);
          this.stoppedResolve = null;
          break;
        case 'level': {
          const peak = m.peak ?? 0;
          // Smooth-ish meter in dBFS → 0..1
          const db = 20 * Math.log10(Math.max(1e-5, peak));
          this.level.value = Math.max(0, Math.min(1, (db + 60) / 60));
          break;
        }
      }
    };
  }

  /**
   * Begin capturing; resolves with the context time of the first frame. With `take`, the writer opens the take first
   * and the worklet sends its chunks there; a writer that will not open (no worker here) is reported and the take
   * is kept in memory instead — the recording never waits on the disk.
   */
  async start(take?: TakeStart): Promise<number> {
    this.wetParts = [];
    this.dryParts = [];
    this.discontinuities.value = [];
    this.counts = EMPTY_COUNTS;
    this.linked = null;
    this.startedSeen = false;
    this.pendingPatch = null;
    this.recording = true;
    // The worklet captures from this very moment; with a writer on its way it holds the chunks back until the link.
    const started = new Promise<number>((resolve) => {
      this.startedResolve = resolve;
      this.node.port.postMessage({ type: 'start', hold: Boolean(take) });
    });
    if (take) {
      try {
        const meta: TakeMeta = { ...take.meta, status: 'recording', heartbeatAt: Date.now(), stoppedAtEpochMs: null, startCtxTime: null, dry: false, frames: 0, discontinuities: [], capture: null };
        const { port, persistent } = await take.store.begin(meta);
        this.node.port.postMessage({ type: 'link', port }, [port]);
        this.linked = { store: take.store, persistent };
        // What was learnt while the writer was opening: the first frame's clock, the page's annotations.
        const patch: Partial<TakeMeta> = { ...(this.pendingPatch ?? {}) };
        if (this.startedSeen) Object.assign(patch, { startCtxTime: this.startCtxTime, dry: this.hasDry });
        this.pendingPatch = null;
        if (Object.keys(patch).length) take.store.annotate(patch);
      } catch (e) {
        console.warn('[sv] take writer unavailable, keeping the take in memory:', e instanceof Error ? e.message : e);
        this.linked = null;
        this.node.port.postMessage({ type: 'release' });
      }
    }
    return started;
  }

  /** Whether the take in progress is being written to disk as it is sung. */
  get persistent(): boolean {
    return this.linked?.persistent ?? false;
  }

  /** The context time of the take's first frame (0 before a take). */
  get startedCtxTime(): number {
    return this.startCtxTime;
  }

  /** Add to the open take's record (the song's kickstart on the clock, once the player has it); kept until the writer is linked. */
  annotate(patch: Partial<TakeMeta>): void {
    if (this.linked) this.linked.store.annotate(patch);
    else if (this.recording) this.pendingPatch = { ...(this.pendingPatch ?? {}), ...patch };
  }

  /** Drop frames from `atCtxTime` (default now) until `resume`; the take stays on the track timeline. */
  pause(atCtxTime?: number): void {
    if (!this.recording) return;
    this.node.port.postMessage({ type: 'pause', at: atCtxTime ?? this.ctx.currentTime });
  }

  resume(atCtxTime?: number): void {
    if (!this.recording) return;
    this.node.port.postMessage({ type: 'resume', at: atCtxTime ?? this.ctx.currentTime });
  }

  /**
   * The song jumped on its timeline at `atCtxTime` by `deltaMs` (a seek, a restart from the top):
   * the take stays on the track timeline — forward, the skipped part is silence; backward, the part
   * about to be sung again replaces what was recorded there. `deltaMs` is in recording time (track
   * ms ÷ tempo).
   */
  seek(atCtxTime: number, deltaMs: number): void {
    if (!this.recording) return;
    const frames = Math.round((deltaMs / 1000) * this.ctx.sampleRate);
    if (!frames) return;
    this.node.port.postMessage({ type: 'seek', at: atCtxTime, frames });
  }

  async stop(): Promise<Take> {
    if (!this.recording) throw new Error('Not recording');
    this.recording = false;
    const linked = this.linked;
    const finished = linked ? linked.store.finished() : null;
    const frames = await new Promise<number>((resolve) => {
      this.stoppedResolve = resolve;
      this.node.port.postMessage({ type: 'stop' });
    });
    const sampleRate = this.ctx.sampleRate;
    let pcm: Float32Array;
    let dry: Float32Array | null;
    let stored: TakeMeta | null = null;
    let discontinuities = this.discontinuities.value;
    if (linked && finished) {
      let got: Awaited<typeof finished>;
      try {
        got = await finished;
      } finally {
        this.node.port.postMessage({ type: 'unlink' });
        this.linked = null;
      }
      pcm = got.wet;
      dry = this.hasDry ? got.dry : null;
      stored = got.meta;
      // The writer's journal knows of frames that never reached it; the worklet knows the stalls. Both, once each.
      const seen = new Set(discontinuities.map((d) => `${d.kind}:${d.atFrame}:${d.frames}`));
      for (const d of got.meta.discontinuities) if (!seen.has(`${d.kind}:${d.atFrame}:${d.frames}`)) discontinuities = [...discontinuities, d];
      discontinuities.sort((a, b) => a.atFrame - b.atFrame);
      stored.discontinuities = discontinuities;
    } else {
      pcm = concatFloat32(this.wetParts.map((c) => (typeof c === 'number' ? new Float32Array(c) : c)));
      dry = this.hasDry ? concatFloat32(this.dryParts.map((c) => (typeof c === 'number' ? new Float32Array(c) : c))) : null;
    }
    this.wetParts = [];
    this.dryParts = [];
    const wav = encodeWav([pcm], sampleRate);
    const dryWav = dry ? encodeWav24([dry], sampleRate) : null;
    return { pcm, dry, sampleRate, startCtxTime: this.startCtxTime, endCtxTime: this.endCtxTime, frames: Math.max(frames, pcm.length), wav, dryWav, discontinuities, capture: this.counts, stored, persistent: linked?.persistent ?? false };
  }

  dispose(): void {
    this.node.port.onmessage = null;
    this.node.disconnect();
  }
}

/** Pure: the captured parts (audio, or a count of silent frames) cut to the first `frames` frames. */
export function truncateCaptured(parts: (Float32Array | number)[], frames: number): (Float32Array | number)[] {
  let kept = 0;
  const out: (Float32Array | number)[] = [];
  for (const c of parts) {
    const len = typeof c === 'number' ? c : c.length;
    if (kept + len <= frames) {
      out.push(c);
      kept += len;
      continue;
    }
    const room = frames - kept;
    if (room > 0) out.push(typeof c === 'number' ? room : c.subarray(0, room));
    break;
  }
  return out;
}

/** Pure: total frames of the captured parts, silence included. */
export function capturedFrames(parts: (Float32Array | number)[]): number {
  return parts.reduce<number>((n, c) => n + (typeof c === 'number' ? c : c.length), 0);
}
