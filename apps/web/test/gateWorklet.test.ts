/**
 * The voice gate's worklet (public/worklets/gate.js) run in Node with stand-ins for the AudioWorklet globals (15 Dec):
 * the suppressor's spectrum path reconstructs the signal exactly (one hop late) when there is no noise to take out,
 * a hiss is learnt while the gate is closed and taken out from under a voice, a steady whine never opens the gate
 * and becomes the room, a noise floor as loud as the old −34 dBFS escape never opens it either — and a voice does.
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
  /** Run `signal` through the stage block by block; the output, same length. */
  const run = (signal: Float32Array): Float32Array => {
    const out = new Float32Array(signal.length);
    for (let i = 0; i + BLOCK <= signal.length; i += BLOCK) {
      const o = [new Float32Array(BLOCK)];
      proc.process([[signal.subarray(i, i + BLOCK)]], [o], params);
      out.set(o[0]!, i);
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
});
