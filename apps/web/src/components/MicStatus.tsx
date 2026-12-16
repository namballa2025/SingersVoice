/**
 * What the microphone is really giving us, where the singer can see it: the device, its sample
 * rate (a Bluetooth headset's mic is phone-call quality, 8–16 kHz — the usual "my voice sounds
 * terrible"), the automatic level, and two things to change on the spot: the microphone, and
 * speakers vs headphones (echo cancellation only when the track plays out of speakers).
 */
import { useEffect, useState } from 'preact/hooks';
import { NOISY_MIC_DB, type AudioEngine } from '../audio/engine.ts';
import { monitorOn, speakersHeard } from '../lib/listening.ts';
import { deviceMicInstead, listMics, type MicChoice } from '../lib/mics.ts';
import { toast } from '../lib/toast.ts';
import { appSettings, audioSettings, updateApp, updateAudio } from '../state/settings.ts';

/**
 * The phone-call microphone notice (10 Dec), on the stage where the singer can act on it: a Bluetooth headset in
 * hands-free mode gives a 7 kHz microphone 300–500 ms behind — thin, harsh, late in every recording (the owner's
 * 9 Dec recording). Heard by the engine (its bandwidth) or told by the browser (its sample rate). One plain button:
 * the device's own microphone instead, when the browser lists one (the earphones stay on for listening); else the
 * Sound sheet, where every microphone is listed. Nothing while the microphone is a real one.
 */
export function PhoneMicNotice(props: { engine: AudioEngine | null; onPicked: () => void; /** Opens the Sound sheet (every microphone listed); omitted where the list is right beside the notice. */ onOpenSound?: () => void }) {
  const info = props.engine?.inputInfo.value ?? null;
  const band = props.engine?.inputBand.value ?? 'unknown';
  const [other, setOther] = useState<MicChoice | null | undefined>(undefined);
  const phone = Boolean(info && (info.narrowband || band === 'phone'));
  useEffect(() => {
    if (!phone || !info) return;
    let on = true;
    void listMics().then((mics) => on && setOther(deviceMicInstead(mics, info.label)));
    return () => {
      on = false;
    };
  }, [phone, info?.label]);
  if (!phone || !info) return null;
  return (
    <span class="chip warn" data-phone-mic={info.label} data-phone-mic-other={other?.label ?? ''}>
      Phone-call microphone ({info.label || 'a Bluetooth headset'}): thin sound, about half a second behind.{' '}
      {other ? (
        <button
          class="btn sm accent"
          data-phone-mic-switch
          onClick={() => {
            updateApp({ audioInputId: other.deviceId });
            toast(`Microphone: ${other.label || 'this device'} — the earphones stay on for listening`, 'ok', 5000);
            props.onPicked();
          }}
        >
          Use this device's microphone
        </button>
      ) : props.onOpenSound ? (
        <button class="btn sm accent" data-phone-mic-pick onClick={props.onOpenSound}>
          Pick another microphone
        </button>
      ) : (
        <span class="small">— pick another microphone below.</span>
      )}
    </span>
  );
}

/**
 * A noisy microphone (15 Dec): the chain keeps its hiss and whine out of the take as far as it goes (the gate, the
 * suppressor), but a cleaner microphone is the real cure — the chip says how loud the noise is and what to try.
 */
export function NoisyMicNotice(props: { engine: AudioEngine | null }) {
  const noise = props.engine?.inputNoiseDb.value ?? null;
  const info = props.engine?.inputInfo.value ?? null;
  if (noise === null || noise < NOISY_MIC_DB || !info) return null;
  // (16 Dec) With the speakers in the microphone the noise is the room, not the microphone: say that instead.
  if (speakersHeard.value)
    return (
      <span class="chip warn" data-noisy-mic={noise} data-noisy-room>
        Your speakers are in the microphone ({noise} dB of room sound): turn them down a little, or keep the microphone away from them (the Sound sheet has an echo-cancellation switch; it thins the voice while the music plays).
      </span>
    );
  return (
    <span class="chip warn" data-noisy-mic={noise}>
      Noisy microphone ({info.label || 'this one'}: hiss at {noise} dB). The take is cleaned up as far as it goes; for a cleaner sound turn off any microphone boost in your system's sound settings, keep the microphone away from the computer, or try another one.
    </span>
  );
}

/**
 * The microphone gone silent (16 Dec late): sound had been coming in and then nothing for three seconds — most often the
 * microphone muted at the device (a HyperX QuadCast mutes when its top is tapped: its light goes off), or unplugged.
 */
export function SilentMicNotice(props: { engine: AudioEngine | null }) {
  const silent = props.engine?.inputSilent.value ?? false;
  const info = props.engine?.inputInfo.value ?? null;
  if (!silent || !info) return null;
  return (
    <span class="chip warn" data-silent-mic>
      The microphone has gone silent ({info.label || 'this one'}) — muted at the device? A HyperX QuadCast mutes when its top is tapped (its light goes off); a headset has a mute switch on its cable.
    </span>
  );
}

/**
 * A quiet microphone (16 Dec 13:33 — `engine.inputQuiet`): the trim at its top for eight seconds of singing — the voice is
 * lifted by all the app has, and the microphone's own hiss with it. What helps is at the microphone: closer, or its gain up.
 */
export function QuietMicNotice(props: { engine: AudioEngine | null }) {
  const quiet = props.engine?.inputQuiet.value ?? false;
  const info = props.engine?.inputInfo.value ?? null;
  const trim = props.engine?.inputTrimDb.value ?? 0;
  if (!quiet || !info) return null;
  return (
    <span class="chip warn" data-quiet-mic>
      Your microphone is quiet: the app is lifting it +{trim} dB, as far as it goes, and the microphone's own hiss comes up with it. Sing closer to it, or turn the microphone's own gain up (a HyperX QuadCast has the knob underneath).
    </span>
  );
}

/** The instrument's level, in plain steps. */
export const INSTRUMENT_LEVELS = [-12, -9, -6, -3, 0, 3, 6, 9, 12];
export const dbLabel = (db: number): string => (db > 0 ? `+${db} dB` : `${db} dB`);

export function MicStatus(props: { engine: AudioEngine | null; onChange?: () => void }) {
  const info = props.engine?.inputInfo.value ?? null;
  const trim = props.engine?.inputTrimDb.value ?? 0;
  const fallback = props.engine?.voiceFallback.value ?? null;
  const inst = props.engine?.instrumentInfo.value ?? null;
  const instError = props.engine?.instrumentError.value ?? null;
  const app = appSettings.value;
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (!info) return;
    void navigator.mediaDevices?.enumerateDevices?.().then((d) => setMics(d.filter((x) => x.kind === 'audioinput')));
  }, [info?.label]);
  if (!info) return null;
  const khz = info.sampleRate ? `${Math.round(info.sampleRate / 1000)} kHz` : '';
  // "Hear myself" through the browser arrives this late: the audio path in and out, plus the pitch stage when it corrects.
  const audio = audioSettings.value;
  const ctx = props.engine?.ctx;
  const tuning = audio.params.pitchOn && (audio.params.autoStr > 0 || audio.params.octave !== 0 || audio.params.pitchSt !== 0 || audio.params.pitchCt !== 0);
  const chainMs = ctx ? ((props.engine?.chain?.latencyFrames ?? 0) / ctx.sampleRate) * 1000 + (props.engine?.earsLatencyMs ?? 0) : 0;
  const monitorMs = ctx ? Math.round(((ctx.baseLatency || 0.01) + ((ctx as AudioContext & { outputLatency?: number }).outputLatency || 0.02) + 0.02) * 1000 + chainMs) + (tuning ? 46 : 0) : 0;
  const usbMic = /usb|quadcast|yeti|wave|snowball|at2020|nt-usb|audio interface|scarlett|focusrite/i.test(info.label || '');
  return (
    <div class={`micstatus ${info.narrowband ? 'warn' : ''}`} data-mic-rate={info.sampleRate ?? ''}>
      <div class="row between">
        <span class="small">
          <b>Mic</b> {info.label || 'Microphone'}
          {khz && ` · ${khz}`}
          {trim !== 0 && ` · auto level ${trim > 0 ? '+' : ''}${trim} dB`}
          {info.narrowband && <span class="chip warn">phone-call quality</span>}
          {fallback && (
            <span class="chip warn" data-voice-fallback="1" title={fallback}>
              voice effects off — your voice goes out plain
            </span>
          )}
        </span>
        {props.engine?.inputInfo.value?.echoCancellation && <span class="chip" data-aec-on>echo cancellation on (the voice thins while the music plays)</span>}
      </div>
      {info.narrowband && (
        <div class="small">
          This microphone is a phone-call line (a Bluetooth headset's mic): the voice comes in thin and muffled. Keep listening on the headset if you like, but sing into another microphone:
        </div>
      )}
      {monitorOn.value && (
        <div class="small" data-mic-monitor-hint>
          Hear myself comes back about {monitorMs} ms late through the browser — you hear yourself twice.{' '}
          {usbMic ? 'This microphone has its own headphone jack: listen there (no delay) and ' : 'For a clean monitor use your mic or interface\'s own headphone output and '}
          <button class="btn ghost sm" onClick={() => updateAudio({ monitor: false })}>
            switch Hear myself off
          </button>
        </div>
      )}
      {(info.narrowband || mics.length > 1) && (
        <select
          class="input"
          value={app.audioInputId}
          aria-label="Microphone"
          onChange={(e) => {
            updateApp({ audioInputId: (e.currentTarget as HTMLSelectElement).value });
            props.onChange?.();
          }}
        >
          <option value="">Default microphone</option>
          {mics.map((m) => (
            <option key={m.deviceId} value={m.deviceId}>
              {m.label || `Microphone ${m.deviceId.slice(0, 6)}`}
            </option>
          ))}
        </select>
      )}
      {/* The instrument: a second input beside the microphone — a guitar, keys, a violin on a USB audio interface — mixed into
          this singer's sound for everyone, the recording and the stream. A plain tick, the input to pick, its level. */}
      <div class="row wrap" style="gap:8px;align-items:center" data-instrument={app.instrumentOn ? (inst ? 'on' : instError ? 'error' : 'unpicked') : 'off'}>
        <label class="small row" style="gap:6px">
          <input
            type="checkbox"
            checked={app.instrumentOn}
            data-instrument-toggle
            onChange={(e) => {
              updateApp({ instrumentOn: (e.currentTarget as HTMLInputElement).checked });
              props.onChange?.();
            }}
          />
          <span title="A second input for an instrument — a guitar, keys, a violin on a USB audio interface — mixed into your sound for everyone on stage, the recording and the stream.">Instrument</span>
        </label>
        {app.instrumentOn && (
          <select
            class="input"
            style="width:auto;max-width:14em"
            value={app.instrumentDeviceId}
            aria-label="Instrument input (USB interface)"
            data-instrument-input
            onChange={(e) => {
              updateApp({ instrumentDeviceId: (e.currentTarget as HTMLSelectElement).value });
              props.onChange?.();
            }}
          >
            <option value="">Pick the USB input…</option>
            {mics.map((m) => (
              <option key={m.deviceId} value={m.deviceId}>
                {m.label || `Input ${m.deviceId.slice(0, 6)}`}
              </option>
            ))}
          </select>
        )}
        {app.instrumentOn && inst && (
          <select
            class="input"
            style="width:auto"
            value={String(app.instrumentDb)}
            aria-label="Instrument level"
            data-instrument-level
            onChange={(e) => {
              const db = Number((e.currentTarget as HTMLSelectElement).value);
              updateApp({ instrumentDb: db });
              props.engine?.setInstrumentGain(db);
            }}
          >
            {INSTRUMENT_LEVELS.map((db) => (
              <option key={db} value={String(db)}>
                {dbLabel(db)}
              </option>
            ))}
          </select>
        )}
        {app.instrumentOn &&
          (inst ? (
            <span class="small" data-instrument-label>
              <b>Instrument</b> {inst.label || 'USB input'}
              {inst.sampleRate ? ` · ${Math.round(inst.sampleRate / 1000)} kHz` : ''}
            </span>
          ) : instError ? (
            <span class="chip warn" data-instrument-error>
              {instError}
            </span>
          ) : (
            <span class="small muted">pick the input your instrument is plugged into</span>
          ))}
      </div>
    </div>
  );
}

/** The microphone's level, as a dot that breathes with the voice — its own component, so the meter moves nothing but the dot. */
export function LevelDot(props: { engine: AudioEngine | null }) {
  const level = props.engine?.recorder?.level.value ?? 0;
  return <span class="dot" style={{ background: level > 0.9 ? 'var(--danger)' : 'var(--ok)', opacity: 0.4 + level * 0.6 }} />;
}
