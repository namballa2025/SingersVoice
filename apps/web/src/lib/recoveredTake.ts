/**
 * A recovered take as the Review gets one (lib/recovery.ts): pure — the vocal's lead zeroed as the Studio zeroes it,
 * the offsets and the record as the page would have written them, the dry original a 24-bit file.
 */
import type { PerformanceAudio } from '@singersvoice/protocol';
import { takeDurationMs, type TakeMeta } from '../audio/takeJournal.ts';
import { VOCAL_ARM_BEFORE_S } from '../video/showRecorder.ts';
import type { TakeResult } from './takes.ts';
import { encodeWav, encodeWav24 } from './wav.ts';

/** Pure: the vocal before the song's first beat is not the performance (Sing.tsx finish): the frames before it are zeroed. */
export function preSongFrames(meta: Pick<TakeMeta, 'startCtxTime' | 'originCtxTime' | 'roundTripMs' | 'sampleRate'>): number {
  if (meta.startCtxTime === null) return 0;
  return Math.max(0, Math.round((meta.originCtxTime + meta.roundTripMs / 1000 - VOCAL_ARM_BEFORE_S - meta.startCtxTime) * meta.sampleRate));
}

/** Pure: the take as the Review page gets one, from a recovered take's frames and record. */
export function takeResultOf(meta: TakeMeta, wet: Float32Array, dry: Float32Array): TakeResult {
  const pre = Math.min(wet.length, preSongFrames(meta));
  if (pre > 0) wet.fill(0, 0, pre);
  const vocalOffsetMs = meta.startCtxTime === null ? 0 : Math.round((meta.startCtxTime - meta.originCtxTime) * 1000);
  const audio: PerformanceAudio = {
    encoding: { vocal: { bits: 16, sampleRate: meta.sampleRate, channels: 1 }, dry: meta.dry ? { bits: 24, sampleRate: meta.sampleRate, channels: 1 } : null },
    latency: {
      roundTripMs: meta.latency.roundTripMs,
      roundTripHow: meta.latency.roundTripHow,
      measuredHow: meta.latency.measuredHow,
      baseLatencyMs: meta.latency.baseLatencyMs,
      outputLatencyMs: meta.latency.outputLatencyMs,
      inputLatencyMs: meta.latency.inputLatencyMs,
      chainLatencyMs: meta.latency.chainLatencyMs,
    },
    capture: {
      quantumFrames: meta.latency.quantumFrames,
      chunkFrames: meta.latency.chunkFrames,
      input: meta.latency.input,
      persistent: true,
      overruns: meta.capture?.overruns ?? 0,
      xruns: meta.capture?.xruns ?? 0,
      stalls: meta.capture?.stalls ?? 0,
      discontinuities: meta.discontinuities,
    },
  };
  return {
    vocal: encodeWav([wet], meta.sampleRate),
    video: null,
    cutout: null,
    dry: meta.dry ? encodeWav24([dry], meta.sampleRate) : null,
    audio,
    durationMs: Math.min(meta.track.durationMs || Infinity, takeDurationMs(meta)),
    vocalOffsetMs,
    videoOffsetMs: null,
    cutoutOffsetMs: null,
    latencyCompMs: Math.round(meta.roundTripMs),
    sampleRate: meta.sampleRate,
    startedAtEpochMs: meta.startedAtEpochMs,
    storedTakeId: meta.id,
  };
}

