/**
 * The take's journal and manifest — pure bookkeeping shared by the take writer (takeStore.worker.ts), its client
 * (takeStore.ts) and the tests (15 Dec).
 *
 * A take on disk is three files beside a small JSON: `wet.pcm` (the vocal as it left the chain, Float32 LE, one
 * channel), `dry.pcm` (the microphone before the chain, the master) and `journal.bin`, a record of every piece written —
 * chunks, gaps (a seek forward, a skipped render quantum, a writer that fell behind), cuts (a seek backward). The two
 * PCM files ARE the timeline: frame n of either is the take's frame n, gaps are written as silence, cuts truncate.
 * Recovery needs nothing but the files; the journal says what happened and where.
 */

import type { VoxForgeParams } from '@singersvoice/protocol';

/** Frames in one chunk from the worklet (public/worklets/recorder.js CHUNK_FRAMES). */
export const CHUNK_FRAMES = 4096;

/** One journal entry: 16 bytes — seq, firstFrame, frames, kind. */
export const JOURNAL_ENTRY_BYTES = 16;

export type JournalKind = 'chunk' | 'seek' | 'xrun' | 'overrun' | 'truncate' | 'lost' | 'stall';

const KINDS: JournalKind[] = ['chunk', 'seek', 'xrun', 'overrun', 'truncate', 'lost', 'stall'];

export interface JournalEntry {
  seq: number;
  firstFrame: number;
  frames: number;
  kind: JournalKind;
}

/** A fault in the take's timeline, as the manifest records it: silence stood where the voice should have been. */
export interface Discontinuity {
  atFrame: number;
  frames: number;
  kind: 'xrun' | 'overrun' | 'lost' | 'stall';
  /** A stall's measured depth (ms); the others are exact in frames. */
  ms?: number;
}

export function encodeJournalEntry(e: JournalEntry, out = new DataView(new ArrayBuffer(JOURNAL_ENTRY_BYTES))): DataView {
  out.setUint32(0, e.seq >>> 0, true);
  out.setUint32(4, e.firstFrame >>> 0, true);
  out.setUint32(8, e.frames >>> 0, true);
  out.setUint32(12, Math.max(0, KINDS.indexOf(e.kind)) >>> 0, true);
  return out;
}

export function decodeJournal(buf: ArrayBuffer): JournalEntry[] {
  const v = new DataView(buf);
  const out: JournalEntry[] = [];
  for (let o = 0; o + JOURNAL_ENTRY_BYTES <= buf.byteLength; o += JOURNAL_ENTRY_BYTES) {
    out.push({ seq: v.getUint32(o, true), firstFrame: v.getUint32(o + 4, true), frames: v.getUint32(o + 8, true), kind: KINDS[v.getUint32(o + 12, true)] ?? 'chunk' });
  }
  return out;
}

/**
 * The faults among the journal's entries (a seek's silence is the song's, not a fault; a cut is not silence). An
 * `overrun` or a `lost` stretch is silence in the files; an `xrun` or a `stall` is a mark — the files hold every frame
 * the browser delivered, in order, and the mark says where the browser fell behind and by how much.
 */
export function discontinuitiesOf(entries: JournalEntry[]): Discontinuity[] {
  const out: Discontinuity[] = [];
  for (const e of entries) if (e.kind === 'xrun' || e.kind === 'overrun' || e.kind === 'lost' || e.kind === 'stall') out.push({ atFrame: e.firstFrame, frames: e.frames, kind: e.kind });
  return out;
}

/** The take's length in frames after the journal's entries, replayed in order (a cut shortens it; a mark adds nothing). */
export function framesAfter(entries: JournalEntry[]): number {
  let frames = 0;
  for (const e of entries) {
    if (e.kind === 'xrun' || e.kind === 'stall') continue;
    if (e.kind === 'truncate') frames = Math.min(frames, e.frames);
    else frames = Math.max(frames, e.firstFrame + e.frames);
  }
  return frames;
}

/**
 * What the writer does with a chunk whose first frame is not where the file ends: a chunk ahead of the end means pieces
 * never arrived (a message lost between the audio thread and the writer — it has never been seen, but the timeline
 * must stay whole): silence fills the hole and the journal says 'lost'; a chunk behind the end overwrites (the worklet
 * cut the take back and said so, or said so in a message that is still on its way) — the file is cut to the chunk's
 * first frame first.
 */
export function placeChunk(fileFrames: number, firstFrame: number): { fillFrom: number; fillFrames: number; truncateTo: number | null } {
  if (firstFrame > fileFrames) return { fillFrom: fileFrames, fillFrames: firstFrame - fileFrames, truncateTo: null };
  if (firstFrame < fileFrames) return { fillFrom: firstFrame, fillFrames: 0, truncateTo: firstFrame };
  return { fillFrom: fileFrames, fillFrames: 0, truncateTo: null };
}

/** What a take is, while it is sung and after: written at the start, finished at the stop; enough to save it later. */
export interface TakeMeta {
  schema: 'singersvoice.take.v1';
  id: string;
  status: 'recording' | 'stopped';
  /** Written every few seconds while recording: a 'recording' take whose beat is old belongs to a page that is gone. */
  heartbeatAt: number;
  startedAtEpochMs: number;
  stoppedAtEpochMs: number | null;
  sampleRate: number;
  /** The dry channel is the microphone itself (false: a bare node — the dry file is silence). */
  dry: boolean;
  /** The take's first frame on the engine's clock (s), and the song's kickstart on it — the vocal's offset is their difference. */
  startCtxTime: number | null;
  originCtxTime: number;
  /** The round trip the recording allowed for (ms), the chain's own delay (ms): the alignment figures of the day. */
  roundTripMs: number;
  chainLatencyMs: number;
  /** The song: enough to save a performance of it without the page that recorded it. */
  track: { trackId: string; title: string; artist: string; durationMs: number };
  playback: { tempo: number; keyShift: number; backingGain: number };
  fx: VoxForgeParams;
  singer: { name: string; slot: number };
  mode: 'offline';
  /** The latency figures of the device at the time (engine.latencyReport). */
  latency: LatencyReport;
  frames: number;
  discontinuities: Discontinuity[];
  /** The worklet's own counts at the stop: buffer overruns, skipped quanta, measured stalls of the audio thread. */
  capture: CaptureCounts | null;
}

/** What the recorder counted while the take was sung (public/worklets/recorder.js 'stopped'). */
export interface CaptureCounts {
  overruns: number;
  overrunFrames: number;
  xruns: number;
  xrunFrames: number;
  /** Stalls of the audio thread against the wall clock, and their summed depth (ms): the audible glitches. */
  stalls: number;
  stallMs: number;
}

/** The device's latency figures: what the browser says, what was measured, what the recording allows for (15 Dec). */
export interface LatencyReport {
  userAgent: string;
  sampleRate: number;
  /** AudioContext.baseLatency and outputLatency (ms), as the browser reports them; the input's own figure from its track. */
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  inputLatencyMs: number | null;
  /** The round trip the recording allows for (ms) and where the figure came from. */
  roundTripMs: number;
  roundTripHow: 'measured' | 'reported';
  measuredHow: 'count-in' | 'sync-check' | 'take' | 'review' | null;
  /** The chain's own delay (ms): the pitch shifter's buffer, the limiter's lookahead. */
  chainLatencyMs: number;
  /** The audio thread's quantum (frames) and the recorder's chunk (frames). */
  quantumFrames: number;
  chunkFrames: number;
  /** WebKit's microphone ring (16 Dec): how far behind the microphone ran when the take began (ms; 0 elsewhere), and how many times it was anchored anew this session. */
  inputBacklogMs?: number;
  inputResyncs?: number;
  /** The microphone as captured: its settings as the browser applied them. */
  input: { label: string; echoCancellation: boolean | null; noiseSuppression: boolean | null; autoGainControl: boolean | null; channels: number | null; sampleRate: number | null } | null;
}

/** Whether an unfinished take may be offered for recovery: not one a page is recording right now. */
export function recoverable(meta: TakeMeta, now = Date.now(), staleMs = 30_000): boolean {
  if (meta.status === 'stopped') return true;
  return now - meta.heartbeatAt > staleMs;
}

/** A take's length (ms) on the song's timeline: its frames, less the lead before the song, at the engine's rate. */
export function takeDurationMs(meta: Pick<TakeMeta, 'frames' | 'sampleRate' | 'startCtxTime' | 'originCtxTime'>): number {
  const vocalOffsetMs = meta.startCtxTime === null ? 0 : (meta.startCtxTime - meta.originCtxTime) * 1000;
  return Math.max(0, Math.round((meta.frames / meta.sampleRate) * 1000 + vocalOffsetMs));
}
