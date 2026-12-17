import { effect } from '@preact/signals';
import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { App } from './app.tsx';
import * as remix from './audio/remix.ts';
import { debugLog } from './lib/debugLog.ts';
import { savesPending } from './lib/saveQueue.ts';
import { toast } from './lib/toast.ts';
import { applyUpdate, checkServerBuild, hardRoadTaken, serverBuild, sinceLastCheckMs, updateAvailable } from './lib/update.ts';
import { activeMeetId } from './portals/meets/activeRoom.ts';
import { levelsReset } from './state/settings.ts';
import './styles/tokens.css';
import './styles/base.css';
import './styles/screens.css';

// The app has moved (a build at the old address knows the new one): the same page there, query and all. `?stay` keeps you here.
const canonical = (import.meta.env.VITE_CANONICAL_ORIGIN ?? '').replace(/\/$/, '');
if (canonical && /^https:\/\/[a-z0-9.-]+$/i.test(canonical) && canonical !== location.origin && !new URLSearchParams(location.search).has('stay')) {
  const rest = location.pathname.startsWith(import.meta.env.BASE_URL) ? location.pathname.slice(import.meta.env.BASE_URL.length) : location.pathname.replace(/^\//, '');
  location.replace(`${canonical}/${rest}${location.search}${location.hash}`);
}

const root = document.getElementById('app')!;
root.innerHTML = '';
debugLog.install(); // the session log (lib/debugLog.ts, 16 Dec): errors, toasts, settings and the listening state from here on
render(<App />, root);
// 16 Dec (late): every sound level back to its default once (state/settings.ts levelsV6) — said plainly, once.
if (levelsReset.value) setTimeout(() => toast('Your sound levels were put back to the defaults — the voice in your ears, the track, the recording balance and the voice effects\' in/out gains had been pushed to their limits while the voice was being muted; that muting is fixed (echo cancellation is off unless you switch it on).', 'info', 15000), 1500);

// Service worker: offline shell + updates (lib/update.ts, 16 Dec). The worker is registered for a prompt, so the page
// never reloads itself in the middle of a take; a new version is checked for every minute and whenever the page comes
// back into view, and applied by itself the moment it is safe — never under a meet, a take, a show, or a take still
// saving itself (it lives in memory until it is uploaded); meanwhile a toast offers it. The server's own build is
// read too (version.json): when it is ahead and the worker does not come forward, the hard road (every worker and
// cache dropped, the page fetched afresh).
const busy = () => activeMeetId.value !== null || savesPending.value > 0 || /\/studio\/sing\//.test(location.pathname) || /\/publishing\/show\//.test(location.pathname);
// A new version is applied by itself only in a quiet moment — nothing touched for a minute (16 Dec 22:46: the owner,
// mid-click on a page, saw the app reload under them and read it as something broken); otherwise the toast offers it.
let lastInputAt = 0;
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('pointerdown', () => (lastInputAt = Date.now()), true);
  document.addEventListener('keydown', () => (lastInputAt = Date.now()), true);
}
const QUIET_MS = 60_000;
const quiet = () => Date.now() - lastInputAt > QUIET_MS;
let updatePending = false;
let toastShown = false;
let registration: ServiceWorkerRegistration | null = null;
const offer = (what: string, apply: () => void) => {
  if (toastShown) return;
  toastShown = true;
  toast(`${what}. Nothing is wrong and nothing is lost — it reloads by itself in a quiet moment, or tap Update now.`, 'ok', 0, { label: 'Update now', onClick: apply });
};
const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_url, r) {
    registration = r ?? null;
    if (r) setInterval(() => void r.update().catch(() => undefined), 60_000);
  },
  onNeedRefresh() {
    updatePending = true;
    if (!busy() && quiet()) {
      void updateSW(true);
      return;
    }
    offer('SingersVoice has a new version ready', () => void updateSW(true));
  },
  onOfflineReady() {
    toast('Ready to work offline', 'ok');
  },
});
effect(() => {
  if (updatePending && activeMeetId.value === null && !busy() && quiet()) void updateSW(true);
});
setInterval(() => {
  if (updatePending && !busy() && quiet()) void updateSW(true);
}, 10_000);
// The server's build against this page's: asked every five minutes and when the page comes back into view; when the
// server is ahead, the worker gets a nudge and a short while to come forward — else the hard road.
let hardAt = 0;
const checkBuild = async () => {
  if (await checkServerBuild()) {
    if (!updateAvailable.value) return;
    void registration?.update().catch(() => undefined);
    if (!hardAt) hardAt = Date.now() + 20_000;
  }
};
setInterval(() => void checkBuild(), 5 * 60_000);
setTimeout(() => void checkBuild(), 4000);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && sinceLastCheckMs() > 60_000 && void checkBuild());
effect(() => {
  if (updateAvailable.value && (busy() || !quiet()) && !hardRoadTaken()) offer(`SingersVoice has a new version ready (${(serverBuild.peek() ?? '').slice(0, 7)})`, () => void applyUpdate());
});
setInterval(() => {
  // The worker had its chance (`hardAt`): the page free, the server still ahead → the hard road (once per build: a site
  // whose edge cache lags the deploy would otherwise be reloaded every half minute).
  if (hardAt && Date.now() > hardAt && updateAvailable.value && !updatePending && !busy() && quiet() && !hardRoadTaken()) void applyUpdate();
}, 5000);

(window as unknown as { __svRemix?: unknown }).__svRemix = remix; // support / the audio lab: the take re-made offline (audio/remix.ts)

// Surface silent failures to the user instead of a frozen screen.
window.addEventListener('unhandledrejection', (e) => {
  const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
  if (msg && !/AbortError|The play\(\) request/.test(msg)) toast(msg, 'error', 6000);
});
