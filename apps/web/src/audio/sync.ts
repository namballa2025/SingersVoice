/**
 * Putting the voice on the beat it was sung to.
 *
 * A singer hears the track late (the speakers' or headphones' delay), sings to what they hear, and
 * their voice reaches the recording later still (the microphone's delay, the chain) — so a recording
 * holds the track back by that round trip (AudioEngine.roundTripMs). The browser's figures for the
 * device's part are often wrong by a lot — Bluetooth adds 100–250 ms it never reports, many phones
 * 40–80 ms — and then the voice lands late in every saved performance. Two ways to the truth:
 *
 *   · `syncCheck`: a few clicks out of the speakers, the microphone recorded meanwhile, the clicks
 *     found in it: the time from a click sent to the click heard IS the device's round trip (Settings →
 *     Audio → Check the sync). With headphones on, the microphone hears nothing — which also means the
 *     device's delay is small and the browser's figure is good enough.
 *   · `bleedOffset`: after a take, the recorded voice is laid against the track at the alignment the
 *     figures gave and the two are cross-correlated by their envelopes: what the microphone heard of the
 *     track (through the speakers) — and the singer's own phrasing, sung to the beat they heard — peaks
 *     at the true lag. A clear peak corrects the take and is remembered for this device and microphone.
 *   · `countAlong` (10 Dec): the count-in before every song is three clicks in the singer's ears, 1.2 s
 *     apart; the singer says the numbers with them (or, on speakers, the microphone hears the clicks
 *     themselves) and the microphone's own recording of the count-in is read just before the music
 *     starts: the time from each click to the sound that answers it IS the round trip — earphones out,
 *     singer, microphone in — measured with the earphones on, before a note of the song has been sung,
 *     and applied to the recording before the music enters its mix. A Bluetooth earphone in hands-free
 *     mode (the owner's recording of 9 Dec: a 7 kHz microphone) carries 300–500 ms that no browser
 *     reports; with headphones on, the sync check's clicks cannot be heard at all.
 */

/** The envelopes are read at this rate (Hz): a sample every 2.5 ms, finer than any lag that matters. */
const ENV_RATE = 400;

/** The (log) envelope of a mono signal, `ENV_RATE` samples a second: rectified, smoothed (~20 ms), compressed, mean removed. */
export function envelope(x: Float32Array, rate: number, maxSeconds = 45): Float32Array {
  const hop = rate / ENV_RATE;
  const n = Math.min(Math.floor(x.length / hop), Math.floor(maxSeconds * ENV_RATE));
  const out = new Float32Array(n);
  const a = Math.exp(-1 / (0.02 * rate)); // ~20 ms smoothing
  let env = 0;
  let pos = 0;
  let next = hop;
  let k = 0;
  const end = Math.floor(n * hop);
  for (let i = 0; i < end && k < n; i++) {
    const v = Math.abs(x[i]!);
    env = v + a * (env - v);
    pos++;
    if (pos >= next) {
      out[k++] = Math.log1p(env * 200); // the quiet matters as much as the loud: a log view
      next += hop;
    }
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += out[i]!;
  mean /= Math.max(1, n);
  for (let i = 0; i < n; i++) out[i]! -= mean;
  return out;
}

export interface LagResult {
  /** How far `b` lags `a` (ms; positive: b comes later). */
  lagMs: number;
  /** The normalized correlation at the peak (0..1). */
  peak: number;
  /** The peak against the correlation's mean size away from it (beyond 25 ms): a peak standing out of the ridge is a measurement; a flat ridge is not. */
  prominence: number;
}

/**
 * The lag of envelope `b` behind envelope `a` (both at ENV_RATE) within ±`searchMs`, by normalized
 * cross-correlation. `offsetSamples`: b's sample 0 lies this many samples into a (the nominal alignment).
 */
export function envelopeLag(a: Float32Array, b: Float32Array, offsetSamples: number, searchMs = 600): LagResult {
  const maxLag = Math.round((searchMs / 1000) * ENV_RATE);
  let best = 0;
  let bestVal = -Infinity;
  const vals = new Float32Array(2 * maxLag + 1);
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    // b[j] against a[offset + j − lag]: b lagging by `lag` matches a that much earlier
    let dot = 0;
    let na = 0;
    let nb = 0;
    const j0 = Math.max(0, -(offsetSamples - lag));
    const j1 = Math.min(b.length, a.length - offsetSamples + lag);
    if (j1 - j0 < ENV_RATE * 2) {
      vals[lag + maxLag] = 0;
      continue;
    }
    for (let j = j0; j < j1; j++) {
      const va = a[offsetSamples + j - lag]!;
      const vb = b[j]!;
      dot += va * vb;
      na += va * va;
      nb += vb * vb;
    }
    const c = na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
    vals[lag + maxLag] = c;
    if (c > bestVal) {
      bestVal = c;
      best = lag;
    }
  }
  const apart = Math.round((25 / 1000) * ENV_RATE);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < vals.length; i++) {
    if (Math.abs(i - (best + maxLag)) <= apart) continue;
    sum += Math.abs(vals[i]!);
    n++;
  }
  const others = n ? sum / n : 0;
  const prominence = others > 1e-6 ? bestVal / others : bestVal > 0 ? 10 : 0;
  return { lagMs: (best / ENV_RATE) * 1000, peak: Math.max(0, bestVal), prominence };
}

/** A lag worth acting on: a clear peak standing well out of the rest. */
export const lagIsClear = (r: LagResult): boolean => r.peak >= 0.3 && r.prominence >= 2;
/** A lag worth remembering for the device: a strong one. */
export const lagIsStrong = (r: LagResult): boolean => r.peak >= 0.5 && r.prominence >= 2.5;

/**
 * After a take: how far the recorded voice lags the track beyond the alignment the figures gave.
 * `vocal` (mono, `vocalRate`) is laid on the track with its sample 0 at `alignMs` on the track's
 * timeline (the take's `vocalOffsetMs − latencyCompMs`); the lag found is what `latencyCompMs` was
 * short by (positive: the voice lands late and should be pulled earlier). Null when nothing clear
 * was heard — headphones, a short take, a voice with nothing to go by.
 */
export function bleedOffset(vocal: Float32Array, vocalRate: number, track: Float32Array, trackRate: number, alignMs: number): { shiftMs: number; result: LagResult } | null {
  if (vocal.length < vocalRate * 8 || track.length < trackRate * 8) return null;
  const skipMs = Math.max(0, -alignMs);
  const vocalEnv = envelope(skipMs > 0 ? vocal.subarray(Math.round((skipMs / 1000) * vocalRate)) : vocal, vocalRate);
  const trackEnv = envelope(track, trackRate, 50);
  const offsetSamples = Math.round(((alignMs + skipMs) / 1000) * ENV_RATE);
  const r = envelopeLag(trackEnv, vocalEnv, offsetSamples);
  if (!lagIsClear(r) || Math.abs(r.lagMs) > 500) return null;
  return { shiftMs: Math.round(r.lagMs), result: r };
}

/** Where a 1 kHz click sounds in a recording: the magnitude at 1 kHz over time, sampled at ENV_RATE. */
export function toneEnvelope(x: Float32Array, rate: number, hz = 1000): Float32Array {
  const hop = rate / ENV_RATE;
  const n = Math.floor(x.length / hop);
  const out = new Float32Array(n);
  const a = Math.exp(-1 / (0.003 * rate)); // 3 ms: the click's own length
  let re = 0;
  let im = 0;
  let next = hop;
  let k = 0;
  const w = (2 * Math.PI * hz) / rate;
  for (let i = 0; i < x.length && k < n; i++) {
    const v = x[i]!;
    re = v * Math.cos(w * i) + a * (re - v * Math.cos(w * i));
    im = v * Math.sin(w * i) + a * (im - v * Math.sin(w * i));
    if (i + 1 >= next) {
      out[k++] = Math.sqrt(re * re + im * im);
      next += hop;
    }
  }
  return out;
}

/**
 * The clicks of a sync check as heard: for each click sent at `sentMs[k]` (on the recording's clock),
 * when it was heard — the first moment within 900 ms after it that stands 12 dB above the quiet before
 * it — and the device's round trip: the median of the lags, when at least three agree within 15 ms.
 */
export function clicksHeard(recording: Float32Array, rate: number, sentMs: number[]): { roundTripMs: number; lags: number[] } | null {
  const env = toneEnvelope(recording, rate);
  const lags: number[] = [];
  for (const sent of sentMs) {
    const from = Math.round((sent / 1000) * ENV_RATE);
    const to = Math.min(env.length, from + Math.round(0.9 * ENV_RATE));
    if (from < 0 || to - from < 10) continue;
    // The quiet: the median magnitude over the 120 ms before the click left.
    const q0 = Math.max(0, from - Math.round(0.12 * ENV_RATE));
    const quiet = [...env.subarray(q0, Math.max(q0 + 1, from))].sort((x, y) => x - y);
    const floor = Math.max(1e-6, quiet[Math.floor(quiet.length / 2)]!);
    let at = -1;
    let wasQuiet = env[from]! <= floor * 2; // (an earlier click still ringing at the start is not this one: a rise is needed)
    for (let i = from; i < to; i++) {
      const v = env[i]!;
      if (v <= floor * 2) wasQuiet = true;
      else if (wasQuiet && v > floor * 4) {
        // 12 dB above the quiet, out of quiet: the click. Its onset is a sample or two earlier; take the rise's start.
        at = i;
        while (at > from && env[at - 1]! > floor * 2) at--;
        break;
      }
    }
    if (at >= 0) lags.push(((at - from) / ENV_RATE) * 1000);
  }
  if (lags.length < 3) return null;
  const sorted = [...lags].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const agree = sorted.filter((l) => Math.abs(l - median) <= 15);
  if (agree.length < 3) return null;
  return { roundTripMs: Math.round(agree.reduce((s, v) => s + v, 0) / agree.length), lags: lags.map((l) => Math.round(l)) };
}

/** The first `seconds` of an AudioBuffer as one channel (the channels averaged). */
export function monoOf(buffer: AudioBuffer, seconds: number): Float32Array {
  const n = Math.min(buffer.length, Math.floor(seconds * buffer.sampleRate));
  const out = new Float32Array(n);
  const ch = buffer.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) out[i]! += d[i]! / ch;
  }
  return out;
}

/** The count-along's judgement of one click: when the answer to it was heard (ms after the click), or why not. */
export interface CountAlongClick {
  /** Ms after the click that the microphone heard a sound start (null: none). */
  lagMs: number | null;
  /** How long that sound stood (ms): from its onset until the envelope first fell 10 dB under its peak; null when it had not fallen by the window's end — or when nothing started. A click back out of the speakers is over within a few tens of ms, a word is not (16 Dec). */
  lengthMs: number | null;
  /** The microphone was not quiet in the moment before the click (talking, singing, a noisy room): nothing can be read off this click. */
  busy: boolean;
}

export interface CountAlongResult {
  /** The round trip (ms): the answers' median; null when fewer than two clicks were answered within `agreeMs` of each other. */
  roundTripMs: number | null;
  clicks: CountAlongClick[];
}

/** The count-along's rules: the clicks' spacing; the answer within this window after a click; quiet this long before it; agreement. */
export interface CountAlongRules {
  spacingS: number;
  clicks: number;
  minMs: number;
  maxMs: number;
  quietMs: number;
  riseDb: number;
  agreeMs: number;
  roomMaxDb: number;
}
export const COUNT_ALONG: CountAlongRules = {
  /** The clicks this far apart (s): room for an answer of up to ~800 ms (a Bluetooth earphone's) and the word itself before the next click. */
  spacingS: 1.2,
  /** How many clicks. */
  clicks: 3,
  /** The earliest an answer counts (ms after the click): below this it was not an answer to this click. */
  minMs: 40,
  /** The latest (ms): past this the next click is near. */
  maxMs: 850,
  /** The microphone must have been this quiet (ms) right before the click: a sound still going on is not an answer. */
  quietMs: 120,
  /** An answer stands this far (dB) over the quiet before the click. */
  riseDb: 12,
  /** Two answers agree when this close (ms). */
  agreeMs: 90,
  /** A room is at most this loud (dB of the envelope): louder is not quiet, whatever the rest of the recording is like. */
  roomMaxDb: -40,
};

/**
 * The same clicks read for one question only (16 Dec): did they come back out of the SPEAKERS into the microphone?
 * An answer from 4 ms on (a wired device's round trip can be under the 40 ms a person needs), none past 160 ms, two
 * of them within 30 ms of each other — and each over within `CLICK_HEARD_LENGTH_MS` (`lengthMs`): a click is a burst
 * (its 14 ms and the room's reverb after it), a counted word is not. `clicksBack` reads the result (engine.ts
 * `countInClicks`).
 */
export const CLICKS_HEARD: CountAlongRules = { ...COUNT_ALONG, minMs: 4, maxMs: 160, agreeMs: 30 };
export const CLICK_HEARD_LENGTH_MS = 120; // (16 Dec, later: 60 was the click alone — a room's reverb lets its envelope fall 10 dB in 60–100 ms; a counted word stands 150 ms and more before any reverb)

/**
 * The count-in's clicks back out of the speakers into the microphone — `result` read with the `CLICKS_HEARD` rules: their lag (ms), or null
 * when the answers were a person's words (a sound that stood longer than `CLICK_HEARD_LENGTH_MS`) or nothing.
 */
export function clicksBack(result: CountAlongResult): number | null {
  if (result.roundTripMs === null) return null;
  const bursts = result.clicks.filter((c) => c.lagMs !== null && c.lengthMs !== null && c.lengthMs <= CLICK_HEARD_LENGTH_MS && Math.abs(c.lagMs - result.roundTripMs!) <= 30);
  return bursts.length >= 2 ? result.roundTripMs : null;
}

/**
 * The count-in's clicks answered — by the singer's voice ("one, two, three" with the clicks) or, on speakers, by the
 * clicks themselves reaching the microphone: for each click sent at `sentMs[k]` (ms on the recording's own clock,
 * sample 0 = 0), the first moment after it that stands `riseDb` over the quiet before it, provided the quiet before it
 * was quiet (a singer humming through the count-in, a loud room: nothing is read off that click). The round trip is
 * the median of the answers that agree within `agreeMs`, when two or more do; one answer, or answers all over the
 * place (a song playing in the room), gives nothing. The envelope is broadband (a word, a clap, a click: any sound).
 */
export function countAlong(recording: Float32Array, rate: number, sentMs: number[], rules: CountAlongRules = COUNT_ALONG): CountAlongResult {
  const env = envelopeDb(recording, rate);
  const toIdx = (ms: number) => Math.round((ms / 1000) * ENV_RATE);
  // The room: the quietest the recording gets (its 15th percentile), and never louder than a quiet room — what an answer,
  // and the quiet before a click, are judged against (a microphone loud throughout — a voice going on, a noisy room —
  // has no quiet to answer from, and every click is busy).
  const all = [...env].sort((a, b) => a - b);
  const room = Math.min(all.length ? all[Math.floor(all.length * 0.15)]! : -100, rules.roomMaxDb);
  const clicks: CountAlongClick[] = sentMs.map((sent) => {
    const from = toIdx(sent);
    const q0 = Math.max(0, from - toIdx(rules.quietMs));
    if (from <= q0 + 4 || from >= env.length) return { lagMs: null, lengthMs: null, busy: false };
    // The moment before the click: busy when its median stands over the room (a sound still going on — singing, talking, a loud room).
    const before = [...env.subarray(q0, from)].sort((a, b) => a - b);
    const quiet = before[Math.floor(before.length / 2)]!;
    if (quiet > room + rules.riseDb) return { lagMs: null, lengthMs: null, busy: true };
    const floor = Math.max(room, quiet);
    const a = Math.min(env.length, from + toIdx(rules.minMs));
    const b = Math.min(env.length, from + toIdx(rules.maxMs));
    for (let i = a; i < b; i++) {
      if (env[i]! > floor + rules.riseDb) {
        // The onset: back to where the rise began (half the way up), no earlier than the click.
        let at = i;
        while (at > from && env[at - 1]! > floor + rules.riseDb / 2) at--;
        // How long the sound stood: its peak over the first 60 ms, then the first moment after the peak 10 dB under it.
        let peak = -200;
        let peakAt = at;
        for (let j = at; j < Math.min(b, at + toIdx(60)); j++) {
          if (env[j]! > peak) {
            peak = env[j]!;
            peakAt = j;
          }
        }
        let lengthMs: number | null = null;
        for (let j = peakAt; j < b; j++) {
          if (env[j]! <= peak - 10) {
            lengthMs = Math.round(((j - at) / ENV_RATE) * 1000);
            break;
          }
        }
        return { lagMs: Math.round(((at - from) / ENV_RATE) * 1000), lengthMs, busy: false };
      }
    }
    return { lagMs: null, lengthMs: null, busy: false };
  });
  const lags = clicks.map((c) => c.lagMs).filter((l): l is number => l !== null);
  if (lags.length < 2) return { roundTripMs: null, clicks };
  const sorted = [...lags].sort((x, y) => x - y);
  // The biggest group of answers within agreeMs of each other, by its median; two at least.
  let best: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const group = sorted.filter((l) => Math.abs(l - sorted[i]!) <= rules.agreeMs);
    if (group.length > best.length) best = group;
  }
  if (best.length < 2) return { roundTripMs: null, clicks };
  return { roundTripMs: Math.round(best[Math.floor(best.length / 2)]!), clicks };
}

/** The level of a mono signal in dB, `ENV_RATE` samples a second (a 10 ms window): rectified, smoothed. */
export function envelopeDb(x: Float32Array, rate: number): Float32Array {
  const hop = rate / ENV_RATE;
  const n = Math.floor(x.length / hop);
  const out = new Float32Array(n);
  const a = Math.exp(-1 / (0.01 * rate));
  let env = 0;
  let pos = 0;
  let next = hop;
  let k = 0;
  for (let i = 0; i < x.length && k < n; i++) {
    const v = Math.abs(x[i]!);
    env = v + a * (env - v);
    pos++;
    if (pos >= next) {
      out[k++] = 20 * Math.log10(env + 1e-6);
      next += hop;
    }
  }
  return out;
}
