// The audio lab: the real vocal chain and mix bus rendered offline in Chromium (OfflineAudioContext +
// the AudioWorklets), measured with synthetic signals — what a listener would hear, in numbers:
//   - the chain's parallel paths land together (no comb filter / echo in its impulse response);
//   - the de-esser never boosts a quiet top end (the browser compressor's hidden makeup is taken out)
//     and does duck a loud "s" (a 9 kHz tone, in its band);
//   - the vocal leaves the chain under its ceiling however hot it comes in;
//   - the mix bus brings a quiet track and a hot or quiet vocal to their targets, holds a mix pushed
//     to +30 / +30 under the mix target, and never lets a sample over full scale.
//   node tools/ci/audio-lab.mjs
// Exits 1 when any check fails. Needs playwright (local install or /opt/npm-tools) and esbuild.
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require('/opt/npm-tools/node_modules/playwright');
}
const esbuild = require('esbuild');

const root = path.resolve(new URL('../..', import.meta.url).pathname);
const bundle = esbuild.buildSync({ entryPoints: [path.join(root, 'apps/web/src/audio/lab.ts')], bundle: true, format: 'esm', platform: 'browser', write: false });
const labJs = bundle.outputFiles[0].text;
const page_html = '<!doctype html><meta charset="utf-8"><title>audio lab</title><script type="module" src="/lab.js"></script>';
const server = http.createServer((req, res) => {
  if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(page_html);
  if (req.url === '/lab.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(labJs);
  const m = /^\/worklets\/([a-z-]+\.js)$/.exec(req.url ?? '');
  if (m) return res.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(path.join(root, 'apps/web/public/worklets', m[1])));
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await pw.chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('page error', e));
page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.svLab));

const results = await page.evaluate(async () => {
  const L = window.svLab;
  const RATE = 48000;
  const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));
  async function offline(seconds, channels = 1, worklets = true) {
    const ctx = new OfflineAudioContext(channels, Math.round(seconds * RATE), RATE);
    if (worklets) for (const m of ['dynamics.js', 'shaper.js', 'leveler.js', 'pitch-shifter.js', 'gate.js', 'howl.js', 'ducker.js']) await ctx.audioWorklet.addModule('/worklets/' + m);
    return ctx;
  }
  function tone(ctx, hz, dbfs, seconds, from = 0, channels = 1) {
    const buf = ctx.createBuffer(channels, Math.round(seconds * RATE), RATE);
    const a = Math.pow(10, dbfs / 20);
    for (let c = 0; c < channels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = a * Math.sin((2 * Math.PI * hz * i) / RATE);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.start(from);
    return src;
  }
  /** A "voice": a harmonic series on 180 Hz with vibrato and a slow envelope — pitched, dynamic, like singing. */
  function voice(ctx, dbfs, seconds, from = 0) {
    const buf = ctx.createBuffer(1, Math.round(seconds * RATE), RATE);
    const d = buf.getChannelData(0);
    let phase = 0;
    let peak = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / RATE;
      const f0 = 180 * (1 + 0.012 * Math.sin(2 * Math.PI * 5.5 * t));
      phase += (2 * Math.PI * f0) / RATE;
      let v = 0;
      for (let h = 1; h <= 12; h++) v += Math.sin(phase * h) / h;
      const env = 0.55 + 0.45 * Math.sin(2 * Math.PI * 0.7 * t);
      d[i] = v * env;
      if (Math.abs(d[i]) > peak) peak = Math.abs(d[i]);
    }
    // Scale to the wanted RMS.
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    const g = Math.pow(10, dbfs / 20) / Math.sqrt(sum / d.length);
    for (let i = 0; i < d.length; i++) d[i] *= g;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.start(from);
    return src;
  }
  const rmsDb = (d, from, to) => {
    let s = 0;
    const a = Math.round(from * RATE);
    const b = Math.round(to * RATE);
    for (let i = a; i < b; i++) s += d[i] * d[i];
    return db(Math.sqrt(s / (b - a)));
  };
  const peakOf = (d, from = 0, to = d.length / RATE) => {
    let p = 0;
    const a = Math.round(from * RATE);
    const b = Math.round(to * RATE);
    for (let i = a; i < b; i++) if (Math.abs(d[i]) > p) p = Math.abs(d[i]);
    return p;
  };
  const out = {};
  /** White noise at `dbfs` RMS for `seconds`. */
  function noise(ctx, dbfs, seconds, from = 0) {
    const buf = ctx.createBuffer(1, Math.round(seconds * RATE), RATE);
    const d = buf.getChannelData(0);
    const a = Math.pow(10, dbfs / 20) * Math.sqrt(3); // uniform noise: RMS = peak / √3
    for (let i = 0; i < d.length; i++) d[i] = a * (Math.random() * 2 - 1);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.start(from);
    return src;
  }
  /** The fundamental of `d` between `from` and `to` (s), by autocorrelation over 50–1300 Hz: Hz, or 0 when nothing periodic. */
  function f0(d, from, to) {
    const a = Math.round(from * RATE);
    const n = Math.round((to - from) * RATE);
    const minLag = Math.floor(RATE / 1300);
    const maxLag = Math.ceil(RATE / 50);
    let best = 0;
    let bestVal = -1;
    let energy = 0;
    for (let i = 0; i < n; i++) energy += d[a + i] * d[a + i];
    if (energy / n < 1e-8) return 0;
    const vals = new Float32Array(maxLag + 1);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let acf = 0;
      let m = 0;
      for (let i = 0; i + lag < n; i++) {
        acf += d[a + i] * d[a + i + lag];
        m += d[a + i] * d[a + i] + d[a + i + lag] * d[a + i + lag];
      }
      vals[lag] = m > 0 ? (2 * acf) / m : 0;
    }
    let globalMax = 0;
    for (let lag = minLag; lag <= maxLag; lag++) if (vals[lag] > globalMax) globalMax = vals[lag];
    for (let lag = minLag + 1; lag < maxLag; lag++) {
      if (vals[lag] > vals[lag - 1] && vals[lag] >= vals[lag + 1] && vals[lag] >= 0.8 * globalMax) {
        best = lag;
        bestVal = vals[lag];
        break;
      }
    }
    if (!best || bestVal < 0.5) return 0;
    const y0 = vals[best - 1];
    const y1 = vals[best];
    const y2 = vals[best + 1];
    const den = y0 - 2 * y1 + y2;
    return RATE / (best + (den !== 0 ? (0.5 * (y0 - y2)) / den : 0));
  }
  /** The ripple of the level (dB, max − min of 10 ms RMS windows) between `from` and `to`: the flutter a grain shifter leaves on a steady tone. */
  function ripple(d, from, to) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = from; t + 0.01 <= to; t += 0.01) {
      const v = rmsDb(d, t, t + 0.01);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return hi - lo;
  }
  const pitchOnly = (extra) => ({ ...L.VOXFORGE_DEFAULTS, gtOn: false, eqOn: false, compOn: false, pcOn: false, dsOn: false, exOn: false, satOn: false, chOn: false, dlOn: false, rvOn: false, rdOn: false, ...extra });

  /** Noise shaped like a breath or an "s": white noise through one-pole high- and low-passes (twice each), a soft rise and fall, at `dbfs` RMS. */
  function shapedNoise(ctx, dbfs, seconds, from, loHz, hiHz, riseS = 0.05) {
    const n = Math.round(seconds * RATE);
    const buf = ctx.createBuffer(1, n, RATE);
    const d = buf.getChannelData(0);
    const aLo = Math.exp((-2 * Math.PI * loHz) / RATE);
    const aHi = Math.exp((-2 * Math.PI * hiHz) / RATE);
    let hp1 = 0, hp2 = 0, p1 = 0, p2 = 0, lp1 = 0, lp2 = 0;
    for (let i = 0; i < n; i++) {
      const x = Math.random() * 2 - 1;
      hp1 = aLo * (hp1 + x - p1); p1 = x;
      hp2 = aLo * (hp2 + hp1 - p2); p2 = hp1;
      lp1 += (1 - aHi) * (hp2 - lp1);
      lp2 += (1 - aHi) * (lp1 - lp2);
      const t = i / RATE;
      const env = Math.min(1, t / riseS, (seconds - t) / riseS);
      d[i] = lp2 * Math.max(0, env);
    }
    let sum = 0;
    for (let i = 0; i < n; i++) sum += d[i] * d[i];
    const g = Math.pow(10, dbfs / 20) / Math.sqrt(sum / n);
    for (let i = 0; i < n; i++) d[i] *= g;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.start(from);
    return src;
  }
  /** The level of one frequency (a sine's dBFS) between `from` and `to`, by Goertzel. */
  function toneDb(d, hz, from, to) {
    const a = Math.round(from * RATE);
    const n = Math.round((to - from) * RATE);
    const w = (2 * Math.PI * hz) / RATE;
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      re += d[a + i] * Math.cos(w * i);
      im -= d[a + i] * Math.sin(w * i);
    }
    return db((2 * Math.sqrt(re * re + im * im)) / n);
  }

  const bandDb = (d, lo, hi, from, to) => {
    // Energy of d in [lo, hi) Hz over [from, to) s: a Goertzel sweep is too slow — an FFT of 32768 points, averaged over hops.
    const N = 32768;
    const a = Math.round(from * RATE);
    const b = Math.round(to * RATE) - N;
    let e = 0;
    let hops = 0;
    for (let start = a; start < b; start += N) {
      const re = new Float64Array(N);
      const im = new Float64Array(N);
      for (let i = 0; i < N; i++) re[i] = d[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
      // in-place radix-2 FFT
      for (let i = 1, j = 0; i < N; i++) {
        let bit = N >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
          [re[i], re[j]] = [re[j], re[i]];
          [im[i], im[j]] = [im[j], im[i]];
        }
      }
      for (let len = 2; len <= N; len <<= 1) {
        const ang = (-2 * Math.PI) / len;
        const wr = Math.cos(ang);
        const wi = Math.sin(ang);
        for (let i = 0; i < N; i += len) {
          let cr = 1;
          let ci = 0;
          for (let k = 0; k < len / 2; k++) {
            const ur = re[i + k];
            const ui = im[i + k];
            const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
            const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
            re[i + k] = ur + vr;
            im[i + k] = ui + vi;
            re[i + k + len / 2] = ur - vr;
            im[i + k + len / 2] = ui - vi;
            const nr = cr * wr - ci * wi;
            ci = cr * wi + ci * wr;
            cr = nr;
          }
        }
      }
      const k0 = Math.floor((lo * N) / RATE);
      const k1 = Math.ceil((hi * N) / RATE);
      for (let k = k0; k < k1; k++) e += re[k] * re[k] + im[k] * im[k];
      hops++;
    }
    return 10 * Math.log10(e / Math.max(1, hops) / N + 1e-12);
  };

  // 0. The voice gate: the room, the breaths and the noises between phrases turned down; the voice itself untouched and let
  //    through at once — a sung phrase, its first 30 ms, the "s" that starts a word.
  {
    const r = {};
    for (const gate of [false, true]) {
      const ctx = await offline(6, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), gtOn: gate, rvOn: false, rdOn: false });
      noise(ctx, -52, 6).connect(chain.input); // the room: a phone's hiss, all along
      voice(ctx, -20, 2).connect(chain.input); // a phrase…
      shapedNoise(ctx, -30, 0.5, 2.25, 300, 3000).connect(chain.input); // …a breath right after it (as loud as quiet singing)…
      shapedNoise(ctx, -28, 0.7, 3.5, 300, 3000).connect(chain.input); // …a long breath in the break…
      shapedNoise(ctx, -25, 0.1, 4.9, 5000, 10000, 0.01).connect(chain.input); // …an "s" starting the next word…
      voice(ctx, -20, 1, 5).connect(chain.input); // …the phrase
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      r[gate ? 'on' : 'off'] = {
        room: +rmsDb(d, 3.0, 3.4).toFixed(1),
        breathAfter: +rmsDb(d, 2.5, 2.75).toFixed(1),
        breathBreak: +rmsDb(d, 3.75, 4.2).toFixed(1),
        sibilant: +rmsDb(d, 4.91, 4.99).toFixed(1),
        voice: +rmsDb(d, 5.3, 5.9).toFixed(1),
        onset: +rmsDb(d, 5.0, 5.03).toFixed(1),
        tail: +rmsDb(d, 1.9, 2.0).toFixed(1),
      };
    }
    out.gate = r;
  }

  // 0b. The start (10 Dec): before any voice has been heard the gate is closed and opens for a voice alone — a bright hiss
  //     burst at the level of quiet singing (a Bluetooth earphone's line opening, the owner's recording of 9 Dec: half a
  //     second of hiss at 0.5 s, lifted to the singing's level) is turned down, the first phrase after it through whole.
  {
    const r = {};
    for (const gate of [false, true]) {
      const ctx = await offline(5, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), gtOn: gate, rvOn: false, rdOn: false });
      noise(ctx, -55, 5).connect(chain.input); // the line's own hiss, all along
      shapedNoise(ctx, -36, 0.5, 0.4, 3500, 7000, 0.02).connect(chain.input); // the burst: bright, at a quiet singer's level, before any voice
      voice(ctx, -20, 1.5, 2).connect(chain.input); // the first phrase
      shapedNoise(ctx, -36, 0.4, 4.2, 3500, 7000, 0.02).connect(chain.input); // a second burst, after the voice (the bright rule applies now, 16 dB under the voice: still the room)
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      r[gate ? 'on' : 'off'] = {
        burst: +rmsDb(d, 0.5, 0.85).toFixed(1),
        before: +rmsDb(d, 0.1, 0.35).toFixed(1),
        voice: +rmsDb(d, 2.3, 3.4).toFixed(1),
        onset: +rmsDb(d, 2.0, 2.05).toFixed(1),
        later: +rmsDb(d, 4.3, 4.55).toFixed(1),
      };
    }
    out.start = r;
  }

  // 0e. A quiet microphone (16 Dec 13:33 — the owner's QuadCast: the voice at −30 dBFS raw, the room at −60): the voice's
  //     recent level (`singRef`) falls between phrases, 2 dB/s to −45, and the loud rule measures against it — after seven
  //     seconds of rest (a song's intro) a breath, a whisper, the room's own hiss 13 dB over the floor passed it, and the
  //     chain's gains and the mix's rider then lifted that hiss to the singing's level: the "static" before the first line
  //     of every take. Outside a phrase a loud or bright sound now stands OUT_OF_PHRASE_OVER_ROOM_DB over the floor as well:
  //     the breaths stay the room, the "s" that starts the next word (24 dB over it) and the quiet phrase come through as before.
  {
    const r = {};
    for (const gate of [false, true]) {
      const ctx = await offline(14.5, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), gtOn: gate, rvOn: false, rdOn: false });
      noise(ctx, -60, 14.5).connect(chain.input); // the room, all along
      voice(ctx, -30, 2, 0.5).connect(chain.input); // a quiet phrase…
      shapedNoise(ctx, -47, 0.7, 5.0, 300, 3000, 0.05).connect(chain.input); // …a breath 2.5 s into the break (the voice's level fallen 5 dB: still over the breath)…
      shapedNoise(ctx, -47, 0.7, 11.0, 300, 3000, 0.05).connect(chain.input); // …another 8.5 s in (the level fallen to −45: the breath within 3 dB of it — "loud" before 13:33; 5 dB under the 18 dB the rule wants over the room, whatever the room's reading that run)…
      shapedNoise(ctx, -36, 0.1, 12.9, 5000, 10000, 0.01).connect(chain.input); // …the "s" starting the next word…
      voice(ctx, -30, 1, 13).connect(chain.input); // …the next phrase
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      r[gate ? 'on' : 'off'] = {
        breath1: +rmsDb(d, 5.15, 5.65).toFixed(1),
        breath2: +rmsDb(d, 11.4, 11.7).toFixed(1),
        room: +rmsDb(d, 7.0, 8.5).toFixed(1),
        sibilant: +rmsDb(d, 12.91, 12.99).toFixed(1),
        voice: +rmsDb(d, 13.3, 13.9).toFixed(1),
        phrase: +rmsDb(d, 0.8, 2.4).toFixed(1),
      };
    }
    out.quietMic = r;
  }

  // 0c. A narrowband microphone (10 Dec): the chain told a phone-call line is in (setNarrowband) rolls off what the line
  //     cannot carry — a voice band-limited to 7 kHz with the codec's grit above it: the output's 8–16 kHz far down, the
  //     voice's level kept; a full-band voice through the chain as the preset asks is untouched by the fitting being off.
  {
    const ctx = await offline(4, 1, true);
    const chain = L.createVoxForgeChain(ctx, true);
    chain.apply({ ...L.presetParams('studio'), rvOn: false, rdOn: false, exOn: true, exAmt: 0.6 });
    chain.setNarrowband(true);
    voice(ctx, -20, 3.5, 0.2).connect(chain.input);
    shapedNoise(ctx, -45, 3.5, 0.2, 8500, 15000, 0.05).connect(chain.input); // the codec's grit over the band
    chain.output.connect(ctx.destination);
    const d = (await ctx.startRendering()).getChannelData(0);
    const ctx2 = await offline(4, 1, true);
    const chain2 = L.createVoxForgeChain(ctx2, true);
    chain2.apply({ ...L.presetParams('studio'), rvOn: false, rdOn: false, exOn: true, exAmt: 0.6 });
    voice(ctx2, -20, 3.5, 0.2).connect(chain2.input);
    shapedNoise(ctx2, -45, 3.5, 0.2, 8500, 15000, 0.05).connect(chain2.input);
    chain2.output.connect(ctx2.destination);
    const d2 = (await ctx2.startRendering()).getChannelData(0);
    const hiDb = (x) => { // energy above 8.5 kHz: the same fourth-order high-pass the gate measures with
      const bq = (hz) => { const w0 = (2 * Math.PI * hz) / RATE, cw = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2), a0 = 1 + al; const b0 = (1 + cw) / 2 / a0, b1 = -(1 + cw) / a0, b2 = b0, a1 = (-2 * cw) / a0, a2 = (1 - al) / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0; return (v) => { const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; return y; }; };
      const f1 = bq(8500), f2 = bq(8500);
      let e = 0, n = 0;
      for (let i = Math.round(1 * RATE); i < Math.round(3.5 * RATE); i++) { const y = f2(f1(x[i])); e += y * y; n++; }
      return db(Math.sqrt(e / n));
    };
    // The gate's bandwidth measure (what engine.ts judges on): a voice over a line's hiss that stops at 7 kHz, and the same
    // voice over a real microphone's hiss (to 16 kHz) — the ratio reported after a few seconds of each.
    const measure = async (hissTopHz) => {
      const ctx = await offline(4, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), rvOn: false, rdOn: false });
      voice(ctx, -22, 3.6, 0.2).connect(chain.input);
      // The hiss: a phone line's falls off at its top like a codec's resampler (a 16 kHz codec: 7.5 kHz, two more
      // Butterworth low-passes on the shaped noise — about 36 dB an octave in all); a real microphone's runs to 16 kHz.
      let hiss = shapedNoise(ctx, -50, 3.8, 0, 300, hissTopHz, 0.02);
      if (hissTopHz < 10000) {
        for (let k = 0; k < 2; k++) {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = hissTopHz;
          lp.Q.value = 20 * Math.log10(Math.SQRT1_2);
          hiss.connect(lp);
          hiss = lp;
        }
      }
      hiss.connect(chain.input);
      chain.output.connect(ctx.destination);
      await ctx.startRendering();
      await new Promise((r) => setTimeout(r, 80)); // the worklet's last report
      return { bandRatio: chain.gate.bandRatio, bandHops: chain.gate.bandHops, heardVoice: chain.gate.heardVoice };
    };
    out.narrowband = { fitted: { voice: +rmsDb(d, 1, 3.5).toFixed(1), hi: +hiDb(d).toFixed(1) }, plain: { voice: +rmsDb(d2, 1, 3.5).toFixed(1), hi: +hiDb(d2).toFixed(1) }, phoneLine: await measure(7500), realMic: await measure(16000) };
  }

  // 0d. A noisy microphone (15 Dec — the owner's recording of that day: ten seconds of static at the level of the singing
  //     before the music, static under the voice, a 1 kHz whine throughout): a hiss at −36 dBFS with two whines (1000 and
  //     1150 Hz, −40) under a voice sung in phrases from 3 s. The gate never opens on the noise (the whine is periodic — a
  //     steady tone is not a voice; the hiss is loud — a loud floor is still the floor), the suppressor takes the hiss out
  //     from under the voice, and the whole publish path (the mix bus) keeps the breaks quiet.
  {
    const SEC = 12;
    const build = async (withNoise, withVoice, gateOn = true) => {
      const ctx = await offline(SEC, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), rvOn: false, rdOn: false, gtOn: gateOn });
      if (withVoice) {
        voice(ctx, -16, 2.5, 3).connect(chain.input);
        voice(ctx, -16, 2.5, 7).connect(chain.input);
      }
      if (withNoise) {
        noise(ctx, -36, SEC).connect(chain.input);
        tone(ctx, 1000, -40, SEC).connect(chain.input);
        tone(ctx, 1150, -40, SEC).connect(chain.input);
      }
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      return { d, gate: chain.gate };
    };
    const noisy = await build(true, true);
    const clean = await build(false, true);
    const alone = await build(true, false);
    const ungated = await build(true, true, false); // the gate and its suppressor off: what the chain made of the noise before 15 Dec
    const d = noisy.d;
    const sung = rmsDb(d, 3.3, 5.3);
    const cleanSung = rmsDb(clean.d, 3.3, 5.3);
    out.noisyMic = {
      beforeDb: +rmsDb(d, 0.5, 2.8).toFixed(1), // the noise alone, before the first phrase
      gapDb: +rmsDb(d, 6, 6.9).toFixed(1), // between the phrases
      afterDb: +rmsDb(d, 10, 11.8).toFixed(1), // after the last
      aloneDb: +rmsDb(alone.d, 2, 11.8).toFixed(1), // no voice at all, the whole take
      sungDb: +sung.toFixed(1),
      cleanSungDb: +cleanSung.toFixed(1),
      whineBeforeDb: +toneDb(d, 1000, 0.5, 2.8).toFixed(1),
      whineGapDb: +toneDb(d, 1000, 6, 6.9).toFixed(1),
      hissUnderVoiceDb: +bandDb(d, 8000, 16000, 3.3, 5.3).toFixed(1), // the voice has nothing up here: the hiss under it (the lab's band measure: relative, not dBFS)
      hissUnderVoiceCleanDb: +bandDb(clean.d, 8000, 16000, 3.3, 5.3).toFixed(1),
      hissUnderVoiceUngatedDb: +bandDb(ungated.d, 8000, 16000, 3.3, 5.3).toFixed(1), // …and with the gate and the suppressor off
      ungatedBeforeDb: +rmsDb(ungated.d, 0.5, 2.8).toFixed(1),
      ungatedGapDb: +rmsDb(ungated.d, 6, 6.9).toFixed(1),
      voiceBandDb: +bandDb(d, 150, 3000, 3.3, 5.3).toFixed(1),
      voiceBandCleanDb: +bandDb(clean.d, 150, 3000, 3.3, 5.3).toFixed(1),
      gate: { ...noisy.gate },
      gateAlone: { ...alone.gate },
    };
    // …and through the mix bus (PUBLISH MODE: the vocal rider, the duck): the voice bus between the phrases, and the music's duck.
    {
      const ctx = await offline(SEC, 2, true);
      const bus = new L.MixBus(ctx, true, { grandStudio: false });
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), rvOn: false, rdOn: false });
      voice(ctx, -16, 2.5, 3).connect(chain.input);
      voice(ctx, -16, 2.5, 7).connect(chain.input);
      noise(ctx, -36, SEC).connect(chain.input);
      tone(ctx, 1000, -40, SEC).connect(chain.input);
      const v = bus.addVocal('v', chain.output);
      const merger = ctx.createChannelMerger(2);
      v.out.connect(merger, 0, 0);
      v.out.connect(merger, 0, 1);
      merger.connect(ctx.destination);
      const r = (await ctx.startRendering()).getChannelData(0);
      out.noisyMic.bus = { beforeDb: +rmsDb(r, 0.5, 2.8).toFixed(1), sungDb: +rmsDb(r, 3.3, 5.3).toFixed(1), gapDb: +rmsDb(r, 6.2, 6.9).toFixed(1), afterDb: +rmsDb(r, 10.5, 11.8).toFixed(1) };
    }
  }

  // 0e. The desk (16 Dec — the owner's recording of that night: a desk microphone, every key press and mouse click a bang
  //     between the phrases, quiet lines cut): through the whole chain, a key press (a broadband click), a thump on the
  //     desk (an 80 Hz ring) and a mouse click (a 3 kHz ring) between two phrases are turned down like the room, while the
  //     phrases, a word's leading "s" and a held straight note are untouched; a quiet line sung 7 dB over a loud hiss is
  //     a voice. The same chain with the gate off says what the noises would have been.
  {
    const SEC = 12;
    /** A click at `at`: a 1 ms rise, an exponential fall of `decayMs`, noise or a ring at `hz`, `dbfs` peak. */
    function click(ctx, at, dbfs, ms, decayMs, hz) {
      const n = Math.round((ms / 1000) * RATE);
      const buf = ctx.createBuffer(1, n, RATE);
      const d = buf.getChannelData(0);
      const a = Math.pow(10, dbfs / 20);
      for (let i = 0; i < n; i++) {
        const t = i / RATE;
        const env = Math.min(1, t / 0.001) * Math.exp(-t / (decayMs / 1000));
        d[i] = a * env * (hz ? Math.sin(2 * Math.PI * hz * t) : Math.random() * 2 - 1);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.start(at);
      return src;
    }
    /** A held straight note at `hz`: no vibrato, a singer's slow drift (±0.6 %, ±0.3 %, ±0.15 %) and ±0.3 dB, eight harmonics, `dbfs` RMS. */
    function held(ctx, hz, dbfs, seconds, from) {
      const n = Math.round(seconds * RATE);
      const buf = ctx.createBuffer(1, n, RATE);
      const d = buf.getChannelData(0);
      const amps = [1, 0.5, 0.33, 0.25, 0.2, 0.15, 0.12, 0.1];
      let ph = 0;
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const t = i / RATE;
        const f = hz * (1 + 0.006 * Math.sin(2 * Math.PI * 0.3 * t) + 0.003 * Math.sin(2 * Math.PI * 1.1 * t + 1) + 0.0015 * Math.sin(2 * Math.PI * 2.3 * t + 2));
        ph += (2 * Math.PI * f) / RATE;
        let v = 0;
        for (let h = 0; h < amps.length; h++) v += amps[h] * Math.sin(ph * (h + 1));
        v *= Math.pow(10, (0.3 * Math.sin(2 * Math.PI * 0.4 * t)) / 20) * Math.min(1, t / 0.02, (seconds - t) / 0.02);
        d[i] = v;
        sum += v * v;
      }
      const g = Math.pow(10, dbfs / 20) / Math.sqrt(sum / n);
      for (let i = 0; i < n; i++) d[i] *= g;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.start(from);
      return src;
    }
    const render = async (gateOn) => {
      const ctx = await offline(SEC, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), rvOn: false, rdOn: false, gtOn: gateOn });
      noise(ctx, -50, SEC).connect(chain.input); // the room
      voice(ctx, -20, 1.5, 1).connect(chain.input); // a phrase…
      click(ctx, 3.2, -20, 25, 6, 0).connect(chain.input); // …a key press…
      click(ctx, 3.7, -20, 40, 12, 80).connect(chain.input); // …a thump on the desk…
      click(ctx, 4.2, -16, 15, 4, 3000).connect(chain.input); // …a mouse click…
      shapedNoise(ctx, -25, 0.1, 5.0, 5000, 10000, 0.01).connect(chain.input); // …an "s" starting the next word…
      voice(ctx, -20, 1.5, 5.1).connect(chain.input); // …the word
      held(ctx, 300, -20, 3, 7.5).connect(chain.input); // …a note held straight for three seconds
      chain.output.connect(ctx.destination);
      return (await ctx.startRendering()).getChannelData(0);
    };
    const on = await render(true);
    const off = await render(false);
    const at = (d) => ({
      phrase: +rmsDb(d, 1.2, 2.4).toFixed(1),
      key: +rmsDb(d, 3.2, 3.23).toFixed(1),
      thump: +rmsDb(d, 3.7, 3.74).toFixed(1),
      mouse: +rmsDb(d, 4.2, 4.215).toFixed(1),
      sibilant: +rmsDb(d, 5.01, 5.1).toFixed(1),
      word: +rmsDb(d, 5.3, 6.4).toFixed(1),
      heldFirst: +rmsDb(d, 7.6, 8.5).toFixed(1),
      heldLast: +rmsDb(d, 9.5, 10.4).toFixed(1),
      heldRipple: +ripple(d, 7.7, 10.4).toFixed(1),
    });
    out.desk = { on: at(on), off: at(off) };
    // A quiet line on a loud hiss: −31 dBFS sung over a −38 hiss — about 5 dB over the floor the gate tracks (under its 8 dB
    // offset): a clear period is a voice there since 16 Dec. Against the same line over a clean room.
    const quiet = async (hissDb) => {
      const ctx = await offline(8, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams('studio'), rvOn: false, rdOn: false });
      noise(ctx, hissDb, 8).connect(chain.input);
      voice(ctx, -31, 2.5, 1.5).connect(chain.input);
      voice(ctx, -31, 2.5, 5).connect(chain.input);
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      return { first: +rmsDb(d, 1.8, 3.8).toFixed(1), second: +rmsDb(d, 5.3, 7.3).toFixed(1), gate: chain.gate };
    };
    out.quietLine = { noisy: await quiet(-38), clean: await quiet(-60) };
  }

  // 0a. The howl suppressor: a pure tone that grows into a squeal (feedback) is notched within a fraction of a second; the
  //     voice beside it is untouched; a voice alone (its harmonics, its vibrato) is never taken for one.
  {
    const howlAt = 9300;
    const render = async (withTone) => {
      const ctx = await offline(4, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply(pitchOnly({})); // the stages off: what changes is the notch
      voice(ctx, -20, 4).connect(chain.input);
      if (withTone) {
        // The squeal: −60 dBFS at 0.5 s, up to −12 by 2 s (an exponential rise, as a loop's is), held to the end.
        const buf = ctx.createBuffer(1, 4 * RATE, RATE);
        const d0 = buf.getChannelData(0);
        for (let i = 0; i < d0.length; i++) {
          const t = i / RATE;
          const level = t < 0.5 ? -200 : t < 2 ? -60 + ((t - 0.5) / 1.5) * 48 : -12;
          d0[i] = Math.pow(10, level / 20) * Math.sin((2 * Math.PI * howlAt * i) / RATE);
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.start(0);
        src.connect(chain.input);
      }
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      await new Promise((res) => setTimeout(res, 50)); // the worklet's last report
      return { d, found: chain.howl.found, notches: chain.howl.notches };
    };
    const plain = await render(false);
    const howled = await render(true);
    // The voice's own band (under 4 kHz) with and without the tone: the notch at 9.3 kHz leaves it alone.
    const lowBand = (d, from, to) => {
      const a = Math.round(from * RATE);
      const n = Math.round((to - from) * RATE);
      const aLp = Math.exp((-2 * Math.PI * 4000) / RATE);
      let lp = 0, s = 0;
      for (let i = 0; i < n; i++) {
        lp += (1 - aLp) * (d[a + i] - lp);
        s += lp * lp;
      }
      return db(Math.sqrt(s / n));
    };
    out.howl = {
      inToneDb: -12,
      toneAt1s: +toneDb(howled.d, howlAt, 1.0, 1.3).toFixed(1), // the tone is −44…−34 dBFS on its way in here
      toneAt2s: +toneDb(howled.d, howlAt, 2.2, 2.5).toFixed(1),
      toneAt3s: +toneDb(howled.d, howlAt, 3.5, 3.9).toFixed(1),
      voiceWithTone: +lowBand(howled.d, 2.2, 3.9).toFixed(2),
      voiceAlone: +lowBand(plain.d, 2.2, 3.9).toFixed(2),
      found: howled.found,
      notches: howled.notches,
      falseAlarms: plain.found,
    };
  }

  // 0b. The pitch stage: a shift lands on pitch with hardly a ripple (one head, pitch-synchronous splices); auto-tune pulls a flat tone to its note; the delay is told.
  {
    const r = {};
    for (const [name, params, hz] of [
      ['up1', pitchOnly({ pitchSt: 1 }), 200],
      ['down1', pitchOnly({ pitchSt: -1 }), 200],
      ['up12', pitchOnly({ octave: 1 }), 150],
      ['tune', pitchOnly({ autoStr: 1, autoSpeed: 1 }), 190], // 190 Hz: 46 cents over F#3 (185.0) — the note is F#3
      ['tuneSoft', pitchOnly({ autoStr: 0.6, autoSpeed: 0.3 }), 190],
    ]) {
      const ctx = await offline(3, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply(params);
      // A harmonic tone (a voice without vibrato: the pitch and the ripple read cleanly).
      const buf = ctx.createBuffer(1, 3 * RATE, RATE);
      const d0 = buf.getChannelData(0);
      for (let i = 0; i < d0.length; i++) {
        let v = 0;
        for (let h = 1; h <= 8; h++) v += Math.sin((2 * Math.PI * hz * h * i) / RATE) / h;
        d0[i] = v * 0.12;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(chain.input);
      src.start(0);
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      await new Promise((res) => setTimeout(res, 50)); // the worklet's last messages land
      r[name] = { inHz: hz, outHz: +f0(d, 1.5, 2.9).toFixed(2), rippleDb: +ripple(d, 1.5, 2.9).toFixed(2), levelDb: +rmsDb(d, 1.5, 2.9).toFixed(1), inLevelDb: +rmsDb(d0, 1.5, 2.9).toFixed(1), delayMs: chain.pitchDelayMs };
    }
    out.pitch = r;
  }

  // 1. Impulse response of the chain with every parallel stage on: one arrival, no echo.
  for (const worklets of [true, false]) {
    const ctx = await offline(1, 1, worklets);
    const chain = L.createVoxForgeChain(ctx, worklets);
    chain.apply({ ...L.presetParams('studio'), gtOn: false, pcOn: true, pcMx: 1, dsOn: true, dsAmt: 0.6, exOn: true, exAmt: 1, satOn: true, satMx: 1, rvOn: false, dlOn: false, chOn: false, rdOn: false });
    const buf = ctx.createBuffer(1, RATE, RATE);
    buf.getChannelData(0)[Math.round(0.5 * RATE)] = 0.02; // −34 dBFS: every compressor below threshold
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(chain.input);
    chain.output.connect(ctx.destination);
    src.start(0);
    const d = (await ctx.startRendering()).getChannelData(0);
    let at = 0;
    let main = 0;
    for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > main) { main = Math.abs(d[i]); at = i; }
    const after = peakOf(d, (at + Math.round(0.0012 * RATE)) / RATE, (at + Math.round(0.03 * RATE)) / RATE);
    out[`ir_${worklets ? 'worklet' : 'native'}`] = { latencyMs: +(((at - Math.round(0.5 * RATE)) / RATE) * 1000).toFixed(2), reportedMs: +((chain.latencyFrames / RATE) * 1000).toFixed(2), echoDb: +db(after / main).toFixed(1) };
  }

  // 2. The de-esser: unity on a quiet top end, a duck on a loud one.
  for (const worklets of [true, false]) {
    const r = {};
    for (const level of [-40, -10]) {
      const ctx = await offline(2, 1, worklets);
      const chain = L.createVoxForgeChain(ctx, worklets);
      chain.apply({ ...L.VOXFORGE_DEFAULTS, gtOn: false, pitchOn: false, eqOn: false, compOn: false, pcOn: false, dsOn: true, dsAmt: 0.5, exOn: false, satOn: false, chOn: false, dlOn: false, rvOn: false, rdOn: false });
      chain.setHowl(false); // (a lone 9 kHz tone standing still IS a squeal to the howl suppressor, and no voice to the gate since 15 Dec: both off for this measurement)
      tone(ctx, 9000, level, 2).connect(chain.input);
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      r[level] = +(rmsDb(d, 1.2, 1.9) - (level - 3.01)).toFixed(2); // gain vs the tone's own RMS
    }
    out[`deesser_${worklets ? 'worklet' : 'native'}`] = r;
  }

  // 3. The ceiling: a voice 20 dB over full scale leaves the chain under −2 dBFS, never clipped.
  for (const worklets of [true, false]) {
    const ctx = await offline(2, 1, worklets);
    const chain = L.createVoxForgeChain(ctx, worklets);
    chain.apply({ ...L.presetParams('studio'), rdOn: false });
    voice(ctx, 10, 2).connect(chain.input);
    chain.output.connect(ctx.destination);
    const d = (await ctx.startRendering()).getChannelData(0);
    out[`ceiling_${worklets ? 'worklet' : 'native'}`] = { peakDb: +db(peakOf(d, 0.3, 2)).toFixed(2) };
  }

  // 3b. The chain at a normal level: a voice at −20 dBFS RMS comes out near where it went in (no hidden makeup).
  {
    const ctx = await offline(2, 1, true);
    const chain = L.createVoxForgeChain(ctx, true);
    chain.apply({ ...L.presetParams('studio'), rdOn: false, rvOn: false });
    voice(ctx, -20, 2).connect(chain.input);
    chain.output.connect(ctx.destination);
    const d = (await ctx.startRendering()).getChannelData(0);
    out.studio_gain = { rmsDb: +rmsDb(d, 1, 2).toFixed(2), peakDb: +db(peakOf(d, 1, 2)).toFixed(2) };
  }

  // 3c. Every factory preset at one level: a voice at −12 dBFS peaks (where the leveller holds a singer) comes out of each
  // preset within a few dB of the others — the makeup gives back what the compressor takes — so switching presets changes
  // the character, never the loudness (the rider in the mix and the singer's ears both start from the same place).
  {
    const presets = {};
    for (const id of L.VOXFORGE_PRESET_IDS) {
      const ctx = await offline(3, 1, true);
      const chain = L.createVoxForgeChain(ctx, true);
      chain.apply({ ...L.presetParams(id), rdOn: false, rvOn: false, dlOn: false });
      voice(ctx, -15, 3).connect(chain.input);
      chain.output.connect(ctx.destination);
      const d = (await ctx.startRendering()).getChannelData(0);
      presets[id] = +rmsDb(d, 1.5, 3).toFixed(1);
    }
    out.presets = presets;
  }

  // 4. The mix bus: a quiet track to the track target, a hot and a quiet vocal to the vocal target.
  {
    const ctx = await offline(8, 2, true);
    const bus = new L.MixBus(ctx, true, { grandStudio: false }); // (the Grand Studio off: a lone tone is no probe for a plate — its tail stands on one frequency; §6b measures it on the song)
    const trackSrc = tone(ctx, 1000, -30, 8, 0, 2); // −30 dBFS per channel: a quiet file
    const lufs = L.measureLoudness([trackSrc.buffer.getChannelData(0), trackSrc.buffer.getChannelData(1)], RATE).lufs;
    bus.setBackingNormalization(L.normalizationDb(lufs, L.MIX_TARGETS.trackLufs));
    trackSrc.connect(bus.backingIn);
    bus.output.connect(ctx.destination);
    const r = await ctx.startRendering();
    const measured = L.measureLoudness([r.getChannelData(0).subarray(2 * RATE), r.getChannelData(1).subarray(2 * RATE)], RATE).lufs;
    // Alone on the bus the music is lifted (no voice to duck under: liftDb forward, 15 Dec): it lands at the target plus the lift.
    out.track_norm = { fileLufs: +lufs.toFixed(1), mixLufs: +measured.toFixed(1), target: +(L.MIX_TARGETS.trackLufs + L.MIX_TARGETS.liftDb).toFixed(2), trackLufs: L.MIX_TARGETS.trackLufs, liftDb: L.MIX_TARGETS.liftDb };
  }
  for (const level of [-5, -33]) {
    const ctx = await offline(12, 1, true);
    const bus = new L.MixBus(ctx, true);
    // Sung for ten seconds, then two seconds of nothing: the rider must hold, not lift the silence.
    bus.addVocal('v', voice(ctx, level, 10));
    bus.output.connect(ctx.destination);
    const d = (await ctx.startRendering()).getChannelData(0);
    out[`vocal_rider_${level}`] = { inDb: level, at2s: +rmsDb(d, 1.5, 2).toFixed(1), at4s: +rmsDb(d, 3.5, 4).toFixed(1), at10s: +rmsDb(d, 8.5, 10).toFixed(1), tailPeakDb: +db(peakOf(d, 10.5, 12)).toFixed(1), target: L.MIX_TARGETS.vocalDb, maxLift: L.VOCAL_RIDER.maxDb, maxCut: L.VOCAL_RIDER.minDb };
  }

  // 5. The whole: track + vocal at 0 / 0 sits near the mix target with the guard idle; at +30 / +30 the guard brings it back and nothing clips.
  for (const push of [0, 30]) {
    const ctx = await offline(10, 2, true);
    const bus = new L.MixBus(ctx, true);
    const trackSrc = tone(ctx, 220, -25, 10, 0, 2);
    const lufs = L.measureLoudness([trackSrc.buffer.getChannelData(0), trackSrc.buffer.getChannelData(1)], RATE).lufs;
    bus.setBackingNormalization(L.normalizationDb(lufs, L.MIX_TARGETS.trackLufs));
    trackSrc.connect(bus.backingIn);
    bus.addVocal('v', voice(ctx, -20, 10));
    bus.setBalance(push, push);
    bus.output.connect(ctx.destination);
    const r = await ctx.startRendering();
    const d = r.getChannelData(0);
    out[`mix_${push}`] = { at1s: +rmsDb(d, 0.5, 1).toFixed(1), at5s: +rmsDb(d, 4.5, 5.5).toFixed(1), at10s: +rmsDb(d, 9, 10).toFixed(1), peakDb: +db(peakOf(d)).toFixed(2), target: L.MIX_TARGETS.mixDb, ceiling: -1.5 };
  }
  // 6. The finished mix, every preset, on a song like the ones people sing to — a mastered backing track whose low end
  // carries most of its energy (bass and kick ten dB over the mids, hats on top), normalised to the track target — with a
  // −15 dBFS voice through the preset's chain sung in phrases: how loud the whole lands, how far the voice stands over the
  // track (vocal-only and track-only renders of the same bus: the riders see the same input either way), whether the
  // chain leaves the voice mid-forward (its 1–5 kHz against its 100–400 Hz, more than the raw voice's), and that nothing
  // clips. The user's own recording (22 Nov) had the mix pinned at −15.5 dBFS RMS whatever was sung, the lows 10 dB over
  // the voice's band, and the voice adding 8 dB to the mids and nothing to the whole: these are the numbers that must move.
  {
    /** A mastered, bass-heavy backing track: 120 BPM, a pulsing bass on 55/110 Hz, a kick each beat, a chord pad, hats. */
    function song(ctx, seconds) {
      const n = Math.round(seconds * RATE);
      const buf = ctx.createBuffer(2, n, RATE);
      const L = buf.getChannelData(0);
      const R = buf.getChannelData(1);
      let seed = 7;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
      let hp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / RATE;
        const beat = (t * 2) % 1; // 120 BPM
        const half = (t * 4) % 1;
        const bassEnv = 0.6 + 0.4 * Math.exp(-beat * 6);
        const bass = (Math.sin(2 * Math.PI * 55 * t) + 0.6 * Math.sin(2 * Math.PI * 110 * t)) * bassEnv * 0.42;
        const kick = Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-beat * 30)) * t) * Math.exp(-beat * 18) * 0.5;
        const pad = (Math.sin(2 * Math.PI * 330 * t) + Math.sin(2 * Math.PI * 440 * t + 1) + Math.sin(2 * Math.PI * 554 * t + 2) + 0.5 * Math.sin(2 * Math.PI * 1320 * t)) * 0.06;
        const white = rnd();
        hp += (white - hp) * 0.6; // a bright hiss for the hats
        const hat = (white - hp) * Math.exp(-half * 40) * 0.12;
        const m = bass + kick + pad;
        L[i] = Math.tanh((m + hat + 0.02 * Math.sin(2 * Math.PI * 660 * t)) * 1.4) * 0.9;
        R[i] = Math.tanh((m + 0.8 * hat + 0.02 * Math.sin(2 * Math.PI * 880 * t + 1)) * 1.4) * 0.9;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.start(0);
      return src;
    }
    /** The voice in phrases: sung 1–5 s and 6–11 s of a 12 s render (the breaks are what a rider must not lift). */
    function phrased(ctx, dbfs) {
      const a = voice(ctx, dbfs, 4, 1);
      const b = voice(ctx, dbfs, 5, 6);
      const sum = ctx.createGain();
      a.connect(sum);
      b.connect(sum);
      return sum;
    }
    const SECONDS = 12;
    const trackLufs = (() => {
      const ctx = new OfflineAudioContext(2, 48000, RATE);
      const s = song(ctx, SECONDS);
      return L.measureLoudness([s.buffer.getChannelData(0), s.buffer.getChannelData(1)], RATE).lufs;
    })();
    /** The bus rendered: channels 0–1 its output, 2–3 its sum before the guard and the safety stage (what the limiter is given). */
    async function render(presetId, what) {
      const ctx = new OfflineAudioContext(4, Math.round(SECONDS * RATE), RATE);
      for (const m of ['dynamics.js', 'shaper.js', 'leveler.js', 'pitch-shifter.js', 'gate.js', 'howl.js', 'ducker.js']) await ctx.audioWorklet.addModule('/worklets/' + m);
      const bus = new L.MixBus(ctx, true);
      bus.setBackingNormalization(L.normalizationDb(trackLufs, L.MIX_TARGETS.trackLufs));
      if (what !== 'vocal') song(ctx, SECONDS).connect(bus.backingIn);
      if (what !== 'track') {
        const chain = L.createVoxForgeChain(ctx, true);
        chain.apply(L.presetParams(presetId));
        phrased(ctx, -15).connect(chain.input);
        bus.addVocal('v', chain.output);
      }
      const merger = ctx.createChannelMerger(4);
      const outSplit = ctx.createChannelSplitter(2);
      const sumSplit = ctx.createChannelSplitter(2);
      bus.output.connect(outSplit);
      bus.sum.connect(sumSplit);
      outSplit.connect(merger, 0, 0);
      outSplit.connect(merger, 1, 1);
      sumSplit.connect(merger, 0, 2);
      sumSplit.connect(merger, 1, 3);
      merger.connect(ctx.destination);
      const r = await ctx.startRendering();
      return [r.getChannelData(0), r.getChannelData(1), r.getChannelData(2), r.getChannelData(3)];
    }
    const lufsOf = (ch, from, to) => L.measureLoudness([ch[0].subarray(Math.round(from * RATE), Math.round(to * RATE)), ch[1].subarray(Math.round(from * RATE), Math.round(to * RATE))], RATE).lufs;
    // The raw voice's own balance (its 1–5 kHz against its 100–400 Hz), the reference for "mid-forward".
    const rawVoice = (() => {
      const ctx = new OfflineAudioContext(1, 48000, RATE);
      const v = voice(ctx, -15, 4);
      const d = v.buffer.getChannelData(0);
      return +(bandDb(d, 1000, 5000, 0.2, 3.8) - bandDb(d, 100, 400, 0.2, 3.8)).toFixed(1);
    })();
    const track = await render('natural', 'track');
    // The music alone through the bus: lifted (no voice to duck under — the ducker's lift), so the target it lands on is trackLufs + liftDb.
    const mixes = { trackLufs: +lufsOf(track, 2, 11).toFixed(1), trackRmsDb: +rmsDb(track[0], 2, 11).toFixed(1), trackTarget: +(L.MIX_TARGETS.trackLufs + L.MIX_TARGETS.liftDb).toFixed(2), trackLufsTarget: L.MIX_TARGETS.trackLufs, liftDb: L.MIX_TARGETS.liftDb, duckDb: L.MIX_TARGETS.duckDb, rawVoiceBalanceDb: rawVoice, presets: {} };
    for (const id of L.VOXFORGE_PRESET_IDS) {
      const mix = await render(id, 'mix');
      const vocal = await render(id, 'vocal');
      const sung = lufsOf(mix, 6, 11);
      const quiet = lufsOf(mix, 11.3, 12); // after the last phrase: the track alone (with whatever the guard did)
      const vocalLufs = lufsOf(vocal, 6, 11);
      const balance = bandDb(vocal[0], 1000, 5000, 6.5, 10.5) - bandDb(vocal[0], 100, 400, 6.5, 10.5);
      const sumSung = L.measureLoudness([mix[2].subarray(6 * RATE, 11 * RATE), mix[3].subarray(6 * RATE, 11 * RATE)], RATE).lufs;
      mixes.presets[id] = {
        mixLufs: +lufsOf(mix, 1, 11).toFixed(1),
        sungLufs: +sung.toFixed(1),
        betweenLufs: +quiet.toFixed(1),
        vocalLufs: +vocalLufs.toFixed(1),
        // The voice over the music as it plays under it (15 Dec): the music alone is measured lifted (no voice: +liftDb); under
        // a voice it steps back by duckDb — the music under the phrase is trackLufs − lift − duck.
        prominenceLu: +(vocalLufs - (mixes.trackLufs - L.MIX_TARGETS.liftDb - L.MIX_TARGETS.duckDb)).toFixed(1),
        voiceBalanceDb: +balance.toFixed(1),
        midForwardDb: +(balance - rawVoice).toFixed(1),
        peakDb: +db(Math.max(peakOf(mix[0]), peakOf(mix[1]))).toFixed(2),
        /** What the guard and the limiter took off the sung part on average (LU), and the sum's own peak (dBFS) they were given. */
        limitedLu: +(sumSung - sung).toFixed(1),
        sumPeakDb: +db(Math.max(peakOf(mix[2], 6, 11), peakOf(mix[3], 6, 11))).toFixed(1),
      };
    }
    out.finished = mixes;
    // 6b. The Grand Studio (10 Dec): the music through the bus with the plate and without — a colour, not a level (the
    // loudness within half a decibel), its tail falling away after the music stops (the song cut at 8 s: what is left
    // half a second and a second and a half later), the wet itself a room under the music, not beside it.
    {
      const run = async (studio) => {
        const ctx = new OfflineAudioContext(2, Math.round(11 * RATE), RATE);
        for (const m of ['dynamics.js', 'shaper.js', 'leveler.js', 'pitch-shifter.js', 'gate.js', 'howl.js', 'ducker.js']) await ctx.audioWorklet.addModule('/worklets/' + m);
        const bus = new L.MixBus(ctx, true, { grandStudio: studio });
        bus.setBackingNormalization(L.normalizationDb(trackLufs, L.MIX_TARGETS.trackLufs));
        const src = song(ctx, 8);
        src.connect(bus.backingIn);
        bus.output.connect(ctx.destination);
        const r = await ctx.startRendering();
        return [r.getChannelData(0), r.getChannelData(1)];
      };
      const on = await run(true);
      const off = await run(false);
      out.studio = {
        onLufs: +lufsOf(on, 2, 7.5).toFixed(2),
        offLufs: +lufsOf(off, 2, 7.5).toFixed(2),
        musicDb: +rmsDb(on[0], 6, 7.9).toFixed(1),
        tailHalfDb: +rmsDb(on[0], 8.45, 8.55).toFixed(1),
        tailOneAndHalfDb: +rmsDb(on[0], 9.45, 9.55).toFixed(1),
        afterOffDb: +rmsDb(off[0], 8.45, 8.55).toFixed(1),
        peakDb: +db(Math.max(peakOf(on[0]), peakOf(on[1]))).toFixed(2),
        // The wet itself: what the plate adds (the render with it less the render without, sample for sample — the two
        // graphs differ in the wet and the air alone) against the music, while the music plays.
        wetUnderMusicDb: +(rmsDb(on[0].map((v, i) => v - off[0][i]), 6, 7.9) - rmsDb(off[0], 6, 7.9)).toFixed(1),
        wetUnderMusicRightDb: +(rmsDb(on[1].map((v, i) => v - off[1][i]), 6, 7.9) - rmsDb(off[1], 6, 7.9)).toFixed(1),
      };
    }
    // The duck itself: the music's own path (bus.backingOut, after the duck and the Track offset) rendered beside the output,
    // with and without a voice in the bus — how far the music steps back while a phrase is sung, and whether it is back a
    // moment after it (the same windows of the same song either way, so only the duck differs).
    {
      const run = async (keyed) => {
        const ctx = new OfflineAudioContext(4, Math.round(SECONDS * RATE), RATE);
        for (const m of ['dynamics.js', 'shaper.js', 'leveler.js', 'pitch-shifter.js', 'gate.js', 'howl.js', 'ducker.js']) await ctx.audioWorklet.addModule('/worklets/' + m);
        const bus = new L.MixBus(ctx, true);
        bus.setBackingNormalization(L.normalizationDb(trackLufs, L.MIX_TARGETS.trackLufs));
        song(ctx, SECONDS).connect(bus.backingIn);
        if (keyed) {
          const chain = L.createVoxForgeChain(ctx, true);
          chain.apply(L.presetParams('studio'));
          phrased(ctx, -15).connect(chain.input);
          bus.addVocal('v', chain.output);
        }
        const merger = ctx.createChannelMerger(4);
        const outSplit = ctx.createChannelSplitter(2);
        const trackSplit = ctx.createChannelSplitter(2);
        bus.output.connect(outSplit);
        bus.backingOut.connect(trackSplit);
        outSplit.connect(merger, 0, 0);
        outSplit.connect(merger, 1, 1);
        trackSplit.connect(merger, 0, 2);
        trackSplit.connect(merger, 1, 3);
        merger.connect(ctx.destination);
        const r = await ctx.startRendering();
        return [r.getChannelData(2), r.getChannelData(3)];
      };
      const plain = await run(false);
      const keyed = await run(true);
      // `plain` carries no voice at all: the music lifted by liftDb throughout; `keyed` steps back under each phrase and comes
      // forward again after it — the swing between the two is depth + lift.
      out.duck = { depthDb: L.MIX_TARGETS.duckDb, liftDb: L.MIX_TARGETS.liftDb, whileSungDb: +(lufsOf(keyed, 7, 10.5) - lufsOf(plain, 7, 10.5)).toFixed(2), afterDb: +(lufsOf(keyed, 11.6, 12) - lufsOf(plain, 11.6, 12)).toFixed(2) };
    }
    // PERFORMER MODE against PUBLISH MODE: the same voice (the studio preset) through the monitor's rider and through the
    // publish rider, each alone — what the singer hears of themselves, and what the recording gets, before the Track /
    // Vocal controls and the ears' own offset.
    {
      const ride = async (cfg) => {
        const ctx = await offline(SECONDS, 1, true);
        const chain = L.createVoxForgeChain(ctx, true);
        chain.apply(L.presetParams('studio'));
        phrased(ctx, -15).connect(chain.input);
        const node = L.leveler(ctx, cfg);
        chain.output.connect(node).connect(ctx.destination);
        const r = await ctx.startRendering();
        const d = r.getChannelData(0);
        return L.measureLoudness([d.subarray(6 * RATE, 11 * RATE), d.subarray(6 * RATE, 11 * RATE)], RATE).lufs - 3; // (a mono voice counted on two channels: 3 dB back)
      };
      out.ears = { earsLufs: +(await ride(L.MONITOR_RIDER)).toFixed(1), earsTarget: L.PERFORMER_MONITOR.vocalDb, publishLufs: +(await ride(L.VOCAL_RIDER)).toFixed(1), publishTarget: L.PUBLISH_MIX.vocalDb };
    }
  }
  return out;
});
await browser.close();
server.close();

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};
console.log(JSON.stringify(results, null, 1));
{
  const g = results.gate;
  check(g.off.room - g.on.room >= 10, `voice gate: the room between phrases ${g.off.room} → ${g.on.room} dBFS (${(g.off.room - g.on.room).toFixed(1)} dB down)`);
  check(g.off.breathBreak - g.on.breathBreak >= 15, `voice gate: a breath in a break (−28 dBFS, as loud as quiet singing) ${g.off.breathBreak} → ${g.on.breathBreak} dBFS (${(g.off.breathBreak - g.on.breathBreak).toFixed(1)} dB down at the chain's output, the compressors behind the gate allowed for)`);
  check(g.off.breathAfter - g.on.breathAfter >= 8, `voice gate: a breath right after a phrase, its second half ${g.off.breathAfter} → ${g.on.breathAfter} dBFS (${(g.off.breathAfter - g.on.breathAfter).toFixed(1)} dB down)`);
  check(Math.abs(g.on.voice - g.off.voice) < 0.5, `voice gate: the sung phrase untouched (${g.on.voice} vs ${g.off.voice} dBFS)`);
  check(Math.abs(g.on.tail - g.off.tail) < 0.5, `voice gate: the phrase's last 100 ms untouched (${g.on.tail} vs ${g.off.tail} dBFS)`);
  check(Math.abs(g.on.onset - g.off.onset) < 3, `voice gate: the phrase's first 30 ms through at once (${g.on.onset} vs ${g.off.onset} dBFS)`);
  check(Math.abs(g.on.sibilant - g.off.sibilant) < 4, `voice gate: the "s" that starts the word comes through (${g.on.sibilant} vs ${g.off.sibilant} dBFS)`);
  const st0 = results.start;
  check(st0.off.burst - st0.on.burst >= 16, `a clean start: a bright hiss burst before any voice (${st0.off.burst} dBFS with the gate off) leaves at ${st0.on.burst} dBFS (${(st0.off.burst - st0.on.burst).toFixed(1)} dB down — the gate closed until a voice)`);
  check(st0.on.before <= st0.off.before - 15, `a clean start: the line's own hiss before the first phrase ${st0.off.before} → ${st0.on.before} dBFS`);
  check(Math.abs(st0.on.voice - st0.off.voice) < 0.5, `a clean start: the first phrase through whole (${st0.on.voice} vs ${st0.off.voice} dBFS)`);
  check(Math.abs(st0.on.onset - st0.off.onset) < 3, `a clean start: the first phrase's first 50 ms through (${st0.on.onset} vs ${st0.off.onset} dBFS; 16 Dec: a vowel from silence opens the gate on its first clear period, 15–20 ms in — a jump in level alone no longer opens it between phrases, since a key press or a thump is that too)`);
  check(st0.off.later - st0.on.later >= 12, `a clean start: a hiss burst after the voice, 16 dB under it, is the room (${st0.off.later} → ${st0.on.later} dBFS)`);
  const qm = results.quietMic;
  check(qm.off.breath1 - qm.on.breath1 >= 15, `a quiet microphone: a breath 2.5 s into a break, 13 dB over the room (${qm.off.breath1} dBFS with the gate off) leaves at ${qm.on.breath1} dBFS (${(qm.off.breath1 - qm.on.breath1).toFixed(1)} dB down — the room, not a word)`);
  check(qm.off.breath2 - qm.on.breath2 >= 25, `a quiet microphone: a breath 8.5 s into the break, the voice's recent level fallen to −45 (${qm.off.breath2} → ${qm.on.breath2} dBFS, ${(qm.off.breath2 - qm.on.breath2).toFixed(1)} dB down — before 16 Dec 13:33 it was "loud" and the gate opened on it: 1 dB down, the chain's gains lifting it to a quiet line's level)`);
  check(Math.abs(qm.on.sibilant - qm.off.sibilant) < 4, `a quiet microphone: the "s" that starts the next word, 24 dB over the room, comes through (${qm.on.sibilant} vs ${qm.off.sibilant} dBFS)`);
  check(Math.abs(qm.on.voice - qm.off.voice) < 0.5 && Math.abs(qm.on.phrase - qm.off.phrase) < 0.5, `a quiet microphone: the quiet phrases through whole (${qm.on.voice} vs ${qm.off.voice}; ${qm.on.phrase} vs ${qm.off.phrase} dBFS)`);
  const nb = results.narrowband;
  check(nb.plain.hi - nb.fitted.hi >= 20, `a narrowband microphone: fitted to it the chain leaves ${nb.fitted.hi} dBFS above 8.5 kHz where the plain chain leaves ${nb.plain.hi} (the codec's grit and the exciter's sparkle on it gone)`);
  check(Math.abs(nb.fitted.voice - nb.plain.voice) < 1.5, `a narrowband microphone: the voice's level kept (${nb.fitted.voice} vs ${nb.plain.voice} dBFS; within 1.5 — the fitted chain's exciter is off and its gate releases slower, so the voice's deepest troughs read a shade lower: 1.1 dB on 15 Dec, with the gate as it was before that day as well)`);
  check(nb.phoneLine.bandRatio >= 0 && nb.phoneLine.bandRatio < 0.015 && nb.phoneLine.heardVoice, `the gate's bandwidth measure: a line that falls off at 7.5 kHz (36 dB/oct) reads ${nb.phoneLine.bandRatio.toFixed(4)} (under 0.015: a phone-call line; ${nb.phoneLine.bandHops} hops, the voice heard)`);
  check(nb.realMic.bandRatio > 0.035, `the gate's bandwidth measure: a real microphone's hiss reads ${nb.realMic.bandRatio.toFixed(3)} (over 0.035: a full-band microphone)`);
  const h = results.howl;
  check(h.toneAt2s <= h.inToneDb - 25, `howl suppressor: a 9.3 kHz squeal at ${h.inToneDb} dBFS leaves at ${h.toneAt2s} dBFS by 2.2 s (${(h.inToneDb - h.toneAt2s).toFixed(1)} dB down; at 1 s ${h.toneAt1s}, at 3.5 s ${h.toneAt3s}) — notches ${JSON.stringify(h.notches)}`);
  check(h.toneAt1s <= -40, `howl suppressor: caught on its way up — by 1 s (the tone −44…−34 dBFS going in) it leaves at ${h.toneAt1s} dBFS`);
  check(Math.abs(h.voiceWithTone - h.voiceAlone) < 0.3, `howl suppressor: the voice beside the squeal untouched (${h.voiceWithTone} vs ${h.voiceAlone} dBFS under 4 kHz)`);
  check(h.falseAlarms === 0 && h.found >= 1, `howl suppressor: a voice alone is never taken for a squeal (${h.falseAlarms} notches), the squeal was (${h.found})`);
  const P = results.pitch;
  const cents = (a, b) => 1200 * Math.log2(a / b);
  check(Math.abs(cents(P.up1.outHz, P.up1.inHz * Math.pow(2, 1 / 12))) < 8, `pitch +1 st: ${P.up1.inHz} → ${P.up1.outHz} Hz (${cents(P.up1.outHz, P.up1.inHz * Math.pow(2, 1 / 12)).toFixed(1)} cents off)`);
  check(Math.abs(cents(P.down1.outHz, P.down1.inHz * Math.pow(2, -1 / 12))) < 8, `pitch −1 st: ${P.down1.inHz} → ${P.down1.outHz} Hz`);
  check(Math.abs(cents(P.up12.outHz, P.up12.inHz * 2)) < 15, `pitch +12 st: ${P.up12.inHz} → ${P.up12.outHz} Hz`);
  check(P.up1.rippleDb < 2 && P.down1.rippleDb < 2, `pitch ±1 st: a steady tone comes out steady (ripple ${P.up1.rippleDb} / ${P.down1.rippleDb} dB)`);
  check(Math.abs(P.up1.levelDb - P.up1.inLevelDb) < 1.5, `pitch +1 st: the level kept (${P.up1.levelDb} vs ${P.up1.inLevelDb} dBFS)`);
  check(Math.abs(cents(P.tune.outHz, 184.997)) < 8, `auto-tune (full, fast): 190 Hz pulled to F#3 — ${P.tune.outHz} Hz (${cents(P.tune.outHz, 184.997).toFixed(1)} cents off the note)`);
  check(Math.abs(cents(P.tuneSoft.outHz, 190 * Math.pow(184.997 / 190, 0.6))) < 8, `auto-tune (0.6, slow): 190 Hz pulled 60 % of the way — ${P.tuneSoft.outHz} Hz`);
  check(P.tune.delayMs > 6 && P.tune.delayMs < 22 && P.up1.delayMs > 6 && P.up1.delayMs < 22, `pitch stage: holds the voice ${P.up1.delayMs} / ${P.tune.delayMs} ms and says so`);
}
for (const k of ['ir_worklet', 'ir_native']) {
  const r = results[k];
  check(r.echoDb < -18, `${k}: parallel paths aligned (secondary arrival ${r.echoDb} dB under the main one)`);
  check(Math.abs(r.latencyMs - r.reportedMs) < 0.3, `${k}: chain latency ${r.latencyMs} ms as reported (${r.reportedMs} ms)`);
}
check(results.ir_worklet.latencyMs < 6, `PERFORMER MODE's hold on the voice: the worklet chain's latency is ${results.ir_worklet.latencyMs} ms (under 6: the safety limiter's 2 ms lookahead, three oversampled shapers of 15 frames and, 15 Dec, the gate's noise suppressor's 128-frame frame; 2.96 before 15 Dec, 10 ms with the browser's own oversampling)`);
for (const k of ['deesser_worklet', 'deesser_native']) {
  const r = results[k];
  check(Math.abs(r['-40']) < 1, `${k}: a quiet 9 kHz passes at unity (${r['-40']} dB)`);
  check(r['-10'] < -5, `${k}: a loud 9 kHz is ducked (${r['-10']} dB)`);
}
for (const k of ['ceiling_worklet', 'ceiling_native']) check(results[k].peakDb <= -1.5 && results[k].peakDb > -8, `${k}: a voice 10 dB over full scale leaves at ${results[k].peakDb} dBFS (under the −3 dB ceiling, nothing clipped)`);
check(Math.abs(results.studio_gain.rmsDb + 20) < 4, `studio preset: a −20 dBFS voice comes out at ${results.studio_gain.rmsDb} dBFS (no hidden makeup)`);
{
  const levels = Object.values(results.presets);
  const lo = Math.min(...levels);
  const hi = Math.max(...levels);
  console.log('presets at one level (dBFS RMS of a −15 dBFS voice):', JSON.stringify(results.presets));
  check(hi - lo <= 5, `every factory preset comes out within 5 dB of the others (${lo} … ${hi} dBFS: a spread of ${(hi - lo).toFixed(1)} dB)`);
  for (const [id, v] of Object.entries(results.presets)) check(Math.abs(v + 15) <= 5, `${id}: a −15 dBFS voice comes out at ${v} dBFS (within 5 dB of where it went in)`);
}
check(Math.abs(results.track_norm.mixLufs - results.track_norm.target) < 1, `track normalised from ${results.track_norm.fileLufs} to ${results.track_norm.mixLufs} LUFS (the target ${results.track_norm.trackLufs} plus the ${results.track_norm.liftDb} dB the music comes forward by with no voice to duck under: ${results.track_norm.target})`);
for (const k of ['vocal_rider_-5', 'vocal_rider_-33']) {
  const r = results[k];
  const reachable = Math.min(Math.max(r.target, r.inDb + r.maxCut), r.inDb + r.maxLift); // within the rider's range
  // (a quiet voice is also held by the floor rule — the rider keeps a voice's own quietest moments 12 dB under the target — so a −33 dBFS voice lands a little short;
  // and the bus's output is measured here, after the voice's limiter: a voice steered to −7.8 K-weighted stands under its ceiling with up to 3 dB held off its peaks)
  check(r.at10s >= reachable - 3.2 && r.at10s <= reachable + 1, `${k}: a ${r.inDb} dBFS voice rides to ${r.at10s} dBFS by 10 s (target ${r.target}, reachable ${reachable}, the limiter's hold allowed for; 2 s ${r.at2s}, 4 s ${r.at4s})`);
  check(r.tailPeakDb < -60, `${k}: silence after the singing stays silent (${r.tailPeakDb} dBFS)`);
}
check(Math.abs(results.mix_0.at10s - results.mix_0.at5s) < 1.5 && results.mix_0.at10s < -8 && results.mix_0.at10s > -16, `mix at 0/0: steady at ${results.mix_0.at10s} dBFS once the vocal rider has settled (guard idle; ${results.mix_0.at1s} at 1 s, ${results.mix_0.at5s} at 5 s)`);
check(results.mix_30.at10s < results.mix_30.target + 2, `mix at +30/+30: guard brings it to ${results.mix_30.at10s} dBFS by 10 s (target ${results.mix_30.target} K-weighted)`);
check(results.mix_30.peakDb <= -1.2, `mix at +30/+30: peak ${results.mix_30.peakDb} dBFS never over the ceiling`);
check(results.mix_0.peakDb <= -1.2, `mix at 0/0: peak ${results.mix_0.peakDb} dBFS`);
// 6. The finished mix on a bass-heavy song, every preset: the voice in front, the whole at a record's loudness, nothing clipped.
{
  const f = results.finished;
  console.log(`the finished mix (every preset on a bass-heavy song): track ${f.trackLufs} LUFS (${f.trackRmsDb} dBFS RMS)`, JSON.stringify(f.presets));
  check(Math.abs(f.trackLufs - f.trackTarget) <= 1.5, `the music in the mix at its level: ${f.trackLufs} LUFS alone, between phrases (its target ${f.trackLufsTarget} — 15 Dec, +1.6 dB, the owner's "+20 %" over the −12.8 of 10 Dec — plus the ${f.liftDb} dB it comes forward by without a voice: ${f.trackTarget}; a bass-heavy track reads ${f.trackRmsDb} dBFS RMS — the old guard's measure)`);
  const st = results.studio;
  check(Math.abs(st.onLufs - st.offLufs) <= 0.5, `the Grand Studio on the music is a colour, not a level: ${st.onLufs} LUFS with it, ${st.offLufs} without`);
  check(st.tailHalfDb <= st.musicDb - 18 && st.tailHalfDb >= st.musicDb - 40, `the Grand Studio's tail: half a second after the music stops ${st.tailHalfDb} dBFS (the music ${st.musicDb}): a room heard, not a hall`);
  check(st.tailOneAndHalfDb <= st.musicDb - 35, `…and gone a second and a half later: ${st.tailOneAndHalfDb} dBFS (without the plate ${st.afterOffDb})`);
  check(st.peakDb <= -1.2, `the Grand Studio drives nothing into the ceiling: the music alone peaks at ${st.peakDb} dBFS`);
  check(st.wetUnderMusicDb >= -17 && st.wetUnderMusicDb <= -9 && st.wetUnderMusicRightDb >= -17 && st.wetUnderMusicRightDb <= -9, `the Grand Studio's plate sits under the music, not beside it: what it adds is ${st.wetUnderMusicDb} / ${st.wetUnderMusicRightDb} dB (left / right) under the music while it plays (−13 wanted, within 4)`);
  for (const [id, v] of Object.entries(f.presets)) {
    const octave = id === 'octave-down';
    // 24 Nov: the music a quarter louder (−14 LUFS) at the owner's word and the voice at its ceiling — the voice stands 3.5 LU and more over the music, plus the duck.
    check(v.prominenceLu >= (octave ? 1.4 : 2.6) && v.prominenceLu <= 10, `${id}: PUBLISH MODE — the voice stands ${v.prominenceLu} LU over the music as it plays under it (${v.vocalLufs} against the music's ${(f.trackLufs - f.liftDb - f.duckDb).toFixed(1)} LUFS under a phrase: ${f.trackLufs} alone, less the ${f.liftDb} lift, less the ${f.duckDb} duck; 15 Dec: the music +20 % and following the voice ±20 % at the owner's asking, the voice ceiling-bound where it was — 2.6 LU keeps it in front)`);
    check(v.sungLufs >= (octave ? -13.5 : -12.5) && v.sungLufs <= -7, `${id}: a sung phrase lands at ${v.sungLufs} LUFS (the whole ${v.mixLufs}, the break after it ${v.betweenLufs}: a record's loudness, the voice in front)`);
    check(v.peakDb <= -1.2, `${id}: the mix peaks at ${v.peakDb} dBFS — under the ceiling, nothing clipped (the limiter took ${v.limitedLu} LU off the sung part on average, from a sum peaking at ${v.sumPeakDb} dBFS)`);
    check(v.limitedLu <= 3, `${id}: the limiter works lightly (${v.limitedLu} LU on average while sung: density, not distortion; 15 Dec: up to 3 — the music 3.7 dB louder under the voice at the owner's asking gives the sum's limiter more to hold)`);
    if (!octave) check(v.midForwardDb >= 1, `${id}: the chain leaves the voice mid-forward — its 1–5 kHz against its 100–400 Hz ${v.midForwardDb} dB more than the raw voice's (${v.voiceBalanceDb} against ${f.rawVoiceBalanceDb} dB)`);
  }
  const d = results.duck;
  // Back: within a quarter of the depth 0.6–1.1 s after the phrase (the release is a 0.35 s time constant: 1.7 of them by
  // then, a fifth of the depth left; the plate's tail of the ducked music smears a little more over the window).
  // 15 Dec: the music follows the voice — depth down under a phrase, lift up between phrases; against the music alone (lifted
  // throughout) the sung part reads depth + lift lower and the break after a phrase level again.
  const swing = d.depthDb + d.liftDb;
  check(d.whileSungDb <= -(swing - 0.5) && d.afterDb >= -(swing * 0.35), `the vocal-aware track gain: the music steps back ${d.whileSungDb} dB under a sung phrase against the music between phrases (${d.depthDb} down with a voice, ${d.liftDb} up without: a swing of ${swing.toFixed(2)}) and is forward again within a second after it (${d.afterDb} dB; within ${(swing * 0.35).toFixed(1)}: the voice's reverb tail keys the duck a moment past the phrase)`);
  // 0d. A noisy microphone (15 Dec): static and a whine at the level of the owner's recording of that day.
  const nm = results.noisyMic;
  console.log('a noisy microphone:', JSON.stringify(nm));
  check(nm.beforeDb <= nm.ungatedBeforeDb - 30 && nm.beforeDb <= nm.sungDb - 30, `a noisy microphone — the hiss at −36 dBFS and the 1 kHz whine before the first phrase leave the chain at ${nm.beforeDb} dBFS (${nm.ungatedBeforeDb} with the gate off: the 15 Dec recording had them at the level of the singing, the gate standing open on the whine as "voiced"; now a tone with no onset and no life is not a voice, and a loud floor is the floor from the first fifth of a second)`);
  check(nm.aloneDb <= nm.ungatedBeforeDb - 30 && !nm.gateAlone.heardVoice, `…and a take with no voice at all stays at ${nm.aloneDb} dBFS throughout (${(nm.ungatedBeforeDb - nm.aloneDb).toFixed(0)} dB under the chain's ${nm.ungatedBeforeDb} with the gate off; the gate never heard a voice: ${nm.gateAlone.heardVoice}; the room it tracks ${nm.gateAlone.floorDb} dBFS, the noise it learnt ${nm.gateAlone.noiseDb} dBFS)`);
  check(nm.gapDb <= nm.sungDb - 30 && nm.afterDb <= nm.sungDb - 30, `…the break between the phrases at ${nm.gapDb} dBFS and the one after them at ${nm.afterDb}, ${(nm.sungDb - Math.max(nm.gapDb, nm.afterDb)).toFixed(0)} dB under the sung phrase (${nm.sungDb}; 30 wanted; ${nm.ungatedGapDb} in the break with the gate off)`);
  check(nm.whineGapDb <= -60 && nm.whineBeforeDb <= -60, `…the 1 kHz whine at ${nm.whineBeforeDb} dBFS before the first phrase and ${nm.whineGapDb} in the break (−40 at the input: 20 dB down wanted)`);
  check(Math.abs(nm.sungDb - nm.cleanSungDb) <= 1.5 && Math.abs(nm.voiceBandDb - nm.voiceBandCleanDb) <= 1.5, `…the voice itself kept: the sung phrase at ${nm.sungDb} dBFS against ${nm.cleanSungDb} through the same chain without the noise (its 150 Hz–3 kHz ${nm.voiceBandDb} against ${nm.voiceBandCleanDb}; within 1.5 dB)`);
  check(nm.hissUnderVoiceDb <= nm.hissUnderVoiceUngatedDb - 8, `…the hiss under the voice taken out: the output's 8–16 kHz while the phrase is sung ${(nm.hissUnderVoiceUngatedDb - nm.hissUnderVoiceDb).toFixed(1)} dB under what the chain passed with the gate and the suppressor off (the clean voice's own ${(nm.hissUnderVoiceUngatedDb - nm.hissUnderVoiceCleanDb).toFixed(1)} under it; 8 dB wanted — the suppressor's floor is 15)`);
  check(nm.gate.heardVoice && nm.gate.noiseDb >= -42 && nm.gate.noiseDb <= -30, `…the gate's own account: a voice heard (${nm.gate.heardVoice}), the microphone's noise learnt at ${nm.gate.noiseDb} dBFS (−36 in), the room ${nm.gate.floorDb}, steady tones found ${nm.gate.steadyTones}`);
  check(nm.bus.beforeDb <= nm.bus.sungDb - 25 && nm.bus.gapDb <= nm.bus.sungDb - 25 && nm.bus.afterDb <= nm.bus.sungDb - 25, `…and through the mix bus (the vocal rider, the voice's own limiter): the voice bus carries ${nm.bus.beforeDb} dBFS before the first phrase, ${nm.bus.gapDb} in the break, ${nm.bus.afterDb} after the last — against ${nm.bus.sungDb} while sung (25 dB under wanted; the 15 Dec recording's breaks sat at −11, three dB under its singing)`);
  // 0e. The desk (16 Dec): the noises between phrases turned down, the phrases and a held note untouched, a quiet line a voice.
  const dk = results.desk;
  console.log('the desk:', JSON.stringify(dk), 'a quiet line:', JSON.stringify(results.quietLine));
  check(dk.off.key - dk.on.key >= 20 && dk.off.thump - dk.on.thump >= 20 && dk.off.mouse - dk.on.mouse >= 20, `the desk — a key press, a thump and a mouse click between the phrases leave the chain ${(dk.off.key - dk.on.key).toFixed(0)}, ${(dk.off.thump - dk.on.thump).toFixed(0)} and ${(dk.off.mouse - dk.on.mouse).toFixed(0)} dB under what the chain made of them with the gate off (${dk.off.key}, ${dk.off.thump}, ${dk.off.mouse} dBFS — the owner's recording of 16 Dec had every key press as a bang; 20 wanted)`);
  check(Math.abs(dk.on.phrase - dk.off.phrase) < 0.5 && Math.abs(dk.on.word - dk.off.word) < 0.5, `…the phrases around them untouched (${dk.on.phrase} vs ${dk.off.phrase}, ${dk.on.word} vs ${dk.off.word} dBFS)`);
  check(Math.abs(dk.on.sibilant - dk.off.sibilant) < 4, `…the "s" that starts the word comes through (${dk.on.sibilant} vs ${dk.off.sibilant} dBFS; its first 32 ms at the room's gain — a click is over by then, an "s" is not)`);
  check(Math.abs(dk.on.heldFirst - dk.off.heldFirst) < 0.5 && Math.abs(dk.on.heldLast - dk.off.heldLast) < 0.5 && dk.on.heldRipple < dk.off.heldRipple + 1, `…a note held straight for three seconds is never taken for a machine's tone: ${dk.on.heldFirst} / ${dk.on.heldLast} dBFS in its first and last second (${dk.off.heldFirst} / ${dk.off.heldLast} with the gate off), a ripple of ${dk.on.heldRipple} dB (${dk.off.heldRipple})`);
  const ql = results.quietLine;
  check(Math.abs(ql.noisy.first - ql.clean.first) <= 3 && Math.abs(ql.noisy.second - ql.clean.second) <= 3 && ql.noisy.gate.heardVoice, `a quiet line (−31 dBFS) over a −38 hiss is a voice: ${ql.noisy.first} / ${ql.noisy.second} dBFS at the chain's output against ${ql.clean.first} / ${ql.clean.second} over a clean room (within 3 dB; the room the gate tracks ${ql.noisy.gate.floorDb}, the noise it learnt ${ql.noisy.gate.noiseDb})`);

  // 7. PERFORMER MODE: the same voice through the monitor's rider lands half as loud as PUBLISH MODE's.
  const e = results.ears;
  check(Math.abs(e.earsLufs - e.earsTarget) < 1.5, `PERFORMER MODE — the voice in the singer's ears at ${e.earsLufs} LUFS (target ${e.earsTarget} K-weighted)`);
  check(Math.abs(e.publishLufs - e.earsLufs - (e.publishTarget - e.earsTarget)) < 1.5, `…about half as loud as in the recording: ${(e.publishLufs - e.earsLufs).toFixed(1)} dB under PUBLISH MODE's ${e.publishLufs} LUFS (${(e.publishTarget - e.earsTarget).toFixed(1)} wanted: the two modes' own levels)`);
}
console.log(failed ? 'AUDIO LAB FAILED' : 'AUDIO LAB OK');
process.exit(failed ? 1 : 0);
