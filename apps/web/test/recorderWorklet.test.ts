/**
 * The recorder worklet (public/worklets/recorder.js), run in Node with stand-ins for the AudioWorklet globals (15 Dec):
 * pooled buffers that come back with 'recycle', two channels in one chunk, the take's own timeline kept exact through
 * seeks, pauses, a pool that ran dry (an overrun), a skipped render quantum (an xrun) and a stall of the audio thread
 * measured against the wall clock — every fault reported, nothing allocated while recording.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const CHUNK = 4096;
const BLOCK = 128;
const RATE = 48000;

interface Msg {
  type: string;
  [k: string]: unknown;
}
interface FakePort {
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage: (m: unknown, transfer?: unknown[]) => void;
  sent: Msg[];
}
const fakePort = (): FakePort => {
  const p: FakePort = { onmessage: null, sent: [], postMessage: (m) => p.sent.push(m as Msg) };
  return p;
};

/** The worklet, loaded with stand-ins for the AudioWorklet globals; the clock is the test's to advance. */
function loadRecorder() {
  const src = readFileSync(new URL('../public/worklets/recorder.js', import.meta.url), 'utf8');
  const clock = { frame: 0, wall: 1_000_000 };
  Object.defineProperty(globalThis, 'currentFrame', { get: () => clock.frame, configurable: true });
  Object.defineProperty(globalThis, 'currentTime', { get: () => clock.frame / RATE, configurable: true });
  Object.defineProperty(globalThis, 'sampleRate', { value: RATE, configurable: true });
  const now = vi.spyOn(Date, 'now').mockImplementation(() => clock.wall);
  let registered: new () => Processor = null!;
  class AudioWorkletProcessor {
    port = fakePort();
  }
  const fn = new Function('AudioWorkletProcessor', 'registerProcessor', src);
  fn(AudioWorkletProcessor, (_n: string, c: typeof registered) => (registered = c));
  const proc = new registered();
  const cleanup = () => {
    now.mockRestore();
    for (const k of ['currentFrame', 'currentTime', 'sampleRate']) delete (globalThis as Record<string, unknown>)[k];
  };
  return { proc, clock, cleanup };
}

interface Processor {
  port: FakePort;
  pool: Float32Array[];
  chunk: Float32Array | null;
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

/** Feed `blocks` render quanta: wet = `v(frame)`, dry = −wet; the clock advances a block each (and `wallMs` per block). */
function feed(proc: Processor, clock: { frame: number; wall: number }, blocks: number, v: (frame: number) => number, opts: { dry?: boolean; wallMsPerBlock?: number; frameStep?: number } = {}) {
  for (let b = 0; b < blocks; b++) {
    const wet = new Float32Array(BLOCK);
    const dry = new Float32Array(BLOCK);
    for (let i = 0; i < BLOCK; i++) {
      wet[i] = v(clock.frame + i);
      dry[i] = -wet[i]!;
    }
    const out = [new Float32Array(BLOCK)];
    proc.process(opts.dry === false ? [[wet], []] : [[wet], [dry]], [out]);
    expect(out[0]![5]).toBe(wet[5]); // the pass-through
    clock.frame += opts.frameStep ?? BLOCK;
    clock.wall += opts.wallMsPerBlock ?? (BLOCK / RATE) * 1000;
  }
}

const send = (p: Processor, m: Msg) => p.port.onmessage!({ data: m });
const chunks = (sent: Msg[]) => sent.filter((m) => m.type === 'chunk') as Array<Msg & { seq: number; firstFrame: number; frames: number; buffer: ArrayBuffer }>;
const of = (sent: Msg[], type: string) => sent.filter((m) => m.type === type);

describe("'sv-recorder' worklet", () => {
  let cleanup = () => undefined as void;
  afterEach(() => cleanup());

  it('captures both channels in pooled chunks, numbered, each at its first frame; a partial chunk at the stop; nothing allocated once recording', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    const poolAtRest = proc.pool.length + (proc.chunk ? 1 : 0);
    expect(poolAtRest).toBe(32);
    send(proc, { type: 'start' });
    feed(proc, clock, 100, (f) => f / 1e6); // 12800 frames: 3 chunks and 512 over
    const started = of(proc.port.sent, 'started')[0] as Msg & { contextTime: number; frame: number; dry: boolean };
    expect(started.frame).toBe(0);
    expect(started.dry).toBe(true);
    let got = chunks(proc.port.sent);
    expect(got.map((c) => [c.seq, c.firstFrame, c.frames])).toEqual([
      [0, 0, CHUNK],
      [1, CHUNK, CHUNK],
      [2, 2 * CHUNK, CHUNK],
    ]);
    // The chunk's content: [wet | dry], planar, the frames as fed.
    const c1 = new Float32Array(got[1]!.buffer);
    expect(c1[7]).toBeCloseTo((CHUNK + 7) / 1e6, 9);
    expect(c1[CHUNK + 7]).toBeCloseTo(-(CHUNK + 7) / 1e6, 9);
    // The buffers out are the pool's: three fewer at hand until they come back.
    expect(proc.pool.length + (proc.chunk ? 1 : 0)).toBe(poolAtRest - 3);
    for (const c of got) send(proc, { type: 'recycle', buffer: c.buffer });
    expect(proc.pool.length + (proc.chunk ? 1 : 0)).toBe(poolAtRest);
    send(proc, { type: 'stop' });
    got = chunks(proc.port.sent);
    expect(got.length).toBe(4);
    expect([got[3]!.seq, got[3]!.firstFrame, got[3]!.frames]).toEqual([3, 3 * CHUNK, 512]);
    const stopped = of(proc.port.sent, 'stopped')[0] as Msg & { frames: number; overruns: number; xruns: number; stalls: number };
    expect(stopped.frames).toBe(12800);
    expect([stopped.overruns, stopped.xruns, stopped.stalls]).toEqual([0, 0, 0]);
    expect(of(proc.port.sent, 'discontinuity')).toEqual([]);
  });

  it('without a dry input the dry half is silence and started says so', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    send(r.proc, { type: 'start' });
    feed(r.proc, r.clock, 40, () => 0.5, { dry: false });
    expect((of(r.proc.port.sent, 'started')[0] as Msg & { dry: boolean }).dry).toBe(false);
    const c0 = new Float32Array(chunks(r.proc.port.sent)[0]!.buffer);
    expect(c0[10]).toBe(0.5);
    expect(c0[CHUNK + 10]).toBe(0);
  });

  it('a pool that runs dry (the writer behind by 32 chunks): nothing unacknowledged is overwritten — the frames are counted as silence, an overrun reported, the timeline kept whole', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start' });
    feed(proc, clock, 32 * 32, () => 0.25); // exactly 32 chunks: the whole pool is out
    expect(chunks(proc.port.sent).length).toBe(32);
    expect(proc.chunk).toBeNull();
    feed(proc, clock, 10, () => 0.25); // 1280 frames with nowhere to go
    expect(chunks(proc.port.sent).length).toBe(32);
    expect(of(proc.port.sent, 'gap')).toEqual([]); // not reported until a buffer returns (the overrun may still be running)
    send(proc, { type: 'recycle', buffer: chunks(proc.port.sent)[0]!.buffer });
    feed(proc, clock, 1, () => 0.25);
    const gap = of(proc.port.sent, 'gap')[0] as Msg & { frames: number; firstFrame: number; reason: string };
    expect(gap).toMatchObject({ reason: 'overrun', firstFrame: 32 * CHUNK, frames: 1280 });
    const d = of(proc.port.sent, 'discontinuity')[0];
    expect(d).toMatchObject({ kind: 'overrun', atFrame: 32 * CHUNK, frames: 1280 });
    send(proc, { type: 'stop' });
    const last = chunks(proc.port.sent).at(-1)!;
    expect([last.seq, last.firstFrame, last.frames]).toEqual([32, 32 * CHUNK + 1280, BLOCK]); // the chunk after the gap starts where the gap ends
    const stopped = of(proc.port.sent, 'stopped')[0] as Msg & { frames: number; overruns: number; overrunFrames: number };
    expect(stopped).toMatchObject({ frames: 32 * CHUNK + 1280 + BLOCK, overruns: 1, overrunFrames: 1280 });
  });

  it('a skipped render quantum (the frame counter jumped) is reported as an xrun with its size; the timeline is left as captured', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    clock.frame = 48000; // a context a second old
    send(proc, { type: 'start' });
    feed(proc, clock, 10, () => 0.1);
    clock.frame += 3 * BLOCK; // three quanta never rendered
    feed(proc, clock, 10, () => 0.2);
    expect(of(proc.port.sent, 'gap')).toEqual([]);
    expect(of(proc.port.sent, 'mark')[0]).toMatchObject({ kind: 'xrun', atFrame: 10 * BLOCK, frames: 3 * BLOCK });
    expect(of(proc.port.sent, 'discontinuity')[0]).toMatchObject({ kind: 'xrun', atFrame: 10 * BLOCK, frames: 3 * BLOCK });
    send(proc, { type: 'stop' });
    const got = chunks(proc.port.sent);
    expect(got.length).toBe(1);
    expect([got[0]!.firstFrame, got[0]!.frames]).toEqual([0, 20 * BLOCK]); // the frames after the skip follow on: nothing put in
    const data = new Float32Array(got[0]!.buffer);
    expect(data[10 * BLOCK - 1]).toBeCloseTo(0.1);
    expect(data[10 * BLOCK]).toBeCloseTo(0.2);
    expect(of(proc.port.sent, 'stopped')[0]).toMatchObject({ frames: 20 * BLOCK, xruns: 1, xrunFrames: 3 * BLOCK });
  });

  it("a brand-new context's first callback (the frame counter jumping 1024 after quantum 0) is not an xrun", () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start' });
    feed(proc, clock, 1, () => 0.1); // quantum 0
    clock.frame += 1024; // Chromium's first device callback
    feed(proc, clock, 100, () => 0.1);
    expect(of(proc.port.sent, 'discontinuity')).toEqual([]);
    send(proc, { type: 'stop' });
    expect(of(proc.port.sent, 'stopped')[0]).toMatchObject({ frames: 101 * BLOCK, xruns: 0 });
  });

  it('a stall of the audio thread (the wall clock runs on while the frames stand) is measured and reported; the timeline is not changed', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start' });
    feed(proc, clock, 200, () => 0.1); // steady: no stall
    expect(of(proc.port.sent, 'discontinuity')).toEqual([]);
    clock.wall += 120; // the thread stood 120 ms
    feed(proc, clock, 1, () => 0.1); // the first block after: deep in the stall
    feed(proc, clock, 50, () => 0.1, { wallMsPerBlock: 0 }); // catching up: 50 blocks in no wall time
    feed(proc, clock, 50, () => 0.1); // steady again
    const d = of(proc.port.sent, 'discontinuity');
    expect(d.length).toBe(1);
    expect(d[0]).toMatchObject({ kind: 'stall', atFrame: 200 * BLOCK });
    expect((d[0] as Msg & { ms: number }).ms).toBeGreaterThanOrEqual(110);
    expect((d[0] as Msg & { ms: number }).ms).toBeLessThanOrEqual(130);
    expect(of(proc.port.sent, 'mark')[0]).toMatchObject({ kind: 'stall', atFrame: 200 * BLOCK }); // for the writer's record
    expect(of(proc.port.sent, 'gap')).toEqual([]);
    send(proc, { type: 'stop' });
    const stopped = of(proc.port.sent, 'stopped')[0] as Msg & { frames: number; stalls: number; stallMs: number };
    expect(stopped.frames).toBe(301 * BLOCK);
    expect(stopped.stalls).toBe(1);
    expect(stopped.stallMs).toBeGreaterThanOrEqual(110);
  });

  it('a device that renders in 20 ms bursts (a phone: 7–8 quanta at once, then a wait) is never a stall; a 100 ms wait on it is', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start' });
    const burst = (ms: number) => {
      feed(proc, clock, 7, () => 0.1, { wallMsPerBlock: 0 }); // the callback's quanta, in no time
      clock.wall += ms; // the wait for the next callback
    };
    for (let i = 0; i < 500; i++) burst(20 + (i % 3) - 1); // 19–21 ms, ten seconds
    expect(of(proc.port.sent, 'discontinuity')).toEqual([]);
    burst(100); // one callback 80 ms late
    for (let i = 0; i < 50; i++) burst(20);
    const d = of(proc.port.sent, 'discontinuity');
    expect(d.length).toBe(1);
    expect((d[0] as Msg & { ms: number }).ms).toBeGreaterThanOrEqual(75);
    expect((d[0] as Msg & { ms: number }).ms).toBeLessThanOrEqual(85);
  });

  it('clock drift over a long take (tens of ppm) is never a stall', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start' });
    // Ten minutes at 100 ppm: the wall clock gains 60 ms on the audio clock, slowly.
    feed(proc, clock, 225000, () => 0, { wallMsPerBlock: (BLOCK / RATE) * 1000 * 1.0001 });
    expect(of(proc.port.sent, 'discontinuity')).toEqual([]);
  });

  it('a seek forward writes a silent gap at its instant; a seek backward cuts the take there — both on the chunk timeline', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start' });
    feed(proc, clock, 10, () => 0.2);
    send(proc, { type: 'seek', at: clock.frame / RATE, frames: 1000 });
    feed(proc, clock, 10, () => 0.3);
    expect(of(proc.port.sent, 'gap')[0]).toMatchObject({ reason: 'seek', firstFrame: 10 * BLOCK, frames: 1000 });
    send(proc, { type: 'seek', at: clock.frame / RATE, frames: -1500 });
    feed(proc, clock, 10, () => 0.4);
    expect(of(proc.port.sent, 'truncate')[0]).toMatchObject({ frames: 20 * BLOCK + 1000 - 1500 });
    send(proc, { type: 'stop' });
    const got = chunks(proc.port.sent);
    expect(got.map((c) => [c.firstFrame, c.frames])).toEqual([
      [0, 10 * BLOCK],
      [10 * BLOCK + 1000, 10 * BLOCK],
      [20 * BLOCK + 1000 - 1500, 10 * BLOCK],
    ]);
    expect((of(proc.port.sent, 'stopped')[0] as Msg & { frames: number }).frames).toBe(30 * BLOCK + 1000 - 1500);
  });

  it('a pause drops the frames inside it; the take goes on at the resume on the same timeline', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start' });
    feed(proc, clock, 10, () => 0.2);
    send(proc, { type: 'pause', at: clock.frame / RATE });
    feed(proc, clock, 20, () => 0.9);
    send(proc, { type: 'resume', at: clock.frame / RATE });
    feed(proc, clock, 10, () => 0.3);
    send(proc, { type: 'stop' });
    const got = chunks(proc.port.sent);
    expect(got.length).toBe(1);
    expect(got[0]!.frames).toBe(20 * BLOCK);
    const data = new Float32Array(got[0]!.buffer);
    expect(data[10 * BLOCK - 1]).toBeCloseTo(0.2);
    expect(data[10 * BLOCK]).toBeCloseTo(0.3); // nothing of the paused stretch
    expect(of(proc.port.sent, 'discontinuity')).toEqual([]); // the frame counter moved on while paused: not an xrun
  });

  it('a start that holds captures at once and keeps the chunks in the pool until the writer is linked, then sends them on in order; released, they go to the node', () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    send(proc, { type: 'start', hold: true });
    feed(proc, clock, 70, () => 0.1); // two chunks and a bit, before any writer
    send(proc, { type: 'seek', at: clock.frame / RATE, frames: 500 });
    feed(proc, clock, 40, () => 0.1);
    expect(chunks(proc.port.sent).length).toBe(0);
    expect(of(proc.port.sent, 'started').length).toBe(1); // the node still hears the start
    expect(proc.pool.length).toBe(32 - 1 - 4); // four chunks held in the pool's buffers (two whole, the one the seek flushed, one whole after it)
    const sink = fakePort();
    send(proc, { type: 'link', port: sink });
    const held = sink.sent.map((m) => m.type);
    expect(held).toEqual(['chunk', 'chunk', 'chunk', 'gap', 'chunk']);
    expect(chunks(sink.sent).map((c) => [c.seq, c.firstFrame, c.frames])).toEqual([
      [0, 0, CHUNK],
      [1, CHUNK, CHUNK],
      [2, 2 * CHUNK, 70 * BLOCK - 2 * CHUNK],
      [3, 70 * BLOCK + 500, CHUNK],
    ]);
    feed(proc, clock, 32, () => 0.1);
    expect(chunks(sink.sent).length).toBe(5); // straight through now
    send(proc, { type: 'stop' });
    // The other way: no writer came — released to the node.
    send(proc, { type: 'unlink' });
    send(proc, { type: 'start', hold: true });
    feed(proc, clock, 40, () => 0.2);
    const before = chunks(proc.port.sent).length;
    send(proc, { type: 'release' });
    expect(chunks(proc.port.sent).length).toBe(before + 1);
    send(proc, { type: 'stop' });
    expect(of(proc.port.sent, 'stopped').length).toBe(2); // the first take's stop reached the node (linked: both), this one's too
  });

  it("linked to a writer's port, the chunks, gaps and the stop go there and the buffers come back through it; levels and faults still reach the node", () => {
    const r = loadRecorder();
    cleanup = r.cleanup;
    const { proc, clock } = r;
    const sink = fakePort();
    send(proc, { type: 'link', port: sink });
    send(proc, { type: 'start' });
    feed(proc, clock, 64, () => 0.1); // two chunks
    expect(chunks(sink.sent).length).toBe(2);
    expect(chunks(proc.port.sent).length).toBe(0);
    expect(of(proc.port.sent, 'started').length).toBe(1);
    expect(of(proc.port.sent, 'level').length).toBeGreaterThan(0);
    const before = proc.pool.length;
    sink.onmessage!({ data: { type: 'recycle', buffer: chunks(sink.sent)[0]!.buffer } });
    expect(proc.pool.length).toBe(before + 1);
    sink.onmessage!({ data: { type: 'recycle', buffer: new ArrayBuffer(16) } }); // a wrong-sized buffer is refused
    expect(proc.pool.length).toBe(before + 1);
    send(proc, { type: 'stop' });
    expect(of(sink.sent, 'stopped').length).toBe(1);
    expect(of(proc.port.sent, 'stopped').length).toBe(1);
    send(proc, { type: 'unlink' });
    send(proc, { type: 'start' });
    feed(proc, clock, 32, () => 0.1);
    expect(chunks(proc.port.sent).length).toBe(1); // back to the node's own port
  });
});
