/**
 * The take made again after it was sung (16 Dec 22:46 — the owner: "let the user tweak the vocal via the audio settings
 * VoxForge options after song done… they should apply and give a chance to save along", and "give an option to bump
 * up [the Vocal] and save it from the preview window").
 *
 * Three steps, each on its own:
 *   - `renderVocal`: the voice from the dry original (the microphone before the chain, 24-bit — recorder.ts) through
 *     the stage's own chain (voxforge.ts: the leveller's trim as it stood, the howl and the gate, the effects, the
 *     rider, the safety) on an OfflineAudioContext — as fast as the device renders, the rider stepped every 50 ms of
 *     the render's own time (`tickRider`). The count-in is silence in it, as in the vocal saved with the take.
 *   - `renderShowMix`: the show's soundtrack — the track and the voice through the same MixBus the stage records with
 *     (mixBus.ts: the normalisation, the pocket, the Grand Studio, the riders, the duck, the guard), at the Track /
 *     Vocal balance given, on the show video's own timeline (frame 0 of the video ↔ `videoOffsetMs` on the track).
 *   - `rerecordShow`: the show video with that soundtrack in place of its own — the video played through a canvas and
 *     recorded again with the new sound, in real time (a 4-minute song takes 4 minutes; the page must stay in view). A
 *     second encoding of the picture, at the show's own bitrate; the fast way (the sound swapped inside the file) is
 *     for later.
 *
 * Nothing here touches what the singer hears; the review's Play mix plays the re-made voice at once (takePlayback.ts),
 * and Save re-makes the video only when something changed since it was recorded (Sing.tsx).
 */
import type { VoxForgeParams } from '@singersvoice/protocol';
import { encodeWav } from '../lib/wav.ts';
import { pickShowMime } from '../video/showRecorder.ts';
import { showBitrate } from '../video/enhance.ts';
import { WORKLET_MODULES } from './engine.ts';
import { bufferLoudnessAsync, cachedLoudness, MIX_TARGETS, normalizationDb, rememberLoudness } from './loudness.ts';
import { MixBus } from './mixBus.ts';
import { createVoxForgeChain } from './voxforge.ts';

export const REMIX_RATE = 48000;
/**
 * The rider's step in the render's own time. The live chain's timer runs every 50 ms; here every suspend of the
 * rendering costs a round trip to the main thread (hundreds for a song), so the step is longer and the rider's own
 * step and smoothing are scaled to it (`tickRider(dtMs)`).
 */
const RIDER_STEP_S = 0.25;
/** What the chain lets ring after the last sample (reverb, delay): rendered and kept. */
const TAIL_S = 2;

export type Progress = (fraction: number, label: string) => void;

/** Whether the last render had the worklets (support, the e2e: without them the chain and the bus fall back to native stages). */
export const remixState = { worklets: null as boolean | null, lastRenderMs: 0 };

async function addWorklets(ctx: BaseAudioContext): Promise<boolean> {
  const base = import.meta.env.BASE_URL;
  try {
    await Promise.all(WORKLET_MODULES.map((m) => ctx.audioWorklet.addModule(`${base}worklets/${m}`)));
    remixState.worklets = true;
    return true;
  } catch (e) {
    console.warn('remix worklets', e);
    remixState.worklets = false;
    return false;
  }
}

/** A blob decoded to an AudioBuffer at REMIX_RATE (decodeAudioData resamples to its context's rate). */
export async function decodeAt(blob: Blob, rate = REMIX_RATE): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(1, 1, rate);
  return ctx.decodeAudioData(await blob.arrayBuffer());
}

/**
 * The rendering stepped: `ctx.suspend(t)` every `stepS` of the render's own time, `onStep` at each, then on. Scheduled
 * from inside each stop (a suspend asked while suspended is allowed) so the whole never waits on a timer.
 */
function stepRendering(ctx: OfflineAudioContext, durationS: number, stepS: number, onStep: (t: number) => void): void {
  const next = (t: number): void => {
    if (t >= durationS) return;
    void ctx
      .suspend(t)
      .then(() => {
        onStep(t);
        next(t + stepS);
        void ctx.resume();
      })
      .catch(() => undefined);
  };
  next(stepS);
}

export interface RenderVocalOptions {
  /** The Sound settings to render with (the chain's parameters). */
  params: VoxForgeParams;
  /** The leveller's trim as it stood for the take (dB): the dry original is the microphone before it. */
  trimDb: number;
  /** A narrowband (phone-call) microphone: the chain fitted to it as on the stage. */
  narrowband?: boolean;
  /** Silence this much of the start (s): the count-in, as in the vocal saved with the take. */
  silentUntilS?: number;
  onProgress?: Progress;
}

/** The voice from the dry original through the chain, offline: a 16-bit mono WAV at REMIX_RATE, like the take's own vocal. */
export async function renderVocal(dry: Blob, o: RenderVocalOptions): Promise<Blob> {
  o.onProgress?.(0.02, 'Reading the dry recording');
  const src = await decodeAt(dry);
  const frames = src.length + Math.round(TAIL_S * REMIX_RATE);
  const ctx = new OfflineAudioContext(1, frames, REMIX_RATE);
  const worklets = await addWorklets(ctx);
  const chain = createVoxForgeChain(ctx, worklets, { manualRider: true });
  chain.apply(o.params);
  chain.setNarrowband(o.narrowband ?? false);
  const trim = ctx.createGain();
  trim.gain.value = Math.pow(10, o.trimDb / 20);
  const node = ctx.createBufferSource();
  node.buffer = src;
  node.connect(trim).connect(chain.input);
  chain.output.connect(ctx.destination);
  node.start(0);
  const durationS = frames / REMIX_RATE;
  let lastSaid = 0;
  stepRendering(ctx, durationS, RIDER_STEP_S, (t) => {
    chain.tickRider(RIDER_STEP_S * 1000);
    if (t - lastSaid >= 1) {
      lastSaid = t;
      o.onProgress?.(0.05 + 0.9 * (t / durationS), `Re-making the voice ${Math.round(t / durationS * 100)} %`);
    }
  });
  const out = await ctx.startRendering();
  chain.dispose();
  // The dry's own length, like the vocal saved with the take (the chain's tail past it is dropped: a join lays the two on one clock).
  const pcm = out.getChannelData(0).slice(0, src.length);
  const silent = Math.min(pcm.length, Math.max(0, Math.round((o.silentUntilS ?? 0) * REMIX_RATE)));
  if (silent > 0) pcm.fill(0, 0, silent);
  o.onProgress?.(0.98, 'Writing the voice');
  return encodeWav([pcm], REMIX_RATE);
}

export interface RenderShowMixOptions {
  /** The backing track (null: the voice alone), and its id for the loudness cache. */
  backing: AudioBuffer | null;
  trackId?: string;
  vocal: AudioBuffer | null;
  /** The show's length (s): the soundtrack is this long. */
  durationS: number;
  /** Where the track's position 0 falls on the show's timeline (s; negative: the track started before the video's frame 0). */
  trackAtS: number;
  /** Where the vocal's sample 0 falls on the show's timeline (s). */
  vocalAtS: number;
  trackDb: number;
  vocalDb: number;
  onProgress?: Progress;
}

/** The show's soundtrack: the track and the voice through the mix bus, offline, on the show's timeline. Stereo at REMIX_RATE. */
export async function renderShowMix(o: RenderShowMixOptions): Promise<AudioBuffer> {
  const frames = Math.max(1, Math.round(o.durationS * REMIX_RATE));
  const ctx = new OfflineAudioContext(2, frames, REMIX_RATE);
  const worklets = await addWorklets(ctx);
  const bus = new MixBus(ctx, worklets);
  bus.setBalance(o.trackDb, o.vocalDb);
  bus.output.connect(ctx.destination);
  if (o.backing) {
    let loud = o.trackId ? cachedLoudness(o.trackId) : null;
    if (!loud) {
      o.onProgress?.(0.05, 'Measuring the track');
      loud = await bufferLoudnessAsync(o.backing);
      if (o.trackId) rememberLoudness(o.trackId, loud);
    }
    bus.setBackingNormalization(normalizationDb(loud.lufs, MIX_TARGETS.trackLufs));
    const b = ctx.createBufferSource();
    b.buffer = o.backing;
    b.connect(bus.backingIn);
    if (o.trackAtS >= 0) b.start(o.trackAtS);
    else b.start(0, -o.trackAtS);
  }
  if (o.vocal) {
    const v = ctx.createBufferSource();
    v.buffer = o.vocal;
    bus.addVocal('take', v);
    if (o.vocalAtS >= 0) v.start(o.vocalAtS);
    else v.start(0, -o.vocalAtS);
  }
  let lastSaid = 0;
  stepRendering(ctx, o.durationS, 1, (t) => {
    if (t - lastSaid >= 2) {
      lastSaid = t;
      o.onProgress?.(0.1 + 0.85 * (t / o.durationS), `Mixing ${Math.round((t / o.durationS) * 100)} %`);
    }
  });
  const out = await ctx.startRendering();
  bus.dispose();
  return out;
}

export interface RerecordOptions {
  /** The new soundtrack, at any rate (played on the recording context's clock). */
  mix: AudioBuffer;
  onProgress?: Progress;
  /** The MediaRecorder container ('' or missing: this browser's best for a show). */
  mimeType?: string;
  /** How the picture kept to the sound, for the log (filled in before the promise resolves). */
  report?: (r: RerecordReport) => void;
}

/** The picture against the sound through a re-recording, in ms: + the picture ahead. */
export interface RerecordReport {
  /** The presented frames' time less the sound's, over the whole: the mean, the worst, and the frames measured. */
  frameMeanMs: number;
  frameWorstMs: number;
  frames: number;
  /** Seeks the picture needed to stay with the sound (none on a machine that keeps up). */
  seeks: number;
  /** The sound started from this far into the picture (the first presented frame's time). */
  fromMs: number;
}

/**
 * The show video recorded again with a new soundtrack, in real time: the video (muted) drawn on a canvas frame by frame
 * as it plays, the soundtrack from a buffer on an AudioContext started with it, both into one MediaRecorder. Resolves
 * to the new file (the same picture, the show's own bitrate), or rejects when the browser cannot record a show at all.
 */
export async function rerecordShow(video: Blob, o: RerecordOptions): Promise<Blob> {
  const mime = o.mimeType || pickShowMime();
  if (!mime || typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record a show');
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.preload = 'auto';
  const url = URL.createObjectURL(video);
  el.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      el.onloadedmetadata = () => resolve();
      el.onerror = () => reject(new Error('The video could not be read'));
    });
    // A MediaRecorder file has no duration until it has been played once (Infinity): the soundtrack's length is the measure.
    const durationS = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : o.mix.duration;
    const w = el.videoWidth || 1280;
    const h = el.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const c2d = canvas.getContext('2d', { alpha: false })!;
    c2d.fillStyle = '#000';
    c2d.fillRect(0, 0, w, h);
    const fps = 30;
    const stream = canvas.captureStream(fps);
    const ctx = new AudioContext({ sampleRate: REMIX_RATE });
    await ctx.resume();
    const dest = ctx.createMediaStreamDestination();
    const src = ctx.createBufferSource();
    src.buffer = o.mix;
    src.connect(dest);
    for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    const mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: showBitrate(w, h), audioBitsPerSecond: 192_000 });
    const chunks: Blob[] = [];
    mr.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    const stopped = new Promise<void>((resolve) => {
      mr.onstop = () => resolve();
    });
    // Every frame the video presents is drawn (requestVideoFrameCallback where the browser has it); a timer draws too, so a
    // page briefly out of view keeps the picture moving (the recorder takes what the canvas shows).
    let drawing = true;
    const draw = () => {
      if (!drawing) return;
      try {
        c2d.drawImage(el, 0, 0, w, h);
      } catch {
        /* a frame not ready */
      }
    };
    type FrameCb = (now: number, meta?: { mediaTime?: number }) => void;
    const rvfc = (el as HTMLVideoElement & { requestVideoFrameCallback?: (cb: FrameCb) => number }).requestVideoFrameCallback?.bind(el);
    // The sound is the clock (the audio context renders in real time whatever the page is doing); the picture is held to
    // it — each presented frame's own time (rVFC's mediaTime: what is on the screen, not the media clock, which runs ahead
    // of the frames when the decoder falls behind) against the sound's position; the picture's rate nudged within ±4 %
    // on the difference, a seek when it is 200 ms out. Reported for the log.
    let t0 = -1;
    let from = 0;
    const songNow = () => (t0 < 0 ? 0 : from + (ctx.currentTime - t0));
    const rep: RerecordReport = { frameMeanMs: 0, frameWorstMs: 0, frames: 0, seeks: 0, fromMs: 0 };
    let errSum = 0;
    const onFrame: FrameCb = (_now, meta) => {
      draw();
      if (t0 >= 0 && typeof meta?.mediaTime === 'number') {
        const err = meta.mediaTime - songNow();
        errSum += err;
        rep.frames++;
        if (Math.abs(err) > Math.abs(rep.frameWorstMs / 1000)) rep.frameWorstMs = Math.round(err * 1000);
        rep.frameMeanMs = Math.round((errSum / rep.frames) * 1000);
      }
      if (drawing && rvfc) rvfc(onFrame);
    };
    if (rvfc) rvfc(onFrame);
    const pll = setInterval(() => {
      if (t0 < 0 || !drawing || el.paused || el.ended) return;
      const err = el.currentTime - songNow();
      if (Math.abs(err) > 0.2) {
        rep.seeks++;
        el.playbackRate = 1;
        try {
          el.currentTime = Math.min(durationS, Math.max(0, songNow()));
        } catch {
          /* not seekable */
        }
        return;
      }
      el.playbackRate = Math.min(1.04, Math.max(0.96, 1 - err * 0.5)); // 20 ms out → 1 %; 80 ms and more → the 4 % limit
    }, 250);
    const timer = setInterval(() => {
      draw();
      o.onProgress?.(Math.min(0.99, el.currentTime / durationS), `Re-mixing the video ${fmtS(el.currentTime)} of ${fmtS(durationS)} — keep this page in view`);
    }, 1000 / fps);
    const ended = new Promise<void>((resolve) => {
      el.onended = () => resolve();
      // A file whose end never fires (a broken duration): the soundtrack's end is the end.
      src.onended = () => setTimeout(resolve, 300);
    });
    mr.start(1000);
    // The picture first: once its first frame is presented, the sound starts at once, from the picture's own time (a
    // play() takes tens of milliseconds to show its first frame; started together, the sound ran that much ahead).
    await el.play();
    const firstFrameTime = await new Promise<number | null>((resolve) => {
      if (rvfc) rvfc((_now, meta) => resolve(typeof meta?.mediaTime === 'number' ? meta.mediaTime : null));
      else setTimeout(() => resolve(null), 80);
      setTimeout(() => resolve(null), 1500);
    });
    from = Math.max(0, firstFrameTime ?? el.currentTime);
    rep.fromMs = Math.round(from * 1000);
    t0 = ctx.currentTime;
    src.start(t0, Math.min(from, Math.max(0, o.mix.duration - 0.01)));
    await ended;
    drawing = false;
    clearInterval(timer);
    clearInterval(pll);
    draw();
    o.report?.(rep);
    mr.stop();
    await stopped;
    try {
      src.stop();
    } catch {
      /* already stopped */
    }
    await ctx.close();
    const out = new Blob(chunks, { type: mr.mimeType || mime });
    if (!out.size) throw new Error('Nothing was recorded');
    return out;
  } finally {
    el.pause();
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  }
}

const fmtS = (s: number): string => {
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${r < 10 ? '0' : ''}${r}`;
};

export { showTimeline } from './remixTimeline.ts';
