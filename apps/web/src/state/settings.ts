/**
 * Settings: audio (VoxForge preset + params, monitor, tempo, key) and app (text scale, background,
 * camera, singer slot). Mirrored in localStorage for instant boot and synced to
 * `SingersVoice/Config/*.json` in the active provider (Drive or device).
 */
import { effect, signal } from '@preact/signals';
import { applyPreset, AUDIO_SETTINGS_DEFAULTS, CONFIG_FILES, clampParams, EARS_TRACK_GAIN_MAX, EARS_TRACK_GAIN_MIN, TV_LOOKS, VOXFORGE_PRESETS, type AudioPluginSettings, type TvLook } from '@singersvoice/protocol';
import { balanceMax, MIX_BALANCE_MIN, MIX_TRACK_DEFAULT_DB, MIX_VOCAL_DEFAULT_DB } from '../audio/gain.ts';
import { FRAMINGS, PICTURES, type Framing, type Picture } from '../video/framing.ts';
import { provider } from './session.ts';

export interface AppSettings {
  schema: 'singersvoice.app-settings.v2';
  textScale: number; // 1.0 | 1.3 | 1.6 | 2.0
  /** The stage background: a built-in picture's id, `none`, or an upload's (`mybg:…`, lib/backgrounds.ts). */
  backgroundId: string;
  /** Built-in pictures the singer deleted from their picker (their ids); "Restore built-in backgrounds" empties it. */
  hiddenBackgrounds: string[];
  cameraOn: boolean;
  cameraFacing: 'user' | 'environment';
  cameraDeviceId: string;
  /** Kept for older saves (`picture` says it now). */
  cutout: boolean;
  /** My picture on every stage: me cut out of my room ('cutout'), or my camera picture as it is, room and all ('camera'). video/framing.ts. */
  picture: Picture;
  /** How my frame behaves (AUTOZOOM): 'follow' (the default, 24 Nov evening) — framed head to chest and kept that way, the frame following me when I or the camera move; 'voice' (AUTOZOOM on) — pushed in on my face while I sing as well; 'still' — an older save's: framed once and left alone. video/framing.ts. */
  framing: Framing;
  /** One-time migration markers for the virtual-stage defaults. */
  stageV3: boolean;
  stageV4: boolean;
  /** One-time migration marker: the framing's default became the voice zoom (a save from before keeps nothing else). */
  framingV2: boolean;
  /** One-time migration marker (24 Nov): AUTOZOOM off for everyone once — the voice zoom had only ever been the default, never a choice. */
  autozoomV1: boolean;
  /** One-time migration marker (24 Nov, evening): AUTOZOOM off means 'follow' now (head to chest, kept so when the camera moves) — a save still on 'still' takes it once. */
  autozoomV2: boolean;
  singerSlot: number;
  countIn: boolean;
  showCueDeck: boolean;
  audioInputId: string;
  /**
   * What the singer listens on (16 Dec; lib/listening.ts): 'auto' — the browser's guess from the output device's name
   * (no headphones named: speakers); 'speakers' / 'headphones' — the singer's own word, kept. On speakers the music
   * is kept out of the microphone by echo cancellation and Hear myself is off (it would feed back); on headphones
   * echo cancellation is off (the cleanest voice) and Hear myself is the singer's to switch.
   */
  output: 'auto' | 'speakers' | 'headphones';
  /** The instrument: a second input (a guitar, keys… on a USB interface) summed into this singer's sound; which input, and its level in dB. */
  instrumentOn: boolean;
  instrumentDeviceId: string;
  instrumentDb: number;
  highContrastLyrics: boolean;
  onboarded: boolean;
  /** When the camera and the microphone were asked for at the setup (ISO; '' never): the browser keeps the answer itself — this only says the question was put. */
  mediaAskedAt: string;
  /** The mix balance on this device (dB): the backing track and the vocals in what is recorded, relayed and broadcast from here (audio/gain.ts has where they start). */
  trackDb: number;
  vocalDb: number;
  /** One-time migration marker: the balance's defaults rose (the voice in front); a save still at the old 0 / 0 takes them once. */
  mixV2: boolean;
  /** The Track / Vocal balance set back to 0 / 0 once (the mix of 23 Nov is right on its own). */
  mixV3: boolean;
  /** …and once more for every stored balance, with the two listening modes of 23 Nov (PUBLISH / PERFORMER). */
  mixV4: boolean;
  /** …and once more on 16 Dec (the balance had been pushed up on the stage to hear the music; the ears have their own level now). */
  mixV5: boolean;
  /**
   * 16 Dec (late): every level back to its default once — the recording's balance, the ears' track and voice, the
   * chain's input and output gains — after the owner's session logs showed all of them at their limits (the voice in
   * the ears +19.5 dB, the track +6, the balance +12 / +12, the chain +8.5 out), pushed there while the voice was being
   * muted by echo cancellation: the ears' limiter crushed the sum into distortion. The muting is fixed (echo cancellation
   * off by default); the levels start over.
   */
  levelsV6: boolean;
  /**
   * On speakers: the browser's echo cancellation on the microphone (16 Dec late, off by default). It keeps the room's
   * music out of the recording — and takes the singer for an echo while the music plays, thinning or muting them (the
   * owner's "noise cancellation muting vocals", in every log). Off: the music stays faintly in the recording, the voice whole.
   */
  echoCancel: boolean;
  /** Host: the whole meet is filmed on this device (the show picture with the stage mix) straight into Drive, as one video. */
  recordMeet: boolean;
  /**
   * Publisher, YouTube connected: who can open the broadcasts the app makes. Unlisted by default — the link the
   * publisher hands out plays for whoever has it, and the channel's page does not list the show; public puts it
   * on the channel for everyone to find.
   */
  youtubePrivacy: 'public' | 'unlisted';
  /** What the TV in the room shows beside my stage (lib/tv.ts): the words and the stage, the stage alone, the words alone. */
  tvLook: TvLook;
  /** After a take is kept: offer to post a clip of it (components/ClipSheet.tsx) — the box in Settings → Social. */
  socialOffer: boolean;
  /** The length a clip starts out with (seconds; the picker moves it). */
  clipSeconds: number;
  /** When these were last changed (ISO; '' never): the newer of this device's copy and the Config folder's wins at the start. */
  updatedAt: string;
}

export const APP_DEFAULTS: AppSettings = {
  schema: 'singersvoice.app-settings.v2',
  textScale: 1,
  backgroundId: 'mytestbg1',
  hiddenBackgrounds: [],
  cameraOn: true,
  cameraFacing: 'user',
  cameraDeviceId: '',
  cutout: true,
  picture: 'cutout',
  framing: 'follow',
  stageV3: true,
  stageV4: true,
  framingV2: true,
  autozoomV1: true,
  autozoomV2: true,
  singerSlot: 1,
  countIn: true,
  showCueDeck: true,
  audioInputId: '',
  output: 'auto',
  instrumentOn: false,
  instrumentDeviceId: '',
  instrumentDb: 0,
  highContrastLyrics: false,
  onboarded: false,
  mediaAskedAt: '',
  trackDb: MIX_TRACK_DEFAULT_DB,
  vocalDb: MIX_VOCAL_DEFAULT_DB,
  mixV2: true,
  mixV3: true,
  mixV4: true,
  mixV5: true,
  levelsV6: true,
  echoCancel: false,
  recordMeet: true,
  youtubePrivacy: 'unlisted',
  tvLook: 'both',
  socialOffer: true,
  clipSeconds: 60,
  updatedAt: '',
};

const APP_KEY = 'sv.settings.app';
const AUDIO_KEY = 'sv.settings.audio';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<T>) } : fallback;
  } catch {
    return fallback;
  }
}

function migrateApp(v: AppSettings): AppSettings {
  // Saves from before the virtual stage carried the old defaults (cut-out off): reset those once so
  // every device starts blended.
  let stored: Partial<AppSettings> = {};
  try {
    stored = JSON.parse(localStorage.getItem(APP_KEY) ?? '{}') as Partial<AppSettings>;
  } catch {
    /* fresh */
  }
  if (stored.stageV3 !== true) v = { ...v, cutout: true, stageV3: true };
  if (stored.stageV4 !== true) v = { ...v, stageV4: true };
  // The framing presets (chest / wide / mid / close, Auto) are gone: every singer is framed the same way (the stage frame).
  delete (v as Partial<Record<'zoomPreset' | 'autoZoom', unknown>>).zoomPreset;
  delete (v as Partial<Record<'zoomPreset' | 'autoZoom', unknown>>).autoZoom;
  // The picture and framing choices: a save from before them keeps what its cut-out switch said; anything odd is the default.
  if (!PICTURES.includes(v.picture)) v = { ...v, picture: v.cutout === false ? 'camera' : 'cutout' };
  if (!FRAMINGS.includes(v.framing)) v = { ...v, framing: 'follow' };
  // The voice zoom became the default framing on 22 Nov: a save from before started on it once.
  if (stored.framingV2 !== true) v = { ...v, framing: 'voice', framingV2: true };
  // 24 Nov: AUTOZOOM is off by default — every save goes to 'still' once (the voice zoom had only ever been the default); the switch is the singer's from then on.
  if (stored.autozoomV1 !== true) v = { ...v, framing: 'still', autozoomV1: true };
  // 24 Nov, evening: AUTOZOOM off keeps the singer framed head to chest when they or the camera move ('follow'); a save on 'still' takes it once, a switch turned on ('voice') stays.
  if (stored.autozoomV2 !== true) v = { ...v, framing: v.framing === 'voice' ? 'voice' : 'follow', autozoomV2: true };
  // The balance's defaults rose (the voice in front of the music): a save never moved off the old 0 / 0 takes the new ones once; a balance the singer set stays theirs.
  if (stored.mixV2 !== true) v = { ...v, mixV2: true };
  // The mix of 23 Nov is right on its own (the voice in front, the music full): a balance still at the earlier build's
  // start of +1.6 / +4.6 dB — set to make up for the old mix — goes back to 0 / 0 once; a singer's own setting is kept.
  if (stored.mixV3 !== true) v = { ...v, mixV3: true, ...(Math.abs(Number(v.trackDb) - 1.6) < 0.01 && Math.abs(Number(v.vocalDb) - 4.6) < 0.01 ? { trackDb: MIX_TRACK_DEFAULT_DB, vocalDb: MIX_VOCAL_DEFAULT_DB } : {}) };
  // The publish mix of 23 Nov (PUBLISH MODE, loudness.ts) is right on its own, and a Track / Vocal balance set on an
  // earlier build to make up for the old mix (the track pushed up over a voice that could not rise) now works against
  // it: every stored balance goes back to 0 / 0 once; the controls stay for the singer's own taste from here on.
  if (stored.mixV4 !== true) v = { ...v, mixV4: true, trackDb: MIX_TRACK_DEFAULT_DB, vocalDb: MIX_VOCAL_DEFAULT_DB };
  // 16 Dec: "I'm on speakers" (echo cancellation, a tick) became the Listening choice; a tick set once says speakers.
  const legacyAec = (stored as { echoCancellation?: boolean }).echoCancellation;
  if (!('output' in stored) || (v.output !== 'auto' && v.output !== 'speakers' && v.output !== 'headphones')) v = { ...v, output: legacyAec === true ? 'speakers' : 'auto' };
  delete (v as Partial<Record<'echoCancellation', unknown>>).echoCancellation;
  // 16 Dec: the Track / Vocal balance back to 0 / 0 once more (`mixV5`) — on the stage it stood where the ears' track
  // level belonged, and a balance pushed up there to hear the music (the owner's +10.5, +21 dB) buried the voice in
  // every recording; the stage's Sound sheet now carries the ears' own level, and the recording's balance is set in
  // the review, where it is heard.
  if (stored.mixV5 !== true) v = { ...v, mixV5: true, trackDb: MIX_TRACK_DEFAULT_DB, vocalDb: MIX_VOCAL_DEFAULT_DB };
  // 16 Dec (late): every level back to its default once (`levelsV6`; the audio settings' part in sanitizeAudio).
  if (stored.levelsV6 !== true) v = { ...v, levelsV6: true, trackDb: MIX_TRACK_DEFAULT_DB, vocalDb: MIX_VOCAL_DEFAULT_DB, echoCancel: false };
  if (typeof v.echoCancel !== 'boolean') v = { ...v, echoCancel: false };
  if (!Number.isFinite(Number(v.trackDb))) v = { ...v, trackDb: MIX_TRACK_DEFAULT_DB };
  if (!Number.isFinite(Number(v.vocalDb))) v = { ...v, vocalDb: MIX_VOCAL_DEFAULT_DB };
  // …and within the controls' reach (±12 since 16 Dec), wherever the save came from.
  v = { ...v, trackDb: Math.max(MIX_BALANCE_MIN, Math.min(balanceMax('trackDb'), v.trackDb)), vocalDb: Math.max(MIX_BALANCE_MIN, Math.min(balanceMax('vocalDb'), v.vocalDb)) };
  if (!TV_LOOKS.includes(v.tvLook)) v = { ...v, tvLook: 'both' };
  if (!Array.isArray(v.hiddenBackgrounds) || v.hiddenBackgrounds.some((x) => typeof x !== 'string')) v = { ...v, hiddenBackgrounds: [] };
  if (typeof v.socialOffer !== 'boolean') v = { ...v, socialOffer: true };
  if (!Number.isFinite(v.clipSeconds) || v.clipSeconds < 15 || v.clipSeconds > 180) v = { ...v, clipSeconds: 60 };
  return v;
}

/** The voice in the ears (`monitorDb`): ±12 dB since 16 Dec late (was ±24: at +19.5 the ears' limiter crushed the sum). */
export const EARS_DB_MIN = -12;
export const EARS_DB_MAX = 12;
/** Whether the levels were put back to their defaults on this load (`levelsV6`): the stage says so once. */
export const levelsReset = signal(false);

export const appSettings = signal<AppSettings>(migrateApp(read(APP_KEY, APP_DEFAULTS)));
export const audioSettings = signal<AudioPluginSettings>(sanitizeAudio(read(AUDIO_KEY, AUDIO_SETTINGS_DEFAULTS), true));

function sanitizeAudio(a: AudioPluginSettings, onLoad = false): AudioPluginSettings {
  // A factory preset means its current values (presets improve; a tweak switches to "custom", which keeps the tweak).
  const factory = VOXFORGE_PRESETS.find((p) => p.id === a.activePresetId);
  let params = clampParams(a.params ?? {});
  let backingGain = Number.isFinite(Number(a.backingGain)) ? Number(a.backingGain) : 0.85;
  let monitorDb = Number.isFinite(Number(a.monitorDb)) ? Number(a.monitorDb) : 0;
  // 16 Dec (late): the ears' track and voice and the chain's input / output gains back to their defaults once — for any copy
  // without the mark, local or pulled from the Config folder (the owner's first reset came back within two seconds from an
  // older copy in Drive, 16 Dec 13:33: the voice in the ears at the clamp, the track +6, the chain +2.5 / +8.5 as before).
  // The reset copy is stamped now, so it is the newer one on every device from here; the stage says so once on a load.
  let updatedAt = a.updatedAt;
  let levelsV6 = a.levelsV6 === true;
  if (!levelsV6) {
    const was = { backingGain, monitorDb, inGain: params.inGain, outGain: params.outGain, trackDb: appSettingsRaw().trackDb, vocalDb: appSettingsRaw().vocalDb };
    const moved = Math.abs(backingGain - 0.85) > 0.01 || monitorDb !== 0 || params.inGain !== 0 || params.outGain !== 0 || (onLoad && (was.trackDb !== 0 || was.vocalDb !== 0));
    backingGain = 0.85;
    monitorDb = 0;
    params = { ...params, inGain: 0, outGain: 0 };
    levelsV6 = true;
    updatedAt = new Date().toISOString();
    if (moved && onLoad) levelsReset.value = true;
  }
  return {
    ...AUDIO_SETTINGS_DEFAULTS,
    ...a,
    updatedAt,
    levelsV6,
    params: factory ? applyPreset(params, factory) : params,
    tempo: Math.min(1.5, Math.max(0.5, Number(a.tempo) || 1)),
    keyShift: Math.min(6, Math.max(-6, Math.round(Number(a.keyShift) || 0))),
    backingGain: Math.min(EARS_TRACK_GAIN_MAX, Math.max(EARS_TRACK_GAIN_MIN, backingGain)),
    monitorDb: Math.min(EARS_DB_MAX, Math.max(EARS_DB_MIN, monitorDb)),
  };
}
/** The app settings as stored, for the audio reset's record (the signal itself is made after this). */
function appSettingsRaw(): { trackDb: number; vocalDb: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(APP_KEY) || '{}') as { trackDb?: unknown; vocalDb?: unknown };
    return { trackDb: Number(raw.trackDb) || 0, vocalDb: Number(raw.vocalDb) || 0 };
  } catch {
    return { trackDb: 0, vocalDb: 0 };
  }
}

export function updateApp(patch: Partial<AppSettings>): void {
  appSettings.value = { ...appSettings.value, ...patch, updatedAt: new Date().toISOString() };
}

export function updateAudio(patch: Partial<AudioPluginSettings>): void {
  audioSettings.value = sanitizeAudio({ ...audioSettings.value, ...patch, updatedAt: new Date().toISOString() });
}

// Persist locally on every change; push to the provider (debounced) so Drive holds the latest copy.
let appTimer: ReturnType<typeof setTimeout> | undefined;
let audioTimer: ReturnType<typeof setTimeout> | undefined;

effect(() => {
  const v = appSettings.value;
  try {
    localStorage.setItem(APP_KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
  document.documentElement.style.setProperty('--text-scale', String(v.textScale));
  document.documentElement.dataset.contrast = v.highContrastLyrics ? 'high' : 'normal';
  clearTimeout(appTimer);
  appTimer = setTimeout(() => void provider.peek().setConfig(CONFIG_FILES.app, v).catch(() => undefined), 2500);
});

effect(() => {
  const v = audioSettings.value;
  try {
    localStorage.setItem(AUDIO_KEY, JSON.stringify(v));
  } catch {
    /* ignore */
  }
  clearTimeout(audioTimer);
  audioTimer = setTimeout(() => void provider.peek().setConfig(CONFIG_FILES.audioPlugin, v).catch(() => undefined), 2500);
});

/**
 * Saved now, by hand (the Save button beside the sound settings): both files to the Config folder at once, the
 * debounced copies cancelled — and the word on how it went (`settingsSaved`: when and where, or why not), for the
 * button to show. The automatic saves go on as before; this one is for the singer who wants to see it done.
 */
export const settingsSaved = signal<{ at: string; error: null } | { at: string; error: string } | null>(null);
export async function saveSettingsNow(): Promise<void> {
  clearTimeout(appTimer);
  clearTimeout(audioTimer);
  const p = provider.peek();
  try {
    await p.setConfig(CONFIG_FILES.audioPlugin, audioSettings.peek());
    await p.setConfig(CONFIG_FILES.app, appSettings.peek());
    settingsSaved.value = { at: new Date().toISOString(), error: null };
  } catch (e) {
    settingsSaved.value = { at: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) };
    throw e;
  }
}

/**
 * Pull the Config folder's copies (after linking Drive on a new device, at every start, from Settings): the newer
 * copy wins, file by file — a change made here a moment ago (or offline, before it could be saved) is never undone
 * by an older copy in the folder; a copy saved from another device comes to this one.
 */
export async function pullSettings(): Promise<void> {
  const p = provider.peek();
  try {
    const remoteAudio = await p.getConfig<AudioPluginSettings>(CONFIG_FILES.audioPlugin);
    const localAudio = audioSettings.peek();
    if (remoteAudio && (remoteAudio.updatedAt ?? '') > (localAudio.updatedAt ?? '')) audioSettings.value = sanitizeAudio(remoteAudio);
    else if ((remoteAudio?.updatedAt ?? '') < (localAudio.updatedAt ?? '')) void p.setConfig(CONFIG_FILES.audioPlugin, localAudio).catch(() => undefined); // this device's is the newer: the folder takes it
    const remoteApp = await p.getConfig<AppSettings>(CONFIG_FILES.app);
    const local = appSettings.peek();
    if (remoteApp && (remoteApp.updatedAt ?? '') >= (local.updatedAt ?? '')) appSettings.value = migrateApp({ ...APP_DEFAULTS, ...remoteApp, onboarded: local.onboarded || remoteApp.onboarded });
    else if ((remoteApp?.updatedAt ?? '') < (local.updatedAt ?? '')) void p.setConfig(CONFIG_FILES.app, local).catch(() => undefined);
  } catch {
    /* offline or not linked yet */
  }
}

/**
 * The settings at the start of the app: this device's copy is up at once (localStorage); signed in to Drive, the
 * Config folder's copy is read as well and the newer wins (`pullSettings`) — the sound set up on one device is the
 * sound on the next, and a device whose browser let its storage go gets its settings back.
 */
export function restoreSettingsAtStart(): void {
  if (provider.peek().kind === 'drive') void pullSettings();
}
