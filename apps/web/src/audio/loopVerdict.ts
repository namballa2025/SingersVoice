/**
 * The loop look's verdict (16 Dec, late; worklets/loop-watch.js `self`): the voice monitor found in the microphone at a
 * positive lag is the voice back out of the speakers — unless it is the voice's own periodicity: a held note matches
 * itself a period on (and 2, 3… periods on), the chain's hold short, in the top of the band as well as the bottom when
 * the note is bright enough — the owner's own singing read 0.3–0.58 at 8–13 ms on every held note (the log of 16 Dec
 * 13:33), and a synthetic singer with a smooth vibrato 0.7. So a strong reading counts in two ways only:
 *   · CLEAN when the gate heard no voice for most of that second (a breath, a consonant, a rest): nothing periodic is
 *     there to match itself, and a copy of the monitor in the microphone can only have come through the room;
 *   · or SATURATED, when the microphone IS the monitor: the microphone pinned near full scale — its whole band at
 *     `SELF_ROAR_MIC_DB` RMS and over, or the raw peak at `SELF_ROAR_RAW_PEAK_DB` and over (the leveller pulls its trim
 *     down on a roar, so the raw peak is read too; a crest no voice holds, a shout into the microphone reads −12 and
 *     under) with a match of `SELF_ROAR_CORR` and more (clipping adds what the monitor has not, so a roar reads 0.7–0.9,
 *     not one) — a roar that has gone round enough times to be nothing but itself, voiced and on one pitch as a squeal is.
 * A third way — the lag staying while the pitch moved — is gone (13:33): a period's comb has a tooth every period
 * (3–10 ms), closer than any agreement window, so some tooth always lands near the last lag whatever the note; it could
 * only ever fire on singing. And no loop is shorter than the device's own round trip (`minLagMs`: the output and input
 * latencies the browser reports — 16 ms on the owner's Mac): a reading under it is the voice's own period, never the room.
 * `SELF_CLEAN_HITS` clean readings in a row at one lag, or `SELF_ROAR_HITS` saturated ones, say the loop is there. A held
 * note on headphones says nothing, as it should.
 */
export interface SelfReading {
  /** The loop look's correlation and lag (ms). */
  self: number;
  selfLagMs: number;
  /** The monitor's level in the top band and the microphone's whole-band level (dBFS): both must carry something. */
  selfDb: number;
  micDb: number;
  /** How much of the last second the gate heard a voice (0…1). */
  voicedFrac: number;
  /** The raw microphone's peak over the last readings (dBFS; the leveller's, before its trim). */
  rawPeakDb: number;
  /** The shortest lag a loop could have on this device (ms): the output latency plus the input latency the browser reports. */
  minLagMs: number;
}

export const SELF_CORR = 0.25;
export const SELF_LAG_AGREE_MS = 6;
export const SELF_CLEAN_HITS = 2;
export const SELF_CLEAN_VOICED = 0.3;
export const SELF_ROAR_CORR = 0.6;
export const SELF_ROAR_MIC_DB = -9;
export const SELF_ROAR_RAW_PEAK_DB = -3;
export const SELF_ROAR_HITS = 2;

export interface SelfState {
  lag: number;
  clean: number;
  roar: number;
}
export const SELF_EMPTY: SelfState = { lag: -1, clean: 0, roar: 0 };

/** The state after one reading, and whether the loop is now heard (the state starts over when it is). */
export function judgeSelf(state: SelfState, r: SelfReading): { state: SelfState; loop: boolean } {
  const strong = r.self >= SELF_CORR && r.selfDb > -70 && r.micDb > -70 && r.selfLagMs >= r.minLagMs;
  if (!strong) return { state: SELF_EMPTY, loop: false };
  const clean = r.voicedFrac <= SELF_CLEAN_VOICED;
  const roar = r.self >= SELF_ROAR_CORR && (r.micDb >= SELF_ROAR_MIC_DB || r.rawPeakDb >= SELF_ROAR_RAW_PEAK_DB);
  const from = state.lag >= 0 && Math.abs(r.selfLagMs - state.lag) > SELF_LAG_AGREE_MS ? SELF_EMPTY : state; // (another lag: the count starts over)
  const next: SelfState = {
    lag: r.selfLagMs,
    clean: clean ? from.clean + 1 : from.clean,
    roar: roar ? from.roar + 1 : 0,
  };
  const loop = next.clean >= SELF_CLEAN_HITS || next.roar >= SELF_ROAR_HITS;
  return { state: loop ? SELF_EMPTY : next, loop };
}
