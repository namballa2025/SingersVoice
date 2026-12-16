/**
 * The take writer (audio/takeStore.worker.ts OpenTake) driven by hand, in memory (no OPFS in Node): chunks land at their
 * frames, gaps are silence, a cut back truncates, a chunk ahead of the file fills the hole and says 'lost', buffers go
 * back to the audio thread, and the stop hands over the whole take with its journal's faults — plus the journal's own
 * encoding and the pure bookkeeping (audio/takeJournal.ts).
 */
import { describe, expect, it } from 'vitest';
import { CHUNK_FRAMES, decodeJournal, discontinuitiesOf, encodeJournalEntry, framesAfter, JOURNAL_ENTRY_BYTES, placeChunk, recoverable, takeDurationMs, type JournalEntry, type TakeMeta } from '../src/audio/takeJournal.ts';
import { OpenTake } from '../src/audio/takeStore.worker.ts';

const meta = (): TakeMeta => ({
  schema: 'singersvoice.take.v1',
  id: 'take-test',
  status: 'recording',
  heartbeatAt: 0,
  startedAtEpochMs: 1_700_000_000_000,
  stoppedAtEpochMs: null,
  sampleRate: 48000,
  dry: true,
  startCtxTime: 1.5,
  originCtxTime: 2.5,
  roundTripMs: 120,
  chainLatencyMs: 10,
  track: { trackId: 'trk-1', title: 'Song', artist: 'Me', durationMs: 60000 },
  playback: { tempo: 1, keyShift: 0, backingGain: 1 },
  fx: {} as TakeMeta['fx'],
  singer: { name: 'Me', slot: 1 },
  mode: 'offline',
  latency: { userAgent: 'test', sampleRate: 48000, baseLatencyMs: 2.67, outputLatencyMs: 10, inputLatencyMs: null, roundTripMs: 120, roundTripHow: 'measured', measuredHow: 'count-in', chainLatencyMs: 10, quantumFrames: 128, chunkFrames: CHUNK_FRAMES, input: null },
  frames: 0,
  discontinuities: [],
  capture: null,
});

interface FakePort {
  onmessage: ((e: { data: unknown }) => void) | null;
  postMessage: (m: unknown, t?: unknown[]) => void;
  sent: Array<{ type: string; buffer?: ArrayBuffer }>;
}
const port = (): FakePort => {
  const p: FakePort = { onmessage: null, sent: [], postMessage: (m) => p.sent.push(m as { type: string }) };
  return p;
};

/** A chunk as the worklet sends it: wet = v, dry = −v, `frames` of each in one [wet | dry] buffer. */
const chunk = (seq: number, firstFrame: number, frames: number, v: number) => {
  const all = new Float32Array(2 * CHUNK_FRAMES);
  all.fill(v, 0, frames);
  all.fill(-v, CHUNK_FRAMES, CHUNK_FRAMES + frames);
  return { type: 'chunk' as const, seq, firstFrame, frames, buffer: all.buffer };
};
const stopped = (frames: number, extra: Partial<{ overruns: number; overrunFrames: number; xruns: number; xrunFrames: number; stalls: number; stallMs: number }> = {}) => ({ type: 'stopped' as const, frames, contextTime: 0, overruns: 0, overrunFrames: 0, xruns: 0, xrunFrames: 0, stalls: 0, stallMs: 0, ...extra });

async function open() {
  const p = port();
  let done: { meta: TakeMeta; wet: Float32Array; dry: Float32Array } | null = null;
  const errors: string[] = [];
  const take = new OpenTake(meta(), p as unknown as MessagePort, (out) => (done = out), (op, m) => errors.push(`${op}: ${m}`));
  await take.open(null);
  const feed = (m: unknown) => p.onmessage!({ data: m });
  const finished = () => done;
  return { take, p, feed, finished, errors };
}

describe('the take writer, in memory', () => {
  it('writes chunks at their frames, recycles every buffer, and hands the whole take over at the stop', async () => {
    const { take, p, feed, finished, errors } = await open();
    expect(take.persistent).toBe(false);
    feed(chunk(0, 0, CHUNK_FRAMES, 0.1));
    feed(chunk(1, CHUNK_FRAMES, CHUNK_FRAMES, 0.2));
    feed(chunk(2, 2 * CHUNK_FRAMES, 100, 0.3));
    expect(p.sent.filter((m) => m.type === 'recycle').length).toBe(3);
    expect(take.frames).toBe(2 * CHUNK_FRAMES + 100);
    feed(stopped(2 * CHUNK_FRAMES + 100));
    await new Promise((r) => setTimeout(r, 0));
    const out = finished()!;
    expect(errors).toEqual([]);
    expect(out.wet.length).toBe(2 * CHUNK_FRAMES + 100);
    expect(out.wet[CHUNK_FRAMES + 5]).toBeCloseTo(0.2);
    expect(out.dry[CHUNK_FRAMES + 5]).toBeCloseTo(-0.2);
    expect(out.wet[2 * CHUNK_FRAMES + 99]).toBeCloseTo(0.3);
    expect(out.meta.status).toBe('stopped');
    expect(out.meta.frames).toBe(2 * CHUNK_FRAMES + 100);
    expect(out.meta.discontinuities).toEqual([]);
    expect(out.meta.capture).toMatchObject({ overruns: 0, xruns: 0, stalls: 0 });
    expect(take.journal.map((e) => e.kind)).toEqual(['chunk', 'chunk', 'chunk']);
  });

  it('a gap is silence on the timeline (a seek: not a fault; an overrun: a fault in the record); a mark (an xrun, a stall) is in the record alone', async () => {
    const { take, feed, finished } = await open();
    feed(chunk(0, 0, 1000, 0.5));
    feed({ type: 'gap', frames: 500, firstFrame: 1000, seq: 1, reason: 'seek' });
    feed(chunk(1, 1500, 1000, 0.6));
    feed({ type: 'mark', kind: 'xrun', atFrame: 2500, frames: 256, seq: 2 });
    feed(chunk(2, 2500, 100, 0.7));
    feed({ type: 'gap', frames: 4000, firstFrame: 2600, seq: 3, reason: 'overrun' });
    feed({ type: 'mark', kind: 'stall', atFrame: 6600, frames: 4800, seq: 3 });
    feed(chunk(3, 6600, 10, 0.8));
    expect(take.frames).toBe(6610);
    feed(stopped(6610));
    await new Promise((r) => setTimeout(r, 0));
    const out = finished()!;
    expect(out.wet.length).toBe(6610);
    expect(out.wet[999]).toBeCloseTo(0.5);
    expect(out.wet[1000]).toBe(0);
    expect(out.wet[1499]).toBe(0);
    expect(out.wet[1500]).toBeCloseTo(0.6);
    expect(out.wet[2500]).toBeCloseTo(0.7); // the xrun put nothing in: the frames follow on
    expect(out.wet[5000]).toBe(0);
    expect(out.wet[6600]).toBeCloseTo(0.8);
    expect(out.meta.discontinuities).toEqual([
      { atFrame: 2500, frames: 256, kind: 'xrun' },
      { atFrame: 2600, frames: 4000, kind: 'overrun' },
      { atFrame: 6600, frames: 4800, kind: 'stall' },
    ]);
    expect(take.journal.map((e) => e.kind)).toEqual(['chunk', 'seek', 'chunk', 'xrun', 'chunk', 'overrun', 'stall', 'chunk']);
  });

  it('a cut back truncates the files; the singing after it replaces what was there', async () => {
    const { take, feed, finished } = await open();
    feed(chunk(0, 0, CHUNK_FRAMES, 0.1));
    feed(chunk(1, CHUNK_FRAMES, 2000, 0.2));
    feed({ type: 'truncate', frames: 3000, seq: 2 });
    expect(take.frames).toBe(3000);
    feed(chunk(2, 3000, 500, 0.9));
    feed(stopped(3500));
    await new Promise((r) => setTimeout(r, 0));
    const out = finished()!;
    expect(out.wet.length).toBe(3500);
    expect(out.wet[2999]).toBeCloseTo(0.1);
    expect(out.wet[3000]).toBeCloseTo(0.9);
    expect(out.wet[3499]).toBeCloseTo(0.9);
    expect(out.meta.discontinuities).toEqual([]);
  });

  it('a chunk ahead of the file (a message that never arrived) is placed where it belongs, silence before it, and the record says lost; one behind cuts first', async () => {
    const { take, feed, finished } = await open();
    feed(chunk(0, 0, 1000, 0.1));
    feed(chunk(2, 2000, 1000, 0.3)); // seq 1 at frame 1000 never came
    expect(take.frames).toBe(3000);
    feed(chunk(3, 2500, 100, 0.4)); // the worklet cut back to 2500 and its 'truncate' is still on its way
    expect(take.frames).toBe(2600);
    feed(stopped(2600));
    await new Promise((r) => setTimeout(r, 0));
    const out = finished()!;
    expect(out.wet[1500]).toBe(0);
    expect(out.wet[2000]).toBeCloseTo(0.3);
    expect(out.wet[2499]).toBeCloseTo(0.3);
    expect(out.wet[2500]).toBeCloseTo(0.4);
    expect(out.wet.length).toBe(2600);
    expect(out.meta.discontinuities).toEqual([{ atFrame: 1000, frames: 1000, kind: 'lost' }]);
  });

  it("the worklet's own frame count at the stop is the take's length: a trailing gap becomes silence, an overlong file is cut", async () => {
    const a = await open();
    a.feed(chunk(0, 0, 1000, 0.1));
    a.feed(stopped(1300)); // 300 frames of silence after the last chunk (a pause at the end)
    await new Promise((r) => setTimeout(r, 0));
    expect(a.finished()!.wet.length).toBe(1300);
    expect(a.finished()!.wet[1200]).toBe(0);
    const b = await open();
    b.feed(chunk(0, 0, 1000, 0.1));
    b.feed(stopped(800));
    await new Promise((r) => setTimeout(r, 0));
    expect(b.finished()!.wet.length).toBe(800);
  });
});

describe('the journal and the pure bookkeeping', () => {
  it('encodes an entry in 16 bytes and decodes it back', () => {
    const entries: JournalEntry[] = [
      { seq: 0, firstFrame: 0, frames: 4096, kind: 'chunk' },
      { seq: 1, firstFrame: 4096, frames: 500, kind: 'seek' },
      { seq: 1, firstFrame: 4596, frames: 256, kind: 'xrun' },
      { seq: 2, firstFrame: 4596, frames: 4000, kind: 'overrun' },
      { seq: 3, firstFrame: 3000, frames: 3000, kind: 'truncate' },
      { seq: 4, firstFrame: 3000, frames: 1000, kind: 'lost' },
      { seq: 5, firstFrame: 4000, frames: 2400, kind: 'stall' },
    ];
    const buf = new ArrayBuffer(entries.length * JOURNAL_ENTRY_BYTES);
    entries.forEach((e, i) => encodeJournalEntry(e, new DataView(buf, i * JOURNAL_ENTRY_BYTES, JOURNAL_ENTRY_BYTES)));
    expect(decodeJournal(buf)).toEqual(entries);
    expect(decodeJournal(buf.slice(0, 40))).toEqual(entries.slice(0, 2)); // a torn last entry is left out
    expect(discontinuitiesOf(entries)).toEqual([
      { atFrame: 4596, frames: 256, kind: 'xrun' },
      { atFrame: 4596, frames: 4000, kind: 'overrun' },
      { atFrame: 3000, frames: 1000, kind: 'lost' },
      { atFrame: 4000, frames: 2400, kind: 'stall' },
    ]);
    expect(framesAfter(entries)).toBe(4000); // 8596 before the cut to 3000, then 1000 lost on top of it; the marks add nothing
  });

  it('places a chunk against the file end: ahead fills, behind cuts, level appends', () => {
    expect(placeChunk(1000, 1000)).toEqual({ fillFrom: 1000, fillFrames: 0, truncateTo: null });
    expect(placeChunk(1000, 1500)).toEqual({ fillFrom: 1000, fillFrames: 500, truncateTo: null });
    expect(placeChunk(1000, 400)).toEqual({ fillFrom: 400, fillFrames: 0, truncateTo: 400 });
  });

  it('a stopped take may be offered back at once; a recording one only when its heartbeat is old', () => {
    const m = meta();
    expect(recoverable({ ...m, status: 'stopped' }, 1000)).toBe(true);
    expect(recoverable({ ...m, heartbeatAt: 1000 }, 5000)).toBe(false);
    expect(recoverable({ ...m, heartbeatAt: 1000 }, 40000)).toBe(true);
  });

  it("the take's length on the song's timeline allows for the lead before the kickstart", () => {
    const m = meta(); // started 1 s before the origin
    expect(takeDurationMs({ ...m, frames: 48000 * 11 })).toBe(10000);
    expect(takeDurationMs({ ...m, frames: 48000 * 11, startCtxTime: null })).toBe(11000);
  });
});
