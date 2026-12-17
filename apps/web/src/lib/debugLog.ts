/**
 * The session log (16 Dec — the owner: "create a log for every session and download in drive … so we can inspect
 * when I upload here for quicker debugging, where it went wrong; make sure in mobile too; store under debug folder"):
 * one text file per visit, `trial_<build>_<date>_<time>`, in the Debug folder of the singer's store (Drive when linked,
 * the device's own store otherwise — the Admin's Debug page lists either, with links and downloads).
 *
 * What goes in: the build, the device and browser, the settings as the visit starts and every change to them; the
 * listening state (headphones / speakers, the microphone's own word on the speakers, the guess); the engine's figures
 * every two seconds while a microphone is open (the raw peak and the trim, the processed voice, the monitor, the gate's
 * report, the loop watch's, the backlog of WebKit's ring, the count-in's result); every toast, every error and warning;
 * the takes (start, finish, cancel, the latency record, the recorder's stalls and gaps). Lines are kept to
 * MAX_LINES; the file is written at the end of every take, when a stage is left, every FLUSH_S while a microphone is
 * open, and on the Admin's "Save the log now". Nothing here is load-bearing: a failed write is a line in the next one.
 */
import { effect, type ReadonlySignal } from '@preact/signals';
import type { AudioEngine } from '../audio/engine.ts';
import { provider } from '../state/session.ts';
import { appSettings, audioSettings } from '../state/settings.ts';
import { monitorOn, onSpeakers, outputGuess, speakersHeard } from './listening.ts';
import { isAndroid, isIOS, isSafari, isStandalone } from './platform.ts';
import { toasts } from './toast.ts';
import { runningBuild } from './update.ts';

const MAX_LINES = 6000;
const SNAPSHOT_MS = 2000;
const FLUSH_S = 60;

const t0 = Date.now();
const lines: string[] = [];
let dropped = 0;
let fileName: string | null = null;
let fileId: string | undefined;
let saving: Promise<void> | null = null;
let dirty = false;
let installed = false;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** `trial_<build>_<YYYY-MM-DD>_<HH-MM-SS>` — the visit's start, local time. */
export function sessionName(): string {
  if (fileName) return fileName;
  const d = new Date(t0);
  fileName = `trial_${runningBuild}_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  return fileName;
}

const stamp = () => {
  const ms = Date.now() - t0;
  return `[${pad(Math.floor(ms / 60000))}:${pad(Math.floor((ms % 60000) / 1000))}.${pad(ms % 1000, 3)}]`;
};

const fmt = (v: unknown): string => {
  if (v === null || v === undefined) return String(v);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
};

/** A line in the log: `[mm:ss.mmm] kind: text`. */
export function log(kind: string, text: unknown): void {
  lines.push(`${stamp()} ${kind}: ${fmt(text)}`);
  if (lines.length > MAX_LINES) {
    lines.splice(0, lines.length - MAX_LINES);
    dropped++;
  }
  dirty = true;
}

/** The log as text, newest last. */
export function text(): string {
  const head = [
    `SingersVoice session log — ${sessionName()}`,
    `build ${runningBuild} · started ${new Date(t0).toISOString()} · ${navigator.userAgent}`,
    `platform: ${isIOS ? 'iOS' : isAndroid ? 'Android' : 'desktop'}${isSafari ? ' Safari' : ''}${isStandalone ? ' (installed)' : ''} · ${screen.width}×${screen.height} @${devicePixelRatio} · lang ${navigator.language} · cores ${navigator.hardwareConcurrency ?? '?'}`,
    `page: ${location.origin}${location.pathname}`,
    dropped ? `(${dropped} earlier lines dropped: the log keeps the last ${MAX_LINES})` : '',
    '',
  ].filter((l, i) => l !== '' || i === 5);
  return `${head.join('\n')}${lines.join('\n')}\n`;
}

/**
 * Write the log to the store's Debug folder (one file per visit, replaced as it grows). Never throws; a failed write
 * is itself logged for the next one. Returns the file's entry, or null.
 */
export async function save(reason: string): Promise<{ id: string; name: string; link?: string } | null> {
  log('save', reason);
  if (saving) await saving;
  let result: { id: string; name: string; link?: string } | null = null;
  saving = (async () => {
    try {
      const p = provider.value;
      const entry = await p.saveDebugLog(sessionName(), text(), fileId);
      fileId = entry.id;
      dirty = false;
      result = { id: entry.id, name: entry.name, link: entry.link };
    } catch (e) {
      log('save-failed', e instanceof Error ? e.message : String(e));
    }
  })();
  await saving;
  saving = null;
  return result;
}

/** The provider's Debug folder (the Admin's page). */
export async function list() {
  return provider.value.listDebugLogs();
}
export async function read(id: string) {
  return provider.value.getDebugLog(id);
}
export async function remove(id: string) {
  return provider.value.deleteDebugLog(id);
}

/** Where this visit's log stands: its name, whether it has been written, and the file's link once it has. */
export const state = { get name() { return sessionName(); }, get fileId() { return fileId; }, get dirty() { return dirty; }, get lines() { return lines.length; } };

function watchSignal<T>(name: string, s: ReadonlySignal<T>, show: (v: T) => unknown = (v) => v): () => void {
  let last: string | undefined;
  return effect(() => {
    const v = show(s.value);
    const str = fmt(v);
    if (str === last) return;
    last = str;
    log(name, v);
  });
}

/** Installed once from main.tsx: the errors, the toasts' hook lives in toast.ts, the settings and the listening state. */
export function install(): void {
  if (installed) return;
  installed = true;
  (window as unknown as { __svDebugLog?: typeof debugLog }).__svDebugLog = debugLog; // support / e2e hook
  log('start', { build: runningBuild, ua: navigator.userAgent, path: location.pathname });
  window.addEventListener('error', (e) => log('error', `${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
  window.addEventListener('unhandledrejection', (e) => log('unhandled', e.reason instanceof Error ? `${e.reason.message}\n${e.reason.stack ?? ''}` : String(e.reason)));
  const error = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    log('console.error', args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ''}` : fmt(a))).join(' '));
    error(...args);
  };
  const warn = console.warn.bind(console);
  console.warn = (...args: unknown[]) => {
    log('console.warn', args.map((a) => fmt(a)).join(' '));
    warn(...args);
  };
  let lastToast = 0;
  effect(() => {
    for (const t of toasts.value) {
      if (t.id > lastToast) {
        lastToast = t.id;
        log('toast', `${t.kind}: ${t.text}`);
      }
    }
  });
  watchSignal('settings.app', appSettings, (v) => {
    const { onboarded: _o, ...rest } = v as unknown as Record<string, unknown>;
    return rest;
  });
  watchSignal('settings.audio', audioSettings);
  watchSignal('listening', onSpeakers, (v) => ({ onSpeakers: v, monitorOn: monitorOn.peek(), guess: outputGuess.peek(), choice: appSettings.peek().output }));
  watchSignal('speakersHeard', speakersHeard);
  watchSignal('outputGuess', outputGuess);
  document.addEventListener('visibilitychange', () => log('visibility', document.visibilityState));
  window.addEventListener('pagehide', () => log('pagehide', 'the page is going'));
}

let watchTimer: ReturnType<typeof setInterval> | undefined;
let flushTimer: ReturnType<typeof setInterval> | undefined;
let unwatch: Array<() => void> = [];

/**
 * The engine watched while a stage is on: its signals as they change, and a snapshot of its figures every
 * SNAPSHOT_MS while the microphone is open; the file written every FLUSH_S meanwhile. `extra` adds the stage's own
 * figures to each snapshot (the show's mix levels, the song's position).
 */
/** The stage's own figures for each snapshot, set by whoever holds the stage (a meet's room: the mix, the picture's timing) — or given to `watch`. */
let extraFn: (() => Record<string, unknown>) | null = null;
export function setExtra(fn: (() => Record<string, unknown>) | null): void {
  extraFn = fn;
}

export function watch(engine: AudioEngine, extra?: () => Record<string, unknown>): void {
  unwatchEngine();
  extraFn = extra ?? null;
  unwatch = [
    watchSignal('mic', engine.micOpen),
    watchSignal('micInfo', engine.inputInfo),
    // The device's audio outputs whenever the microphone opens (17:26): which one the browser calls the default is where
    // the ears go (the owner's take of 17:13 reached a USB recorder, not the headphones). Chrome names them once a
    // microphone is allowed; Safari names none.
    effect(() => {
      if (!engine.inputInfo.value) return;
      void navigator.mediaDevices?.enumerateDevices?.().then((ds) => {
        const outs = ds.filter((d) => d.kind === 'audiooutput');
        const ins = ds.filter((d) => d.kind === 'audioinput');
        log('devices', { defaultOutput: outs.find((d) => d.deviceId === 'default')?.label ?? outs[0]?.label ?? null, outputs: outs.map((d) => d.label).filter((l) => l && !/^Default - /.test(l)), inputs: ins.map((d) => d.label).filter((l) => l && !/^Default - /.test(l)) });
      }, () => log('devices', 'not listed'));
    }),
    watchSignal('trim', engine.inputTrimDb),
    watchSignal('band', engine.inputBand),
    watchSignal('noise', engine.inputNoiseDb),
    watchSignal('countIn', engine.countIn, (c) => (c ? { clicks: c.clicksAt.map((a) => Math.round(a * 1000) / 1000), result: c.result } : null)),
    watchSignal('loop', engine.loopReport),
    watchSignal('resync', engine.inputResyncs),
    watchSignal('roar', engine.roars),
    watchSignal('fallback', engine.voiceFallback),
    watchSignal('instrument', engine.instrumentInfo),
  ];
  // The mix's loudest moment between snapshots (16 Dec 13:33): a half-second burst between two readings two seconds apart
  // was invisible — the track and this singer's voice read ten times a second, the loudest kept for the snapshot.
  let peak = { track: -100, me: -100 };
  const peakTimer = setInterval(() => {
    if (!extraFn || !engine.micOpen.peek()) return;
    const m = extraFn().mix as { track?: number; vocals?: { me?: number } } | null | undefined;
    if (!m) return;
    peak = { track: Math.max(peak.track, m.track ?? -100), me: Math.max(peak.me, m.vocals?.me ?? -100) };
  }, 100);
  unwatch.push(() => clearInterval(peakTimer));
  const snap = () => {
    if (!engine.micOpen.peek()) return;
    const g = engine.chain?.gate;
    const mixPeak = { track: Math.round(peak.track), me: Math.round(peak.me) };
    peak = { track: -100, me: -100 };
    log('snap', {
      t: Math.round(engine.ctx.currentTime * 10) / 10,
      state: engine.ctx.state,
      trim: engine.inputTrimDb.peek(),
      monitor: Math.round(engine.monitor.gain.value * 100) / 100,
      ears: engine.monitorOutDb === null ? null : Math.round(engine.monitorOutDb * 10) / 10,
      earsOut: engine.earsOutDb() === null ? null : Math.round(engine.earsOutDb()!),
      ctx: engine.ctx.state,
      backlog: engine.inputBacklogMs,
      gate: g ? { floor: g.floorDb, gain: g.gainDb, voiced: g.voiced, singRef: g.singRef, noise: g.noiseDb, ns: g.nsDb, steady: g.steady, band: Math.round(g.bandRatio * 1000) / 1000, opened: g.openedBy } : null,
      rec: engine.recorder ? { recording: engine.recorder.recording, gaps: engine.recorder.discontinuities.peek().length } : null,
      player: engine.player ? { playing: engine.player.playing, posMs: Math.round(engine.player.positionMs()) } : null,
      ...(extraFn ? extraFn() : {}),
      ...(extraFn ? { mixPeak } : {}),
    });
  };
  watchTimer = setInterval(snap, SNAPSHOT_MS);
  flushTimer = setInterval(() => {
    if (dirty && engine.micOpen.peek()) void save('periodic');
  }, FLUSH_S * 1000);
  log('watch', 'the engine is watched');
}

export function unwatchEngine(): void {
  for (const u of unwatch) u();
  unwatch = [];
  clearInterval(watchTimer);
  clearInterval(flushTimer);
  watchTimer = undefined;
  flushTimer = undefined;
}

export const debugLog = { log, save, list, read, remove, text, state, install, watch, setExtra, unwatchEngine, sessionName };
