// SingersVoice — AudioWorklet 'sv-loop-watch': does the microphone hear the speakers? (16 Dec)
//
// Input 0 is what goes to the speakers — the backing track at the singer's level, never the voice monitor (the
// microphone always correlates with its own voice a chain's hold later); input 1 is the microphone as it comes in. On
// headphones the two have nothing in common. On speakers the music comes back into the microphone a few tens of
// milliseconds later (the device's output, the room, the device's input), so the microphone's waveform correlates with
// the track's at that lag. Nobody's name for an output device is needed — the owner's recordings of 16 Dec were made on
// speakers with the page sure it was on headphones, Hear myself feeding the speakers into the microphone into the
// speakers, a roar.
//
// Two looks at the same second. THE WHOLE BAND: both inputs low-passed and decimated to 4 kHz (the music's and the
// voice's energy; a twelfth of the work) and kept for 1.4 s; every second the last second of the microphone is
// correlated with the track at every lag from 5 to 400 ms — normalized by the energy really under each lag's window, so
// a track that comes in bursts reads no higher by chance — the work spread over the following blocks (24 lags a block,
// 0.2 s for the sweep: nothing of the audio thread's budget is spent at once). Chance reads under 0.1 at its highest
// lag; the track back through a room reads 0.3–1 between the singer's phrases and 0.15–0.5 under them. But a singer on
// headphones singing IN TUNE with the track's melody correlates with it there too (the same note is the same waveform
// while the two hold a phase) — so THE TOP OF THE BAND is the second look: 2.5 kHz and up at 12 kHz, kept for 0.65 s,
// the last 0.25 s correlated at the whole band's best lag and 2 ms either side of it only (a few dozen lags: cheap).
// Above 2.5 kHz two voices on one note never hold a phase together, while cymbals, consonants and the rest of a
// track's brightness come back out of the speakers at the one lag. The report: { type: 'loop', corr, lagMs, hf, hfDb,
// refDb, micDb } — `hf` the top band's correlation at that lag, `hfDb` the track's level there (a dark track has
// nothing to confirm with). engine.ts counts reports in a row over LOOP_CORR at one lag, fewer when the top band
// confirms them, before it says "the speakers are heard" (lib/listening.ts) — the count-in's clicks, back through the
// speakers before a note is sung, are the first word on it anyway (sync.ts clicksBack).
const DECIMATE = 12; // the whole band: 4 kHz at 48 kHz
const WINDOW = 1; // s of the microphone correlated
const MIN_LAG_MS = 5;
const MAX_LAG_MS = 400;
const EVERY = 1; // s between measurements
const LAGS_PER_BLOCK = 24;
const LOW_PASS_HZ = 1600; // before the decimation (the band's top at 4 kHz is 2 kHz)
const HF_DECIMATE = 4; // the top of the band: 12 kHz at 48 kHz
const HF_WINDOW = 0.25; // s correlated in the top band
const HF_LOW_PASS_HZ = 5000; // before its decimation
const HF_HIGH_PASS_HZ = 2500; // its floor (fourth order): nothing a singer holds a phase in, and a melody's harmonics well under it
const HF_AROUND_MS = 2; // the top band is read at the whole band's lag and this far either side

/** A biquad (direct form I) from its normalized coefficients. */
function biquad(b0, b1, b2, a1, a2) {
  return { b0, b1, b2, a1, a2, x1: 0, x2: 0, y1: 0, y2: 0 };
}
function lowPass(hz, rate) {
  const w = (2 * Math.PI * hz) / rate;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cw = Math.cos(w);
  const a0 = 1 + alpha;
  return biquad((1 - cw) / 2 / a0, (1 - cw) / a0, (1 - cw) / 2 / a0, (-2 * cw) / a0, (1 - alpha) / a0);
}
function highPass(hz, rate) {
  const w = (2 * Math.PI * hz) / rate;
  const alpha = Math.sin(w) / (2 * Math.SQRT1_2);
  const cw = Math.cos(w);
  const a0 = 1 + alpha;
  return biquad((1 + cw) / 2 / a0, -(1 + cw) / a0, (1 + cw) / 2 / a0, (-2 * cw) / a0, (1 - alpha) / a0);
}
function step(f, x) {
  const y = f.b0 * x + f.b1 * f.x1 + f.b2 * f.x2 - f.a1 * f.y1 - f.a2 * f.y2;
  f.x2 = f.x1;
  f.x1 = x;
  f.y2 = f.y1;
  f.y1 = y;
  return y;
}

/** The normalized correlation of `mic`'s last `win` samples with `ref` at lag `L`, the reference's energy from its prefix sums. */
function corrAt(mic, ref, sum, n, win, micEnergy, L) {
  const w0 = n - win;
  const eRef = sum[n - L] - sum[w0 - L];
  if (eRef <= 1e-12 || micEnergy <= 1e-12) return 0;
  let acc = 0;
  for (let i = w0; i < n; i++) acc += mic[i] * ref[i - L];
  return Math.abs(acc) / Math.sqrt(micEnergy * eRef);
}

class SvLoopWatchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    // The whole band.
    this.rate = sampleRate / DECIMATE;
    this.ringLen = Math.round((WINDOW + MAX_LAG_MS / 1000) * this.rate);
    this.ref = new Float32Array(this.ringLen);
    this.mic = new Float32Array(this.ringLen);
    this.pos = 0; // the next write (both rings share it)
    this.filled = 0;
    this.lpRef = lowPass(LOW_PASS_HZ, sampleRate);
    this.lpMic = lowPass(LOW_PASS_HZ, sampleRate);
    this.decCount = 0;
    this.sinceMeasure = 0; // decimated samples since the last measurement began
    this.every = Math.round(EVERY * this.rate);
    this.win = Math.round(WINDOW * this.rate);
    this.minLag = Math.round((MIN_LAG_MS / 1000) * this.rate);
    this.maxLag = Math.round((MAX_LAG_MS / 1000) * this.rate);
    // The top of the band.
    this.hfRate = sampleRate / HF_DECIMATE;
    this.hfLen = Math.round((HF_WINDOW + MAX_LAG_MS / 1000) * this.hfRate) + Math.round((HF_AROUND_MS / 1000) * this.hfRate) + 1;
    this.hfRef = new Float32Array(this.hfLen);
    this.hfMic = new Float32Array(this.hfLen);
    this.hfPos = 0;
    this.hfLpRef = lowPass(HF_LOW_PASS_HZ, sampleRate);
    this.hfLpMic = lowPass(HF_LOW_PASS_HZ, sampleRate);
    this.hfHpRef = [highPass(HF_HIGH_PASS_HZ, this.hfRate), highPass(HF_HIGH_PASS_HZ, this.hfRate)];
    this.hfHpMic = [highPass(HF_HIGH_PASS_HZ, this.hfRate), highPass(HF_HIGH_PASS_HZ, this.hfRate)];
    this.hfDecCount = 0;
    this.hfWin = Math.round(HF_WINDOW * this.hfRate);
    this.hfAround = Math.round((HF_AROUND_MS / 1000) * this.hfRate);
    // A measurement in progress: snapshots of the rings (the reference's energy summed up to every index, so that the
    // energy under any lag's window is one subtraction), the lag reached, the best so far.
    this.snapRef = new Float32Array(this.ringLen);
    this.snapMic = new Float32Array(this.ringLen);
    this.refSum = new Float64Array(this.ringLen + 1);
    this.snapHfRef = new Float32Array(this.hfLen);
    this.snapHfMic = new Float32Array(this.hfLen);
    this.hfSum = new Float64Array(this.hfLen + 1);
    this.lag = 0; // 0: none in progress
    this.best = 0;
    this.bestLag = 0;
    this.micEnergy = 0;
    this.hfMicEnergy = 0;
    this.micDb = -120;
    this.refDb = -120;
    this.hfDb = -120;
  }

  _start() {
    // The snapshots: the rings unrolled so that the last index is the newest sample.
    const n = this.ringLen;
    for (let i = 0; i < n; i++) {
      const j = (this.pos + i) % n;
      this.snapRef[i] = this.ref[j];
      this.snapMic[i] = this.mic[j];
    }
    const w0 = n - this.win;
    let em = 0;
    for (let i = w0; i < n; i++) em += this.snapMic[i] * this.snapMic[i];
    const sum = this.refSum;
    sum[0] = 0;
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + this.snapRef[i] * this.snapRef[i];
    this.micEnergy = em;
    this.micDb = 10 * Math.log10(em / this.win + 1e-12);
    this.refDb = 10 * Math.log10(sum[n] / n + 1e-12);
    const h = this.hfLen;
    for (let i = 0; i < h; i++) {
      const j = (this.hfPos + i) % h;
      this.snapHfRef[i] = this.hfRef[j];
      this.snapHfMic[i] = this.hfMic[j];
    }
    const hw0 = h - this.hfWin;
    let ehm = 0;
    for (let i = hw0; i < h; i++) ehm += this.snapHfMic[i] * this.snapHfMic[i];
    const hsum = this.hfSum;
    hsum[0] = 0;
    for (let i = 0; i < h; i++) hsum[i + 1] = hsum[i] + this.snapHfRef[i] * this.snapHfRef[i];
    this.hfMicEnergy = ehm;
    this.hfDb = 10 * Math.log10(hsum[h] / h + 1e-12);
    this.best = 0;
    this.bestLag = 0;
    this.lag = this.minLag;
  }

  _step() {
    const n = this.ringLen;
    const end = Math.min(this.maxLag, this.lag + LAGS_PER_BLOCK - 1);
    for (let L = this.lag; L <= end; L++) {
      const c = corrAt(this.snapMic, this.snapRef, this.refSum, n, this.win, this.micEnergy, L);
      if (c > this.best) {
        this.best = c;
        this.bestLag = L;
      }
    }
    this.lag = end + 1;
    if (this.lag > this.maxLag) {
      this.lag = 0;
      // The top of the band at the whole band's lag, and a little either side (the decimations' rounding).
      const h = this.hfLen;
      const centre = Math.round((this.bestLag / this.rate) * this.hfRate);
      let hf = 0;
      if (this.best > 0) {
        for (let L = Math.max(1, centre - this.hfAround); L <= centre + this.hfAround && L < h - this.hfWin; L++) {
          const c = corrAt(this.snapHfMic, this.snapHfRef, this.hfSum, h, this.hfWin, this.hfMicEnergy, L);
          if (c > hf) hf = c;
        }
      }
      this.port.postMessage({ type: 'loop', corr: Math.min(1, Math.round(this.best * 1000) / 1000), lagMs: Math.round((this.bestLag / this.rate) * 1000), hf: Math.min(1, Math.round(hf * 1000) / 1000), hfDb: Math.round(this.hfDb), refDb: Math.round(this.refDb), micDb: Math.round(this.micDb) });
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (out) for (let ch = 0; ch < out.length; ch++) out[ch].fill(0);
    const ref = inputs[0] && inputs[0][0];
    const mic = inputs[1] && inputs[1][0];
    const frames = ref ? ref.length : mic ? mic.length : 128;
    for (let i = 0; i < frames; i++) {
      const r = ref ? ref[i] : 0;
      const m = mic ? mic[i] : 0;
      const rl = step(this.lpRef, r);
      const ml = step(this.lpMic, m);
      if (++this.decCount >= DECIMATE) {
        this.decCount = 0;
        this.ref[this.pos] = rl;
        this.mic[this.pos] = ml;
        this.pos = (this.pos + 1) % this.ringLen;
        if (this.filled < this.ringLen) this.filled++;
        if (++this.sinceMeasure >= this.every && this.lag === 0 && this.filled >= this.ringLen) {
          this.sinceMeasure = 0;
          this._start();
        }
      }
      const rh = step(this.hfLpRef, r);
      const mh = step(this.hfLpMic, m);
      if (++this.hfDecCount >= HF_DECIMATE) {
        this.hfDecCount = 0;
        this.hfRef[this.hfPos] = step(this.hfHpRef[1], step(this.hfHpRef[0], rh));
        this.hfMic[this.hfPos] = step(this.hfHpMic[1], step(this.hfHpMic[0], mh));
        this.hfPos = (this.hfPos + 1) % this.hfLen;
      }
    }
    if (this.lag > 0) this._step();
    return true;
  }
}

registerProcessor('sv-loop-watch', SvLoopWatchProcessor);
