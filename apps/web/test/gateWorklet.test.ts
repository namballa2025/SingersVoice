/**
 * The voice gate's worklet (public/worklets/gate.js) run in Node with stand-ins for the AudioWorklet globals (15 Dec):
 * the suppressor's spectrum path reconstructs the signal exactly (one hop late) when there is no noise to take out,
 * a hiss is learnt while the gate is closed and taken out from under a voice, a steady whine never opens the gate
 * and becomes the room, a noise floor as loud as the old −34 dBFS escape never opens it either — and a voice does.
 * 16 Dec: a quiet line over a loud hiss is a voice; a key press, a mouse click, a thump between phrases are turned down
 * while a word's "s" is not; a held straight note is never a machine's tone, a whine after a phrase is (and is known when
 * it comes back); music from the room's speakers never lifts the floor into the singer; a quiet voice is never learnt
 * as the noise.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const RATE = 48000;
const BLOCK = 128;

interface Processor {
  port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void };
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
  floorDb: number;
  gainDb: number;
  heardVoice: boolean;
  steady: boolean;
  steadyTones: number;
  learned: number;
}

function loadGate() {
  const src = readFileSync(new URL('../public/worklets/gate.js', import.meta.url), 'utf8');
  Object.defineProperty(globalThis, 'sampleRate', { value: RATE, configurable: true });
  let registered: new () => Processor = null!;
  const reports: Array<Record<string, number | boolean>> = [];
  class AudioWorkletProcessor {
    port = { onmessage: null, postMessage: (m: Record<string, number | boolean>) => reports.push(m) };
  }
  const fn = new Function('AudioWorkletProcessor', 'registerProcessor', src);
  fn(AudioWorkletProcessor, (_n: string, c: typeof registered) => (registered = c));
  const proc = new registered();
  const params: Record<string, Float32Array> = {
    enabled: new Float32Array([1]),
    range: new Float32Array([27]),
    offset: new Float32Array([8]),
    thresholdMax: new Float32Array([-34]),
    hold: new Float32Array([0.15]),
    attack: new Float32Array([0.003]),
    release: new Float32Array([0.18]),
    loudUnder: new Float32Array([3]),
    transientDb: new Float32Array([10]),
  };
  /** Run `signal` through the stage block by block; the output, same length. `onBlock` sees the stage after each block. */
  const run = (signal: Float32Array, onBlock?: (at: number, p: Processor) => void): Float32Array => {
    const out = new Float32Array(signal.length);
    for (let i = 0; i + BLOCK <= signal.length; i += BLOCK) {
      const o = [new Float32Array(BLOCK)];
      proc.process([[signal.subarray(i, i + BLOCK)]], [o], params);
      out.set(o[0]!, i);
      onBlock?.(i, proc);
    }
    return out;
  };
  return { proc, params, run, reports, cleanup: () => delete (globalThis as Record<string, unknown>).sampleRate };
}

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));
const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i]! * x[i]!;
  return Math.sqrt(s / Math.max(1, to - from));
};
/** White noise at `dbfs` RMS (seeded). */
function hiss(n: number, dbfs: number, seed = 1): Float32Array {
  const out = new Float32Array(n);
  let s = seed >>> 0 || 1;
  const a = Math.pow(10, dbfs / 20) * Math.sqrt(3); // uniform noise's RMS is amplitude / √3
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = (s / 4294967296 - 0.5) * 2 * a;
  }
  return out;
}
/** A sung voice: harmonics on `hz` with a 5.5 Hz vibrato of ±3 % and a slow breath-pressure wobble, at `dbfs` RMS. */
function voice(n: number, hz: number, dbfs: number, from = 0): Float32Array {
  const out = new Float32Array(n);
  const amps = [1, 0.5, 0.33, 0.25, 0.2, 0.15, 0.12, 0.1];
  let phase = 0;
  let sum = 0;
  for (let i = from; i < n; i++) {
    const t = i / RATE;
    const f = hz * (1 + 0.03 * Math.sin(2 * Math.PI * 5.5 * t));
    phase += (2 * Math.PI * f) / RATE;
    let v = 0;
    for (let h = 0; h < amps.length; h++) v += amps[h]! * Math.sin(phase * (h + 1));
    v *= 0.8 + 0.2 * Math.sin(2 * Math.PI * 0.7 * t);
    out[i] = v;
    sum += v * v;
  }
  const have = Math.sqrt(sum / Math.max(1, n - from));
  const want = Math.pow(10, dbfs / 20);
  for (let i = from; i < n; i++) out[i] = (out[i]! / have) * want;
  return out;
}
function tone(n: number, hz: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  const a = Math.pow(10, dbfs / 20) * Math.SQRT2;
  for (let i = 0; i < n; i++) out[i] = a * Math.sin((2 * Math.PI * hz * i) / RATE);
  return out;
}
/** The energy of `x[from..to)` between `lo` and `hi` Hz (dB), by 1024-point DFTs of Hann frames. */
function bandDb(x: Float32Array, from: number, to: number, lo: number, hi: number): number {
  const N = 1024;
  let sum = 0;
  let frames = 0;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const k0 = Math.ceil((lo * N) / RATE);
  const k1 = Math.min(N / 2, Math.floor((hi * N) / RATE));
  for (let f = from; f + N <= to; f += N) {
    for (let k = k0; k <= k1; k++) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < N; i++) {
        const v = x[f + i]! * win[i]!;
        const a = (2 * Math.PI * k * i) / N;
        re += v * Math.cos(a);
        im -= v * Math.sin(a);
      }
      sum += re * re + im * im;
    }
    frames++;
  }
  return 10 * Math.log10(sum / Math.max(1, frames) + 1e-12);
}

const add = (...xs: Float32Array[]) => {
  const out = new Float32Array(xs[0]!.length);
  for (const x of xs) for (let i = 0; i < out.length; i++) out[i] = out[i]! + x[i]!;
  return out;
};
const sec = (s: number) => Math.round(RATE * s);
/** A sung phrase from `from` to `to` (samples), faded 10 ms in and out — `voice` over its own stretch. */
function phrase(n: number, hz: number, dbfs: number, from: number, to: number): Float32Array {
  const v = voice(to, hz, dbfs, from);
  const out = new Float32Array(n);
  out.set(v.subarray(0, to));
  const fade = sec(0.01);
  for (let i = 0; i < fade; i++) {
    out[from + i] = out[from + i]! * (i / fade);
    out[to - 1 - i] = out[to - 1 - i]! * (i / fade);
  }
  return out;
}
/** A click at `at`: a 1 ms attack, an exponential decay of `decayMs`, noise or a ring at `hz`, `dbfs` peak. */
function click(n: number, at: number, dbfs: number, { ms = 20, decayMs = 6, hz = 0, seed = 5 } = {}): Float32Array {
  const out = new Float32Array(n);
  const len = sec(ms / 1000);
  let s = seed >>> 0;
  const a = Math.pow(10, dbfs / 20);
  for (let i = 0; i < len && at + i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / 0.001) * Math.exp(-t / (decayMs / 1000));
    s = (s * 1664525 + 1013904223) >>> 0;
    out[at + i] = a * env * (hz ? Math.sin(2 * Math.PI * hz * t) : (s / 4294967296 - 0.5) * 2);
  }
  return out;
}
/** An "s": white noise through two band-passes at 7 kHz (Q 0.9), from `from` to `to`, at `dbfs` RMS. */
function sibilant(n: number, from: number, to: number, dbfs: number): Float32Array {
  const h = hiss(n, 0, 9);
  const out = new Float32Array(n);
  const bp = (fc: number, q: number) => {
    const w = (2 * Math.PI * fc) / RATE;
    const al = Math.sin(w) / (2 * q);
    const a0 = 1 + al;
    const a1 = -2 * Math.cos(w);
    const a2 = 1 - al;
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    return (x: number) => {
      const y = (al * x - al * x2 - a1 * y1 - a2 * y2) / a0;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      return y;
    };
  };
  const f1 = bp(7000, 0.9);
  const f2 = bp(7000, 0.9);
  let sum = 0;
  for (let i = from; i < to; i++) {
    out[i] = f2(f1(h[i]!));
    sum += out[i]! * out[i]!;
  }
  const have = Math.sqrt(sum / (to - from));
  const want = Math.pow(10, dbfs / 20);
  for (let i = from; i < to; i++) out[i] = (out[i]! / have) * want;
  return out;
}
/** A held straight note: no vibrato, a singer's slow drift (±0.6 %, ±0.3 %, ±0.15 % at 0.3 / 1.1 / 2.3 Hz, times `drift`) and ±0.3 dB of level, `amps` harmonics. */
function heldNote(n: number, hz: number, dbfs: number, from: number, to: number, amps: number[], drift = 1): Float32Array {
  const out = new Float32Array(n);
  let ph = 0;
  let sum = 0;
  for (let i = from; i < to; i++) {
    const t = i / RATE;
    const f = hz * (1 + drift * (0.006 * Math.sin(2 * Math.PI * 0.3 * t) + 0.003 * Math.sin(2 * Math.PI * 1.1 * t + 1) + 0.0015 * Math.sin(2 * Math.PI * 2.3 * t + 2)));
    ph += (2 * Math.PI * f) / RATE;
    let v = 0;
    for (let h = 0; h < amps.length; h++) v += amps[h]! * Math.sin(ph * (h + 1));
    v *= Math.pow(10, (drift * 0.3 * Math.sin(2 * Math.PI * 0.4 * t)) / 20);
    out[i] = v;
    sum += v * v;
  }
  const have = Math.sqrt(sum / (to - from));
  for (let i = from; i < to; i++) out[i] = (out[i]! / have) * Math.pow(10, dbfs / 20);
  return out;
}
/** Music from the room's speakers: three-note chords (six harmonics each) changing every 2 s, beating at 1 Hz, at `dbfs` RMS. */
function roomMusic(n: number, dbfs: number): Float32Array {
  const out = new Float32Array(n);
  const chords = [
    [110, 165, 220],
    [98, 147, 196],
    [123, 185, 247],
    [110, 165, 220],
  ];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const c = chords[Math.floor(t / 2) % 4]!;
    let v = 0;
    for (const f of c) for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
    v *= 0.6 + 0.4 * Math.abs(Math.sin(2 * Math.PI * t));
    out[i] = v;
    sum += v * v;
  }
  const have = Math.sqrt(sum / n);
  for (let i = 0; i < n; i++) out[i] = (out[i]! / have) * Math.pow(10, dbfs / 20);
  return out;
}
/** RMS (dB) of `x` over `[from, to)` seconds, and of `y` the same stretch 128 frames later (the stage's delay). */
const inOut = (x: Float32Array, y: Float32Array, from: number, to: number) => ({ in: db(rms(x, sec(from), sec(to))), out: db(rms(y, sec(from) + 128, sec(to) + 128)) });

describe("'sv-gate' worklet", () => {
  it('passes a voice through its spectrum path exactly, 128 frames late, when there is no noise to take out', () => {
    const g = loadGate();
    try {
      const n = RATE * 2;
      const x = voice(n, 220, -20, Math.round(RATE * 0.3)); // a quiet third of a second first: the stage's own warm-up is the room, not the voice
      const y = g.run(x);
      // After the gate has opened (the first phrase's onset), the output is the input delayed by 128 frames, to the sample.
      let maxErr = 0;
      for (let i = RATE; i < n - 128; i++) maxErr = Math.max(maxErr, Math.abs(y[i + 128]! - x[i]!));
      expect(maxErr).toBeLessThan(1e-4);
      expect(g.proc.heardVoice).toBe(true);
      expect(g.reports.at(-1)).toMatchObject({ delayFrames: 128 });
    } finally {
      g.cleanup();
    }
  });

  it("a noise floor as loud as the old −34 dBFS escape never opens the gate, and the room's hiss is learnt and reported", () => {
    const g = loadGate();
    try {
      const n = RATE * 4;
      const y = g.run(hiss(n, -33));
      // Closed from the start: the hiss comes out at least 25 dB down (27 of gate, 15 more of the suppressor once learnt).
      expect(db(rms(y, RATE, n))).toBeLessThan(-33 - 25);
      expect(g.proc.heardVoice).toBe(false);
      const last = g.reports.at(-1) as { noiseDb: number; nsDb: number; floorDb: number };
      expect(last.noiseDb).toBeGreaterThan(-40);
      expect(last.noiseDb).toBeLessThan(-28);
      expect(last.floorDb).toBeLessThan(-30);
      expect(last.nsDb).toBeLessThan(-10); // the suppressor at its floor on noise alone
    } finally {
      g.cleanup();
    }
  });

  it('a steady whine (a USB line at 1 kHz) never opens the gate: no onset at the start, a steady tone later — it becomes the room', () => {
    const g = loadGate();
    try {
      const n = RATE * 6;
      const y = g.run(add(tone(n, 1000, -30), hiss(n, -50)));
      expect(g.proc.heardVoice).toBe(false);
      expect(db(rms(y, RATE * 2, n))).toBeLessThan(-30 - 25);
      // The same whine arriving after a quiet start: it opens the gate for at most the steady window, then is the room.
      const g2 = loadGate();
      try {
        const late = add(tone(n, 1000, -30), hiss(n, -60));
        late.fill(0, 0, RATE); // a second of nothing first (the whine switched on)
        for (let i = 0; i < RATE; i++) late[i] = hiss(1, -60, i + 7)[0]!;
        const y2 = g2.run(late);
        expect(g2.proc.steadyTones).toBeGreaterThanOrEqual(1);
        expect(db(rms(y2, RATE * 4, n))).toBeLessThan(-30 - 25); // from the fourth second on it is closed
        expect(g2.proc.floorDb).toBeGreaterThan(-34); // the room is the tone now
      } finally {
        g2.cleanup();
      }
    } finally {
      g.cleanup();
    }
  });

  it('a voice over a loud hiss opens the gate, the hiss under the voice comes out quieter and the voice does not', () => {
    const g = loadGate();
    try {
      const n = RATE * 6;
      const noise = hiss(n, -36, 3);
      const sung = voice(n, 196, -18, RATE * 2); // two seconds of the room, then the voice
      const y = g.run(add(noise, sung));
      // The first two seconds (noise alone): well down.
      expect(db(rms(y, RATE * 0.5, RATE * 2))).toBeLessThan(-36 - 20);
      // The voice heard: open, its level within 1 dB (the hiss adds little; the voice's harmonics pass whole).
      const sungIn = db(rms(sung, RATE * 3, RATE * 5));
      const out = db(rms(y, RATE * 3 + 128, RATE * 5 + 128));
      expect(g.proc.heardVoice).toBe(true);
      expect(Math.abs(out - sungIn)).toBeLessThan(1.5);
      // The hiss between the harmonics: the output's energy from 6 kHz up (the voice has nothing there) against the input's.
      const inHf = bandDb(add(noise, sung), RATE * 3, RATE * 5, 6000, 20000);
      const outHf = bandDb(y, RATE * 3 + 128, RATE * 5 + 128, 6000, 20000);
      expect(inHf - outHf).toBeGreaterThan(10); // the suppressor's work under the voice (its floor is 15 dB)
      // …and the voice's own band is left alone: 150–1700 Hz within 1 dB.
      const inV = bandDb(add(noise, sung), RATE * 3, RATE * 5, 150, 1700);
      const outV = bandDb(y, RATE * 3 + 128, RATE * 5 + 128, 150, 1700);
      expect(Math.abs(inV - outV)).toBeLessThan(1);
    } finally {
      g.cleanup();
    }
  });

  it('with the gate off the stage is a plain 128-frame delay (the chain’s latency does not move with the switch)', () => {
    const g = loadGate();
    try {
      g.params.enabled = new Float32Array([0]);
      const n = RATE;
      const x = add(hiss(n, -30, 5), voice(n, 300, -20));
      const y = g.run(x);
      let maxErr = 0;
      for (let i = RATE / 2; i < n - 128; i++) maxErr = Math.max(maxErr, Math.abs(y[i + 128]! - x[i]!)); // after the gain's own ramp to 0 dB
      expect(maxErr).toBeLessThan(1e-4);
    } finally {
      g.cleanup();
    }
  });
  // ---- 16 Dec: the owner's recording of that night (a desk microphone on speakers; key presses and clicks as bangs; quiet lines cut) ----

  it('a quiet line over a loud hiss is a voice: 5 dB over the floor, under the full 8 dB offset, with a clear period', () => {
    const g = loadGate();
    try {
      const n = sec(6);
      const x = add(hiss(n, -40, 3), phrase(n, 180, -34, sec(1), sec(3)), phrase(n, 180, -34, sec(3.8), sec(5.8)));
      const gains: number[] = [];
      let floor = 0;
      const y = g.run(x, (i, p) => {
        if (i >= sec(2) && i < sec(3)) gains.push(p.gainDb);
        if (i === sec(2)) floor = p.floorDb;
      });
      const r = inOut(x, y, 2, 3);
      expect(r.in - floor).toBeLessThan(8); // under the offset: the old rule shut it
      expect(r.in - floor).toBeGreaterThan(4);
      expect(gains.filter((d) => d > -3).length / gains.length).toBeGreaterThan(0.95);
      expect(r.in - r.out).toBeLessThan(3); // the suppressor shaves a little hiss from under it, never the voice
      expect((g.reports.at(-1) as { noiseDb: number }).noiseDb).toBeLessThan(-37); // the hiss learnt, never the line
    } finally {
      g.cleanup();
    }
  });

  it("a key press, a mouse click, a thump between phrases are turned down; a word's 's' and the vowel after a 'p' are not", () => {
    const g = loadGate();
    try {
      const n = sec(8);
      const x = add(
        hiss(n, -50, 3),
        phrase(n, 180, -20, sec(1), sec(2)),
        click(n, sec(2.8), -20, { ms: 25, decayMs: 6 }), // a key: a broadband click
        click(n, sec(3.3), -20, { ms: 40, decayMs: 12, hz: 80 }), // a thump on the desk
        click(n, sec(3.8), -16, { ms: 15, decayMs: 4, hz: 3000 }), // a mouse click
        sibilant(n, sec(4.5), sec(4.6), -25), // an "s" starting the next word…
        phrase(n, 200, -20, sec(4.6), sec(5.6)), // …and the word
        click(n, sec(6.4), -22, { ms: 15, decayMs: 5, hz: 300 }), // a "p" starting a phrase…
        phrase(n, 170, -20, sec(6.415), sec(7.4)), // …and its vowel
      );
      const y = g.run(x);
      const down = (from: number, to: number) => {
        const r = inOut(x, y, from, to);
        return r.in - r.out;
      };
      expect(down(2.8, 2.83)).toBeGreaterThan(20); // the key
      expect(down(3.3, 3.34)).toBeGreaterThan(20); // the thump
      expect(down(3.8, 3.815)).toBeGreaterThan(20); // the mouse
      expect(down(4.51, 4.6)).toBeLessThan(3); // the "s" comes through (its first 32 ms at the room's gain, the rest whole)
      expect(down(4.54, 4.6)).toBeLessThan(1);
      expect(down(4.6, 4.63)).toBeLessThan(1); // the vowel after it, from its first frame
      expect(down(6.415, 6.465)).toBeLessThan(4); // a vowel from silence: its first 50 ms (the plosive before it is softened; the vowel opens within 20 ms)
      expect(down(6.5, 7.3)).toBeLessThan(0.5);
      expect(down(1.2, 1.9)).toBeLessThan(0.5);
    } finally {
      g.cleanup();
    }
  });

  it("a held straight note at the singing level is never a machine's tone — at 120, 250, 440 Hz, with a singer's slightest drift", () => {
    for (const [hz, amps, drift] of [
      [250, [1, 0.5, 0.33, 0.25, 0.2, 0.15, 0.12, 0.1], 1],
      [440, [1, 0.3, 0.1], 1],
      [120, [1, 0.5, 0.33, 0.25, 0.2, 0.15, 0.12, 0.1], 1],
      [300, [1, 0.4, 0.2, 0.1], 0.25],
    ] as Array<[number, number[], number]>) {
      const g = loadGate();
      try {
        const n = sec(8);
        const x = add(hiss(n, -50, 4), phrase(n, hz, -20, sec(1), sec(2.5)), heldNote(n, hz, -20, sec(3), sec(7.5), amps, drift));
        let closed = 0;
        let total = 0;
        const y = g.run(x, (i, p) => {
          if (i >= sec(3.2) && i < sec(7.4)) {
            total++;
            if (p.gainDb < -3) closed++;
          }
        });
        expect(g.proc.steadyTones, `${hz} Hz ×${drift}`).toBe(0);
        expect(closed / total, `${hz} Hz ×${drift}`).toBeLessThan(0.01);
        const r = inOut(x, y, 4, 7);
        expect(Math.abs(r.in - r.out), `${hz} Hz ×${drift}`).toBeLessThan(0.5);
      } finally {
        g.cleanup();
      }
    }
  });

  it('a whine that starts after a phrase is a tone within two seconds, the singer sings over it, and it is known when it comes back', () => {
    const g = loadGate();
    try {
      const n = sec(14);
      const w = tone(n, 1000, -40);
      w.fill(0, 0, sec(3)); // the whine from 3 s on
      const x = add(hiss(n, -55, 6), w, phrase(n, 180, -20, sec(1), sec(2.5)), phrase(n, 180, -20, sec(7), sec(9)));
      const y = g.run(x);
      expect(g.proc.steadyTones).toBe(1);
      expect(inOut(x, y, 5.2, 7).out).toBeLessThan(-40 - 15); // closed on the whine within two seconds of its start
      const p2 = inOut(x, y, 7.2, 8.8);
      expect(Math.abs(p2.in - p2.out)).toBeLessThan(0.5); // the phrase over it whole
      expect(inOut(x, y, 9.6, 11).out).toBeLessThan(-40 - 15); // the whine again: shut at once (known), no second wait
    } finally {
      g.cleanup();
    }
  });

  it("music from the room's speakers never lifts the floor into the singer: the floor stays under the music and the singer passes", () => {
    const g = loadGate();
    try {
      const n = sec(12);
      const x = add(hiss(n, -48, 2), roomMusic(n, -30), phrase(n, 200, -22, sec(3), sec(6)), phrase(n, 180, -22, sec(9), sec(11.5)));
      let maxFloor = -120;
      const y = g.run(x, (i, p) => {
        if (i > sec(1)) maxFloor = Math.max(maxFloor, p.floorDb);
      });
      expect(maxFloor).toBeLessThan(-30); // under the music's own level, never at the singer's
      const p1 = inOut(x, y, 3.3, 5.8);
      expect(Math.abs(p1.in - p1.out)).toBeLessThan(5);
      // (the music alone between the phrases may pass as a voice where it is clearly periodic — a chord on an octave —
      // and is turned down where it is not; before the first voice and in a break of two seconds and more the suppressor
      // takes it for the noise and shaves the next phrase by a few dB where their harmonics meet (4 here). Keeping the
      // music out of the microphone is echo cancellation's work — the speakers mode, where the leak sits 20–30 dB lower,
      // and which the microphone itself switches on when it hears the speakers (16 Dec later); the gate's is never to
      // shut the singer out behind it. A cut that learnt a periodic sound only when it was one steady tone read 0.0 here
      // and lost the 15 Dec whine under a louder hiss — not steady by the tone rule, so nothing learnt.)
      expect((g.reports.at(-1) as { noiseDb: number }).noiseDb).toBeLessThan(-30);
    } finally {
      g.cleanup();
    }
  });

  it('a quiet voice singing on for eight seconds is never learnt as the noise', () => {
    const g = loadGate();
    try {
      const n = sec(11);
      const x = add(hiss(n, -40, 3), phrase(n, 180, -34, sec(1.5), sec(10.5)));
      const y = g.run(x);
      const last = g.reports.at(-1) as { noiseDb: number };
      expect(last.noiseDb).toBeGreaterThan(-42);
      expect(last.noiseDb).toBeLessThan(-38);
      const r = inOut(x, y, 8, 10);
      expect(r.in - r.out).toBeLessThan(3);
    } finally {
      g.cleanup();
    }
  });
});
