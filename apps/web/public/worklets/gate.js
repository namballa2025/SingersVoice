// SingersVoice — AudioWorklet 'sv-gate': the voice gate — a downward expander that lets the VOICE through and
// turns everything else down: the room (the hiss of a phone's mic, a fan, the street) and, since 24 Nov, the
// singer's own breaths and the noises of the microphone between phrases, however loud they are — and, since
// 15 Dec, a noise suppressor that takes the microphone's own hiss and whine out from under the voice while it sings.
//
// A level alone cannot tell a breath from a soft phrase — a breath taken close to the microphone is as loud as
// quiet singing, and the chain behind this stage (the compressor's makeup, the parallel compressor, the rider,
// the mix bus's rider) lifts whatever passes until a breath in an interlude stands as loud as a sung line. So
// the gate opens on EVIDENCE OF A VOICE and closes without it:
//
//   · voiced: the input is periodic — a normalized autocorrelation (NSDF, the pitch tracker's measure) on a
//     decimated copy (12 kHz, a 32 ms window, 75 Hz–1 kHz) finds a clear period. Every sung vowel is; a
//     breath, a fan, a handling noise never are;
//   · loud: the level stands within `loudUnder` dB of the voice's own recent level (`singRef`, the level the
//     voiced moments reached, falling slowly) — a shout, a growl, a strong consonant at the singing level
//     (a breath taken close to the microphone stands 6–20 dB under it: never this);
//   · bright: the energy is mostly above 4 kHz and the level near the voice's (a sibilant: an "s", an "sh" starting a word);
//   · a transient: the level jumps `transientDb` within one hop (a plosive, the first syllable).
//   Each of these must also stand `offset` dB over the room (the floor: down at once to a quieter moment, up slowly
//   — and, 15 Dec, never up while a voice is heard, so a long phrase cannot lift the floor into itself; the old
//   escape for that, a level over −34 dBFS counting as singing whatever the floor, let a loud microphone's hiss
//   through: the owner's recording of 15 Dec opened on ten seconds of static at the level of the singing).
//
// With evidence the gate is open (gain 0 dB, reached in `attack`); voiced evidence holds it open `hold` s more
// (the tail of a word, the "s" at its end); the other kinds hold it a few tens of ms. Without any, the gain goes
// down to −`range` dB over `release` — a breath that starts right after a phrase is turned down from a few
// hundred ms into it, a breath in a break is turned down whole, a sung phrase that follows opens it within
// milliseconds. An expander, not a cut: at the default range (18 dB) a breath is softened out of the way, not
// chopped, and a sung phrase that this stage somehow doubts is softened at worst.
//
// 16 Dec (the owner's recording of that night — a desk microphone on speakers, key presses and mouse clicks as bangs
// in the gaps, quiet lines cut): the 'loud', 'bright' and 'transient' rules count only WITHIN A PHRASE — within
// `PHRASE_S` of a voiced hop — because a click, a thump, a key press between phrases is never a voice and nothing that
// follows it says otherwise; a phrase's own consonants (an "s", a "t", a "k" between vowels) are still let through at
// once, and a phrase's first plosive is softened for the few milliseconds until its vowel opens the gate on one clear
// hop. The floor rises only OUTSIDE a phrase (16 Dec; from 15 Dec it stood still while a hop was voiced): music from the
// room's speakers, periodic for most of its length, no longer lifts the floor to itself in its unvoiced moments and
// then shuts the gate on the singer. A clear period (`CLARITY_CLEAR`) stands as a voice `VOICED_OVER_ROOM_DB` over
// the floor, not the full `offset`: a quiet line on a loud microphone's hiss is a voice. The suppressor learns the noise
// only from hops with no period at all, outside a phrase, within `NS_LEARN_OVER_FLOOR_DB` of the floor — never a
// voice the gate happened to doubt. A steady tone has to sit `STEADY_UNDER_SING_DB` under the singer's own level: a
// held straight note is a singer, a machine's whine is far under them — the period is measured to a fraction of a
// sample for it (a parabola over the NSDF peak), since a whole-sample period hides the drift of a held note at a
// higher pitch; and a tone found once is known: back at its level and period it is steady at once. Should a sung note
// ever be taken for a tone, the gate is shut only while that note holds its level within STEADY_FREE_DB — the next
// syllable frees it and the floor goes back to what it was (a tone that the level leaves UPWARD was not the room).
//
// Until a voice has been heard (10 Dec) only the voiced rule and a dark transient open the gate, and it starts closed:
// the "loud" and "bright" rules measure against the voice's own level, and before any voice they measured
// against a guess — the owner's recording of 9 Dec opened with half a second of the microphone's hiss (a
// Bluetooth earphone's) at the level of the singing, lifted by every stage behind the gate. 15 Dec: before any voice
// the voiced rule also wants an ONSET — the level up `ONSET_DB` on the quietest of the last third of a second: a voice
// begins; a whine that was there when the stage started never began (the 15 Dec recording's microphone carried a
// steady 1 kHz tone — periodic, so "voiced", so the gate stood open on it from the first frame).
//
// A STEADY TONE (15 Dec) is not a voice either, whenever it comes: a period within `STEADY_PERIOD` and a level within
// `STEADY_LEVEL_DB` of themselves over a third of a second, for `STEADY_S` on end — a machine's whine, a monitor's
// coil, a USB line's 1 kHz; a singer's straightest note wavers more — closes the gate, and the floor is raised to the
// tone (it is the room): from then on a voice has to stand `offset` over it, as over any room.
//
// THE NOISE SUPPRESSOR (15 Dec): the gate's own work is between the phrases; the hiss and whine of a poor microphone
// also sit under the voice while it sings, between its harmonics, and every stage behind lifts them with it. So the
// stage runs a short-time spectrum (128 frames, hop 64, a root-Hann window in and out — 128 frames of delay, 2.7 ms,
// the only delay this stage adds: an overlap-add stream is a frame late, whatever its hop) and learns the noise's spectrum while the gate is closed and the input is at its
// floor (never a breath, never a voice), then takes it out of every frame with a decision-directed Wiener gain per bin
// (Ephraim–Malah's smoothing of the a-priori SNR, `DD`: no musical noise), never deeper than `NS_FLOOR_DB`: the voice's
// harmonics stand far over the noise and pass untouched; the bins between them, where only noise is, go down by up to
// 15 dB; a clean microphone's noise is too quiet to learn as anything and nothing is changed. The gate's gain is applied
// after, on the delayed signal, so the two stay in time.
//
// The stage also measures the microphone's bandwidth (10 Dec): the energy above 11 kHz against the energy above
// 2 kHz, hop by hop (eighth-order Butterworth high-passes: a phone line's 7.5 kHz edge leaks under −24 dB into the
// top band, a dark voice's harmonics under 1 kHz leak under −55 dB into the reference band), on hops whose
// reference band carries at least −75 dBFS (a sound with nothing over 2 kHz says nothing about the microphone); the
// 90th percentile over the last six seconds is `bandRatio` in the report. A microphone in a phone-call line (a
// Bluetooth headset in hands-free mode: a 16 kHz codec, nothing over 7.5 kHz) reads under 0.01; any real
// microphone, in its noise alone, reads far over it — engine.ts calls it narrowband and the chain adapts.
//
// Parameters (k-rate): enabled (0 bypasses the gate and the suppressor; the delay stays), range dB, offset dB,
// thresholdMax dB (unused since 15 Dec, kept for older callers), hold s, attack s, release s, loudUnder dB,
// transientDb. Latency: FRAME (128) frames. Reports { type: 'gate', floorDb, gainDb, voiced, singRef, heardVoice, bandRatio,
// bandHops, noiseDb, nsDb, steady, delayFrames } four times a second.

const DECIM = 4; // 48 kHz → 12 kHz
const WIN = 384; // the analysis window, decimated samples (32 ms at 48 kHz)
const HOP = 64; // decimated samples between analyses (256 frames: 5.3 ms)
const CLARITY = 0.6; // NSDF over this: a period, a voice
const CLARITY_FIRST = 0.8; // …and over this on one hop alone, before any voice has been heard: the take's first word, at once
const LAG_AGREE = 0.1; // the period found within this (fraction) of the last hop's: a voice holds its period for many hops; noise's chance peaks land anywhere
const SHORT_HOLD_S = 0.06; // the hold after unvoiced evidence (a transient, a sibilant, a loud moment)
const SING_REF_FALL_DB_PER_S = 2;
/** Where the voice's recent level starts (a leveled microphone's singing sits at −22…−30 dBFS RMS) and the least it falls to in a long break — so a breath or a noise before the first phrase is never "loud". */
const SING_REF_START = -30;
const SING_REF_MIN = -45;
const HF_RATIO = 0.6; // bright: this much of the hop's energy above the high-pass…
const BRIGHT_UNDER_DB = 12; // …and within this of the voice's recent level (an "s" starts a word at nearly the vowel's level; a breath's hiss sits far under it)
const BAND_HZ = 11000; // the bandwidth measure: energy above this against energy above BAND_REF_HZ (8th-order high-passes)
const BAND_REF_HZ = 2000;
const BAND_SECONDS = 6; // …over the last this many seconds (its 90th percentile)
const BAND_MIN_DB = -75; // hops whose energy above BAND_REF_HZ is quieter than this say nothing about the microphone
// 15 Dec: the onset a first voice must show, the steadiness no voice has, the suppressor's frame and depth.
const RING_HOPS = 60; // the last third of a second of hops (5.3 ms each): the onset's and the steadiness' window
const ONSET_DB = 6; // before any voice: a voiced hop counts only this far over the quietest hop of the window…
const LIVELY_PERIOD = 0.01; // …or when the window's periods have moved this much (a voice's vibrato, its drift)…
const LIVELY_LEVEL_DB = 1.5; // …or its levels this much: a voice already singing when the stage starts is alive; a whine is not
const TAIL_S = 0.3; // a note is followed down toward the room for this long after its last voiced hop…
const TAIL_OVER_ROOM_DB = 2; // …needing only this over the floor (not `offset`): a phrase's quiet end, a held note's fade
const STEADY_PERIOD = 0.0015; // a period within this (fraction: 2.6 cents) of itself over the window (16 Dec: 0.15 %, was 0.4 % — measured to a fraction of a sample now; a singer's steadiest note drifts more)…
const STEADY_LEVEL_DB = 2; // …and a level within this (dB; 16 Dec: 2, was 0.5 — a hiss under the tone jitters its level by half a decibel)…
const STEADY_S = 1.5; // …for this long: a machine's tone
const STEADY_FREE_DB = 2; // the steady tone is let go of when the level leaves it by this (a voice over it)
const STEADY_DIP = 0.9; // …and (16 Dec) it is a TONE: the NSDF half a period in is this deep below zero (a sine's is −1: its fundamental holds all but a twentieth of the energy; a sung note's even harmonics lift it — the 128-bin purity reads high for any low voice, so the dip decides)
const STEADY_KNOWN_DB = 2; // a tone found once is known: back at its level (within this) and period, it is steady at once, no second wait
const STEADY_KNOWN_PERIOD = 0.01;
// 16 Dec: a phrase, a clear period near the room, and what the suppressor may learn from.
const PHRASE_S = 0.6; // the loud, bright and transient rules count only this long after a voiced hop: within a phrase, never between phrases
const CLARITY_CLEAR = 0.75; // a period this clear is a voice VOICED_OVER_ROOM_DB over the floor; a fainter one needs the full `offset`
const VOICED_OVER_ROOM_DB = 4;
const NS_LEARN_CLARITY = 0.35; // the noise is learnt only from hops whose period finder saw nothing like a period (a hiss reads under 0.25; music in the room, a voice, far over)…
const NS_LEARN_RUN = 10; // …and only once that has held for this many hops on end (53 ms): music changing chord reads low for a hop or two while the window straddles both, and is no noise…
const NS_LEARN_CLOSED_S = 2; // …or, whatever its period, once the gate has been shut this long on end (and from the start until a first voice is heard): a whine the gate rejected (no onset, steady) is periodic and IS the noise; music or a doubted voice between phrases is learnt only through a long break
const SUSTAIN_HOPS = 6; // outside a phrase a loud or bright sound counts once it has lasted this many hops (32 ms) within SUSTAIN_DB of its loudest: a word's "s", never a click's ring
const SUSTAIN_DB = 6;
const OUT_OF_PHRASE_OVER_ROOM_DB = 18; // …and (16 Dec, 13:33) stands this far over the floor: the loud and bright rules measure against the voice's recent level, which falls between phrases (SING_REF_FALL) toward SING_REF_MIN — on a quiet microphone (the owner's QuadCast: the voice at −30 dBFS raw, the room at −60) it fell to where a breath, a whisper, the room's own hiss passed them, and the chain's gains and the mix's rider lifted that hiss to the singing's level: the "static" before the first line of every take. A word's "s" or a shout starting a phrase stands 20 dB and more over any room
const DEEP_DB = 12; // outside a phrase the shut gate goes this much deeper than its range: the stages behind (the parallel compressor's makeup, the rider's lift) bring a softened click halfway back; a breath right after a phrase still gets the range alone
const FRAME = 128; // the suppressor's frame (its delay: 2.7 ms at 48 kHz)…
const FHOP = 64; // …and hop
const NS_FLOOR_DB = -15; // the deepest the suppressor goes in any bin
const DD = 0.98; // the decision-directed smoothing of the a-priori SNR
const NS_LEARN_S = 1; // the noise model's time constant (the same up and down: a one-sided follower would read the noise low)
const NS_LEARN_OVER_FLOOR_DB = 6; // learnt only while the input is within this of its floor (a breath stands over it; 16 Dec: 6, was 10 — a quiet line is never learnt)
const FLOOR_WARM_S = 0.2; // the stage's first fifth of a second (and a reset's): nothing opens the gate meanwhile, and — unless a clear voice was in it — the quietest moment of it is the floor to start from
const FLOOR_SETTLE_S = 2; // the floor then climbs fast (FLOOR_SETTLE_DB_PER_S) for this long: a loud room is the room within half a second
const FLOOR_SETTLE_DB_PER_S = 60;
const NS_INIT_HOPS = 15; // the first learning hops fill the model fast

class SvGateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'range', defaultValue: 18, minValue: 0, maxValue: 60, automationRate: 'k-rate' },
      { name: 'offset', defaultValue: 8, minValue: 0, maxValue: 30, automationRate: 'k-rate' },
      { name: 'thresholdMax', defaultValue: -34, minValue: -80, maxValue: 0, automationRate: 'k-rate' },
      { name: 'hold', defaultValue: 0.15, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 0.003, minValue: 0.0005, maxValue: 0.1, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 0.18, minValue: 0.01, maxValue: 3, automationRate: 'k-rate' },
      { name: 'loudUnder', defaultValue: 3, minValue: 0, maxValue: 30, automationRate: 'k-rate' },
      { name: 'transientDb', defaultValue: 10, minValue: 1, maxValue: 40, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.rms2 = 0; // the detector's mean square (~4 ms)
    this.floorDb = -60; // the room, tracked
    this.gainDb = -60; // the expander's gain now (≤ 0): closed until a voice (the range is never past 60)
    this.heardVoice = false; // a voice has been heard since the stage started: the loud and bright rules apply
    this.floorRiseDbPerS = 2;
    this.startedClock = 0; // the clock at the start or the last reset (the floor settles fast after it)
    this.warmEnd = Math.round(FLOOR_WARM_S * sampleRate); // the warm-up's end (this.clock)
    this.warmMin = Infinity; // the quietest 4 ms of the warm-up: the floor it ends with…
    this.warmVoiced = false; // …unless a clear voice (a period of CLARITY_FIRST) was heard in it: then the room is not known yet
    this.reportLeft = 0;
    // The decimated copy for the period finder.
    this.det = new Float32Array(WIN * 2);
    this.detPos = 0;
    this.decAcc = 0;
    this.decCount = 0;
    this.hopCount = 0;
    this.lin = new Float32Array(WIN);
    this.minLag = Math.max(3, Math.round(sampleRate / DECIM / 1000)); // 1 kHz (the table starts one lag under it, so a peak right at it is found)
    this.maxLag = Math.min(WIN - 2, Math.round(sampleRate / DECIM / 75)); // 75 Hz
    this.nsdf = new Float32Array(this.maxLag + 2);
    // The hop's own measures.
    this.hopX2 = 0; // energy of the hop (full rate)
    this.hopH2 = 0; // energy of the hop above the high-pass
    this.hopN = 0;
    this.hp = 0;
    this.hpPrev = 0;
    this.hpA = Math.exp((-2 * Math.PI * 4000) / sampleRate); // one-pole high-pass at 4 kHz
    // The bandwidth measure's filters: eighth-order Butterworth high-passes (48 dB/octave) — at BAND_HZ a phone line's
    // 7.5 kHz edge, half an octave under it, leaks ≤ −24 dB; at BAND_REF_HZ a dark voice's harmonics under 1 kHz leak
    // ≤ −55 dB (they do not make a reference band: a synthetic tone with nothing over 1 kHz is judged nothing).
    this.bandHi = butterworthHp(BAND_HZ, sampleRate, 8);
    this.bandRef = butterworthHp(BAND_REF_HZ, sampleRate, 8);
    this.hopB2 = 0; // the hop's energy above BAND_HZ
    this.hopR2 = 0; // …and above BAND_REF_HZ
    const hopsPerSecond = sampleRate / (HOP * DECIM);
    this.bandRing = new Float32Array(Math.round(BAND_SECONDS * hopsPerSecond)).fill(-1); // −1: no reading yet
    this.bandPos = 0;
    this.bandHops = 0;
    this.bandSorted = new Float32Array(this.bandRing.length);
    this.prevHopDb = -120;
    this.singRef = SING_REF_START; // the voice's own recent level (dB RMS of the hop)
    this.lastPeriod = 0;
    this.lastVoicedClock = -1e9; // when the last voiced hop was (this.clock)
    this.clarity = 0;
    this.voiced = false;
    this.evidence = false;
    this.holdUntil = 0; // in frames (this.clock)
    this.clock = 0;
    // 15 Dec: the window of recent hops (level, period) for the onset rule and the steady-tone rule.
    this.levelRing = new Float32Array(RING_HOPS).fill(-120);
    this.periodRing = new Float32Array(RING_HOPS);
    this.ringPos = 0;
    this.ringFilled = 0;
    this.steadyHops = 0;
    this.steadyNeeded = Math.round(STEADY_S * hopsPerSecond);
    this.steady = false;
    this.steadyDb = -120;
    this.steadyPeriod = 0;
    this.floorBeforeSteady = -60; // the floor before a steady tone raised it
    this.steadyTones = 0; // how many steady tones have been found and made the room (the report)
    this.purity = 0; // the last frame's share of energy in its three loudest adjacent bins
    this.halfDip = 0; // how far below zero the NSDF is half a period in (a sine: 1; a voice: near 0 or less)
    this.hopLevelDb = -120;
    this.inPhrase = false; // within PHRASE_S of a voiced hop (16 Dec)
    this.openedBy = { voiced: 0, loud: 0, bright: 0, transient: 0 }; // openings of a shut gate, by the rule that opened it (reported; the log)
    this.loudRun = 0; // consecutive loud hops within SUSTAIN_DB of the run's loudest (16 Dec)
    this.loudRunMax = -120;
    this.brightRun = 0; // …and bright ones
    this.brightRunMax = -120;
    this.hopClarity = 0; // the last hop's clarity, for the suppressor's learning
    this.quietRun = 0; // hops on end with no period at all (the suppressor learns only in a long enough run)
    this.closedSince = 0; // the clock when the gate last shut (the suppressor learns anything after a long enough shut)
    // 15 Dec: the noise suppressor — a 256-frame STFT at hop 128 (the stage's delay), root-Hann in and out.
    this.inRing = new Float32Array(FRAME); // the last FRAME input samples
    this.inPos = 0;
    this.inCount = 0; // samples since the last hop
    this.re = new Float32Array(FRAME);
    this.im = new Float32Array(FRAME);
    this.win = new Float32Array(FRAME);
    for (let i = 0; i < FRAME; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME)); // periodic root-Hann: OLA at 50 % sums to 1
    this.cosT = new Float32Array(FRAME / 2);
    this.sinT = new Float32Array(FRAME / 2);
    for (let i = 0; i < FRAME / 2; i++) {
      this.cosT[i] = Math.cos((2 * Math.PI * i) / FRAME);
      this.sinT[i] = Math.sin((2 * Math.PI * i) / FRAME);
    }
    this.rev = new Uint16Array(FRAME);
    for (let i = 0, bits = Math.log2(FRAME); i < FRAME; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.bins = FRAME / 2 + 1;
    this.noise = new Float32Array(this.bins); // the noise's power per bin (0: nothing learnt)
    this.learned = 0; // learning hops so far
    this.prevClean = new Float32Array(this.bins); // last frame's clean power estimate per bin (G² · P)
    this.gains = new Float32Array(this.bins);
    this.pow = new Float32Array(this.bins);
    this.ola = new Float32Array(FRAME); // the overlap-add accumulator
    this.olaPos = 0;
    this.outRing = new Float32Array(FRAME * 2); // samples ready to leave
    this.outHead = 0;
    this.outTail = FRAME - FHOP; // primed with FRAME − FHOP zeros: with the hop's own wait the stream is one frame late
    this.outCount = FRAME - FHOP;
    this.gainRing = new Float32Array(FRAME).fill(-60); // the expander's gain, delayed by the suppressor's FRAME
    this.gainPos = 0;
    this.nsAlpha = 1 - Math.exp(-FHOP / (NS_LEARN_S * sampleRate));
    this.dd = Math.pow(DD, FHOP / 128); // the decision-directed smoothing, as set for a 128-frame hop
    this.nsFloor = Math.pow(10, NS_FLOOR_DB / 20);
    this.nsSumIn = 0; // for the report: energy in and out of the suppressor over the period
    this.nsSumOut = 0;
    this.open = false;
    // Another microphone (engine.ts): the bandwidth readings and the voice heard start over.
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'reset') {
        this.bandRing.fill(-1);
        this.bandPos = 0;
        this.bandHops = 0;
        this.heardVoice = false;
        this.singRef = SING_REF_START;
        this.gainDb = -60;
        this.noise.fill(0);
        this.learned = 0;
        this.prevClean.fill(0);
        this.steady = false;
        this.steadyHops = 0;
        this.steadyTones = 0;
        this.levelRing.fill(-120);
        this.ringFilled = 0;
        this.startedClock = this.clock;
        this.warmEnd = this.clock + Math.round(FLOOR_WARM_S * sampleRate);
        this.floorDb = -60;
        this.warmMin = Infinity;
        this.warmVoiced = false;
        this.inPhrase = false;
        this.hopClarity = 0;
        this.quietRun = 0;
        this.closedSince = this.clock;
        this.lastVoicedClock = -1e9;
        this.loudRun = 0;
        this.brightRun = 0;
      }
    };
  }

  /** One hop of the decimated copy is in: the period (decimated samples) found in the last WIN samples, 0 when there is none. */
  _period() {
    const n = WIN;
    const det = this.det;
    const lin = this.lin;
    const start = (this.detPos - n + det.length) % det.length;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      const v = det[(start + i) % det.length];
      lin[i] = v;
      energy += v * v;
    }
    if (energy / n < 1e-9) return 0; // −90 dB: nothing to find a period in
    const nsdf = this.nsdf;
    const minLag = this.minLag;
    const maxLag = this.maxLag;
    for (let tau = minLag - 1; tau <= maxLag; tau++) {
      let acf = 0;
      let m = 0;
      for (let i = 0; i + tau < n; i++) {
        const a = lin[i];
        const b = lin[i + tau];
        acf += a * b;
        m += a * a + b * b;
      }
      nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
    }
    // The first key maximum over 0.8 of the global one (McLeod): its clarity says whether this is a voice.
    let globalMax = 0;
    for (let tau = minLag; tau <= maxLag; tau++) if (nsdf[tau] > globalMax) globalMax = nsdf[tau];
    this.clarity = globalMax;
    if (globalMax < CLARITY) return 0;
    const threshold = 0.8 * globalMax;
    for (let tau = minLag; tau < maxLag; tau++) {
      if (nsdf[tau] > nsdf[tau - 1] && nsdf[tau] >= nsdf[tau + 1] && nsdf[tau] >= threshold) {
        if (nsdf[tau] < CLARITY) return 0;
        // The peak to a fraction of a sample (a parabola through its three points): a held note's drift shows.
        const a = nsdf[tau - 1];
        const b = nsdf[tau];
        const c = nsdf[tau + 1];
        const d = a - 2 * b + c;
        const period = d < 0 ? tau + (0.5 * (a - c)) / d : tau;
        // The NSDF half a period in (16 Dec): a sine's is −1, a voice's harmonics hold it up. Computed here — half a
        // period of a high tone is under minLag, where the table does not reach.
        const half = Math.max(1, Math.round(period / 2));
        let acf = 0;
        let m = 0;
        for (let i = 0; i + half < n; i++) {
          const u = lin[i];
          const v = lin[i + half];
          acf += u * v;
          m += u * u + v * v;
        }
        this.halfDip = m > 0 ? (-2 * acf) / m : 0;
        return period;
      }
    }
    return 0;
  }

  /** The end of a hop: the evidence for this one, and the hold it earns. */
  _analyse(parameters) {
    const hopDb = this.hopN ? 10 * Math.log10(this.hopX2 / this.hopN + 1e-12) : -120;
    const hfRatio = this.hopX2 > 0 ? this.hopH2 / this.hopX2 : 0;
    // Over the room: `offset` dB over the floor. (15 Dec: no escape over it — the floor no longer rises while a voice
    // is heard, so a long phrase never lifts it into itself; see process().) A note that is going (voiced within TAIL_S)
    // is followed down to TAIL_OVER_ROOM_DB over the floor: its quiet end, its fade, stay a voice.
    const overRoom = hopDb >= this.floorDb + parameters.offset[0];
    const tail = this.clock - this.lastVoicedClock < TAIL_S * sampleRate;
    const inPhrase = this.clock - this.lastVoicedClock < PHRASE_S * sampleRate;
    const tailOver = tail && hopDb >= this.floorDb + TAIL_OVER_ROOM_DB; // a note going: followed down to just over the room
    const nearRoom = hopDb >= this.floorDb + VOICED_OVER_ROOM_DB; // a clear period stands this far over the room (16 Dec)
    // Voiced: a period found now and in the hop before, the two agreeing — a voice keeps its period; noise's chance peaks do not.
    // (over the room as well: a fan's blade tone, a fridge, music playing in the room are periodic too — but they ARE
    // the room, at its floor; a voice stands over it)
    // (16 Dec: the period is looked for on every hop that carries anything — the suppressor's learning asks every hop's
    // clarity, so that music in the room, periodic in its quiet moments too, is never learnt as the noise)
    this.clarity = 0;
    const found = hopDb > -70 ? this._period() : 0;
    this.hopClarity = this.clarity;
    this.quietRun = this.clarity < NS_LEARN_CLARITY ? this.quietRun + 1 : 0;
    const period = found > 0 && (overRoom || tailOver || (nearRoom && this.clarity >= CLARITY_CLEAR)) ? found : 0;
    if (this.clock < this.warmEnd && period > 0 && this.clarity >= CLARITY_FIRST) this.warmVoiced = true;
    // The window of recent hops: the quietest of them (the onset rule) and how steady they have been (the tone rule).
    const ring = this.levelRing;
    const pring = this.periodRing;
    let minDb = Infinity;
    let maxDb = -Infinity;
    let minP = Infinity;
    let maxP = -Infinity;
    let nP = 0; // hops of the window with a period
    const filled = this.ringFilled;
    for (let i = 0; i < filled; i++) {
      const l = ring[i];
      if (l < minDb) minDb = l;
      if (l > maxDb) maxDb = l;
      const p = pring[i];
      if (p > 0) {
        nP++;
        if (p < minP) minP = p;
        if (p > maxP) maxP = p;
      }
    }
    ring[this.ringPos] = hopDb;
    pring[this.ringPos] = period;
    this.ringPos = (this.ringPos + 1) % RING_HOPS;
    if (this.ringFilled < RING_HOPS) this.ringFilled++;
    // Two agreeing hops — or, before any voice has been heard, one hop of a very clear period (CLARITY_FIRST): the first
    // word of a take opens the gate within a hop, as the transient rule did before 10 Dec (a noise burst's chance peak
    // is never this clear). Before any voice the hop must also be an onset: a voice begins, a whine was always there.
    // Before any voice: an onset (the level up on the window's quietest), or a window that is alive (periods or levels on
    // the move, as a voice's always are — one already singing when the stage starts has no onset to show).
    const lively = filled >= RING_HOPS && ((nP >= RING_HOPS / 2 && maxP - minP > LIVELY_PERIOD * minP) || maxDb - minDb > LIVELY_LEVEL_DB);
    const onset = this.heardVoice || (filled >= 4 && hopDb - minDb >= ONSET_DB) || lively;
    // 16 Dec: one hop of a very clear period also opens a CLOSED gate (a phrase's first vowel, 5 ms sooner — its plosive
    // before it is only softened, never a bang; see the transient rule).
    let voiced = this.clock >= this.warmEnd && period > 0 && onset && ((this.lastPeriod > 0 && Math.abs(period - this.lastPeriod) <= LAG_AGREE * period) || ((!this.heardVoice || !this.open) && this.clarity >= CLARITY_FIRST));
    this.lastPeriod = period;
    // A steady tone: the window's periods within STEADY_PERIOD of each other and its levels within STEADY_LEVEL_DB, all
    // of them voiced, for STEADY_S on end — a machine, not a singer. It closes the gate and becomes the room.
    const tonal = this.halfDip >= STEADY_DIP;
    const known = this.steadyTones > 0 && period > 0 && tonal && Math.abs(hopDb - this.steadyDb) <= STEADY_KNOWN_DB && Math.abs(period - this.steadyPeriod) <= STEADY_KNOWN_PERIOD * this.steadyPeriod;
    if (this.steady) {
      // Let go of it when the level leaves the tone (a voice over it) or the period does.
      if (Math.abs(hopDb - this.steadyDb) > STEADY_FREE_DB || period === 0 || Math.abs(period - this.steadyPeriod) > 0.02 * this.steadyPeriod) {
        this.steady = false;
        this.steadyHops = 0;
        // Left upward (a voice over the tone — or a sung note that was no tone): the floor it raised goes back to the room before it.
        if (hopDb > this.steadyDb && this.floorDb > this.floorBeforeSteady) this.floorDb = this.floorBeforeSteady;
      } else voiced = false;
    } else if (voiced && (known || (tonal && filled >= RING_HOPS && nP >= RING_HOPS - 2 && maxP - minP <= STEADY_PERIOD * minP && maxDb - minDb <= STEADY_LEVEL_DB))) {
      if (known || ++this.steadyHops >= this.steadyNeeded) {
        this.steady = true;
        this.steadyHops = 0;
        if (!known) this.steadyTones++;
        this.steadyDb = hopDb;
        this.steadyPeriod = period;
        this.floorBeforeSteady = this.floorDb;
        if (hopDb > this.floorDb) this.floorDb = hopDb; // the tone is the room now
        voiced = false;
      }
    } else this.steadyHops = 0;
    const hopS = (HOP * DECIM) / sampleRate;
    this.singRef = Math.max(SING_REF_MIN, this.singRef - SING_REF_FALL_DB_PER_S * hopS);
    if (voiced && hopDb > this.singRef) this.singRef = hopDb;
    if (voiced) {
      this.heardVoice = true;
      this.lastVoicedClock = this.clock;
    }
    // Loud and bright measure against the voice's own level: before a voice has been heard there is none to measure against.
    // …and (16 Dec) only within a phrase: a voiced hop within PHRASE_S — this one counts, so a phrase's first vowel makes the
    // consonants right after it evidence; a click, a thump, a key press between phrases is turned down like the room.
    // Outside a phrase a loud or a bright sound still counts once it has LASTED (SUSTAIN_HOPS within SUSTAIN_DB of its
    // loudest): a word's "s" or "sh" before its vowel, a shout — a key's ring, a mouse click, a thump are over in a hop or
    // two and never reach it; what they cost such a word is its first 32 ms at the room's gain.
    const phrase = voiced || inPhrase;
    const loudNow = this.heardVoice && overRoom && hopDb >= this.singRef - parameters.loudUnder[0];
    const brightNow = this.heardVoice && overRoom && hfRatio >= HF_RATIO && hopDb >= this.singRef - BRIGHT_UNDER_DB;
    if (loudNow && hopDb >= this.loudRunMax - SUSTAIN_DB) {
      this.loudRun++;
      if (hopDb > this.loudRunMax) this.loudRunMax = hopDb;
    } else {
      this.loudRun = loudNow ? 1 : 0;
      this.loudRunMax = loudNow ? hopDb : -120;
    }
    if (brightNow && hopDb >= this.brightRunMax - SUSTAIN_DB) {
      this.brightRun++;
      if (hopDb > this.brightRunMax) this.brightRunMax = hopDb;
    } else {
      this.brightRun = brightNow ? 1 : 0;
      this.brightRunMax = brightNow ? hopDb : -120;
    }
    const farOverRoom = hopDb >= this.floorDb + OUT_OF_PHRASE_OVER_ROOM_DB;
    const loud = loudNow && (phrase || (this.loudRun >= SUSTAIN_HOPS && farOverRoom));
    const bright = brightNow && (phrase || (this.brightRun >= SUSTAIN_HOPS && farOverRoom));
    // A transient opens the gate at once within a phrase (a syllable's plosive, a word's "t") — before 16 Dec at any time
    // (before the first voice only a dark one): a plosive that starts a phrase is softened for the few ms until its vowel.
    const transient = phrase && overRoom && hopDb - this.prevHopDb >= parameters.transientDb[0] && hopDb > -50 && (this.heardVoice || hfRatio < HF_RATIO);
    this.prevHopDb = hopDb;
    this.voiced = voiced;
    this.inPhrase = phrase;
    this.evidence = this.clock >= this.warmEnd && (voiced || loud || bright || transient);
    // What opened a shut gate (the log, 16 Dec 13:33: which rule let the room in before the first line).
    if (this.evidence && !this.open && this.clock >= this.holdUntil) this.openedBy[voiced ? 'voiced' : loud ? 'loud' : bright ? 'bright' : 'transient']++;
    if (voiced) this.holdUntil = this.clock + Math.round(parameters.hold[0] * sampleRate);
    else if (this.evidence) this.holdUntil = Math.max(this.holdUntil, this.clock + Math.round(SHORT_HOLD_S * sampleRate));
    // The bandwidth: this hop's ratio into the ring — only where the reference band itself carries something (a sound
    // with nothing above 2 kHz at all, a hum, a synthetic tone, says nothing about the microphone either way).
    const refDb = this.hopR2 > 0 && this.hopN > 0 ? 10 * Math.log10(this.hopR2 / this.hopN) : -Infinity;
    if (refDb > BAND_MIN_DB) {
      this.bandRing[this.bandPos] = this.hopB2 / this.hopR2;
      this.bandPos = (this.bandPos + 1) % this.bandRing.length;
      this.bandHops++;
    }
    this.hopX2 = 0;
    this.hopH2 = 0;
    this.hopB2 = 0;
    this.hopR2 = 0;
    this.hopN = 0;
  }

  /** The 90th percentile of the bandwidth ratios on hand (−1 with none). */
  _bandRatio() {
    let n = 0;
    for (let i = 0; i < this.bandRing.length; i++) if (this.bandRing[i] >= 0) this.bandSorted[n++] = this.bandRing[i];
    if (n < 20) return -1;
    const arr = this.bandSorted.subarray(0, n);
    arr.sort();
    return arr[Math.min(n - 1, Math.floor(n * 0.9))];
  }

  /** The 256-point FFT in place (forward: inverse = false). */
  _fft(re, im, inverse) {
    const n = FRAME;
    const rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    const cosT = this.cosT;
    const sinT = this.sinT;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = cosT[k * step];
          const wi = inverse ? sinT[k * step] : -sinT[k * step];
          const a = start + k;
          const b = a + half;
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
    if (inverse) {
      for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] /= n;
      }
    }
  }

  /** A hop of the suppressor: the last FRAME input samples through the spectrum and back, FHOP samples out. */
  _hop(enabled) {
    const re = this.re;
    const im = this.im;
    const win = this.win;
    const start = this.inPos; // the ring's oldest sample
    for (let i = 0; i < FRAME; i++) {
      re[i] = this.inRing[(start + i) % FRAME] * win[i];
      im[i] = 0;
    }
    this._fft(re, im, false);
    const bins = this.bins;
    const noise = this.noise;
    const gains = this.gains;
    const prevClean = this.prevClean;
    // Learn the noise while the gate is closed and the input is at its floor (no voice, no breath in it) — and (16 Dec)
    // outside a phrase, from hops whose period finder saw nothing: never a quiet line the gate doubted.
    // (and before the first voice has been heard at all, from the warm-up on: whatever is there then is the room)
    // (16 Dec, later: a cut that let the long-shut and before-the-first-voice paths learn a periodic sound only when it
    // was a STEADY tone — so that music from the room's speakers was never the noise — lost the 15 Dec whine under a
    // louder hiss (periodic, never steady by the tone rule under hiss: nothing learnt at all). Music in the room is
    // echo cancellation's work — the speakers mode, heard by the microphone itself now (lib/listening.ts).)
    const longShut = !this.open && this.clock - this.closedSince >= NS_LEARN_CLOSED_S * sampleRate;
    const learn = !this.open && !this.inPhrase && (this.quietRun >= NS_LEARN_RUN || longShut || (!this.heardVoice && this.clock >= this.warmEnd)) && this.hopLevelDb <= this.floorDb + NS_LEARN_OVER_FLOOR_DB;
    const alpha = this.learned < NS_INIT_HOPS ? 0.25 : this.nsAlpha;
    if (learn) this.learned++;
    let eIn = 0;
    let eOut = 0;
    const pow = this.pow;
    let kMax = 1;
    for (let k = 0; k < bins; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      pow[k] = p;
      eIn += p;
      if (k > 0 && k < bins - 1 && p > pow[kMax]) kMax = k;
      if (learn) noise[k] += (p - noise[k]) * alpha;
      let g = 1;
      const nk = noise[k];
      if (enabled && nk > 1e-14 && this.learned >= NS_INIT_HOPS) {
        // (used only once the model has had its first NS_INIT_HOPS: a few hops of something at the start are no noise model)
        const gamma = p / nk; // the a-posteriori SNR
        const xi = this.dd * (prevClean[k] / nk) + (1 - this.dd) * Math.max(gamma - 1, 0); // the a-priori SNR, decision-directed
        g = xi / (1 + xi);
        if (g < this.nsFloor) g = this.nsFloor;
      }
      gains[k] = g;
      prevClean[k] = g * g * p;
      eOut += g * g * p;
    }
    this.nsSumIn += eIn;
    this.nsSumOut += eOut;
    this.purity = eIn > 0 ? (pow[kMax - 1] + pow[kMax] + pow[kMax + 1]) / eIn : 0;
    // Apply the gains (the mirrored half follows the first) and back to time.
    for (let k = 0; k < bins; k++) {
      re[k] *= gains[k];
      im[k] *= gains[k];
    }
    for (let k = 1; k < FRAME / 2; k++) {
      re[FRAME - k] = re[k];
      im[FRAME - k] = -im[k];
    }
    this._fft(re, im, true);
    // Overlap-add; the first FHOP samples of the accumulator are complete now: out they go.
    const ola = this.ola;
    for (let i = 0; i < FRAME; i++) {
      const j = (this.olaPos + i) % FRAME;
      ola[j] += re[i] * win[i];
    }
    for (let i = 0; i < FHOP; i++) {
      const j = (this.olaPos + i) % FRAME;
      this.outRing[this.outTail] = ola[j];
      ola[j] = 0;
      this.outTail = (this.outTail + 1) % this.outRing.length;
    }
    this.outCount += FHOP;
    this.olaPos = (this.olaPos + FHOP) % FRAME;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const frames = output[0].length;
    const channels = Math.min(input ? input.length : 0, output.length);
    if (channels === 0) {
      for (let ch = 0; ch < output.length; ch++) output[ch].fill(0);
      return true;
    }
    const enabled = parameters.enabled[0] >= 0.5;
    const range = parameters.range[0];
    const aDet = Math.exp(-1 / (0.004 * sampleRate)); // the detector: ~4 ms
    const aAtk = Math.exp(-1 / (parameters.attack[0] * sampleRate));
    const aRel = Math.exp(-1 / (parameters.release[0] * sampleRate));
    const settling = this.clock - this.startedClock < FLOOR_SETTLE_S * sampleRate;
    const floorRise = (settling ? FLOOR_SETTLE_DB_PER_S : this.floorRiseDbPerS) / sampleRate;
    const warmEnd = this.warmEnd;
    const det = this.det;
    let rms2 = this.rms2;
    let floorDb = this.floorDb;
    let gainDb = this.gainDb;
    let hp = this.hp;
    let hpPrev = this.hpPrev;
    const hpA = this.hpA;
    for (let i = 0; i < frames; i++) {
      let x = 0;
      for (let ch = 0; ch < channels; ch++) x += input[ch][i];
      x /= channels;
      const x2 = x * x;
      rms2 = x2 + aDet * (rms2 - x2);
      const levelDb = rms2 > 1e-12 ? 10 * Math.log10(rms2) : -120;
      // The floor: down at once to a quieter moment, up slowly — the room, never a held note: it does not rise within a
      // phrase (15 Dec: while a hop was voiced; 16 Dec: within PHRASE_S of one), so a phrase however long never lifts it
      // into itself, and music from the room's speakers — periodic most of the time — never becomes the room between its
      // own notes and then shuts the gate on the singer.
      if (levelDb < floorDb) floorDb = levelDb;
      else if (!this.inPhrase) floorDb += floorRise;
      if (floorDb < -90) floorDb = -90;
      // The warm-up: the quietest moment of the stage's first fifth of a second is the floor it starts from (a loud room
      // is the room from the first word, not after a climb), and no evidence counts before it is known.
      if (this.clock < warmEnd) {
        if (this.clock >= warmEnd - Math.round((FLOOR_WARM_S - 0.03) * sampleRate) && levelDb < this.warmMin) this.warmMin = levelDb; // (the detector's own 4 ms settled first)
        this.evidence = false;
        this.holdUntil = 0;
      } else if (this.clock === warmEnd && !this.warmVoiced && this.warmMin > floorDb && this.warmMin < 0) floorDb = this.warmMin;
      // The hop's energy, whole and above 4 kHz — and above 11 / 2 kHz for the bandwidth measure.
      hp = hpA * (hp + x - hpPrev);
      hpPrev = x;
      this.hopX2 += x2;
      this.hopH2 += hp * hp;
      this.hopN++;
      const b = cascade(this.bandHi, x);
      const r = cascade(this.bandRef, x);
      this.hopB2 += b * b;
      this.hopR2 += r * r;
      // The decimated copy (12 kHz): every DECIM samples averaged into the ring; every HOP of them an analysis.
      this.decAcc += x;
      if (++this.decCount === DECIM) {
        det[this.detPos] = this.decAcc / DECIM;
        this.detPos = (this.detPos + 1) % det.length;
        this.decAcc = 0;
        this.decCount = 0;
        if (++this.hopCount >= HOP) {
          this.hopCount = 0;
          this.floorDb = floorDb;
          this._analyse(parameters);
          floorDb = this.floorDb; // a steady tone may have raised it
        }
      }
      this.clock++;
      const open = this.evidence || this.clock < this.holdUntil;
      if (open) this.closedSince = this.clock; // (while open it follows the clock: a shut is measured from the moment it began)
      this.open = open;
      const wantDb = enabled ? (open ? 0 : -range - (this.inPhrase ? 0 : DEEP_DB)) : 0;
      if (wantDb > gainDb) gainDb = wantDb + aAtk * (gainDb - wantDb);
      else gainDb = wantDb + aRel * (gainDb - wantDb);
      // The suppressor: the sample in, a hop every FHOP, the delayed sample out — with the gain of its own moment.
      this.inRing[this.inPos] = x;
      this.inPos = (this.inPos + 1) % FRAME;
      if (++this.inCount >= FHOP) {
        this.inCount = 0;
        this.hopLevelDb = levelDb;
        this._hop(enabled);
      }
      const delayedDb = this.gainRing[this.gainPos];
      this.gainRing[this.gainPos] = gainDb;
      this.gainPos = (this.gainPos + 1) % FRAME;
      const y = this.outRing[this.outHead];
      this.outHead = (this.outHead + 1) % this.outRing.length;
      this.outCount--;
      const g = Math.pow(10, delayedDb / 20);
      const v = y * g;
      for (let ch = 0; ch < channels; ch++) output[ch][i] = v;
    }
    this.rms2 = rms2;
    this.floorDb = floorDb;
    this.gainDb = gainDb;
    this.hp = hp;
    this.hpPrev = hpPrev;
    // Now and then, what the gate sees (support / tests): the floor, the gain, whether it hears a voice, the noise it took out.
    if ((this.reportLeft -= frames) <= 0) {
      this.reportLeft = Math.round(sampleRate / 4);
      let noisePow = 0;
      for (let k = 0; k < this.bins; k++) noisePow += this.noise[k] * (k === 0 || k === this.bins - 1 ? 1 : 2);
      // The spectrum's power sums to FRAME × the mean square (Parseval, the window's own power ½ taken out): the floor in dBFS.
      const noiseDb = this.learned ? 10 * Math.log10(noisePow / (FRAME * FRAME * 0.5) + 1e-12) : -120;
      const nsDb = this.nsSumIn > 0 ? 10 * Math.log10(this.nsSumOut / this.nsSumIn + 1e-12) : 0;
      this.nsSumIn = 0;
      this.nsSumOut = 0;
      this.port.postMessage({ type: 'gate', floorDb: Math.round(floorDb), gainDb: Math.round(gainDb * 10) / 10, voiced: this.voiced, singRef: Math.round(this.singRef), heardVoice: this.heardVoice, bandRatio: this._bandRatio(), bandHops: this.bandHops, noiseDb: Math.round(noiseDb), nsDb: Math.round(nsDb * 10) / 10, steady: this.steady, steadyTones: this.steadyTones, delayFrames: FRAME, openedBy: { ...this.openedBy } });
    }
    return true;
  }
}

/** A Butterworth high-pass of order `order` (even) as cascaded second-order sections with the Butterworth Q's. */
function butterworthHp(hz, rate, order) {
  const sections = [];
  for (let k = 1; k <= order / 2; k++) sections.push(biquadHp(hz, rate, 1 / (2 * Math.cos(((2 * k - 1) * Math.PI) / (2 * order)))));
  return sections;
}

function cascade(sections, x) {
  let y = x;
  for (let i = 0; i < sections.length; i++) y = sections[i].run(y);
  return y;
}

function biquadHp(hz, rate, q = Math.SQRT1_2) {
  const w0 = (2 * Math.PI * hz) / rate;
  const cosw = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  const b0 = (1 + cosw) / 2 / a0;
  const b1 = -(1 + cosw) / a0;
  const b2 = (1 + cosw) / 2 / a0;
  const a1 = (-2 * cosw) / a0;
  const a2 = (1 - alpha) / a0;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return {
    run(x) {
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      return y;
    },
  };
}

registerProcessor('sv-gate', SvGateProcessor);
