/**
 * PUBLISH MODE's two controls — Track volume and Vocal volume, up and down in 1.5 dB steps (the track −24…+12, the
 * vocal −24…+18; audio/gain.ts): the balance
 * this device mixes at — what a singer's device records and relays to the audience, what the publisher's show view
 * broadcasts. They start at 0 / 0 (audio/gain.ts: the mix itself has the voice in front of the music); Default
 * brings them back there. Kept on the device (app settings) and in the Config folder until changed. The singer's
 * own ears are PERFORMER MODE and separate (`EarsLevel` below, and the backing level they listen to): these two
 * shape what everyone else gets. The guard and the limiter behind them keep the whole under the ceiling whatever
 * they are set to.
 */
import { EARS_TRACK_GAIN_MAX, EARS_TRACK_GAIN_MIN } from '@singersvoice/protocol';
import { balanceMax, MIX_BALANCE_MIN, MIX_STEP_DB, MIX_TRACK_DEFAULT_DB, MIX_VOCAL_DEFAULT_DB } from '../audio/gain.ts';
import type { AudioEngine } from '../audio/engine.ts';
import { monitorOn, onSpeakers, outputGuess, setEchoCancel, setOutput, speakersHeard } from '../lib/listening.ts';
import { appSettings, audioSettings, EARS_DB_MAX, EARS_DB_MIN, updateApp, updateAudio } from '../state/settings.ts';
import { IcHeadphones, IcSpeaker } from './icons.tsx';

/** +1.6 dB, −3 dB, 0 dB: one decimal where there is one. */
const fmt = (db: number): string => `${db > 0 ? '+' : ''}${Number.isInteger(db) ? db : db.toFixed(1)} dB`;
/** The same, with what it means to the ear: a fifth louder, a third quieter. */
export const dbNote = (db: number): string => {
  const pct = Math.round((Math.pow(10, db / 20) - 1) * 100);
  return pct === 0 ? 'as mixed' : `${pct > 0 ? '+' : ''}${pct} %`;
};
const clamp = (key: 'trackDb' | 'vocalDb', db: number): number => Math.round(Math.max(MIX_BALANCE_MIN, Math.min(balanceMax(key), db)) * 10) / 10;
/** What a vocal past +12 means to the ear (16 Dec 22:46): the music pressed down under it. */
const vocalNote = (db: number): string => (db > 12 ? ' — past +12 the voice cannot get louder than the ceiling: the music is pressed down under it on every phrase' : '');

/**
 * `what` names what the balance shapes, in the labels — "in the recording" on a Studio review and in Settings, "for the
 * audience" in a meet, "in the broadcast" on the show view (16 Dec: on the stage a plain "Track volume" was taken for the
 * track in the singer's ears, pushed up +10.5 and +21 dB to hear the music, and buried the voice in every recording;
 * the stage's Sound sheet carries the ears' own level now — `EarsTrack` — and this balance is set where it is heard).
 */
export function MixBalance(props: { compact?: boolean; what?: string }) {
  const app = appSettings.value;
  const what = props.what ?? 'in the recording';
  const step = (key: 'trackDb' | 'vocalDb', delta: number) => updateApp({ [key]: clamp(key, app[key] + delta) });
  const atDefault = app.trackDb === MIX_TRACK_DEFAULT_DB && app.vocalDb === MIX_VOCAL_DEFAULT_DB;
  const control = (key: 'trackDb' | 'vocalDb', label: string) => (
    <div class="mixctl" data-mix={key} data-db={app[key]}>
      <span class="small">{label}</span>
      <button class="btn icon sm" aria-label={`${label} down`} title={`${label} down ${MIX_STEP_DB} dB`} disabled={app[key] <= MIX_BALANCE_MIN} onClick={() => step(key, -MIX_STEP_DB)}>
        −
      </button>
      <span class={`mono small${key === 'vocalDb' && app[key] > 12 ? ' warn' : ''}`} style="min-width:6.5ch;text-align:center" title={dbNote(app[key]) + (key === 'vocalDb' ? vocalNote(app[key]) : '')}>
        {fmt(app[key])}
      </span>
      <button class="btn icon sm" aria-label={`${label} up`} title={`${label} up ${MIX_STEP_DB} dB (to ${fmt(balanceMax(key))})${key === 'vocalDb' ? vocalNote(app[key] + MIX_STEP_DB) : ''}`} disabled={app[key] >= balanceMax(key)} onClick={() => step(key, MIX_STEP_DB)}>
        +
      </button>
    </div>
  );
  return (
    <div class={`mixbalance ${props.compact ? 'compact' : ''}`} role="group" aria-label={`Mix balance ${what}`}>
      {control('trackDb', `Track ${what}`)}
      {control('vocalDb', `Vocal ${what}`)}
      {!atDefault && (
        <button class="btn ghost sm" title={`Back to the defaults: track ${fmt(MIX_TRACK_DEFAULT_DB)}, vocal ${fmt(MIX_VOCAL_DEFAULT_DB)}`} onClick={() => updateApp({ trackDb: MIX_TRACK_DEFAULT_DB, vocalDb: MIX_VOCAL_DEFAULT_DB })} data-mix-default>
          Default
        </button>
      )}
    </div>
  );
}

/** The ears' track level in dB (`backingGain` is a plain gain): one decimal, on the 1.5 dB grid once stepped. */
const earsTrackDb = (gain: number): number => Math.round(20 * Math.log10(Math.max(EARS_TRACK_GAIN_MIN, gain)) * 10) / 10;
const EARS_TRACK_MIN_DB = earsTrackDb(EARS_TRACK_GAIN_MIN);
const EARS_TRACK_MAX_DB = earsTrackDb(EARS_TRACK_GAIN_MAX);
/** The default Backing level, 85 % of the performer track level (−1.4 dB), as it has always been. */
export const EARS_TRACK_DEFAULT_GAIN = 0.85;

/**
 * PERFORMER MODE's other control (16 Dec) — the track the singer hears, in 1.5 dB steps from −24 to +6 dB on the performer
 * track level (loudness.ts PERFORMER_MONITOR.trackLufs; 0 dB is that level, the default a touch under it). The same
 * `backingGain` the Backing level slider carried (a plain gain), stepped onto the 1.5 dB grid from wherever it stood. It
 * never touches the recording, the film or the broadcast: those carry the track at the mix's own level, the Track / Vocal
 * balance (`MixBalance`) on top.
 */
export function EarsTrack(props: { compact?: boolean }) {
  const audio = audioSettings.value;
  const speakers = onSpeakers.value;
  const db = earsTrackDb(audio.backingGain);
  const set = (v: number) => {
    const clamped = Math.max(EARS_TRACK_MIN_DB, Math.min(EARS_TRACK_MAX_DB, v));
    updateAudio({ backingGain: Math.min(EARS_TRACK_GAIN_MAX, Math.max(EARS_TRACK_GAIN_MIN, Math.pow(10, clamped / 20))) });
  };
  const stepTo = (delta: number) => set(Math.round(db / MIX_STEP_DB) * MIX_STEP_DB + delta);
  const label = speakers ? 'Track from the speakers' : 'Track in your ears';
  return (
    <div class={`mixbalance ${props.compact ? 'compact' : ''}`} role="group" aria-label={label}>
      <div class="mixctl" data-mix="backingGain" data-db={db}>
        <span class="small">{label}</span>
        <button class="btn icon sm" aria-label={`${label} down`} title={`Down ${MIX_STEP_DB} dB`} disabled={db <= EARS_TRACK_MIN_DB} onClick={() => stepTo(-MIX_STEP_DB)}>
          −
        </button>
        <span class="mono small" style="min-width:6.5ch;text-align:center" title={db === 0 ? 'the performer track level' : dbNote(db)}>
          {fmt(db)}
        </span>
        <button class="btn icon sm" aria-label={`${label} up`} title={`Up ${MIX_STEP_DB} dB`} disabled={db >= EARS_TRACK_MAX_DB} onClick={() => stepTo(MIX_STEP_DB)}>
          +
        </button>
      </div>
      {Math.abs(audio.backingGain - EARS_TRACK_DEFAULT_GAIN) > 0.001 && (
        <button class="btn ghost sm" title="Back to the usual level" onClick={() => updateAudio({ backingGain: EARS_TRACK_DEFAULT_GAIN })} data-ears-track-default>
          Default
        </button>
      )}
    </div>
  );
}

/**
 * Speakers or headphones (16 Dec, lib/listening.ts): the singer's word, over the browser's guess. On speakers Hear
 * myself is off (the loop) and the browser's echo cancellation is a plain switch, off by default (it thins the voice
 * while the music plays); on headphones the cleanest voice, Hear myself the singer's. Two plain buttons; the one in
 * force is lit, and the line under them says what follows.
 */
export function ListeningChoice(props: { compact?: boolean }) {
  const output = appSettings.value.output;
  const speakers = onSpeakers.value;
  const heard = speakersHeard.value;
  const guessed = output === 'auto' && !heard;
  return (
    <div class="stack" style="gap:6px" data-listening={speakers ? 'speakers' : 'headphones'} data-listening-choice={output} data-listening-heard={heard ? heard.how : undefined}>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
        <span class="small">Listening on</span>
        <button class={`btn sm ${speakers ? 'primary' : 'ghost'}`} aria-pressed={speakers} onClick={() => setOutput('speakers')} data-listen-speakers>
          <IcSpeaker size={16} /> Speakers
        </button>
        <button class={`btn sm ${!speakers ? 'primary' : 'ghost'}`} aria-pressed={!speakers} onClick={() => setOutput('headphones')} data-listen-headphones>
          <IcHeadphones size={16} /> Headphones
        </button>
        {guessed && <span class="small muted">({outputGuess.value === null ? 'headphones until the browser says otherwise' : "the browser's guess"})</span>}
        {heard && <span class="small muted">(the microphone hears your speakers: {heard.how === 'clicks' ? `the count-in came back, ${heard.lagMs} ms` : heard.how === 'loop' ? `the music is in it, ${heard.lagMs} ms` : 'a feedback loop was stopped'})</span>}
      </div>
      {!props.compact && (
        <span class="small muted">
          {speakers
            ? 'Speakers: Hear myself is off (your voice out of the speakers would come back into the microphone) — you hear yourself in the room. The music reaches the microphone a little; your voice stays whole.'
            : 'Headphones: the cleanest voice; Hear myself is yours to switch on. If the microphone hears your speakers anyway, the stage switches to speakers by itself.'}
        </span>
      )}
      {speakers && (
        <label class="row small" style="gap:8px;align-items:center" data-echo-cancel={appSettings.value.echoCancel ? 'on' : 'off'}>
          <input type="checkbox" checked={appSettings.value.echoCancel} onChange={(e) => setEchoCancel((e.currentTarget as HTMLInputElement).checked)} />
          <span>
            Echo cancellation <span class="muted">— keeps the music out of the recording, but the browser's canceller also takes your voice for an echo while the music plays and thins or mutes it. Off unless the music in your recording bothers you more than that.</span>
          </span>
        </label>
      )}
    </div>
  );
}

/** The stage's own word on it: a chip that says speakers or headphones, and switches on a tap. */
export function ListeningChip() {
  const speakers = onSpeakers.value;
  const heard = speakersHeard.value;
  return (
    <button class={`chip ${heard ? 'warn' : ''}`} type="button" data-listening-chip={speakers ? 'speakers' : 'headphones'} data-listening-heard={heard ? heard.how : undefined} title={heard ? `The microphone hears your speakers (${heard.how === 'roar' ? 'a feedback loop was stopped' : `${heard.lagMs} ms`}): Hear myself is off. Tap only if you are really on headphones.` : speakers ? "On speakers: Hear myself is off (it would feed back). Tap if you're on headphones." : "On headphones: Hear myself is yours. Tap if you're on speakers."} onClick={() => setOutput(speakers ? 'headphones' : 'speakers')}>
      {speakers ? <IcSpeaker size={14} /> : <IcHeadphones size={14} />} {speakers ? (heard ? 'speakers · heard' : 'speakers') : 'headphones'}
    </button>
  );
}

/** The ears' own range (dB) and its default: the performer level (loudness.ts PERFORMER_MONITOR, about half as loud as the published voice). */
export { EARS_DB_MAX, EARS_DB_MIN };
export const EARS_DEFAULT_DB = 0;

/**
 * PERFORMER MODE's control — Your voice in your ears: how loud a singer hears themselves (Hear myself) relative to the
 * performer level, in 1.5 dB steps over ±24 dB; 0 is the mode's own level, about half as loud as the published voice. Kept
 * in the audio settings (the device, the Config folder). It never touches the recording, the film or the broadcast.
 */
export function EarsLevel(props: { compact?: boolean }) {
  const audio = audioSettings.value;
  const db = audio.monitorDb;
  const set = (v: number) => updateAudio({ monitorDb: Math.round(Math.max(EARS_DB_MIN, Math.min(EARS_DB_MAX, v)) * 10) / 10 });
  return (
    <div class={`mixbalance ${props.compact ? 'compact' : ''}`} role="group" aria-label="Your voice in your ears">
      <div class="mixctl" data-mix="monitorDb" data-db={db}>
        <span class="small">Your voice in your ears</span>
        <button class="btn icon sm" aria-label="Your voice in your ears down" title={`Down ${MIX_STEP_DB} dB`} disabled={db <= EARS_DB_MIN} onClick={() => set(db - MIX_STEP_DB)}>
          −
        </button>
        <span class="mono small" style="min-width:6.5ch;text-align:center" title={db === 0 ? 'about half as loud as in the recording' : dbNote(db)}>
          {fmt(db)}
        </span>
        <button class="btn icon sm" aria-label="Your voice in your ears up" title={`Up ${MIX_STEP_DB} dB`} disabled={db >= EARS_DB_MAX} onClick={() => set(db + MIX_STEP_DB)}>
          +
        </button>
      </div>
      {db !== EARS_DEFAULT_DB && (
        <button class="btn ghost sm" title="Back to the performer level: about half as loud as in the recording" onClick={() => set(EARS_DEFAULT_DB)} data-ears-default>
          Default
        </button>
      )}
    </div>
  );
}

/**
 * PERFORMER MODE's delay, said plainly for the singer who hears their own voice a moment late: how long the voice takes
 * from the microphone to their ears (the app's part — the chain's few milliseconds — and the device's: its microphone
 * in and speakers out, measured by the sync check or a take where it has been, else the browser's figures) and the one
 * thing that shortens it. Nothing here is a setting: the app's part is already the least the chain can do.
 */
export function EarsDelayNote(props: { engine: AudioEngine | null }) {
  const e = props.engine;
  if (!e || !monitorOn.value) return null;
  const chain = Math.round(e.chainLatencyMs + e.earsLatencyMs);
  const device = Math.round(e.deviceLatencyMs);
  const total = chain + device;
  const measured = e.measuredDeviceMs !== null;
  const tune = Math.round(e.pitchDelayMs); // a tuning preset holds the voice by a few periods on top (16 Dec: "17 ms is the app" explained)
  const behind = e.inputBacklog.value; // WebKit's capture ring fallen behind (16 Dec): put right at the next take
  return (
    <p class="small muted" data-ears-delay={`${total}:${chain}:${device}:${measured ? 'measured' : 'reported'}`} data-input-behind={behind}>
      You hear yourself about {total} ms after you sing: {chain} ms is the app{tune > 0 ? ` (${tune} ms of it the pitch correction of this preset)` : ''}, {device} ms is this device ({measured ? 'measured' : "the browser's figure"}). Wired headphones are the quickest; Bluetooth adds 100–200 ms of its own.
      {behind >= 40 && ` Right now the microphone is also running ${behind} ms behind (Safari's capture fell behind at a stall) — put right when you start a take.`}
    </p>
  );
}
