/**
 * The loop look's verdict (16 Dec, late; worklets/loop-watch.js `self`): the voice monitor found in the microphone at a
 * positive lag is the voice back out of the speakers — unless it is the voice's own periodicity: a held note matches
 * itself a period on (and 2, 3… periods on), 6 ms short of the chain's hold, in the top of the band as well as the
 * bottom when the note is bright enough, and a synthetic singer with a smooth vibrato reads 0.7 there. So a strong
 * reading counts in two ways:
 *   · CLEAN when the gate heard no voice for most of that second (a breath, a consonant, a rest): nothing periodic is
 *     there to match itself, and a copy of the monitor in the microphone can only have come through the room;
 *   · or, while singing, when the lag STAYS while the pitch MOVES — a loop's lag is the room's and never changes, a
 *     period's comb moves with every note.
 *   · or, saturated, when the microphone IS the monitor: the microphone's whole band pinned near full scale
 *     (`SELF_ROAR_MIC_DB`, an RMS no voice holds — a crest of 9 dB and less; a shout into the microphone reads −12
 *     and under) with a match of `SELF_ROAR_CORR` and more (clipping adds what the monitor has not, so a roar reads
 *     0.7–0.9, not one) — a roar that has gone round enough times to be nothing but itself, voiced and on one pitch as
 *     a squeal is.
 * `SELF_CLEAN_HITS` clean readings in a row at one lag, or `SELF_SUNG_HITS` sung ones at one lag over a pitch range of
 * `SELF_PITCH_SPREAD` and more, or `SELF_ROAR_HITS` saturated ones, say the loop is there. A held note on headphones
 * says nothing, as it should.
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
  /** The sung pitch at the reading (Hz; 0 when none). */
  hz: number;
}

export const SELF_CORR = 0.25;
export const SELF_LAG_AGREE_MS = 6;
export const SELF_CLEAN_HITS = 2;
export const SELF_SUNG_HITS = 3;
export const SELF_PITCH_SPREAD = 1.15;
export const SELF_CLEAN_VOICED = 0.3;
export const SELF_ROAR_CORR = 0.6;
export const SELF_ROAR_MIC_DB = -9;
export const SELF_ROAR_HITS = 2;

export interface SelfState {
  lag: number;
  clean: number;
  sung: number;
  roar: number;
  hzMin: number;
  hzMax: number;
}
export const SELF_EMPTY: SelfState = { lag: -1, clean: 0, sung: 0, roar: 0, hzMin: Infinity, hzMax: 0 };

/** The state after one reading, and whether the loop is now heard (the state starts over when it is). */
export function judgeSelf(state: SelfState, r: SelfReading): { state: SelfState; loop: boolean } {
  const strong = r.self >= SELF_CORR && r.selfDb > -70 && r.micDb > -70;
  const clean = r.voicedFrac <= SELF_CLEAN_VOICED;
  const roar = r.self >= SELF_ROAR_CORR && r.micDb >= SELF_ROAR_MIC_DB;
  const from = !strong || (state.lag >= 0 && Math.abs(r.selfLagMs - state.lag) > SELF_LAG_AGREE_MS) ? SELF_EMPTY : state; // (nothing, or another lag: the count starts over)
  if (!strong) return { state: SELF_EMPTY, loop: false };
  const next: SelfState = {
    lag: r.selfLagMs,
    clean: clean ? from.clean + 1 : from.clean,
    sung: clean ? from.sung : from.sung + 1,
    roar: roar ? from.roar + 1 : 0,
    hzMin: !clean && r.hz > 0 ? Math.min(from.hzMin, r.hz) : from.hzMin,
    hzMax: !clean && r.hz > 0 ? Math.max(from.hzMax, r.hz) : from.hzMax,
  };
  const loop = next.clean >= SELF_CLEAN_HITS || (next.sung >= SELF_SUNG_HITS && next.hzMax > 0 && next.hzMax / next.hzMin >= SELF_PITCH_SPREAD) || next.roar >= SELF_ROAR_HITS;
  return { state: loop ? SELF_EMPTY : next, loop };
}
