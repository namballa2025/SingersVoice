/** Build and save performance manifests for solo (Studio) and live (Meets) takes. */
import { newId, tempExpiry, type FileEntry, type PerformanceAudio, type PerformanceJoin, type PerformanceKind, type PerformanceManifest, type PerformanceSinger, type TrackPackageV2 } from '@singersvoice/protocol';
import { sha256Blob } from './hash.ts';
import { appBuild, platformName } from './platform.ts';
import type { PerformanceSummary, Progress } from './storage/types.ts';
import { audioSettings } from '../state/settings.ts';
import { withProvider } from '../state/session.ts';

export interface TakeResult {
  vocal: Blob;
  /** The show: the stage picture with everyone on it and the whole mix (see video/showRecorder.ts). */
  video: Blob | null;
  /** This singer's own cut-out beside the show, alpha-packed (join.ts: another singer's stage draws them from it). */
  cutout?: Blob | null;
  durationMs: number;
  vocalOffsetMs: number;
  videoOffsetMs: number | null;
  /** The cut-out's frame 0 on the take's timeline (like `videoOffsetMs`). */
  cutoutOffsetMs?: number | null;
  /** The dry original, 24-bit (15 Dec): the microphone before the chain, on the vocal's own timeline; null when none was captured. */
  dry?: Blob | null;
  /** The capture record (15 Dec): encodings, latency figures, faults. */
  audio?: PerformanceAudio;
  /** The take's copy on this device, written as it was sung (audio/takeStore.ts): removed once the take is saved. */
  storedTakeId?: string | null;
  latencyCompMs: number;
  sampleRate: number;
  startedAtEpochMs: number;
  /**
   * What the take was recorded with (16 Dec 22:46), for making it again on the review (audio/remix.ts): the leveller's
   * trim (dB) the dry original wants before the chain, the microphone's band, how much of the vocal's start is the
   * count-in (silence in the saved vocal), the Track / Vocal balance the show's own soundtrack was mixed at.
   */
  recorded?: { trimDb: number; narrowband: boolean; silentUntilMs: number; trackDb: number; vocalDb: number; /** The show's own lag and the hold on the track in its mix (ms): where the track sat on the video's timeline. */ lagMs: number; trackHoldMs: number };
  /** The voice was re-made from the dry original on the review (the saved vocal is that one; the show video is re-mixed on Save). */
  remade?: boolean;
}

export async function buildManifest(
  take: TakeResult,
  track: Pick<TrackPackageV2, 'trackId' | 'title' | 'artist'>,
  opts: {
    state: 'temp' | 'kept';
    mode: 'offline' | 'live';
    slot: number;
    meetId: string | null;
    performanceId?: string;
    nudgeMs?: number;
    kind?: PerformanceKind;
    meetTitle?: string;
    singers?: PerformanceSinger[];
    hostName?: string;
    /** A take sung over another performance (join.ts). */
    join?: PerformanceJoin;
    /** The settings the take was sung with, when not the ones in force now (a take recovered after a closed page). */
    settings?: { playback: PerformanceManifest['playback']; fx: PerformanceManifest['fx'] };
  },
): Promise<PerformanceManifest> {
  const files: FileEntry[] = [{ name: 'vocal.wav', mimeType: 'audio/wav', size: take.vocal.size, sha256: await sha256Blob(take.vocal) }];
  if (take.video && take.video.size) {
    const ext = take.video.type.includes('mp4') ? 'mp4' : 'webm';
    files.push({ name: `video.${ext}`, mimeType: take.video.type, size: take.video.size, sha256: await sha256Blob(take.video) });
  }
  if (take.cutout && take.cutout.size) {
    const ext = take.cutout.type.includes('mp4') ? 'mp4' : 'webm';
    files.push({ name: `cutout.${ext}`, mimeType: take.cutout.type, size: take.cutout.size, sha256: await sha256Blob(take.cutout) });
  }
  if (take.dry && take.dry.size) files.push({ name: 'dry.wav', mimeType: 'audio/wav', size: take.dry.size, sha256: await sha256Blob(take.dry) });
  const createdAt = new Date(take.startedAtEpochMs || Date.now()).toISOString();
  const current = audioSettings.peek();
  const a = opts.settings ? { tempo: opts.settings.playback.tempo, keyShift: opts.settings.playback.keyShift, backingGain: opts.settings.playback.backingGain, params: opts.settings.fx } : current;
  return {
    schema: 'singersvoice.performance.v2',
    performanceId: opts.performanceId ?? newId('perf-'),
    mode: opts.mode,
    state: opts.state,
    kind: opts.kind ?? (take.video ? 'show' : 'take'),
    ...(opts.meetTitle ? { meetTitle: opts.meetTitle } : {}),
    ...(opts.singers ? { singers: opts.singers } : {}),
    ...(opts.hostName ? { hostName: opts.hostName } : {}),
    ...(opts.join ? { join: opts.join } : {}),
    createdAt,
    expiresAt: opts.state === 'temp' ? tempExpiry(new Date(createdAt)) : null,
    trackId: track.trackId,
    trackTitle: track.title,
    trackArtist: track.artist,
    singerSlot: opts.slot,
    meetId: opts.meetId,
    durationMs: take.durationMs,
    timeline: {
      startedAtEpochMs: take.startedAtEpochMs,
      vocalOffsetMs: take.vocalOffsetMs - take.latencyCompMs + (opts.nudgeMs ?? 0),
      videoOffsetMs: take.videoOffsetMs,
      ...(take.cutout && take.cutout.size ? { cutoutOffsetMs: take.cutoutOffsetMs ?? null } : {}),
      latencyCompMs: take.latencyCompMs,
      sampleRate: take.sampleRate,
    },
    playback: { tempo: a.tempo, keyShift: a.keyShift, backingGain: a.backingGain },
    fx: a.params,
    device: { userAgent: navigator.userAgent, platform: platformName, headphones: null, build: appBuild },
    ...(take.audio ? { audio: take.audio } : {}),
    files,
    notes: '',
  };
}

export async function saveTake(manifest: PerformanceManifest, take: TakeResult, onProgress?: Progress): Promise<PerformanceSummary> {
  return withProvider((p) => p.savePerformance(manifest, { vocal: take.vocal, video: take.video && take.video.size ? take.video : null, cutout: take.cutout && take.cutout.size ? take.cutout : null, dry: take.dry && take.dry.size ? take.dry : null }, onProgress));
}
