/**
 * The mix every listener gets — the saved show, the audience's "Hear the stage", the broadcast —
 * built the same way everywhere, so it never depends on what file the track came from, which
 * microphone a singer has or how they set their effects:
 *
 *   track ─ normalisation ─ pocket EQ ─ Grand Studio ─ limiter ─ duck ─ Track offset ─┐
 *   vocal₁ ─ rider ─ limiter ─┐                        ▲               ├─ sum ─ guard ─ limiter ─ soft clip ─ out
 *   vocal₂ ─ rider ─ limiter ─┴─ Vocal offset ─────────┴───────────────┘
 *
 * The track is brought to MIX_TARGETS.trackLufs (measured once, see loudness.ts) and given its place:
 * the pocket EQ takes a little of the low end and of the presence region (where a voice lives) off the
 * music, and the duck makes the music follow the voice (the voices key it): MIX_TARGETS.duckDb back while a
 * voice is sung, MIX_TARGETS.liftDb forward while none is (15 Dec) — the voice in front without either having
 * to be louder than it is; the music's own peaks are
 * held under TRACK_CEILING_DB so the sum's limiter is not driven by the music alone. The Grand Studio (10 Dec,
 * GRAND_STUDIO) is the music's room in the record: a short, dark plate under the track at a low level and a
 * touch of air on it — the backing of a record, not a file played in a box; the voice's own reverb is the chain's.
 * Each vocal has a slow
 * rider steering it to MIX_TARGETS.vocalDb (K-weighted: the ear's measure) and a limiter of its own
 * under the vocal ceiling (a hot peak never reaches the sum); the two offsets are the device's Track /
 * Vocal controls (dB, ±30, a balance on top of a mix that is already right); the guard (K-weighted)
 * only ever turns the sum down, past MIX_TARGETS.mixDb, so pushing both controls up cannot drive the
 * limiter into crackling; the limiter and clipper keep every sample under the ceiling. Without
 * worklets (no riders, no duck, no guard) the plain gains, the pocket EQ and a corrected native
 * limiter remain.
 */
import { dbToGain } from './gain.ts';
import { makeCompressor, safetyStage, type Compressor, type SafetyStage, LIMITER_LOOKAHEAD_S, LIMITER_RATIO } from './dynamics.ts';
import { kWeighting, MIX_TARGETS, PERFORMER_MONITOR } from './loudness.ts';

/** The buses' ceiling (dBFS): an AAC encoder overshoots a dense mix by about half a decibel; this keeps the decoded file under full scale (the studio e2e measures the saved file's true peak). */
export const MIX_CEILING_DB = -1.5;
/** Each vocal's own ceiling in the mix (dBFS), after its rider: its loudest peak is held here before the sum (the density of a record's vocal; the sum's own ceiling is half a decibel under it). */
export const VOCAL_CEILING_DB = -1;
/** The vocal limiter's release (s): short enough to give the level back between a voice's peaks (the loudness a record's vocal has under its ceiling), long enough never to ripple within a note. */
export const VOCAL_LIMITER_RELEASE_S = 0.05;
/**
 * The music's own ceiling in the mix (dBFS), after its pocket (24 Nov): a mastered track brought to −14 LUFS peaks
 * near the bus's ceiling on its own, and a voice on top of it drove the sum's limiter into taking 2 LU off every
 * sung phrase — the voice lost what its rider gave it. Its loudest peaks held here (a limiter with the same
 * lookahead as the voices', so the two stay in time) cost the music a fraction of a decibel and leave the sum's
 * limiter the little it should do. The singer's ears take the track from the player, not from here.
 */
export const TRACK_CEILING_DB = -4;
/**
 * The music's pocket: a shade off the low end (a bass-heavy backing masks a voice and eats the limiter) and off
 * the presence region (2–5 kHz, where a voice lives), and the rumble under 30 Hz gone — static, gentle, on every
 * track; the voice gets the room, the music keeps its weight.
 */
export const TRACK_POCKET = { hpfHz: 30, lowShelfHz: 100, lowShelfDb: -2, presenceHz: 3000, presenceQ: 0.8, presenceDb: -1.5, makeupDb: 1 } as const;
/**
 * The duck under a voice: how fast the music steps back when a phrase starts, how long it waits after the voice stops
 * (a breath between words), how slowly it comes forward after a phrase; the key is heard over `gateDb` and
 * `keyMarginDb` over the voice bus's own floor (15 Dec: a microphone's hiss between phrases is the floor, never a voice).
 */
export const DUCK = { gateDb: -40, keyMarginDb: 8, holdS: 0.1, attackS: 0.04, releaseS: 0.35 } as const;
/**
 * The Grand Studio (10 Dec, the owner's "professional Grand Studio effect" on the music): a plate of `decayS` under
 * the track, `preDelayMs` behind it, its lows under `lowCutHz` and its top over `highCutHz` taken off (a tail that
 * never muddies the voice nor hisses), mixed in at `wetDb` — and `airDb` of air on the music at `airHz`. On every
 * bus (the saved take, the film, the broadcast, the review); never in the singer's ears (the player feeds those).
 */
export const GRAND_STUDIO = {
  /** The tail's −60 dB time (s). */
  decayS: 1.8,
  preDelayMs: 22,
  lowCutHz: 260,
  highCutHz: 6500,
  /** The tail under the dry music (dB): the wet gain, with `inputGain` tuned so the network's steady tail is at unity before it (lab §6b). */
  wetDb: -13,
  airHz: 9000,
  airDb: 1,
  /** The network's eight delay lines (ms): mutually incommensurate, 30–80 ms — a plate's density, no two modes alike. */
  linesMs: [29.7, 37.1, 41.9, 47.3, 53.9, 61.3, 71.1, 79.7],
  /** The music into the network, mono, scaled so the steady tail of the eight lines together sits at unity. */
  inputGain: 0.64,
  /** The damping in every loop (a low-pass, Hz): the top decays faster than the body — a plate's darkening tail. */
  dampHz: 4500,
  /** Every line breathes: a slow sine on its length (the first at `breathHz`, each next one `breathStepHz` quicker; `breathS` deep) so no mode rings — a plate's shimmer, not a chorus. */
  breathHz: 0.11,
  breathStepHz: 0.083,
  breathS: 0.0006,
  /** The diffusion before the network: four all-pass stages (ms, each over the browser's quantum) at `diffuseGain` — the early tail dense from the first moment, no slap. */
  diffuseMs: [5.9, 8.3, 12.7, 17.3],
  diffuseGain: 0.6,
} as const;


export interface LevelerConfig {
  target: number;
  minDb: number;
  maxDb: number;
  gate: number;
  /** dB per second, up and down; `farMul` times faster while more than `farDb` off. */
  up: number;
  down: number;
  windowMs: number;
  farDb: number;
  farMul: number;
  /**
   * The floor rule (0: none): the rider opens only for sound standing this many dB above the quietest the input has
   * lately been (its floor — a microphone's hiss, a fan, the room), and never raises that floor past `floorKeep` dB
   * under the target. Without it a dead-quiet microphone's floor was riden up by the full `maxDb` into a loud hiss,
   * and the guard then held the whole mix under it.
   */
  floorMargin?: number;
  floorKeep?: number;
  /** How far back the floor looks (s). */
  floorSeconds?: number;
  /** Measure through the K-weighting (BS.1770: the ear's weighting, the bass counting for less) — the target is then LUFS-like. */
  kWeighted?: boolean;
}

/**
 * The per-vocal rider (PUBLISH MODE): a slow level that brings each voice to the publish vocal target — a
 * two-second view, 1.5 dB/s (a singer's offset, not their phrasing), four times faster until it is within
 * 6 dB (a quiet microphone is up front within the first lines, not the first minute) — and holds still
 * between phrases (the gate is above breath and room noise). A voice is what stands 8 dB above the
 * microphone's own floor; the floor is kept 12 dB under the vocal target, whatever that costs a quiet singer
 * on a noisy microphone. It measures K-weighted, as the ear does: the target is LUFS-like.
 */
export const VOCAL_RIDER: LevelerConfig = { target: MIX_TARGETS.vocalDb, minDb: -12, maxDb: 26, gate: -45, up: 1.5, down: 2, windowMs: 2000, farDb: 6, farMul: 4, floorMargin: 8, floorKeep: 12, floorSeconds: 8, kWeighted: true };
/** The monitor's rider (PERFORMER MODE): the same rider, to the singer's own level in their ears — about half as loud as the published voice (loudness.ts PERFORMER_MONITOR; its own number, never the bus's). */
export const MONITOR_RIDER: LevelerConfig = { ...VOCAL_RIDER, target: PERFORMER_MONITOR.vocalDb };
/** The guard on the sum: turns down (never up) when the mix runs hotter than the mix target on average — K-weighted, so a bass-heavy track is judged by its loudness. */
export const MIX_GUARD: LevelerConfig = { target: MIX_TARGETS.mixDb, minDb: -36, maxDb: 0, gate: -40, up: 1, down: 2, windowMs: 600, farDb: 6, farMul: 3, kWeighted: true };

/** An 'sv-leveler' node set up from a config (null when the worklet is not on this context). */
export function leveler(ctx: BaseAudioContext, cfg: LevelerConfig): AudioWorkletNode | null {
  try {
    const node = new AudioWorkletNode(ctx, 'sv-leveler', { numberOfInputs: 1, numberOfOutputs: 1, processorOptions: { windowMs: cfg.windowMs, farDb: cfg.farDb, farMul: cfg.farMul, floorMargin: cfg.floorMargin ?? 0, floorKeep: cfg.floorKeep ?? 12, floorSeconds: cfg.floorSeconds ?? 8, kWeight: cfg.kWeighted ? kWeighting(ctx.sampleRate) : null } });
    for (const k of ['target', 'minDb', 'maxDb', 'gate', 'up', 'down'] as const) node.parameters.get(k)?.setValueAtTime(cfg[k], 0);
    return node;
  } catch {
    return null;
  }
}

export interface MixVocal {
  /** The voice after its rider and limiter — tap this for a monitor. */
  out: AudioNode;
}

/** The track's pocket EQ (see TRACK_POCKET): three biquads in a row, the same in every bus. */
export function trackPocket(ctx: BaseAudioContext): { input: AudioNode; output: AudioNode; nodes: AudioNode[] } {
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = TRACK_POCKET.hpfHz;
  hpf.Q.value = 20 * Math.log10(Math.SQRT1_2); // Butterworth (the browser takes this Q in dB)
  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = TRACK_POCKET.lowShelfHz;
  low.gain.value = TRACK_POCKET.lowShelfDb;
  const pres = ctx.createBiquadFilter();
  pres.type = 'peaking';
  pres.frequency.value = TRACK_POCKET.presenceHz;
  pres.Q.value = TRACK_POCKET.presenceQ;
  pres.gain.value = TRACK_POCKET.presenceDb;
  const makeup = ctx.createGain(); // what the pocket takes off a typical track's loudness, given back: the track lands at its target
  makeup.gain.value = dbToGain(TRACK_POCKET.makeupDb);
  hpf.connect(low).connect(pres).connect(makeup);
  return { input: hpf, output: makeup, nodes: [hpf, low, pres, makeup] };
}

/**
 * The Grand Studio (10 Dec): the music alone through a plate — a pre-delay, a low cut, an eight-line feedback delay
 * network (the reverb), a high cut, blended `wetDb` under the dry music, and a touch of air (a high shelf) on the sum
 * of the two. A delay network — four all-passes of diffusion, then eight delay lines exchanging energy through a
 * Householder matrix, each damped and breathing — not a convolver: a ConvolverNode's long partitions run on a browser
 * thread of their own that a straining machine starves (the broadcast's sound clicked in the sandbox's live e2e with
 * one), while delays, filters and gains run on the audio thread itself, continuous whatever else the machine is doing.
 * `on` false leaves the music as it was (the wet at nothing; the shelf flat).
 */
export function grandStudio(ctx: BaseAudioContext, on: boolean, cfg: typeof GRAND_STUDIO = GRAND_STUDIO): { input: AudioNode; output: AudioNode; nodes: AudioNode[]; wet: GainNode } {
  const input = ctx.createGain();
  const sum = ctx.createGain();
  const pre = ctx.createDelay(0.1);
  pre.delayTime.value = cfg.preDelayMs / 1000;
  const lowCut = ctx.createBiquadFilter();
  lowCut.type = 'highpass';
  lowCut.frequency.value = cfg.lowCutHz;
  lowCut.Q.value = 20 * Math.log10(Math.SQRT1_2);
  // The network: the music (mono into it, diffused) feeds every line; each line's output comes back to its own input,
  // damped and scaled for the decay, and to every line through a common sum (a Householder matrix: y − (2/N)·Σy — the
  // lines exchange energy, the tail turns dense); every line breathes a little (a slow sine on its length) so no mode rings.
  const fdnIn = ctx.createGain();
  fdnIn.channelCount = 1;
  fdnIn.channelCountMode = 'explicit';
  fdnIn.gain.value = cfg.inputGain;
  // The diffusion: four Schroeder all-passes in a row (v = x + g·d, d = v delayed by M, y = d − g·v: flat in level, dense
  // in time) — the early part of the tail is a wash from the first milliseconds, not a few slaps before the network fills
  // in. The feedback edge runs a quantum late (CYCLE_S), so the loop's own delay is set M − CYCLE_S and the forward tap
  // takes a second delay of exactly M (outside the loop): both arrive at M, and the two cancel as an all-pass must.
  const cycle = (128 / ctx.sampleRate);
  const diffusion: AudioNode[] = [];
  let last: AudioNode = fdnIn;
  for (const ms of cfg.diffuseMs) {
    const v = ctx.createGain();
    const loop = ctx.createDelay(0.05);
    loop.delayTime.value = Math.max(cycle, ms / 1000 - cycle);
    const tap = ctx.createDelay(0.05);
    tap.delayTime.value = ms / 1000;
    const fb = ctx.createGain();
    fb.gain.value = cfg.diffuseGain;
    const ff = ctx.createGain();
    ff.gain.value = -cfg.diffuseGain;
    const y = ctx.createGain();
    last.connect(v);
    v.connect(loop).connect(fb).connect(v);
    v.connect(tap).connect(y);
    v.connect(ff).connect(y);
    diffusion.push(v, loop, tap, fb, ff, y);
    last = y;
  }
  const lines = cfg.linesMs.map((ms, i) => {
    const delay = ctx.createDelay(0.2);
    delay.delayTime.value = ms / 1000;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = cfg.dampHz;
    damp.Q.value = 20 * Math.log10(Math.SQRT1_2);
    const fb = ctx.createGain();
    fb.gain.value = Math.pow(10, (-3 * (ms / 1000 + cycle)) / cfg.decayS); // −60 dB after decayS of round trips (each a quantum longer than the line: the feedback edge)
    delay.connect(damp).connect(fb);
    last.connect(delay);
    // The line breathes: its own slow sine on its length.
    const lfo = ctx.createOscillator();
    lfo.frequency.value = cfg.breathHz + cfg.breathStepHz * i;
    const breath = ctx.createGain();
    breath.gain.value = cfg.breathS;
    lfo.connect(breath).connect(delay.delayTime);
    lfo.start();
    return { delay, damp, fb, lfo, breath, i };
  });
  const exchange = ctx.createGain();
  exchange.gain.value = -2 / lines.length;
  for (const l of lines) {
    l.fb.connect(l.delay); // its own input back
    l.fb.connect(exchange); // and into the common sum…
  }
  for (const l of lines) exchange.connect(l.delay); // …which every line takes
  // Two ears: the odd lines to the left, the even to the right (a tail that differs between them: width, not a copy).
  const outL = ctx.createGain();
  const outR = ctx.createGain();
  for (const l of lines) l.damp.connect(l.i % 2 === 0 ? outL : outR);
  const merger = ctx.createChannelMerger(2);
  outL.connect(merger, 0, 0);
  outR.connect(merger, 0, 1);
  const highCut = ctx.createBiquadFilter();
  highCut.type = 'lowpass';
  highCut.frequency.value = cfg.highCutHz;
  highCut.Q.value = 20 * Math.log10(Math.SQRT1_2);
  const wet = ctx.createGain();
  wet.gain.value = on ? dbToGain(cfg.wetDb) : 0;
  const air = ctx.createBiquadFilter();
  air.type = 'highshelf';
  air.frequency.value = cfg.airHz;
  air.gain.value = on ? cfg.airDb : 0;
  input.connect(sum);
  input.connect(pre).connect(lowCut).connect(fdnIn);
  merger.connect(highCut).connect(wet).connect(sum);
  sum.connect(air);
  const nodes: AudioNode[] = [input, sum, pre, lowCut, fdnIn, exchange, outL, outR, merger, highCut, wet, air, ...diffusion];
  for (const l of lines) nodes.push(l.delay, l.damp, l.fb, l.lfo, l.breath);
  return { input, output: air, nodes, wet };
}

export class MixBus {
  readonly ctx: BaseAudioContext;
  /** Connect the backing track here (as it comes; `setBackingNormalization` moves it to the target). */
  readonly backingIn: GainNode;
  /** The track at its mix level (normalised, offset applied) — tap this for a monitor. */
  readonly backingOut: GainNode;
  /** The sum of track and voices before the guard and the safety stage. */
  readonly sum: GainNode;
  /** The finished mix: feed this to a recorder, an encoder, the speakers. */
  readonly output: AudioNode;
  readonly safety: SafetyStage;
  private readonly backingNorm: GainNode;
  private readonly pocket: { input: AudioNode; output: AudioNode; nodes: AudioNode[] };
  private readonly studio: { input: AudioNode; output: AudioNode; nodes: AudioNode[]; wet: GainNode };
  private readonly trackLimiter: Compressor;
  private readonly ducker: AudioWorkletNode | null;
  private readonly vocalOffset: GainNode;
  private readonly guard: AudioWorkletNode | null;
  private vocals = new Map<string, { source: AudioNode; rider: AudioWorkletNode | null; limiter: Compressor; out: GainNode; meter: AnalyserNode }>();
  private balance = { trackDb: 0, vocalDb: 0 };
  readonly workletAvailable: boolean;
  /** A meter on the track (after normalisation and offset) and on every voice (after its rider): what each source brings to the mix, in dB, for the stage's mix line. */
  private readonly backingMeter: AnalyserNode;
  private meterBuf = new Float32Array(2048);
  /** The duck as it stands (dB, ≤ 0): what the music is stepped back by right now (the lab, the stage's mix line). */
  duckDb = 0;

  constructor(ctx: BaseAudioContext, workletAvailable: boolean, opts: { ceilingDb?: number; /** The Grand Studio on the music (default on; the lab turns it off to measure the music alone). */ grandStudio?: boolean } = {}) {
    this.ctx = ctx;
    this.workletAvailable = workletAvailable;
    this.backingIn = ctx.createGain();
    this.backingNorm = ctx.createGain();
    this.backingOut = ctx.createGain();
    this.vocalOffset = ctx.createGain();
    this.sum = ctx.createGain();
    this.pocket = trackPocket(ctx);
    this.studio = grandStudio(ctx, opts.grandStudio ?? true);
    this.trackLimiter = makeCompressor(ctx, workletAvailable, { lookaheadFrames: Math.round(LIMITER_LOOKAHEAD_S * ctx.sampleRate), ramp: 0.01 });
    this.trackLimiter.set({ thresholdDb: TRACK_CEILING_DB, kneeDb: 0, ratio: LIMITER_RATIO, attackS: 0.0003, releaseS: 0.1, makeupDb: 0 }, 0);
    this.ducker = workletAvailable ? this.makeDucker() : null;
    this.backingIn.connect(this.backingNorm).connect(this.pocket.input);
    this.pocket.output.connect(this.studio.input);
    this.studio.output.connect(this.trackLimiter.input);
    if (this.ducker) {
      this.trackLimiter.output.connect(this.ducker, 0, 0);
      this.vocalOffset.connect(this.ducker, 0, 1); // the voices key the duck
      this.ducker.connect(this.backingOut);
    } else this.trackLimiter.output.connect(this.backingOut);
    this.backingOut.connect(this.sum);
    this.vocalOffset.connect(this.sum);
    this.backingMeter = ctx.createAnalyser();
    this.backingMeter.fftSize = 2048;
    this.backingOut.connect(this.backingMeter);
    this.guard = workletAvailable ? leveler(ctx, MIX_GUARD) : null;
    this.safety = safetyStage(ctx, workletAvailable, opts.ceilingDb ?? MIX_CEILING_DB);
    if (this.guard) {
      this.sum.connect(this.guard).connect(this.safety.input);
    } else {
      this.sum.connect(this.safety.input);
    }
    this.output = this.safety.output;
  }

  private makeDucker(): AudioWorkletNode | null {
    try {
      // Two inputs, so the output's channel count must be said (a worklet with more than one input is mono otherwise): the track's stereo.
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
        if (m.type === 'duck' && typeof m.gainDb === 'number') this.duckDb = m.gainDb;
      };
      return node;
    } catch {
      return null;
    }
  }

  /** How far the backing track is moved to sit at the mix target (dB) — from its measured loudness. */
  setBackingNormalization(db: number): void {
    this.backingNorm.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.05);
  }

  /** The device's Track / Vocal controls (dB), on top of the normalised mix. */
  setBalance(trackDb: number, vocalDb: number): void {
    this.balance = { trackDb, vocalDb };
    const t = this.ctx.currentTime;
    this.backingOut.gain.setTargetAtTime(dbToGain(trackDb), t, 0.03);
    this.vocalOffset.gain.setTargetAtTime(dbToGain(vocalDb), t, 0.03);
  }

  getBalance(): { trackDb: number; vocalDb: number } {
    return this.balance;
  }

  /** A voice joins the mix (through its own rider and limiter). Adding the same id again replaces the source. */
  addVocal(id: string, source: AudioNode): MixVocal {
    this.removeVocal(id);
    const rider = this.workletAvailable ? leveler(this.ctx, VOCAL_RIDER) : null;
    // The voice's own ceiling: a limiter with a short lookahead, so its loudest peak after the rider never reaches the sum
    // (its release short enough to give the level back between a voice's peaks — the density of a record's vocal).
    const limiter = makeCompressor(this.ctx, this.workletAvailable, { lookaheadFrames: Math.round(LIMITER_LOOKAHEAD_S * this.ctx.sampleRate), ramp: 0.01 });
    limiter.set({ thresholdDb: VOCAL_CEILING_DB, kneeDb: 0, ratio: LIMITER_RATIO, attackS: 0.0003, releaseS: VOCAL_LIMITER_RELEASE_S, makeupDb: 0 }, 0);
    const out = this.ctx.createGain();
    if (rider) source.connect(rider).connect(limiter.input);
    else source.connect(limiter.input);
    limiter.output.connect(out);
    out.connect(this.vocalOffset);
    const meter = this.ctx.createAnalyser();
    meter.fftSize = 2048;
    out.connect(meter);
    this.vocals.set(id, { source, rider, limiter, out, meter });
    return { out };
  }

  /** A voice's source replaced on the spot (15 Dec: the review's vocal moved on its timeline): its rider and limiter keep their state. */
  swapVocal(id: string, source: AudioNode): boolean {
    const v = this.vocals.get(id);
    if (!v) return false;
    try {
      v.source.disconnect(v.rider ?? v.limiter.input);
    } catch {
      /* already gone */
    }
    source.connect(v.rider ?? v.limiter.input);
    v.source = source;
    return true;
  }

  removeVocal(id: string): void {
    const v = this.vocals.get(id);
    if (!v) return;
    this.vocals.delete(id);
    try {
      v.source.disconnect(v.rider ?? v.limiter.input);
    } catch {
      /* already gone */
    }
    v.rider?.disconnect();
    v.limiter.disconnect();
    v.out.disconnect();
    v.meter.disconnect();
  }

  private readDb(meter: AnalyserNode): number {
    meter.getFloatTimeDomainData(this.meterBuf);
    let sum = 0;
    for (let i = 0; i < this.meterBuf.length; i++) sum += this.meterBuf[i]! * this.meterBuf[i]!;
    return Math.max(-100, 20 * Math.log10(Math.sqrt(sum / this.meterBuf.length) + 1e-6));
  }

  /** What each source brings to the mix right now (dBFS over the last 43 ms; -100 when nothing): the track and every voice by id. */
  levels(): { track: number; vocals: Record<string, number> } {
    const vocals: Record<string, number> = {};
    for (const [id, v] of this.vocals) vocals[id] = this.readDb(v.meter);
    return { track: this.readDb(this.backingMeter), vocals };
  }

  get vocalIds(): string[] {
    return [...this.vocals.keys()];
  }

  dispose(): void {
    for (const id of this.vocalIds) this.removeVocal(id);
    for (const n of [this.backingIn, this.backingNorm, ...this.pocket.nodes, ...this.studio.nodes, this.backingOut, this.vocalOffset, this.sum, this.safety.output]) n.disconnect();
    this.trackLimiter.disconnect();
    this.ducker?.disconnect();
    this.guard?.disconnect();
    this.safety.limiter.disconnect();
  }
}
