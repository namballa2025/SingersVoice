/**
 * The loop watch's worklet (public/worklets/loop-watch.js, 16 Dec) run in Node with stand-ins for the AudioWorklet
 * globals: the track as it goes to the speakers against the microphone — on headphones (a voice over hiss, nothing of
 * the track) both looks stay under the chance line at every lag; on speakers (the track back in the microphone a few
 * tens of ms later, low-passed by the room, a voice over it) the whole band stands over LOOP_CORR at that lag and the
 * top of the band confirms it, report after report; a singer in tune with the melody can take the whole band over the
 * bar but never the top of it; the track silent, nothing is read. And sync.ts `clicksBack` on the count-in: three clicks back out
 * of the speakers within a device's round trip are heard, a singer's three counted words — as quick on the beat — are not.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLICKS_HEARD, COUNT_ALONG, clicksBack, countAlong } from '../src/audio/sync.ts';

// (engine.ts reaches lib/listening.ts and the settings, which read the browser's storage)
const store = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as { localStorage?: unknown }).localStorage = fakeStorage;
(globalThis as { sessionStorage?: unknown }).sessionStorage = fakeStorage;
(globalThis as { document?: unknown }).document = { documentElement: { style: { setProperty: () => undefined }, dataset: {} } };
const { LOOP_CORR, LOOP_HF_CORR, LOOP_HITS, LOOP_LAG_AGREE_MS } = await import('../src/audio/engine.ts');
const { judgeSelf, SELF_CORR, SELF_EMPTY } = await import('../src/audio/loopVerdict.ts');

const RATE = 48000;
const BLOCK = 128;
const sec = (s: number) => Math.round(RATE * s);

interface Report {
  type: 'loop';
  corr: number;
  lagMs: number;
  hf: number;
  hfDb: number;
  refDb: number;
  micDb: number;
  self: number;
  selfLagMs: number;
  selfDb: number;
}
interface Processor {
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

function loadWatch() {
  const src = readFileSync(new URL('../public/worklets/loop-watch.js', import.meta.url), 'utf8');
  Object.defineProperty(globalThis, 'sampleRate', { value: RATE, configurable: true });
  let registered: new () => Processor = null!;
  const reports: Report[] = [];
  class AudioWorkletProcessor {
    port = { onmessage: null, postMessage: (m: Report) => reports.push(m) };
  }
  const fn = new Function('AudioWorkletProcessor', 'registerProcessor', src);
  fn(AudioWorkletProcessor, (_n: string, c: typeof registered) => (registered = c));
  const proc = new registered();
  const run = (ref: Float32Array, mic: Float32Array, mon?: Float32Array): Report[] => {
    for (let i = 0; i + BLOCK <= ref.length; i += BLOCK) proc.process([[ref.subarray(i, i + BLOCK)], [mic.subarray(i, i + BLOCK)], mon ? [mon.subarray(i, i + BLOCK)] : []], [[new Float32Array(BLOCK)]]);
    return reports;
  };
  return { run, reports };
}

const scaleTo = (x: Float32Array, dbfs: number): Float32Array => {
  let sum = 0;
  for (const v of x) sum += v * v;
  const g = Math.pow(10, dbfs / 20) / Math.sqrt(sum / x.length || 1e-20);
  return x.map((v) => v * g);
};
const NOTES = [262, 294, 330, 349, 392, 440, 494, 523];
/**
 * A backing track: a chord with its harmonics swelling twice a second, a melody stepping through NOTES every 250 ms,
 * a drum (a burst of noise) twice a second, a hi-hat (a short bright burst) four times a second — music, not one
 * periodic waveform (a steady chord alone correlates with itself a period away, and the lag would read a period off).
 */
function music(n: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  let s = 11;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let v = 0;
    for (const f of [110, 165, 220, 330]) for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * f * h * t + h) / h;
    v *= 0.5 + 0.5 * Math.abs(Math.sin(2 * Math.PI * 2 * t));
    const note = NOTES[Math.floor(t / 0.25) % NOTES.length]!;
    ph += (2 * Math.PI * note) / RATE;
    v += 0.8 * (Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph));
    const sinceDrum = t % 0.5;
    const sinceHat = (t + 0.125) % 0.25;
    if (sinceDrum < 0.06 || sinceHat < 0.03) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const noise = s / 0x40000000 - 1;
      if (sinceDrum < 0.06) v += 1.5 * Math.exp(-sinceDrum / 0.015) * noise;
      if (sinceHat < 0.03) v += 0.5 * Math.exp(-sinceHat / 0.008) * noise;
    }
    out[i] = v;
  }
  return scaleTo(out, dbfs);
}
/** A sung line: harmonics on 180 Hz with vibrato, its level breathing. */
function voice(n: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    ph += (2 * Math.PI * 180 * (1 + 0.03 * Math.sin(2 * Math.PI * 5.5 * t))) / RATE;
    let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(ph * h) / h;
    out[i] = v * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.7 * t));
  }
  return scaleTo(out, dbfs);
}
/** A singer on the melody itself, in tune and `lateMs` behind the beat, another timbre, the slightest vibrato: the hardest case for the whole band. */
function singerInTune(n: number, dbfs: number, lateMs: number): Float32Array {
  const out = new Float32Array(n);
  const d = sec(lateMs / 1000);
  let ph = 0;
  for (let i = d; i < n; i++) {
    const t = (i - d) / RATE;
    const note = NOTES[Math.floor(t / 0.25) % NOTES.length]!;
    ph += (2 * Math.PI * note * (1 + 0.005 * Math.sin(2 * Math.PI * 5.5 * t))) / RATE;
    let v = 0;
    for (let h = 1; h <= 8; h++) v += Math.sin(ph * h + h * 0.7) / Math.pow(h, 0.7);
    out[i] = v * (0.7 + 0.3 * Math.sin(2 * Math.PI * 0.5 * t));
  }
  return scaleTo(out, dbfs);
}
/** A sung line with its brightness: harmonics to the 24th on 180 Hz with vibrato, a consonant (a burst of noise) every 0.4 s. */
function brightVoice(n: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  let ph = 0;
  let s = 5;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    ph += (2 * Math.PI * 180 * (1 + 0.03 * Math.sin(2 * Math.PI * 5.5 * t))) / RATE;
    let v = 0;
    for (let h = 1; h <= 24; h++) v += Math.sin(ph * h) / Math.pow(h, 0.8);
    v *= 0.6 + 0.4 * Math.sin(2 * Math.PI * 0.7 * t);
    const sinceC = t % 0.4;
    if (sinceC < 0.05) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      v += 2 * Math.exp(-sinceC / 0.02) * (s / 0x40000000 - 1);
    }
    out[i] = v;
  }
  return scaleTo(out, dbfs);
}
/** The voice monitor as it leaves the chain: the voice 6 ms later with a little of a room on it (a reverb's early reflections at 11, 23 and 37 ms, each quieter). */
function monitorOf(voice: Float32Array): Float32Array {
  const out = new Float32Array(voice.length);
  const taps: Array<[number, number]> = [
    [6, 1],
    [17, 0.3],
    [29, 0.2],
    [43, 0.12],
  ];
  for (const [ms, g] of taps) {
    const d = sec(ms / 1000);
    for (let i = d; i < voice.length; i++) out[i] = out[i]! + g * voice[i - d]!;
  }
  return out;
}
const delayed = (x: Float32Array, ms: number, db: number): Float32Array => {
  const d = sec(ms / 1000);
  const out = new Float32Array(x.length);
  const g = Math.pow(10, db / 20);
  for (let i = d; i < x.length; i++) out[i] = g * x[i - d]!;
  return out;
};
const clipped = (x: Float32Array, gain: number): Float32Array => x.map((v) => Math.max(-0.9, Math.min(0.9, v * gain)));
function hiss(n: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  let s = 7;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = s / 0x40000000 - 1;
  }
  return scaleTo(out, dbfs);
}
/** The track back through a room: `ms` later, `db` down, a one-pole low-pass at 4 kHz. */
function leak(track: Float32Array, ms: number, db: number): Float32Array {
  const d = sec(ms / 1000);
  const out = new Float32Array(track.length);
  const a = Math.exp((-2 * Math.PI * 4000) / RATE);
  const g = Math.pow(10, db / 20);
  let y = 0;
  for (let i = d; i < track.length; i++) {
    y = a * y + (1 - a) * track[i - d]!;
    out[i] = g * y;
  }
  return out;
}
const add = (...xs: Float32Array[]): Float32Array => {
  const out = new Float32Array(xs[0]!.length);
  for (const x of xs) for (let i = 0; i < out.length; i++) out[i] = out[i]! + x[i]!;
  return out;
};

/** What engine.ts counts: reports in a row at one lag over the bar — all of them, and those the top of the band confirms. */
function hitsInARow(reports: Report[]): { strong: number; confirmed: number } {
  let bestStrong = 0;
  let bestConfirmed = 0;
  let strongRun = 0;
  let confirmedRun = 0;
  let lag = -1;
  for (const r of reports) {
    const strong = r.corr >= LOOP_CORR && r.refDb > -50 && r.micDb > -70 && r.lagMs >= 5;
    const confirmed = strong && r.hf >= LOOP_HF_CORR;
    if (strong && (lag < 0 || Math.abs(r.lagMs - lag) <= LOOP_LAG_AGREE_MS)) {
      strongRun++;
      confirmedRun = confirmed ? confirmedRun + 1 : 0;
      lag = r.lagMs;
    } else {
      strongRun = strong ? 1 : 0;
      confirmedRun = confirmed ? 1 : 0;
      lag = strong ? r.lagMs : -1;
    }
    bestStrong = Math.max(bestStrong, strongRun);
    bestConfirmed = Math.max(bestConfirmed, confirmedRun);
  }
  return { strong: bestStrong, confirmed: bestConfirmed };
}

describe("'sv-loop-watch' worklet", () => {
  it('on headphones — a voice over hiss, nothing of the track — both looks stay under the chance line at every lag', () => {
    const n = sec(6);
    const w = loadWatch();
    const reports = w.run(music(n, -20), add(voice(n, -20), hiss(n, -50)));
    expect(reports.length).toBeGreaterThanOrEqual(4);
    for (const r of reports) {
      expect(r.corr).toBeLessThan(0.1);
      expect(r.hf).toBeLessThan(LOOP_HF_CORR);
    }
    expect(hitsInARow(reports)).toEqual({ strong: 0, confirmed: 0 });
  });

  it('on speakers — the track back in the microphone 60 ms later, 12 dB down, under the voice — it is found at 60 ms and confirmed, report after report', () => {
    const n = sec(6);
    const m = music(n, -20);
    const w = loadWatch();
    const reports = w.run(m, add(voice(n, -20), leak(m, 60, -12), hiss(n, -50)));
    const strong = reports.filter((r) => r.corr >= LOOP_CORR);
    expect(strong.length).toBeGreaterThanOrEqual(3);
    for (const r of strong) expect(Math.abs(r.lagMs - 60)).toBeLessThanOrEqual(LOOP_LAG_AGREE_MS);
    expect(hitsInARow(reports).confirmed).toBeGreaterThanOrEqual(LOOP_HITS);
  });

  it('nobody singing, the track loud in the room (35 ms, 6 dB down): near 1 at 35 ms on every report, the top of the band with it', () => {
    const n = sec(5);
    const m = music(n, -20);
    const w = loadWatch();
    const reports = w.run(m, add(leak(m, 35, -6), hiss(n, -50)));
    for (const r of reports) {
      expect(r.corr).toBeGreaterThan(0.8);
      expect(Math.abs(r.lagMs - 35)).toBeLessThanOrEqual(LOOP_LAG_AGREE_MS);
      expect(r.hf).toBeGreaterThan(LOOP_HF_CORR);
    }
  });

  it('a singer on headphones in tune with the melody, 30 ms behind it: the whole band may read over the bar at one lag — the top of the band never confirms it', () => {
    const n = sec(6);
    const m = music(n, -20);
    const w = loadWatch();
    const reports = w.run(m, add(singerInTune(n, -20, 30), hiss(n, -50)));
    for (const r of reports) expect(r.hf).toBeLessThan(LOOP_HF_CORR);
    expect(hitsInARow(reports).confirmed).toBe(0);
  });

  /** The engine's verdict (audio/loopVerdict.ts) over the reports, each read with the gate's word on that second, the raw peak and the device's shortest loop. */
  function selfVerdict(reports: Report[], voicedFrac: number | ((i: number) => number), rawPeakDb = -20, minLagMs = 16): { loops: number; lags: number[] } {
    let state = SELF_EMPTY;
    let loops = 0;
    const lags: number[] = [];
    reports.forEach((r, i) => {
      const v = judgeSelf(state, { self: r.self, selfLagMs: r.selfLagMs, selfDb: r.selfDb, micDb: r.micDb, voicedFrac: typeof voicedFrac === 'number' ? voicedFrac : voicedFrac(i), rawPeakDb, minLagMs });
      state = v.state;
      if (v.loop) {
        loops++;
        lags.push(r.selfLagMs);
      }
    });
    return { loops, lags };
  }

  it("Hear myself on headphones, a held note: the monitor is the voice itself 6 ms later — the loop look may read the note's own period, and the verdict says nothing (the voice heard throughout)", () => {
    const n = sec(6);
    const v = brightVoice(n, -20);
    const w = loadWatch();
    const reports = w.run(music(n, -20), add(v, hiss(n, -50)), monitorOf(v));
    expect(reports.length).toBeGreaterThanOrEqual(4);
    for (const r of reports) expect(r.selfDb).toBeGreaterThan(-70); // the monitor's brightness is there to be read
    expect(selfVerdict(reports, 1).loops).toBe(0);
  });

  it("the owner's own readings (16 Dec 13:33 — strong at 8–13 ms on held notes, the device's shortest loop 16 ms): never a loop, clean or not", () => {
    const reports: Report[] = [0.579, 0.31, 0.363, 0.417, 0.573, 0.536].map((self, i) => ({ type: 'loop' as const, corr: 0.04, lagMs: 100, hf: 0.05, hfDb: -30, refDb: -10, micDb: -22, self, selfLagMs: [11, 9, 9, 11, 9, 8][i]!, selfDb: -20 }));
    expect(selfVerdict(reports, 1, -20, 16).loops).toBe(0);
    expect(selfVerdict(reports, 0, -20, 16).loops).toBe(0); // (even read clean: under the round trip it is the voice's own period)
  });

  it('the loop: the monitor back in the microphone 45 ms later, 6 dB down, under the voice — found at 45 ms; the verdict comes clean between phrases, never on singing alone', () => {
    const n = sec(6);
    const v = brightVoice(n, -20);
    const mon = monitorOf(v);
    const w = loadWatch();
    const reports = w.run(music(n, -20), add(v, delayed(mon, 45, -6), hiss(n, -50)), mon);
    const strong = reports.filter((r) => r.self >= SELF_CORR);
    expect(strong.length).toBeGreaterThanOrEqual(2);
    for (const r of strong) expect(Math.abs(r.selfLagMs - 45)).toBeLessThanOrEqual(6);
    // (the gate heard no voice on two of those seconds — a rest, a breath: clean)
    const clean = selfVerdict(reports, (i) => (i < 2 ? 0.1 : 1));
    expect(clean.loops).toBeGreaterThanOrEqual(1);
    expect(Math.abs(clean.lags[0]! - 45)).toBeLessThanOrEqual(6);
    // (singing throughout: nothing said — it could be the note; the roar path wants the microphone pinned)
    expect(selfVerdict(reports, 1).loops).toBe(0);
  });

  it('a saturated roar: the microphone is the monitor back, clipped, the voice buried — found at its lag; the verdict says so even voiced on one pitch (the microphone pinned near full scale, the match near one)', () => {
    const n = sec(6);
    const v = brightVoice(n, -20);
    const mon = monitorOf(v);
    const w = loadWatch();
    const reports = w.run(music(n, -20), clipped(add(v, delayed(mon, 60, 6)), 4), mon);
    const strong = reports.filter((r) => r.self >= SELF_CORR);
    expect(strong.length).toBeGreaterThanOrEqual(2);
    for (const r of strong) expect(Math.abs(r.selfLagMs - 60)).toBeLessThanOrEqual(6);
    for (const r of strong) expect(r.micDb).toBeGreaterThan(-9);
    expect(selfVerdict(reports, 0.2).loops).toBeGreaterThanOrEqual(1);
    expect(selfVerdict(reports, 1).loops).toBeGreaterThanOrEqual(1);
    // (the leveller has pulled its trim down on the roar — the microphone's band under −9 — but the raw peak is pinned: still a roar)
    const trimmed = reports.map((r) => ({ ...r, micDb: r.micDb - 12 }));
    expect(selfVerdict(trimmed, 1, -1).loops).toBeGreaterThanOrEqual(1);
    expect(selfVerdict(trimmed, 1, -20).loops).toBe(0);
  });

  it('a loud held note on headphones (−12 dBFS RMS, a shout) is no roar: the microphone is not pinned, the verdict says nothing', () => {
    const n = sec(6);
    const v = brightVoice(n, -12);
    const w = loadWatch();
    const reports = w.run(music(n, -20), add(v, hiss(n, -50)), monitorOf(v));
    for (const r of reports) expect(r.micDb).toBeLessThan(-9);
    expect(selfVerdict(reports, 1, -6).loops).toBe(0);
  });

  it('the track silent (nothing playing yet): nothing is read — 0 at no lag, the reference at −120 dB', () => {
    const n = sec(3);
    const w = loadWatch();
    const reports = w.run(new Float32Array(n), add(voice(n, -20), hiss(n, -50)));
    expect(reports.length).toBeGreaterThanOrEqual(1);
    for (const r of reports) {
      expect(r.corr).toBe(0);
      expect(r.refDb).toBeLessThanOrEqual(-100);
    }
    expect(hitsInARow(reports)).toEqual({ strong: 0, confirmed: 0 });
  });
});

/** The count-in's click as it is played (engine.ts clickBuffer): 1 kHz, 2 ms up, a 12 ms fall. */
function click(at: number, n: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  const a = Math.pow(10, dbfs / 20);
  for (let i = 0; i < sec(0.03) && at + i < n; i++) {
    const t = i / RATE;
    out[at + i] = a * Math.min(1, t / 0.002) * Math.exp(-t / 0.012) * Math.sin(2 * Math.PI * 1000 * t);
  }
  return out;
}
/** A counted word: 180 ms of a voiced sound with a 15 ms rise and a 40 ms fall. */
function word(at: number, n: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  const a = Math.pow(10, dbfs / 20);
  const len = sec(0.18);
  for (let i = 0; i < len && at + i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.015) * Math.min(1, (len - i) / sec(0.04));
    out[at + i] = a * env * (Math.sin(2 * Math.PI * 180 * t) + 0.5 * Math.sin(2 * Math.PI * 360 * t) + 0.3 * Math.sin(2 * Math.PI * 900 * t));
  }
  return out;
}

describe('clicksBack — the count-in back out of the speakers', () => {
  const n = sec(4.2);
  const sentMs = [500, 1700, 2900];
  it('three clicks back 28 ms after they were sent (a wired device on speakers) are heard at 28 ms', () => {
    let x = hiss(n, -60);
    for (const s of sentMs) x = add(x, click(sec(s / 1000 + 0.028), n, -34));
    const tight = countAlong(x, RATE, sentMs, CLICKS_HEARD);
    expect(tight.clicks.every((c) => c.lengthMs !== null && c.lengthMs <= 60)).toBe(true);
    const heard = clicksBack(tight);
    expect(heard).not.toBeNull();
    expect(Math.abs(heard! - 28)).toBeLessThanOrEqual(8);
    // (the latency measure reads the same 28 ms off them: the device's round trip on speakers, as on 10 Dec)
    expect(Math.abs((countAlong(x, RATE, sentMs, COUNT_ALONG).roundTripMs ?? 999) - 28)).toBeLessThanOrEqual(8);
  });

  it('three counted words landing 60 ms after the clicks (a singer right on the beat) are not clicks: words stand too long', () => {
    let x = hiss(n, -60);
    for (const s of sentMs) x = add(x, word(sec(s / 1000 + 0.06), n, -24));
    const tight = countAlong(x, RATE, sentMs, CLICKS_HEARD);
    expect(tight.roundTripMs).not.toBeNull(); // answered, in time —
    expect(clicksBack(tight)).toBeNull(); // — but by a person
  });

  it('nothing in the microphone, or one click only: nothing', () => {
    expect(clicksBack(countAlong(hiss(n, -60), RATE, sentMs, CLICKS_HEARD))).toBeNull();
    const one = add(hiss(n, -60), click(sec(1.7 + 0.028), n, -34));
    expect(clicksBack(countAlong(one, RATE, sentMs, CLICKS_HEARD))).toBeNull();
  });
});
