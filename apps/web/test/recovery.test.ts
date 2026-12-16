/**
 * A take recovered after a closed page (lib/recovery.ts): the vocal before the song's first beat is zeroed as the
 * Studio zeroes it, the offsets and the record are the ones the page would have written, the dry original is a 24-bit
 * file, and the result is a take the Review and the manifest know.
 */
import { describe, expect, it } from 'vitest';
import { fakeDom } from './helpers/fakeDom.ts';
import type { TakeMeta } from '../src/audio/takeJournal.ts';
import { decodeWav, wavInfo } from '../src/lib/wav.ts';

fakeDom();
const store = new Map<string, string>();
const fakeStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
(globalThis as { localStorage?: unknown }).localStorage = fakeStorage;
(globalThis as { sessionStorage?: unknown }).sessionStorage = fakeStorage;
const { preSongFrames, takeResultOf } = await import('../src/lib/recoveredTake.ts');
const { VOCAL_ARM_BEFORE_S } = await import('../src/video/showRecorder.ts');

const meta = (over: Partial<TakeMeta> = {}): TakeMeta => ({
  schema: 'singersvoice.take.v1',
  id: 'take-r',
  status: 'stopped',
  heartbeatAt: 0,
  startedAtEpochMs: 1_700_000_000_000,
  stoppedAtEpochMs: null,
  sampleRate: 48000,
  dry: true,
  startCtxTime: 1,
  originCtxTime: 2,
  roundTripMs: 150,
  chainLatencyMs: 12,
  track: { trackId: 'trk-1', title: 'Song', artist: 'Me', durationMs: 30000 },
  playback: { tempo: 1, keyShift: 0, backingGain: 1 },
  fx: {} as TakeMeta['fx'],
  singer: { name: 'Me', slot: 1 },
  mode: 'offline',
  latency: { userAgent: 'test', sampleRate: 48000, baseLatencyMs: 2.67, outputLatencyMs: 10, inputLatencyMs: 2.67, roundTripMs: 150, roundTripHow: 'measured', measuredHow: 'count-in', chainLatencyMs: 12, quantumFrames: 128, chunkFrames: 4096, input: { label: 'Mic', echoCancellation: false, noiseSuppression: false, autoGainControl: false, channels: 1, sampleRate: 48000 } },
  frames: 48000 * 6,
  discontinuities: [{ atFrame: 1000, frames: 256, kind: 'xrun' }],
  capture: { overruns: 0, overrunFrames: 0, xruns: 1, xrunFrames: 256, stalls: 0, stallMs: 0 },
  ...over,
});

describe('a recovered take', () => {
  it('zeroes the lead before the first beat as the Studio does: origin + round trip − the arm lead, from the first frame', () => {
    expect(preSongFrames(meta())).toBe(Math.round((2 + 0.15 - VOCAL_ARM_BEFORE_S - 1) * 48000));
    expect(preSongFrames(meta({ startCtxTime: null }))).toBe(0);
    expect(preSongFrames(meta({ startCtxTime: 5 }))).toBe(0); // started after the beat: nothing to zero
  });

  it('becomes the take the Review gets: vocal 16-bit, dry 24-bit, the offsets, the record, the id to forget', async () => {
    const wet = new Float32Array(48000 * 6).fill(0.3);
    const dry = new Float32Array(48000 * 6).fill(-0.3);
    const take = takeResultOf(meta(), wet, dry);
    expect(take.vocalOffsetMs).toBe(-1000);
    expect(take.latencyCompMs).toBe(150);
    expect(take.durationMs).toBe(5000); // 6 s of frames, the first second before the song
    expect(take.storedTakeId).toBe('take-r');
    expect(take.video).toBeNull();
    expect(take.audio?.encoding).toEqual({ vocal: { bits: 16, sampleRate: 48000, channels: 1 }, dry: { bits: 24, sampleRate: 48000, channels: 1 } });
    expect(take.audio?.latency.roundTripHow).toBe('measured');
    expect(take.audio?.capture.discontinuities).toEqual([{ atFrame: 1000, frames: 256, kind: 'xrun' }]);
    expect(take.audio?.capture.xruns).toBe(1);
    const vocal = decodeWav(await take.vocal.arrayBuffer())!.channels[0]!;
    const pre = preSongFrames(meta());
    expect(vocal[pre - 1]).toBe(0);
    expect(vocal[pre]).toBeCloseTo(0.3, 3);
    expect(wavInfo(await take.dry!.arrayBuffer())).toEqual({ sampleRate: 48000, channels: 1, frames: 48000 * 6, bits: 24 });
    const dryBack = decodeWav(await take.dry!.arrayBuffer())!.channels[0]!;
    expect(dryBack[0]).toBeCloseTo(-0.3, 6); // the dry original is never zeroed: it is the whole capture
  });

  it('a take without a dry input has no dry file and says so in the record', () => {
    const take = takeResultOf(meta({ dry: false }), new Float32Array(1000), new Float32Array(1000));
    expect(take.dry).toBeNull();
    expect(take.audio?.encoding.dry).toBeNull();
  });
});
