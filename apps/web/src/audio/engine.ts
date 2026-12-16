/**
 * AudioEngine: one AudioContext per session, worklets, mic input → VoxForge chain → recorder →
 * (optional) monitor, and the backing-track player. Created on a user gesture (iOS requirement).
 */
import { signal } from '@preact/signals';
import { judgeSelf, SELF_EMPTY, type SelfState } from './loopVerdict.ts';
import { CLICKS_HEARD, COUNT_ALONG, clicksBack, countAlong, type CountAlongResult } from './sync.ts';
import type { VoxForgeParams } from '@singersvoice/protocol';
import { hasAudioWorklet, isIOS, isSafari, wiredMicByName } from '../lib/platform.ts';
import { loopEvidenceNeeded, reportSpeakersHeard } from '../lib/listening.ts';
import { DUCK, leveler, MONITOR_RIDER } from './mixBus.ts';
import { LIMITER_RATIO, makeCompressor, type Compressor } from './dynamics.ts';
import { MIX_TARGETS } from './loudness.ts';
import { BackingPlayer } from './player.ts';
import { PcmRecorder } from './recorder.ts';
import { CHUNK_FRAMES, type LatencyReport } from './takeJournal.ts';
import { createVoxForgeChain, type VoxForgeChain } from './voxforge.ts';

export interface PitchReading {
  hz: number;
  midi: number;
  cents: number;
  clarity: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(midi: number): string {
  const m = Math.round(midi);
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

/** Every AudioWorklet module the engine's context runs (the mix buses load the same files on theirs). */
export const WORKLET_MODULES = ['pitch-shifter.js', 'recorder.js', 'mix-tap.js', 'mix-out.js', 'dynamics.js', 'shaper.js', 'leveler.js', 'gate.js', 'howl.js', 'ducker.js', 'loop-watch.js'] as const;

/** Every stream in the app runs at 48 kHz (Opus, AAC, the mix): the context asks for it, so nothing is resampled block by block on the way. */
export const ENGINE_RATE = 48000;

/** The leveller: a raw peak under this is room noise, not singing — never lifted; a gained peak under QUIET is lifted, over HOT pulled down. */
const LEVEL_SINGING = 0.008; // −42 dBFS raw counts as singing (the 'desk' reach; 16 Dec late: was −34 — the owner's soft lines at a distance never counted and stayed under the gate's floor; the gate's own word that a voice is there keeps hiss out, and on speakers the monitor is off, so a lifted leak cannot loop)
const LEVEL_SINGING_PHONE = 0.004; // −48 dBFS (16 Dec, the 'phone' reach: an iPhone's wired headset without echo cancellation gives a voice this quiet; the gate's own word that a voice is there keeps hiss out)
const LEVEL_QUIET = 0.125; // −18 dBFS
const LEVEL_HOT = 0.5; // −6 dBFS
const LEVEL_MAX_DB = 12;
const LEVEL_MAX_DB_PHONE = 24; // 16 Dec: a phone's headset microphone can need twice the desk's
const LEVEL_MIN_DB = -6;
const LEVEL_FAR_DB = 12; // under the quiet line by this and more, the trim climbs on every reading instead of every third
const TRIM_KEY = 'sv.audio.trim';
/**
 * WebKit (Safari, every browser on iOS) hands the microphone to Web Audio through a ring that never catches up
 * (`inputBacklogMs`). 16 Dec 15:48: the first cure — the context suspended 1.3 s so the ring would overflow and start
 * again at the newest audio — made it WORSE on the owner's iPhone (their voice a full second late in their ears, half
 * a second before): the ring is a second long and a pause fills it; on resume Safari reads it from the oldest sample.
 * The cure now is a fresh source node (`resyncInput`): a new node on the same track is a new ring, empty.
 */
const WEBKIT_INPUT_RING = isIOS || isSafari;
/** The microphone is anchored anew when it runs this far behind (ms), by a pause this long (s): longer than WebKit's one-second ring. */
export const INPUT_RESYNC_MS = 40;
/** WebKit's microphone-to-graph delay when the track gives no figure (ms): 20 ms pushes, three held before the first read (`inputLatencyMs`). */
export const WEBKIT_INPUT_MS = 80;
/** The voice watch: the processed voice under this RMS (−80 dBFS) while the raw microphone peaks over LEVEL_SINGING is silence… */
const VOICE_SILENT_RMS = 1e-4;
/** …and this many readings in a row (100 ms each) of it, the processed voice is given up for the raw microphone. */
const VOICE_SILENT_READINGS = 30;

/** Where the measured device round trip lives on this device. */
const LATENCY_KEY = 'sv.audio.rtt';
/** The bandwidth judgement (10 Dec): under this ratio the microphone is a phone line, over this a real microphone; after this many audible hops at least (about a second). */
export const NARROWBAND_RATIO = 0.015;
export const FULLBAND_RATIO = 0.035;
/** A microphone whose own noise stands over this (dBFS, 15 Dec) is a noisy one: the stage says so and what to do about it. */
export const NOISY_MIC_DB = -45;
const BAND_MIN_HOPS = 200;
/** The count-in's recording is read this long before the kickstart: the last click's answer has had its window, the music has not entered the mix. */
export const COUNT_IN_READ_BEFORE_S = 0.3;
/** The count-in's lead (s): the clicks and the read, before the music (the Studio's and the meets' count-in run this long). */
export const COUNT_IN_LEAD_S = COUNT_ALONG.clicks * COUNT_ALONG.spacingS;
/** The count-in click's level (dBFS peak): 16 Dec −18 — at −12 it stood 3 dB over the voice in the ears and came out of a room's speakers as a bang (the owner's recording of that night). */
export const CLICK_DB = -18;
/** A click for the count-in: a short tick in the ears (1 kHz, 2 ms up, a 12 ms fall; CLICK_DB), soft enough never to startle, sharp enough to count to. */
export function clickBuffer(ctx: BaseAudioContext): AudioBuffer {
  const len = Math.round(0.03 * ctx.sampleRate);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const a = Math.pow(10, CLICK_DB / 20);
  for (let i = 0; i < len; i++) {
    const t = i / ctx.sampleRate;
    const env = Math.min(1, t / 0.002) * Math.exp(-t / 0.012);
    d[i] = a * env * Math.sin(2 * Math.PI * 1000 * t);
  }
  return buf;
}
/**
 * The loop watch (16 Dec, worklets/loop-watch.js): the track found in the microphone at LOOP_CORR and more, at one lag
 * (±LOOP_LAG_AGREE_MS) report after report (one a second), says the speakers are heard — after LOOP_HITS reports when
 * the top of the band confirms them (its own correlation at that lag ≥ LOOP_HF_CORR: brightness back out of the
 * speakers, which a singer in tune with the melody never gives), after LOOP_HITS_UNCONFIRMED when it cannot (a dark
 * track, or a singer phase-locked to the melody that long). Chance reads under 0.1 in the whole band and under 0.06 in
 * the top; a room's leak 0.2–1 and 0.13–1.
 */
export const LOOP_CORR = 0.2;
export const LOOP_HF_CORR = 0.12;
export const LOOP_LAG_AGREE_MS = 10;
export const LOOP_HITS = 3;
export const LOOP_HITS_UNCONFIRMED = 8;
/**
 * A quiet microphone (16 Dec 13:33): the trim at the reach's top for this many readings (10 a second) while the gate hears a
 * voice — the singing is lifted by all the leveller has, and the microphone's own hiss with it (the owner's QuadCast: the
 * voice at −30 dBFS raw, the room at −60; the trim at +12 for the whole take). Said on the stage (`inputQuiet`): closer, or
 * the microphone's own gain up, is what helps; the app has no more to give.
 */
const MIC_QUIET_READINGS = 80;
/** A microphone gone silent: the raw peak under this (−80 dBFS) for this many readings (10 a second) after it had sound in it (`inputSilent`). */
export const MIC_SILENT_PEAK = 0.0001;
export const MIC_SILENT_READINGS = 30;
/** The ears' own ceiling (dBFS): the track the singer hears plus their own voice, under a limiter before the speakers (16 Dec). */
export const EARS_CEILING_DB = -1;
/** …with this much lookahead (s): a millisecond more on the way to the ears. */
export const EARS_LIMITER_LOOKAHEAD_S = 0.001;
export interface MeasuredLatency {
  ms: number;
  /** The microphone it was measured with (its label), '' when unknown. */
  input: string;
  /** How: the sync check's clicks through the speakers, a take's phrasing laid against the track, the count-in answered (10 Dec), or the singer's own nudge kept with a saved take (15 Dec). */
  how: 'sync-check' | 'take' | 'count-in' | 'review';
  at: string;
}
export function readMeasuredLatency(): MeasuredLatency | null {
  try {
    const raw = localStorage.getItem(LATENCY_KEY);
    if (!raw) return null;
    const m = JSON.parse(raw) as Partial<MeasuredLatency>;
    if (typeof m.ms !== 'number' || !Number.isFinite(m.ms) || m.ms < 0 || m.ms > 1500) return null;
    return { ms: m.ms, input: typeof m.input === 'string' ? m.input : '', how: m.how === 'take' || m.how === 'count-in' || m.how === 'review' ? m.how : 'sync-check', at: typeof m.at === 'string' ? m.at : '' };
  } catch {
    return null;
  }
}
export function writeMeasuredLatency(m: MeasuredLatency | null): void {
  try {
    if (m) localStorage.setItem(LATENCY_KEY, JSON.stringify(m));
    else localStorage.removeItem(LATENCY_KEY);
  } catch {
    /* no storage: the browser's figures it is */
  }
}

/**
 * The leveller's trim as it stood for a microphone (16 Dec): remembered on the device by the microphone's name, so
 * that the next take on a quiet microphone (an iPhone's headset) starts at the right level instead of climbing to it
 * over its first lines. A device calibration like the round trip — never a setting of the singer's.
 */
export interface RememberedTrim {
  db: number;
  input: string;
  at: string;
}
export function readRememberedTrim(input: string, maxDb: number): number | null {
  try {
    const raw = localStorage.getItem(TRIM_KEY);
    if (!raw) return null;
    const m = JSON.parse(raw) as Partial<RememberedTrim>;
    if (typeof m.db !== 'number' || !Number.isFinite(m.db) || m.input !== input) return null;
    return Math.max(LEVEL_MIN_DB, Math.min(maxDb, Math.round(m.db)));
  } catch {
    return null;
  }
}
export function writeRememberedTrim(m: RememberedTrim | null): void {
  try {
    if (m) localStorage.setItem(TRIM_KEY, JSON.stringify(m));
    else localStorage.removeItem(TRIM_KEY);
  } catch {
    /* no storage */
  }
}

/**
 * The microphone's constraints, the same wherever it is captured (here, or with the camera on iOS — capture.ts): no
 * browser processing but the echo cancellation asked for, and the shortest capture buffer the device can do
 * (`latency`: an ideal, never a refusal — a browser that can run its capture in 128-frame blocks instead of 10 ms
 * ones does, and the singer hears themselves that much sooner; PERFORMER MODE).
 */
export function micConstraints(deviceId: string | undefined, echoCancellation: boolean): MediaTrackConstraints {
  // `latency` is in the Media Capture spec and honoured by Chrome and Safari; TypeScript's DOM types leave it out.
  return { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation, noiseSuppression: false, autoGainControl: false, channelCount: 1, latency: { ideal: MIC_LATENCY_IDEAL_S } } as MediaTrackConstraints;
}
/** The capture buffer asked for (s): 128 frames at 48 kHz. */
export const MIC_LATENCY_IDEAL_S = 128 / ENGINE_RATE;

const hasLiveAudio = (s: MediaStream): boolean => s.getAudioTracks().some((t) => t.readyState === 'live');

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  /**
   * The ears bus as it leaves for the device (17:26 — the session log): everything the singer should be hearing — the
   * track, their voice, the count-in — read as a level, so a log can tell "nothing reached the ears" from "the ears
   * carried it and the device played it elsewhere" (the owner's take of 17:13: the USB recorder had the track, the
   * headphones nothing; the mix had it, the monitor read −120 because the gate was shut).
   */
  private earsMeter: AnalyserNode | null = null;
  private earsMeterBuf: Float32Array<ArrayBuffer> | null = null;
  /** The ears bus's level over the last 43 ms (dBFS RMS; −100 when silent, null before the bus exists). */
  earsOutDb(): number | null {
    if (!this.earsMeter) return null;
    if (!this.earsMeterBuf) this.earsMeterBuf = new Float32Array(this.earsMeter.fftSize);
    this.earsMeter.getFloatTimeDomainData(this.earsMeterBuf);
    let sum = 0;
    for (let i = 0; i < this.earsMeterBuf.length; i++) sum += this.earsMeterBuf[i]! * this.earsMeterBuf[i]!;
    return Math.max(-100, 20 * Math.log10(Math.sqrt(sum / this.earsMeterBuf.length) + 1e-9));
  }
  readonly workletAvailable: boolean;
  chain: VoxForgeChain | null = null;
  recorder: PcmRecorder | null = null;
  player: BackingPlayer | null = null;
  /**
   * The voice as it leaves the engine — after the FX chain (and the take recorder, which passes it
   * through): the one node the mesh, the stage mix and the monitor take it from. Watched: a voice that
   * stays silent while the microphone is sung into (a browser's audio worklet gone wrong — a singer
   * once reached nobody's mix for a whole meet) is replaced by the raw microphone, and `voiceFallback`
   * says so.
   */
  readonly voice: GainNode;
  readonly voiceFallback = signal<string | null>(null);
  private voiceMeter: AnalyserNode | null = null;
  private voiceBuf = new Float32Array(2048);
  private voiceSilentFor = 0;
  /** PERFORMER MODE's gate to the ears: the voice (through the monitor's rider) into `master`; 0 while Hear myself is off. Read by the e2e. */
  readonly monitor: GainNode;
  private vocalOut: MediaStreamAudioDestinationNode | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  /**
   * The instrument: a second input beside the microphone (a guitar, keys, a violin on a USB interface),
   * its own capture, summed into the singer's sound where the take recorder listens — so it goes wherever
   * the voice goes (the take, the other singers, the stage mix, the film, the broadcast) — but never through
   * the vocal effects or the leveller. Mono: an interface's stereo pair is folded together.
   */
  private instStream: MediaStream | null = null;
  private instSource: MediaStreamAudioSourceNode | null = null;
  private instGain: GainNode;
  readonly instrumentInfo = signal<{ label: string; sampleRate: number | null; channels: number | null } | null>(null);
  readonly instrumentError = signal<string | null>(null);
  readonly pitch = signal<PitchReading | null>(null);
  readonly micOpen = signal(false);
  readonly inputLabel = signal('');
  /** What the microphone really delivers: a Bluetooth headset's mic is phone-call quality (8–16 kHz) — the usual "bad audio". */
  readonly inputInfo = signal<{ label: string; sampleRate: number | null; channels: number | null; narrowband: boolean; echoCancellation: boolean } | null>(null);
  /** The automatic input level (dB) the leveller is applying right now. */
  readonly inputTrimDb = signal(0);
  /** Pre-chain trim ridden by the leveller: a quiet or distant voice is brought up, a hot one held back — musically, never pumping. */
  private trim: GainNode;
  private levelAnalyser: AnalyserNode | null = null;
  private levelTimer: ReturnType<typeof setInterval> | undefined;
  private levelBuf = new Float32Array(2048);
  private levelPeaks: number[] = [];
  autoLevel = true;
  private ready: Promise<void>;

  constructor() {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ latencyHint: 'interactive', sampleRate: ENGINE_RATE });
    } catch {
      ctx = new Ctor({ latencyHint: 'interactive' }); // a browser that cannot run at 48 kHz: its own rate, and the block resamplers do the rest
    }
    this.ctx = ctx;
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.earsMeter = this.ctx.createAnalyser();
    this.earsMeter.fftSize = 2048;
    this.master.connect(this.earsMeter);
    this.monitor = this.ctx.createGain();
    this.monitor.gain.value = 0;
    this.monitor.connect(this.master);
    this.voice = this.ctx.createGain();
    this.voice.connect(this.monitor);
    this.trim = this.ctx.createGain();
    this.instGain = this.ctx.createGain();
    this.instGain.channelCount = 1;
    this.instGain.channelCountMode = 'explicit';
    this.instGain.channelInterpretation = 'speakers';
    this.workletAvailable = hasAudioWorklet();
    this.ready = this.loadWorklets();
  }

  private async loadWorklets(): Promise<void> {
    if (!this.workletAvailable) return;
    const base = import.meta.env.BASE_URL;
    try {
      await Promise.all(WORKLET_MODULES.map((m) => this.ctx.audioWorklet.addModule(`${base}worklets/${m}`)));
      this.rideMonitor();
      this.makeEarsDuck();
      this.guardEars();
      this.makeLoopWatch();
    } catch (e) {
      console.warn('AudioWorklet modules failed to load; falling back to plain chain', e);
      (this as { workletAvailable: boolean }).workletAvailable = false;
    }
  }

  /**
   * PERFORMER MODE — the singer's own ears: the same rider the mix bus puts on every voice sits between the voice
   * and the monitor, but to the performer level (mixBus.ts MONITOR_RIDER: loudness.ts PERFORMER_MONITOR, about half as
   * loud as the published voice, plus the singer's own "Your voice in your ears" offset — `setMonitorLevel`), over
   * the backing track at their own listening level (player.ts `gain`). A quiet microphone is as present in the
   * headphones as a loud one; what the recording and the audience get (PUBLISH MODE, the bus) is set apart.
   */
  private monitorRider: AudioWorkletNode | null = null;
  private monitorDb = 0;
  /** What the monitor's rider puts out right now (K-weighted dB: its input's level plus its gain), four times a second; null without the rider. Support, the e2e. */
  monitorOutDb: number | null = null;

  private rideMonitor(): void {
    const rider = leveler(this.ctx, MONITOR_RIDER);
    if (!rider) return;
    try {
      this.voice.disconnect(this.monitor);
    } catch {
      /* not connected */
    }
    this.voice.connect(rider).connect(this.monitor);
    rider.port.onmessage = (e: MessageEvent) => {
      const m = e.data as { type?: string; levelDb?: number; gainDb?: number };
      if (m.type === 'level' && typeof m.levelDb === 'number' && typeof m.gainDb === 'number') this.monitorOutDb = m.levelDb + m.gainDb;
    };
    this.monitorRider = rider;
    this.setMonitorLevel(this.monitorDb);
  }

  /** The singer's own voice in their ears, relative to the performer level (dB; 0 is the mode's own: about half as loud as in the recording). */
  setMonitorLevel(db: number): void {
    this.monitorDb = Math.max(-24, Math.min(24, Number.isFinite(db) ? db : 0));
    this.monitorRider?.parameters.get('target')?.setTargetAtTime(Math.min(0, MONITOR_RIDER.target + this.monitorDb), this.ctx.currentTime, 0.05);
  }

  /** Must be called from a user gesture. */
  async resume(): Promise<void> {
    await this.ready;
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (!this.player) {
      this.player = new BackingPlayer(this.ctx, this.earsDuck ?? this.master, this.workletAvailable);
      if (this.loopWatch) this.player.gain.connect(this.loopWatch, 0, 0); // what goes to the speakers, for the loop watch
    }
  }

  /**
   * PERFORMER MODE's track follows the singer's own voice (15 Dec, the owner's vocal-aware track gain): the same
   * `sv-ducker` the mix bus puts under the music sits between the player's ears gain and the speakers, keyed by the voice
   * as it leaves the chain — the music in the ears 20 % back while they sing, 20 % forward while they do not, moving the
   * way the record's does. Null without worklets (the player then feeds `master` straight).
   */
  private earsDuck: AudioWorkletNode | null = null;
  /** The ears' duck as it stands (dB, the lab and the e2e): what the music in the ears is moved by right now. */
  earsDuckDb = 0;
  /**
   * The ears' own limiter (16 Dec): everything bound for the speakers — the track at the singer's level (up to +6 dB
   * over the performer level now), their own voice, the count-in — under EARS_CEILING_DB, so a loud chorus with a loud
   * singer never clips on the way out. A millisecond of lookahead, counted in `earsLatencyMs`. Null without worklets.
   */
  private earsLimiter: Compressor | null = null;

  private guardEars(): void {
    if (!this.workletAvailable || this.earsLimiter) return;
    try {
      const lim = makeCompressor(this.ctx, true, { lookaheadFrames: Math.round(EARS_LIMITER_LOOKAHEAD_S * this.ctx.sampleRate), ramp: 0.01 });
      lim.set({ thresholdDb: EARS_CEILING_DB, kneeDb: 0, ratio: LIMITER_RATIO, attackS: 0.0003, releaseS: 0.1, makeupDb: 0 }, 0);
      this.master.disconnect(this.ctx.destination);
      this.master.connect(lim.input);
      lim.output.connect(this.ctx.destination);
      this.earsLimiter = lim;
    } catch {
      this.earsLimiter = null;
    }
  }

  /**
   * Does the microphone hear the speakers? (16 Dec, worklets/loop-watch.js) — the track as it goes to the speakers
   * against the microphone as it comes in, correlated every half second; three reports in a row with the same lag and a
   * correlation over LOOP_CORR say yes, and lib/listening.ts then has the speakers mode on (Hear myself off, echo
   * cancellation on) whatever the output device's name said. The last report is `loopReport` (support, the e2e).
   */
  private loopWatch: AudioWorkletNode | null = null;
  readonly loopReport = signal<{ corr: number; lagMs: number; hf: number; hfDb: number; refDb: number; micDb: number; self: number; selfLagMs: number; selfDb: number } | null>(null);
  private loopHits = 0;
  private loopConfirmed = 0;
  private loopLag = -1;
  private selfState: SelfState = SELF_EMPTY;
  /** The gate's word over the last second (10 readings): how much of it was a voice — the loop look's clean readings. */
  private voicedRing: number[] = [];

  private makeLoopWatch(): void {
    if (!this.workletAvailable || this.loopWatch) return;
    try {
      const node = new AudioWorkletNode(this.ctx, 'sv-loop-watch', { numberOfInputs: 3, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      const sink = this.ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink).connect(this.ctx.destination); // kept running by a silent sink
      this.trim.connect(node, 0, 1); // the microphone as it comes in
      this.monitor.connect(node, 0, 2); // the voice monitor as it goes to the speakers (nothing while Hear myself is off): the loop look
      node.port.onmessage = (e: MessageEvent) => {
        const m = e.data as { type?: string; corr?: number; lagMs?: number; hf?: number; hfDb?: number; refDb?: number; micDb?: number; self?: number; selfLagMs?: number; selfDb?: number };
        if (m.type !== 'loop' || typeof m.corr !== 'number' || typeof m.lagMs !== 'number') return;
        const r = { corr: m.corr, lagMs: m.lagMs, hf: m.hf ?? 0, hfDb: m.hfDb ?? -120, refDb: m.refDb ?? -120, micDb: m.micDb ?? -120, self: m.self ?? 0, selfLagMs: m.selfLagMs ?? 0, selfDb: m.selfDb ?? -120 };
        this.loopReport.value = r;
        // The loop itself (16 Dec, later; audio/loopVerdict.ts): the voice monitor found in the microphone at one lag —
        // the voice out of the speakers back in — read clean (no voice there to match itself) or saturated (a roar), never
        // under the device's own round trip. Always believed (a loop is a loop, whatever was tapped): the speakers heard,
        // Hear myself off (lib/listening.ts), and the loop cannot stand without it.
        const voicedFrac = this.voicedRing.length ? this.voicedRing.reduce((a, b) => a + b, 0) / this.voicedRing.length : 0;
        const rawPeak = this.levelPeaks.length ? Math.max(...this.levelPeaks) : 0;
        const verdict = judgeSelf(this.selfState, { self: r.self, selfLagMs: r.selfLagMs, selfDb: r.selfDb, micDb: r.micDb, voicedFrac, rawPeakDb: 20 * Math.log10(rawPeak + 1e-9), minLagMs: this.outputLatencyMs + this.inputLatencyMs });
        this.selfState = verdict.state;
        if (verdict.loop) {
          this.roars.value++;
          reportSpeakersHeard(r.selfLagMs, r.self, 'roar');
        }
        // Music playing, a microphone open, the track found in it at a steady lag: counted (and counted as confirmed when
        // the top of the band agrees); anything else starts the count over.
        const need = loopEvidenceNeeded();
        const strong = r.corr >= Math.max(LOOP_CORR, need.corr) && r.refDb > -50 && r.micDb > -70 && r.lagMs >= 5;
        const confirmed = strong && r.hf >= LOOP_HF_CORR;
        if (strong && (this.loopLag < 0 || Math.abs(r.lagMs - this.loopLag) <= LOOP_LAG_AGREE_MS)) {
          this.loopHits++;
          this.loopConfirmed = confirmed ? this.loopConfirmed + 1 : 0;
          this.loopLag = r.lagMs;
        } else {
          this.loopHits = strong ? 1 : 0;
          this.loopConfirmed = confirmed ? 1 : 0;
          this.loopLag = strong ? r.lagMs : -1;
        }
        const enough = this.loopConfirmed >= Math.max(LOOP_HITS, need.hits) || (need.unconfirmed > 0 && this.loopHits >= need.unconfirmed);
        if (enough && reportSpeakersHeard(this.loopLag, r.corr, 'loop')) {
          this.loopHits = 0;
          this.loopConfirmed = 0;
        }
      };
      this.loopWatch = node;
    } catch {
      this.loopWatch = null;
    }
  }

  /**
   * How far the microphone runs behind (ms), on WebKit (16 Dec — the owner's iPhone, a wired headset, their own voice
   * half a second late in their ears). Safari hands the microphone to Web Audio through a one-second ring that is read
   * one quantum per quantum rendered and never catches up: every stall of the audio thread since the microphone node was
   * made (the first seconds of a stage — the worklets compiling, the camera starting) stays as that much delay on the
   * voice, in the ears and in the recording alike, until the backlog is longer than the ring and Safari anchors anew.
   * The backlog is measured as the render clock's shortfall against the wall clock since the node was made (a stall
   * is exactly a quantum not rendered while the capture went on), and `resyncInput` clears it: the context suspended
   * for longer than the ring while the capture runs on, then resumed — the next pull falls outside the ring and Safari
   * starts again at the newest audio, a chunk behind. Chrome's FIFO drops on overflow and has no such backlog: 0 there.
   */
  get inputBacklogMs(): number {
    if (!WEBKIT_INPUT_RING || !this.micSource || !this.inputSince) return 0;
    if (this.ctx.state !== 'running') return this.inputBacklog.value;
    const wall = performance.now() - this.inputSince.wall;
    const rendered = (this.ctx.currentTime - this.inputSince.ctx) * 1000;
    return Math.max(0, Math.round(wall - rendered));
  }
  readonly inputBacklog = signal(0);
  private inputSince: { wall: number; ctx: number } | null = null;
  /**
   * How far the leveller reaches (16 Dec): 'desk' — a raw peak over −34 dBFS counts as singing and the trim stops at
   * +12 dB, so a room's speakers 30 dB down are never lifted into a loop; 'phone' — −48 dBFS and +24 dB, for WebKit's
   * quiet microphones (an iPhone's wired headset without echo cancellation). Chosen by the platform; the e2e sets it.
   */
  readonly levelReach = signal<'desk' | 'phone'>(WEBKIT_INPUT_RING ? 'phone' : 'desk');
  private resyncing: Promise<boolean> | null = null;

  /**
   * The microphone anchored anew on WebKit (16 Dec 15:48): a FRESH source node on the same track — a new ring, empty, so
   * the next pull is the newest audio — connected under the chain, the leveller and the dry recorder before the old
   * node is let go (as the echo-cancellation swap does it). Before a take (Sing.tsx: before its clock is read, always on
   * WebKit — the ring's fill cannot be seen from here, only the audio thread's stalls can) and a few seconds after the
   * microphone opens when it has measurably fallen behind (`inputBacklogMs` ≥ INPUT_RESYNC_MS); never mid-song (a gap
   * would be in the take). Returns whether it was done. Nothing on other browsers. (The first cure, 16 Dec 04:11 —
   * the context suspended 1.3 s — filled the ring instead: a full second of delay on the owner's iPhone.)
   */
  resyncInput(force = false): Promise<boolean> {
    if (this.resyncing) return this.resyncing;
    this.resyncing = (async () => {
      try {
        if (!WEBKIT_INPUT_RING || !this.micSource || !this.micStream || this.ctx.state !== 'running') return false;
        if (this.player?.playing || this.recorder?.recording || this.countInRec) return false; // never mid-song
        if (!force && this.inputBacklogMs < INPUT_RESYNC_MS) return false;
        const before = this.inputBacklogMs;
        const old = this.micSource;
        const fresh = this.ctx.createMediaStreamSource(this.micStream);
        fresh.connect(this.trim);
        if (this.levelAnalyser) fresh.connect(this.levelAnalyser);
        if (this.recorder) fresh.connect(this.recorder.node, 0, 1);
        old.disconnect();
        this.micSource = fresh;
        this.inputSince = { wall: performance.now(), ctx: this.ctx.currentTime };
        this.inputBacklog.value = 0;
        this.inputResyncs.value = { count: this.inputResyncs.value.count + 1, lastBeforeMs: before };
        return true;
      } catch {
        return false;
      } finally {
        this.resyncing = null;
      }
    })();
    return this.resyncing;
  }
  /** How many times the microphone was anchored anew this session, and how far behind it was the last time (support, the take's record). */
  readonly inputResyncs = signal({ count: 0, lastBeforeMs: 0 });

  /** What the pitch stage holds the voice by (ms): a few periods while a preset tunes or shifts, 0 when it is dry. */
  get pitchDelayMs(): number {
    return this.chain?.pitchDelayMs ?? 0;
  }

  /** What the ears' limiter adds on the way to the speakers (ms; 0 without it). */
  get earsLatencyMs(): number {
    return this.earsLimiter ? (this.earsLimiter.latencyFrames / this.ctx.sampleRate) * 1000 : 0;
  }

  private makeEarsDuck(): void {
    if (!this.workletAvailable || this.earsDuck) return;
    try {
      const node = new AudioWorkletNode(this.ctx, 'sv-ducker', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
      node.parameters.get('depth')?.setValueAtTime(MIX_TARGETS.duckDb, 0);
      node.parameters.get('lift')?.setValueAtTime(MIX_TARGETS.liftDb, 0);
      node.parameters.get('gate')?.setValueAtTime(DUCK.gateDb, 0);
      node.parameters.get('keyMargin')?.setValueAtTime(DUCK.keyMarginDb, 0);
      node.parameters.get('hold')?.setValueAtTime(DUCK.holdS, 0);
      node.parameters.get('attack')?.setValueAtTime(DUCK.attackS, 0);
      node.parameters.get('release')?.setValueAtTime(DUCK.releaseS, 0);
      node.port.onmessage = (e: MessageEvent) => {
        const m = e.data as { type?: string; gainDb?: number };
        if (m.type === 'duck' && typeof m.gainDb === 'number') this.earsDuckDb = m.gainDb;
      };
      node.connect(this.master);
      this.voice.connect(node, 0, 1); // the singer's voice keys it
      this.earsDuck = node;
    } catch {
      this.earsDuck = null;
    }
  }

  get outputLatencyMs(): number {
    const c = this.ctx as AudioContext & { outputLatency?: number };
    return ((c.outputLatency ?? 0) || c.baseLatency || 0) * 1000;
  }

  /**
   * How late the microphone's sound reaches the graph (ms): the track's own figure where the browser gives one, else
   * — on WebKit (16 Dec) — WEBKIT_INPUT_MS: Safari gives no figure and hands the microphone over in 20 ms pushes, three
   * of them held back before the first is read (its data source's minimum buffer), so 60–80 ms stand between the
   * microphone and the graph by construction; else the context's base latency. The count-in's measure overrides all of
   * this (`measuredDeviceMs`).
   */
  get inputLatencyMs(): number {
    const st = this.micStream?.getAudioTracks()[0]?.getSettings?.() as { latency?: number } | undefined;
    const fromTrack = typeof st?.latency === 'number' && st.latency > 0 && st.latency < 0.5 ? st.latency : 0;
    if (fromTrack) return fromTrack * 1000;
    if (WEBKIT_INPUT_RING) return WEBKIT_INPUT_MS;
    return (this.ctx.baseLatency || 0.01) * 1000;
  }

  /**
   * The whole round trip a singer sings against (ms): the track reaches their ears `outputLatencyMs`
   * late, their voice reaches the graph `inputLatencyMs` late and leaves the chain `chain latency`
   * later still (and the pitch stage's hold while it corrects) — the voice lands this far behind the
   * track in the graph, so a recording holds the track back by this much to put them together. The
   * device's part (speakers out, microphone in) is what the browser reports — unless it has been
   * measured on this device with this microphone (`measuredDeviceMs`: the sync check in Settings, or a
   * take whose microphone heard the track), which is the truth: Bluetooth headphones and many phones add
   * 100 ms and more that no browser reports.
   */
  get roundTripMs(): number {
    return this.deviceLatencyMs + this.chainLatencyMs;
  }

  /** The chain's own hold on the voice (ms): its stages' lookaheads, and the pitch stage's while it works. */
  get chainLatencyMs(): number {
    if (!this.chain) return 0;
    return (this.chain.latencyFrames / this.ctx.sampleRate) * 1000 + this.chain.pitchDelayMs;
  }

  /** Speakers out and microphone in (ms): measured on this device when it has been, else the browser's figures. */
  get deviceLatencyMs(): number {
    const measured = this.measuredDeviceMs;
    return measured ?? this.outputLatencyMs + this.inputLatencyMs;
  }

  /**
   * The latency figures of the moment (15 Dec), for a take's record: what the browser reports, what was measured and
   * how, what the recording allows for, the chain's hold, the quantum, the microphone's settings as applied. Figures,
   * never a claim: `roundTripHow` says whether the round trip was measured on this device or taken from the browser.
   */
  latencyReport(): LatencyReport {
    const c = this.ctx as AudioContext & { outputLatency?: number };
    const measured = readMeasuredLatency();
    const measuredApplies = this.measuredDeviceMs !== null;
    const track = this.micStream?.getAudioTracks()[0];
    const st = (track?.getSettings?.() ?? {}) as { latency?: number; echoCancellation?: boolean; noiseSuppression?: boolean; autoGainControl?: boolean; channelCount?: number; sampleRate?: number };
    const flag = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
    return {
      userAgent: navigator.userAgent,
      sampleRate: this.ctx.sampleRate,
      baseLatencyMs: typeof c.baseLatency === 'number' ? Math.round(c.baseLatency * 1000 * 100) / 100 : null,
      outputLatencyMs: typeof c.outputLatency === 'number' && c.outputLatency > 0 ? Math.round(c.outputLatency * 1000 * 100) / 100 : null,
      inputLatencyMs: typeof st.latency === 'number' && st.latency > 0 ? Math.round(st.latency * 1000 * 100) / 100 : null,
      roundTripMs: Math.round(this.roundTripMs * 100) / 100,
      roundTripHow: measuredApplies ? 'measured' : 'reported',
      measuredHow: measuredApplies && measured ? measured.how : null,
      chainLatencyMs: Math.round(this.chainLatencyMs * 100) / 100,
      quantumFrames: 128,
      chunkFrames: CHUNK_FRAMES,
      inputBacklogMs: this.inputBacklogMs,
      inputResyncs: this.inputResyncs.value.count,
      input: track
        ? { label: this.inputLabel.value, echoCancellation: flag(st.echoCancellation), noiseSuppression: flag(st.noiseSuppression), autoGainControl: flag(st.autoGainControl), channels: typeof st.channelCount === 'number' ? st.channelCount : null, sampleRate: typeof st.sampleRate === 'number' ? st.sampleRate : null }
        : null,
    };
  }

  /** The measured device round trip for the microphone in use (ms), or null when none has been measured for it. */
  get measuredDeviceMs(): number | null {
    const m = readMeasuredLatency();
    if (!m) return null;
    if (m.input && this.inputLabel.value && m.input !== this.inputLabel.value) return null; // another microphone: another figure
    return m.ms;
  }

  /** Remember the device's round trip as measured (ms), for the microphone in use: every later take and mix on this device uses it. */
  rememberDeviceLatency(ms: number, how: MeasuredLatency['how']): void {
    writeMeasuredLatency({ ms: Math.round(ms), input: this.inputLabel.value, how, at: new Date().toISOString() });
  }

  /**
   * The microphone's bandwidth as heard (10 Dec): 'phone' — a narrowband line (a Bluetooth headset in hands-free mode:
   * nothing over 7 kHz), 'full' — a real microphone, 'unknown' until a second of sound has been heard. Judged on the
   * gate's measure (gate.js `bandRatio`: energy above 11 kHz against energy above 2 kHz, eighth-order high-passes, the 90th percentile over six
   * seconds): under NARROWBAND_RATIO it is a phone line, over FULLBAND_RATIO a real microphone (the microphone-only
   * lead-in of the owner's Bluetooth recording of 9 Dec reads 0.006 by this measure, that of the wired 14 Nov one
   * 0.12; the lab's codec-like line 0.0009, a microphone's hiss 0.4). The chain is fitted to it
   * (voxforge.ts setNarrowband) and the stage says so; `inputInfo.narrowband` follows as well.
   */
  readonly inputBand = signal<'unknown' | 'full' | 'phone'>('unknown');
  private judgeBandwidth(): void {
    const g = this.chain?.gate;
    if (!g || g.bandRatio < 0 || g.bandHops < BAND_MIN_HOPS) return;
    const now = this.inputBand.value;
    let next: 'unknown' | 'full' | 'phone' = g.bandRatio < NARROWBAND_RATIO ? 'phone' : g.bandRatio > FULLBAND_RATIO ? 'full' : now;
    // A microphone wired to the computer by its name is a real one whatever it is hearing (16 Dec: a USB microphone with
    // the speakers' music in it read narrowband — the room, not the line).
    if (next === 'phone' && wiredMicByName(this.inputLabel.value)) next = 'full';
    if (next === now) return;
    this.inputBand.value = next;
    this.chain?.setNarrowband(next === 'phone');
    const info = this.inputInfo.value;
    if (info) this.inputInfo.value = { ...info, narrowband: next === 'phone' || (info.sampleRate !== null && info.sampleRate < 32000) };
  }

  /**
   * The microphone's own noise as heard (15 Dec): the gate's noise model at the chain's input, less the leveller's trim
   * — the hiss, hum and whine the microphone brings by itself (dBFS). A decent microphone's floor sits under −55; the
   * owner's recording of 15 Dec came from one near −35, whose static the chain then lifted to the level of the singing
   * until the gate learnt to keep it out. Null until learnt. Over NOISY_MIC_DB the stage says so (`NoisyMicNotice`).
   */
  readonly inputNoiseDb = signal<number | null>(null);
  private judgeNoise(): void {
    const g = this.chain?.gate;
    if (!g || g.noiseDb <= -119) return;
    const raw = Math.round(g.noiseDb - this.inputTrimDb.value);
    if (this.inputNoiseDb.value !== raw) this.inputNoiseDb.value = raw;
  }

  /** The last count-in on this device: when its clicks sounded (context time), what answered them, the round trip read off them (null: none). */
  readonly countIn = signal<{ clicksAt: number[]; result: CountAlongResult | null } | null>(null);
  private countInRec: { rec: PcmRecorder; sink: GainNode } | null = null;

  /**
   * The count-in before a song (10 Dec): `COUNT_ALONG.clicks` clicks into the singer's ears — never into the
   * recording or the mix — `spacingS` apart, the last `spacingS` before `t0` (the song's kickstart on this
   * context's clock); the microphone's own sound (before the chain) is recorded meanwhile and read `READ_BEFORE_S`
   * before t0: what answered each click — the singer saying the numbers with the clicks, or on speakers the clicks
   * themselves — gives the round trip (sync.ts `countAlong`): earphones out, singer, microphone in, measured with
   * the earphones on, before a note has been sung, and kept for this device and microphone (`rememberDeviceLatency`)
   * so the recording holds the track back by it before the music enters its mix. Resolves just before t0 with the
   * result, or null when nothing could be measured (no microphone, no worklets, nobody counted, a loud room).
   */
  async countInClicks(t0: number): Promise<CountAlongResult | null> {
    const ctx = this.ctx;
    const clicksAt: number[] = [];
    for (let k = COUNT_ALONG.clicks; k >= 1; k--) clicksAt.push(t0 - k * COUNT_ALONG.spacingS);
    const buf = clickBuffer(ctx);
    for (const at of clicksAt) {
      if (at < ctx.currentTime) continue; // a late start: a click already due is dropped, not played late
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.master);
      src.start(at);
    }
    this.countIn.value = { clicksAt, result: null };
    if (!this.micSource || !this.workletAvailable) return null;
    // The microphone before the chain, into a recorder of its own (kept alive by a silent sink), from now to just before t0.
    this.endCountInRec();
    const rec = new PcmRecorder(ctx);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    this.trim.connect(rec.node);
    rec.node.connect(sink).connect(ctx.destination);
    this.countInRec = { rec, sink };
    const startAt = await rec.start();
    const readAt = t0 - COUNT_IN_READ_BEFORE_S;
    await new Promise<void>((r) => setTimeout(r, Math.max(0, (readAt - ctx.currentTime) * 1000)));
    if (this.countInRec?.rec !== rec) return null; // another count-in (a restart) took over
    let result: CountAlongResult | null = null;
    let heard: number | null = null;
    try {
      const take = await rec.stop();
      const sentMs = clicksAt.map((at) => (at - startAt) * 1000);
      result = countAlong(take.pcm, take.sampleRate, sentMs);
      // The clicks themselves back out of the speakers (16 Dec): read once more for that question alone.
      heard = clicksBack(countAlong(take.pcm, take.sampleRate, sentMs, CLICKS_HEARD));
    } catch {
      result = null;
    }
    this.endCountInRec();
    if (result?.roundTripMs !== null && result?.roundTripMs !== undefined) this.rememberDeviceLatency(result.roundTripMs, 'count-in');
    // The speakers reach the microphone: the speakers mode, before the music starts.
    if (heard !== null) reportSpeakersHeard(heard, 1, 'clicks');
    this.countIn.value = { clicksAt, result };
    return result;
  }

  private endCountInRec(): void {
    const c = this.countInRec;
    if (!c) return;
    this.countInRec = null;
    try {
      this.trim.disconnect(c.rec.node);
    } catch {
      /* not connected */
    }
    if (c.rec.recording) void c.rec.stop().catch(() => undefined);
    c.rec.dispose();
    c.sink.disconnect();
  }

  /**
   * Open the microphone. With `video` constraints the audio and video are requested in ONE
   * getUserMedia call (iOS Safari drops an earlier capture when a second one starts); the video
   * tracks are returned as their own MediaStream for the camera tile / recorder. With `adopt`, a
   * stream captured elsewhere that carries a live microphone track (the camera's, captured with the
   * microphone — capture.ts) is used as it is: no new capture, so no new prompt (the video stays the
   * caller's: null is returned for it). A microphone parked between songs (`parkMic`) is taken back
   * the same way when the same microphone with the same processing is asked for.
   */
  async openMic(opts: { deviceId?: string; echoCancellation?: boolean; video?: MediaTrackConstraints | false; adopt?: MediaStream | null } = {}): Promise<MediaStream | null> {
    await this.resume();
    const parked = this.parked;
    this.parked = null;
    this.closeMic();
    this.aecBase = opts.echoCancellation ?? false;
    this.micDeviceId = opts.deviceId;
    const constraints: MediaStreamConstraints = { audio: micConstraints(opts.deviceId, this.aecBase || this.talkback), video: opts.video ?? false };
    let stream: MediaStream;
    let adopted = false;
    if (opts.adopt && hasLiveAudio(opts.adopt)) {
      stream = opts.adopt;
      adopted = true;
      if (parked && parked.stream !== stream) parked.stream.getAudioTracks().forEach((t) => t.stop());
    } else if (parked && hasLiveAudio(parked.stream) && parked.deviceId === opts.deviceId && parked.aec === (this.aecBase || this.talkback)) {
      stream = parked.stream;
      adopted = true;
    } else {
      parked?.stream.getAudioTracks().forEach((t) => t.stop());
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (e) {
        if (!opts.video) throw e;
        // Camera busy/denied: fall back to audio only so the take still happens.
        stream = await navigator.mediaDevices.getUserMedia({ ...constraints, video: false });
      }
    }
    stream.getAudioTracks().forEach((t) => (t.enabled = true)); // a parked track is muted while it waits
    const videoTracks = adopted ? [] : stream.getVideoTracks();
    const videoStream = videoTracks.length ? new MediaStream(videoTracks) : null;
    this.micStream = new MediaStream(stream.getAudioTracks());
    const audioTrack = stream.getAudioTracks()[0];
    this.inputLabel.value = audioTrack?.label ?? 'Microphone';
    const st = audioTrack?.getSettings?.() ?? {};
    const sr = typeof st.sampleRate === 'number' ? st.sampleRate : null;
    this.inputInfo.value = { label: this.inputLabel.value, sampleRate: sr, channels: typeof st.channelCount === 'number' ? st.channelCount : null, narrowband: sr !== null && sr < 32000, echoCancellation: Boolean(st.echoCancellation) };
    this.micSource = this.ctx.createMediaStreamSource(stream);
    this.inputSince = { wall: performance.now(), ctx: this.ctx.currentTime };
    this.inputBacklog.value = 0;
    // WebKit: a few seconds in — the worklets warm, the stage settled — the microphone is anchored anew if its opening stalled the audio thread (Sing.tsx does the same before every take).
    if (WEBKIT_INPUT_RING) setTimeout(() => void this.resyncInput(), 3000);
    if (!this.chain) {
      this.chain = createVoxForgeChain(this.ctx, this.workletAvailable);
      this.chain.pitchNode?.port.addEventListener('message', (e: MessageEvent) => {
        const m = e.data as { type: string } & PitchReading;
        if (m.type === 'pitch') this.pitch.value = { hz: m.hz, midi: m.midi, cents: m.cents, clarity: m.clarity };
      });
      this.chain.pitchNode?.port.start();
      if (this.workletAvailable) {
        this.recorder = new PcmRecorder(this.ctx);
        this.chain.output.connect(this.recorder.node);
      }
    }
    // The processed voice feeds `voice` (a connection already there is left as it is); a fallback from an earlier camera is undone.
    (this.recorder?.node ?? this.chain.output).connect(this.voice);
    this.voiceFallback.value = null;
    this.voiceSilentFor = 0;
    this.micSource.connect(this.trim).connect(this.chain.input);
    if (this.loopWatch) this.trim.connect(this.loopWatch, 0, 1); // the loop watch hears the microphone again (leaveMic drops every connection of `trim`)
    // The microphone itself, before the leveller and the chain, into the recorder's second input: the dry original (15 Dec).
    if (this.recorder) this.micSource.connect(this.recorder.node, 0, 1);
    this.startLeveller();
    this.micOpen.value = true;
    // Talk-back may have been switched while the capture was on its way: the track is brought to the setting now wanted.
    this.aecSwap = this.aecSwap.then(() => this.applyAec()).catch(() => undefined);
    return videoStream;
  }

  /** The microphone's live track (null when none is open): a camera restart checks it survived. */
  get micTrack(): MediaStreamTrack | null {
    return this.micStream?.getAudioTracks().find((t) => t.readyState === 'live') ?? null;
  }

  closeMic(): void {
    this.leaveMic();
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.parked?.stream.getAudioTracks().forEach((t) => t.stop());
    this.parked = null;
  }

  /** A microphone parked between songs (`parkMic`), waiting for the next opening. */
  private parked: { stream: MediaStream; deviceId: string | undefined; aec: boolean } | null = null;

  /**
   * The microphone between songs, on a device that keeps one capture per page (iPhone, iPad — a new capture
   * would ask again, and end the camera): the capture stays, muted, nothing processed, and the next `openMic`
   * for the same microphone takes it back without a prompt. `closeMic` lets it go for good (leaving the stage).
   */
  parkMic(): void {
    const stream = this.micStream;
    const deviceId = this.micDeviceId;
    const aec = this.aecBase || this.talkback;
    this.leaveMic();
    this.micStream = null;
    if (!stream) return;
    stream.getAudioTracks().forEach((t) => (t.enabled = false));
    this.parked = { stream, deviceId, aec };
  }

  /** Whether a microphone waits parked (support, the stage's word). */
  get micParked(): boolean {
    return this.parked !== null && hasLiveAudio(this.parked.stream);
  }

  /** The graph side of closing the microphone: the source off the chain, the leveller and the instrument stopped, the signals cleared. */
  private leaveMic(): void {
    this.stopLeveller();
    this.closeInstrument();
    this.micSource?.disconnect();
    this.micSource = null;
    this.inputSince = null;
    this.inputBacklog.value = 0;
    this.inputSilent.value = false;
    this.inputQuiet.value = false;
    this.quietFor = 0;
    this.silentFor = 0;
    this.heardSound = false;
    this.trim.disconnect();
    this.micOpen.value = false;
    this.inputInfo.value = null;
    this.pitch.value = null;
    // The next microphone is judged afresh (the chain's fitting stays until it is: the same microphone comes back most often).
    this.inputBand.value = 'unknown';
    this.chain?.resetInput();
  }

  /**
   * Open the instrument input (after the microphone: it joins the voice where the take recorder listens, so a
   * take holds voice and instrument together; without the worklet it lands on the voice bus itself). A line
   * input: no echo cancellation, no noise suppression, no automatic gain — the level is `gainDb`, set by the singer.
   */
  async openInstrument(opts: { deviceId: string; gainDb?: number }): Promise<void> {
    await this.resume();
    this.closeInstrument();
    this.instrumentError.value = null;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: opts.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
    } catch (e) {
      this.instrumentError.value = e instanceof Error && e.name === 'OverconstrainedError' ? 'The instrument input is not plugged in (pick it again once it is).' : e instanceof Error ? e.message : String(e);
      throw e;
    }
    this.instStream = new MediaStream(stream.getAudioTracks());
    const t = this.instStream.getAudioTracks()[0];
    const st = t?.getSettings?.() ?? {};
    this.instrumentInfo.value = { label: t?.label ?? 'Instrument', sampleRate: typeof st.sampleRate === 'number' ? st.sampleRate : null, channels: typeof st.channelCount === 'number' ? st.channelCount : null };
    this.instSource = this.ctx.createMediaStreamSource(this.instStream);
    this.setInstrumentGain(opts.gainDb ?? 0);
    this.instSource.connect(this.instGain).connect(this.recorder?.node ?? this.voice);
    t?.addEventListener('ended', () => {
      if (this.instStream?.getAudioTracks()[0] === t) {
        this.closeInstrument();
        this.instrumentError.value = 'The instrument input was unplugged.';
      }
    });
  }

  /** The raw microphone (after the leveller's trim, before the chain) into `node` — the sync check records it there. */
  tapRaw(node: AudioNode): void {
    this.trim.connect(node);
  }
  untapRaw(node: AudioNode): void {
    try {
      this.trim.disconnect(node);
    } catch {
      /* not connected */
    }
  }

  /** The instrument's level (dB, −24…+24), changed on the spot. */
  setInstrumentGain(db: number): void {
    this.instGain.gain.setTargetAtTime(Math.pow(10, Math.max(-24, Math.min(24, db)) / 20), this.ctx.currentTime, 0.03);
  }

  closeInstrument(): void {
    this.instSource?.disconnect();
    this.instSource = null;
    this.instGain.disconnect();
    this.instStream?.getTracks().forEach((t) => t.stop());
    this.instStream = null;
    this.instrumentInfo.value = null;
  }

  /**
   * The leveller: the raw mic (no browser AGC — that chops a singing voice) is watched 10× a second;
   * when the loudest moment of the last two seconds is singing (over −34 dBFS raw — −48 at the 'phone' reach
   * (`levelReach`, 16 Dec: an iPhone's wired headset without echo cancellation comes in 20–30 dB under a desk
   * microphone) — and, 15 Dec, the gate has heard a voice within those two seconds: a microphone's hiss peaks over
   * the line too, and was lifted to +12 dB as "quiet singing" before the gate had its say) yet sits under −18 dBFS
   * the trim rises 1 dB every third reading — on every reading while it is 12 dB and more under — to +12 dB (+24 at
   * the 'phone' reach); when it goes past −6 dBFS it drops 2 dB at once (to −6 dB). Slow up, fast down: a voice is
   * brought up to a healthy level and never clipped, with no pumping — and room noise between phrases is never
   * lifted. The trim is remembered for the microphone (`sv.audio.trim`) and the next opening of it starts there.
   */
  private startLeveller(): void {
    this.stopLeveller();
    if (!this.micSource) return;
    const remembered = readRememberedTrim(this.inputLabel.value, this.levelReach.value === 'phone' ? LEVEL_MAX_DB_PHONE : LEVEL_MAX_DB);
    if (remembered !== null && remembered !== this.inputTrimDb.value) {
      this.inputTrimDb.value = remembered;
      this.trim.gain.setTargetAtTime(Math.pow(10, remembered / 20), this.ctx.currentTime, 0.05);
    }
    const an = this.ctx.createAnalyser();
    an.fftSize = 2048;
    this.micSource.connect(an);
    this.levelAnalyser = an;
    this.levelPeaks = [];
    if (!this.voiceMeter) {
      this.voiceMeter = this.ctx.createAnalyser();
      this.voiceMeter.fftSize = 2048;
      this.voice.connect(this.voiceMeter);
    }
    let db = this.inputTrimDb.value;
    let low = 0;
    let voicedAt = 0;
    this.levelTimer = setInterval(() => {
      if (!this.levelAnalyser) return;
      this.levelAnalyser.getFloatTimeDomainData(this.levelBuf);
      let peak = 0;
      for (let i = 0; i < this.levelBuf.length; i++) {
        const v = Math.abs(this.levelBuf[i]!);
        if (v > peak) peak = v;
      }
      this.watchVoice(peak);
      this.watchSilence(peak);
      this.judgeBandwidth();
      this.judgeNoise();
      this.voicedRing.push(this.chain?.gate.voiced ? 1 : 0);
      if (this.voicedRing.length > 10) this.voicedRing.shift();
      if (WEBKIT_INPUT_RING) {
        const backlog = this.inputBacklogMs;
        if (Math.abs(backlog - this.inputBacklog.value) >= 5) this.inputBacklog.value = backlog;
      }
      const now = Date.now();
      if (this.chain?.gate.voiced) voicedAt = now;
      if (!this.autoLevel) return;
      this.levelPeaks.push(peak);
      if (this.levelPeaks.length > 20) this.levelPeaks.shift();
      const recent = Math.max(...this.levelPeaks);
      const gained = recent * Math.pow(10, db / 20);
      let next = db;
      const phone = this.levelReach.value === 'phone';
      if (gained > LEVEL_HOT) {
        next = Math.max(LEVEL_MIN_DB, db - 2);
        low = 0;
      } else if (recent > (phone ? LEVEL_SINGING_PHONE : LEVEL_SINGING) && gained < LEVEL_QUIET && this.levelPeaks.length >= 20 && now - voicedAt < 2000) {
        // Quiet singing (not room noise between phrases — that stays where it is): up a dB every few readings, every
        // reading while it is far under the line.
        const far = gained * Math.pow(10, LEVEL_FAR_DB / 20) < LEVEL_QUIET;
        if (++low >= (far ? 1 : 3)) {
          next = Math.min(phone ? LEVEL_MAX_DB_PHONE : LEVEL_MAX_DB, db + 1);
          low = 0;
        }
      } else low = 0;
      this.watchQuiet(db >= (phone ? LEVEL_MAX_DB_PHONE : LEVEL_MAX_DB) && now - voicedAt < 2000);
      if (next !== db) {
        const climbed = next > db;
        db = next;
        this.trim.gain.setTargetAtTime(Math.pow(10, db / 20), this.ctx.currentTime, 0.1);
        this.inputTrimDb.value = db;
        // Remembered on the way up only: a shout, a tap on the microphone drops the trim by 2 dB a reading (and rightly,
        // for the moment), and the next take must not start that low (16 Dec late: a visit that ended on a thump
        // started the next at +2 instead of +12, and a soft first line never reached the gate).
        if (climbed) writeRememberedTrim({ db, input: this.inputLabel.value, at: new Date().toISOString() });
      }
    }, 100);
  }

  private stopLeveller(): void {
    clearInterval(this.levelTimer);
    this.levelTimer = undefined;
    this.levelAnalyser?.disconnect();
    this.levelAnalyser = null;
    this.voiceSilentFor = 0;
  }

  /**
   * Ten times a second, beside the leveller: the microphone is being sung into (a raw peak over the singing
   * floor) yet nothing comes out of the voice — for VOICE_SILENT_READINGS in a row — and the processed voice
   * is given up: the raw microphone (through the trim) goes out instead, so the singer reaches the mix,
   * the mesh and the take with a plain voice rather than none. Said on the mic line (`voiceFallback`).
   */
  private watchVoice(rawPeak: number): void {
    if (this.voiceFallback.value || !this.voiceMeter || !this.chain) return;
    this.voiceMeter.getFloatTimeDomainData(this.voiceBuf);
    let sum = 0;
    for (let i = 0; i < this.voiceBuf.length; i++) sum += this.voiceBuf[i]! * this.voiceBuf[i]!;
    const voiceRms = Math.sqrt(sum / this.voiceBuf.length);
    if (rawPeak > LEVEL_SINGING && voiceRms < VOICE_SILENT_RMS) this.voiceSilentFor++;
    else this.voiceSilentFor = 0;
    if (this.voiceSilentFor < VOICE_SILENT_READINGS) return;
    const processed = this.recorder?.node ?? this.chain.output;
    try {
      processed.disconnect(this.voice);
    } catch {
      /* not connected */
    }
    this.trim.connect(this.voice);
    this.voiceFallback.value = 'Voice effects are off: the browser stopped processing your voice, so it goes out plain (reopen the mic to try the effects again)';
    console.warn('voice: the processed voice stayed silent while the microphone was sung into — the raw microphone goes out instead');
  }

  /**
   * The microphone gone silent while open (16 Dec late — the owner's log: the trim dropping on a thump and then nothing,
   * −98 dBFS, for the rest of the take: a HyperX QuadCast mutes when its top is tapped, its light goes off): the raw
   * peak under MIC_SILENT_PEAK for MIC_SILENT_READINGS readings on end after sound had been heard, said on the stage
   * (MicStatus) until sound returns. Never a verdict on why.
   */
  readonly inputSilent = signal(false);
  private silentFor = 0;
  private heardSound = false;
  /** The microphone is quiet (MIC_QUIET_READINGS): the trim at its top while a voice is heard — said on the stage; dropped once the trim comes down. */
  readonly inputQuiet = signal(false);
  private quietFor = 0;
  private watchQuiet(atTopWhileSinging: boolean): void {
    if (!atTopWhileSinging) {
      if (this.inputTrimDb.peek() < (this.levelReach.peek() === 'phone' ? LEVEL_MAX_DB_PHONE : LEVEL_MAX_DB) - 2) {
        this.quietFor = 0;
        if (this.inputQuiet.value) this.inputQuiet.value = false;
      }
      return;
    }
    if (++this.quietFor >= MIC_QUIET_READINGS && !this.inputQuiet.value) this.inputQuiet.value = true;
  }
  private watchSilence(rawPeak: number): void {
    if (rawPeak > MIC_SILENT_PEAK) {
      this.heardSound = true;
      this.silentFor = 0;
      if (this.inputSilent.value) this.inputSilent.value = false;
      return;
    }
    if (!this.heardSound) return;
    if (++this.silentFor >= MIC_SILENT_READINGS && !this.inputSilent.value) this.inputSilent.value = true;
  }

  /**
   * How many times the loop itself was heard this session (the voice monitor back in the microphone — `makeLoopWatch`;
   * the log, the e2e). (A first breaker read the processed voice's LEVEL instead — a saturated RMS for 1.5 s with the
   * monitor on — and fired on the owner's own loud singing with the chain's output gain at +8.5: gone, 16 Dec late.)
   */
  readonly roars = signal(0);

  applyFx(p: VoxForgeParams): void {
    this.chain?.apply(p);
  }

  /**
   * The vocal as the singer hears it (after the VoxForge chain), as a MediaStream — what a
   * Publishing show view receives to blend with the backing track. Singers never get this from
   * each other (Solo foldback); only publisher links carry it. Null until the mic chain exists.
   */
  vocalStream(): MediaStream | null {
    if (!this.chain) return null;
    if (!this.vocalOut) {
      this.vocalOut = this.ctx.createMediaStreamDestination();
      this.voice.connect(this.vocalOut);
    }
    return this.vocalOut.stream;
  }

  private monitorWanted = { on: false, gain: 1 };
  private monitorMuted = false;

  /** Hear yourself (with FX, at the mix's vocal level — `rideMonitor`). Off by default on phones to avoid speaker feedback. */
  setMonitor(on: boolean, gain = 1): void {
    this.monitorWanted = { on, gain };
    this.monitor.gain.setTargetAtTime(on && !this.monitorMuted ? gain : 0, this.ctx.currentTime, 0.03);
  }

  /** The monitor held off while something else carries the voice to the ears (the sound preview, through its own bus); `setMonitor` is remembered meanwhile and back when released. */
  muteMonitor(muted: boolean): void {
    this.monitorMuted = muted;
    this.setMonitor(this.monitorWanted.on, this.monitorWanted.gain);
  }

  /** The singer's own choice of echo cancellation ("I'm on speakers"): on for the whole time the mic is open. */
  private aecBase = false;
  private talkback = false;
  private micDeviceId: string | undefined;
  /** One change of the microphone's processing at a time (a talk-back switch on its way is not overtaken by the next). */
  private aecSwap: Promise<void> = Promise.resolve();
  /**
   * Talk-back is on (between songs, and while the song is paused, the singers on stage hear each other through
   * this device's speakers): the browser's echo cancellation takes those voices back out of this microphone, so
   * nobody hears themselves come back, and no loop builds up between two phones on speakers. For the song it is
   * off again (unless the singer keeps it on), as echo cancellation chews at a singing voice over a backing track.
   * The track is asked to change in place (`applyConstraints` — Firefox does it); where the browser answers and
   * changes nothing (Chrome, Safari) the microphone is captured again with the new setting and swapped in under
   * the chain, the new capture connected before the old one is let go, so the voice never breaks — except on
   * iOS, which keeps one capture per page (a second would end the camera): there the setting waits for the next
   * opening of the microphone, and a singer on speakers ticks "I'm on speakers", which keeps it on throughout.
   */
  setTalkback(on: boolean): void {
    if (this.talkback === on) return;
    this.talkback = on;
    this.aecSwap = this.aecSwap.then(() => this.applyAec()).catch(() => undefined);
  }

  /**
   * The singer is on speakers (16 Dec, lib/listening.ts): echo cancellation on for as long as the microphone is open — the
   * track and the count-in out of the room are taken back out of the microphone — changed in place like talk-back (the
   * capture swapped under the chain where the browser will not change it; on iOS it waits for the next opening).
   */
  setSpeakers(on: boolean): void {
    if (this.aecBase === on) return;
    this.aecBase = on;
    this.aecSwap = this.aecSwap.then(() => this.applyAec()).catch(() => undefined);
  }

  /** Whether echo cancellation is wanted on the microphone right now (speakers, or talk-back). */
  get aecWanted(): boolean {
    return this.aecBase || this.talkback;
  }

  private async applyAec(): Promise<void> {
    const track = this.micStream?.getAudioTracks()[0];
    if (!track) return;
    const want = this.aecBase || this.talkback;
    const aecOf = (t: MediaStreamTrack) => Boolean((t.getSettings?.() as { echoCancellation?: boolean } | undefined)?.echoCancellation);
    if (aecOf(track) === want) return;
    if (typeof track.applyConstraints === 'function') {
      await track.applyConstraints({ echoCancellation: want }).catch(() => undefined);
      if (aecOf(track) === want) {
        this.noteInput(track);
        return;
      }
    }
    if (isIOS || this.micStream?.getAudioTracks()[0] !== track) return;
    // A fresh capture with the setting, swapped in: connected first, then the old one let go.
    let fresh: MediaStream;
    try {
      fresh = await navigator.mediaDevices.getUserMedia({ audio: micConstraints(this.micDeviceId, want), video: false });
    } catch {
      return; // the device would not open again: the voice goes on as it was
    }
    if (this.micStream?.getAudioTracks()[0] !== track || !this.micSource) {
      fresh.getTracks().forEach((t) => t.stop()); // the mic was closed or re-opened meanwhile
      return;
    }
    const source = this.ctx.createMediaStreamSource(fresh);
    source.connect(this.trim);
    if (this.levelAnalyser) source.connect(this.levelAnalyser); // the leveller keeps listening to the voice, not to a silent old source
    if (this.recorder) source.connect(this.recorder.node, 0, 1); // the dry original follows the microphone
    this.micSource.disconnect();
    this.micStream.getTracks().forEach((t) => t.stop());
    this.micSource = source;
    this.micStream = new MediaStream(fresh.getAudioTracks());
    this.noteInput(fresh.getAudioTracks()[0]!);
  }

  /** The mic line follows the track as it stands now (its echo cancellation, its rate). */
  private noteInput(track: MediaStreamTrack): void {
    const st = (track.getSettings?.() ?? {}) as { sampleRate?: number; channelCount?: number; echoCancellation?: boolean };
    const info = this.inputInfo.value;
    if (info) this.inputInfo.value = { ...info, sampleRate: typeof st.sampleRate === 'number' ? st.sampleRate : info.sampleRate, channels: typeof st.channelCount === 'number' ? st.channelCount : info.channels, echoCancellation: Boolean(st.echoCancellation) };
  }

  async listInputs(): Promise<MediaDeviceInfo[]> {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput');
  }

  async close(): Promise<void> {
    this.closeMic();
    this.vocalOut?.disconnect();
    this.vocalOut = null;
    this.recorder?.dispose();
    this.chain?.dispose();
    this.player?.dispose();
    this.recorder = null;
    this.chain = null;
    this.player = null;
    try {
      await this.ctx.close();
    } catch {
      /* already closed */
    }
  }
}

let shared: AudioEngine | null = null;
/** Lazily create the shared engine (call from a user gesture the first time). */
export function getEngine(): AudioEngine {
  if (!shared || shared.ctx.state === 'closed') shared = new AudioEngine();
  return shared;
}
