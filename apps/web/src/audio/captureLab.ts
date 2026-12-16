/**
 * The capture lab's entry (tools/ci/capture-lab.mjs): the real recorder worklet, the take writer and its files, bundled
 * for a page that records synthetic tones in a real-time AudioContext and measures what was captured — frames against
 * the clock, both channels, the files on disk, a take recovered after its writer died. Nothing here ships in the app.
 */
import { PcmRecorder, type Take, type TakeStart } from './recorder.ts';
import { CHUNK_FRAMES, decodeJournal, type TakeMeta } from './takeJournal.ts';
import { TakeStore } from './takeStore.ts';
import { decodeWav, wavInfo } from '../lib/wav.ts';

declare global {
  interface Window {
    svCaptureLab: typeof lab;
  }
}

/** A take's meta for the lab (what Sing.tsx fills in from the engine and the song). */
function meta(id: string, ctx: AudioContext, originCtxTime: number): TakeStart['meta'] {
  return {
    schema: 'singersvoice.take.v1',
    id,
    startedAtEpochMs: Date.now(),
    sampleRate: ctx.sampleRate,
    originCtxTime,
    roundTripMs: 100,
    chainLatencyMs: 5,
    track: { trackId: 'lab-track', title: 'Lab Song', artist: 'Lab', durationMs: 60000 },
    playback: { tempo: 1, keyShift: 0, backingGain: 1 },
    fx: {} as TakeMeta['fx'],
    singer: { name: 'Lab', slot: 1 },
    mode: 'offline',
    latency: { userAgent: navigator.userAgent, sampleRate: ctx.sampleRate, baseLatencyMs: ctx.baseLatency * 1000, outputLatencyMs: null, inputLatencyMs: null, roundTripMs: 100, roundTripHow: 'reported', measuredHow: null, chainLatencyMs: 5, quantumFrames: 128, chunkFrames: CHUNK_FRAMES, input: null },
  };
}

/** Zero crossings per second over the last `seconds` of the signal: a tone's frequency, twice. */
function crossingsPerSecond(pcm: Float32Array, rate: number, seconds: number): number {
  const from = Math.max(1, pcm.length - Math.round(seconds * rate));
  let n = 0;
  for (let i = from; i < pcm.length; i++) if ((pcm[i - 1]! < 0 && pcm[i]! >= 0) || (pcm[i - 1]! >= 0 && pcm[i]! < 0)) n++;
  return n / ((pcm.length - from) / rate);
}

const rms = (pcm: Float32Array, from = 0, to = pcm.length): number => {
  let s = 0;
  for (let i = from; i < to; i++) s += pcm[i]! * pcm[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};

async function recorderWith(ctx: AudioContext, wetHz: number, dryHz: number): Promise<{ rec: PcmRecorder; stop: () => void }> {
  const rec = new PcmRecorder(ctx);
  const wet = ctx.createOscillator();
  wet.frequency.value = wetHz;
  const wg = ctx.createGain();
  wg.gain.value = 0.25;
  wet.connect(wg).connect(rec.node, 0, 0);
  const dry = ctx.createOscillator();
  dry.frequency.value = dryHz;
  const dg = ctx.createGain();
  dg.gain.value = 0.5;
  dry.connect(dg).connect(rec.node, 0, 1);
  const sink = ctx.createGain();
  sink.gain.value = 0;
  rec.node.connect(sink).connect(ctx.destination);
  wet.start();
  dry.start();
  return {
    rec,
    stop: () => {
      wet.stop();
      dry.stop();
      rec.dispose();
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function opfsTake(id: string): Promise<{ files: Record<string, number>; meta: TakeMeta | null; journal: number } | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const takes = await root.getDirectoryHandle('takes');
    const dir = await takes.getDirectoryHandle(id);
    const files: Record<string, number> = {};
    let m: TakeMeta | null = null;
    let journal = 0;
    for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (h.kind !== 'file') continue;
      const f = await (h as FileSystemFileHandle).getFile();
      files[name] = f.size;
      if (name === 'meta.json') m = JSON.parse(await f.text()) as TakeMeta;
      if (name === 'journal.bin') journal = decodeJournal(await f.arrayBuffer()).length;
    }
    return { files, meta: m, journal };
  } catch {
    return null;
  }
}

function describe(take: Take, ctx: AudioContext, endCtxTime: number) {
  const rate = ctx.sampleRate;
  return {
    frames: take.frames,
    pcmFrames: take.pcm.length,
    dryFrames: take.dry?.length ?? null,
    /** The frames the audio clock ran between the first captured frame and the worklet's stop, less the quanta the browser skipped (marked, not captured). */
    expectedFrames: Math.round((take.endCtxTime - take.startCtxTime) * rate) - take.capture.xrunFrames,
    /** …and against the page's own clock reading just before the stop was asked for (the stop lands a few quanta after it). */
    askedFrames: Math.round((endCtxTime - take.startCtxTime) * rate) - take.capture.xrunFrames,
    wetHz: crossingsPerSecond(take.pcm, rate, 1) / 2,
    dryHz: take.dry ? crossingsPerSecond(take.dry, rate, 1) / 2 : null,
    wetRms: rms(take.pcm, take.pcm.length - rate),
    dryRms: take.dry ? rms(take.dry, take.dry.length - rate) : null,
    persistent: take.persistent,
    discontinuities: take.discontinuities,
    capture: take.capture,
    storedId: take.stored?.id ?? null,
    storedStatus: take.stored?.status ?? null,
    storedFrames: take.stored?.frames ?? null,
  };
}

const lab = {
  /** A take written to disk as it is recorded: the frames, the channels, the files, then the files gone once forgotten. */
  async stored(seconds: number) {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('/worklets/recorder.js');
    await ctx.resume();
    await sleep(150); // past the context's first device callback (Chromium jumps the frame counter there; the app's context runs long before a take)
    const store = new TakeStore();
    const { rec, stop } = await recorderWith(ctx, 440, 880);
    const id = `take-lab-${Date.now()}`;
    const origin = ctx.currentTime + 0.5;
    await rec.start({ store, meta: meta(id, ctx, origin) });
    rec.annotate({ originCtxTime: origin });
    await sleep(seconds * 1000);
    const endCtxTime = ctx.currentTime;
    const take = await rec.stop();
    const onDisk = await opfsTake(id);
    const dryWav = take.dryWav ? wavInfo(await take.dryWav.arrayBuffer()) : null;
    const dryBack = take.dryWav ? decodeWav(await take.dryWav.arrayBuffer()) : null;
    const dryWavHz = dryBack ? crossingsPerSecond(dryBack.channels[0]!, 48000, 1) / 2 : null;
    await store.discard(id);
    const afterDiscard = await opfsTake(id);
    stop();
    store.dispose();
    await ctx.close();
    return { ...describe(take, ctx, endCtxTime), onDisk, dryWav, dryWavHz, afterDiscard, baseLatencyMs: ctx.baseLatency * 1000 };
  },

  /** A take whose writer dies mid-song (the page gone): a new writer lists it, and reads it back as far as it went. */
  async recovered(seconds: number) {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('/worklets/recorder.js');
    await ctx.resume();
    await sleep(150); // past the context's first device callback (Chromium jumps the frame counter there; the app's context runs long before a take)
    const store = new TakeStore();
    const { rec, stop } = await recorderWith(ctx, 330, 660);
    const id = `take-lab-rec-${Date.now()}`;
    await rec.start({ store, meta: meta(id, ctx, ctx.currentTime + 0.5) });
    await sleep(seconds * 1000);
    const diedAt = ctx.currentTime;
    store.dispose(); // the writer is gone, mid-take, without a stop
    await sleep(500);
    stop();
    const again = new TakeStore();
    const listed = await again.listUnfinished();
    const mine = listed.takes.find((m) => m.id === id) ?? null;
    const got = mine ? await again.recover(id) : null;
    const rate = ctx.sampleRate;
    const out = {
      listed: Boolean(mine),
      checked: listed.checked,
      listedStatus: mine?.status ?? null,
      frames: got?.wet.length ?? null,
      expectedFrames: Math.round((diedAt - rec.startedCtxTime) * rate) - (got?.meta.discontinuities ?? []).filter((d) => d.kind === 'xrun').reduce((n, d) => n + d.frames, 0),
      wetHz: got ? crossingsPerSecond(got.wet, rate, 1) / 2 : null,
      dryHz: got ? crossingsPerSecond(got.dry, rate, 1) / 2 : null,
      metaFrames: got?.meta.frames ?? null,
      metaStatus: got?.meta.status ?? null,
      discontinuities: got?.meta.discontinuities ?? null,
    };
    if (mine) await again.discard(id);
    const gone = (await again.listUnfinished()).takes.some((m) => m.id === id);
    again.dispose();
    await ctx.close();
    return { ...out, gone: !gone };
  },

  /** A take kept in memory (no writer): the sync check's and the count-in's path. */
  async inMemory(seconds: number) {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('/worklets/recorder.js');
    await ctx.resume();
    await sleep(150); // past the context's first device callback (Chromium jumps the frame counter there; the app's context runs long before a take)
    const { rec, stop } = await recorderWith(ctx, 220, 1760);
    await rec.start();
    await sleep(seconds * 1000);
    const endCtxTime = ctx.currentTime;
    const take = await rec.stop();
    stop();
    await ctx.close();
    return describe(take, ctx, endCtxTime);
  },

  /** A seek forward and one back, a pause, while a stored take runs: the file's timeline follows. */
  async edited() {
    const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    await ctx.audioWorklet.addModule('/worklets/recorder.js');
    await ctx.resume();
    await sleep(150); // past the context's first device callback (Chromium jumps the frame counter there; the app's context runs long before a take)
    const store = new TakeStore();
    const { rec, stop } = await recorderWith(ctx, 440, 880);
    const id = `take-lab-ed-${Date.now()}`;
    await rec.start({ store, meta: meta(id, ctx, ctx.currentTime) });
    await sleep(1000);
    rec.seek(ctx.currentTime + 0.05, 2000); // 2 s forward: a silent gap
    await sleep(1000);
    rec.pause(ctx.currentTime);
    await sleep(800);
    rec.resume(ctx.currentTime);
    await sleep(500);
    rec.seek(ctx.currentTime + 0.05, -1000); // 1 s back: the take cut back
    await sleep(1000);
    const take = await rec.stop();
    const rate = ctx.sampleRate;
    const second = (n: number) => rms(take.pcm, Math.round(n * rate), Math.round((n + 0.8) * rate));
    const out = {
      frames: take.frames,
      // Wall: 1 + 1 + 0.5 + 1 = 3.5 s captured, +2 s gap, −0.8 s paused is not on the file, −1 s cut: 1 + 2 + 1 + 0.5 − 1 + 1 = 4.5 s
      expectedFrames: Math.round((take.endCtxTime - take.startCtxTime - 0.8 + 2 - 1) * rate) - take.capture.xrunFrames,
      rmsAt: { sung0: second(0.1), gap1: second(1.2), gap2: second(2.2), sung3: second(3.2), end: second(3.6) },
      discontinuities: take.discontinuities,
    };
    await store.discard(id);
    stop();
    store.dispose();
    await ctx.close();
    return out;
  },
};
window.svCaptureLab = lab;
