import { MIX_BALANCE_DB_MAX, MIX_BALANCE_DB_MIN, MIX_VOCAL_DB_MAX } from '@singersvoice/protocol';

/** The widest a gain control goes (dB): `dbToGain` clamps here (the track's normalisation spans ±18 within it). */
export const MIX_DB_MIN = -30;
export const MIX_DB_MAX = 30;
/**
 * The device's Track / Vocal controls (PUBLISH MODE): dB offsets on a mix that is already balanced (see mixBus.ts). The
 * track −24…+12 (16 Dec; ±30 before: a track pushed +21 dB — set on the stage to hear the music, where the ears' own
 * level belonged — had the guard hold the whole mix under its line and the voice buried under the music in every
 * recording); the vocal −24…+18 (16 Dec 22:46: past +12 the guard presses the music down under the voice on every
 * phrase — protocol/audio.ts says why +18 is still on offer).
 */
export const MIX_BALANCE_MIN = MIX_BALANCE_DB_MIN;
export const MIX_BALANCE_MAX = MIX_BALANCE_DB_MAX;
export const MIX_VOCAL_MAX = MIX_VOCAL_DB_MAX;
/** The top of a control: the track's +12, the vocal's +18. */
export const balanceMax = (key: 'trackDb' | 'vocalDb'): number => (key === 'vocalDb' ? MIX_VOCAL_MAX : MIX_BALANCE_MAX);
/**
 * Where the two controls start: at 0 / 0 — the mix itself is right (loudness.ts PUBLISH_MIX: the music full at
 * −16 LUFS, the voice in front at −9, ducked under, the whole near a record's −10 LUFS); the controls are the
 * singer's own PUBLISH MODE balance on top of it, in 1.5 dB steps, in every recording, mix and broadcast — what
 * the singer hears of themselves (PERFORMER MODE) is a setting of its own (audio settings `monitorDb`). (Earlier
 * builds started them elsewhere, or had balances set to make up for a mix that was not right; every stored
 * balance took the 0 / 0 start once on 23 Nov — settings.ts `mixV4`.)
 */
export const MIX_TRACK_DEFAULT_DB = 0;
export const MIX_VOCAL_DEFAULT_DB = 0;
/** One step of the Track / Vocal controls. */
export const MIX_STEP_DB = 1.5;
export const dbToGain = (db: number): number => Math.pow(10, Math.max(MIX_DB_MIN, Math.min(MIX_DB_MAX, db)) / 20);
