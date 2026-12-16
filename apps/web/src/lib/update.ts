/**
 * The app's updates, said plainly and applied safely (16 Dec).
 *
 * The owner's two recordings of 16 Dec were made on a build two deployments old: the page had been open for hours, the
 * service worker's own update never took, and nothing on the screen said which build was running — Settings showed the
 * build the SERVER had (version.json), not the one in the page. So:
 *
 *   · `runningBuild` is the commit this JavaScript was built from (`VITE_APP_VERSION`, 'dev' in a dev server);
 *     `serverBuild` the commit the site serves now (version.json, fetched past every cache). They differ → an update
 *     is waiting, and `updateAvailable` says so wherever it is shown (Settings › About, the toast).
 *   · The service worker is registered for a PROMPT, not an auto-update (vite.config.ts `registerType: 'prompt'`): an
 *     auto-updating worker reloads the page the moment it takes over — in the middle of a take, that drops the singer.
 *     A waiting worker is applied the moment the page is not busy (`busy`: a meet, a take or show page, a save on its
 *     way), and otherwise waits behind a toast with "Update now"; it is applied by itself once the page is free.
 *   · `checkServerBuild` runs every few minutes and whenever the page comes back into view; when the server is ahead
 *     and the worker has not come forward with the new build within a short while, `applyUpdate` takes the hard road:
 *     every service worker unregistered, every cache dropped, the page fetched afresh past the caches. Offline support
 *     is back on the next load (the new page registers its worker).
 */
import { computed, signal } from '@preact/signals';
import { asset } from './nav.ts';
import { appBuild } from './platform.ts';

/** The commit this JavaScript was built from (12 characters at most), or 'dev'. */
export const runningBuild: string = appBuild === 'dev' ? 'dev' : appBuild.slice(0, 12);
/** The commit the site serves now (version.json), null until asked. */
export const serverBuild = signal<string | null>(null);
/** The server is ahead of this page. */
export const updateAvailable = computed(() => runningBuild !== 'dev' && serverBuild.value !== null && serverBuild.value !== '' && !sameBuild(serverBuild.value, runningBuild));
/** When the server's build was last read (ms since the epoch; 0 never). */
let lastCheck = 0;

export function sameBuild(a: string, b: string): boolean {
  const n = Math.min(a.length, b.length, 12);
  return n >= 7 && a.slice(0, n) === b.slice(0, n);
}

/** Ask the server which build it serves now (past every cache). Null when it cannot be read (offline, a dev server). */
export async function checkServerBuild(): Promise<string | null> {
  if (runningBuild === 'dev') return null;
  lastCheck = Date.now();
  try {
    const r = await fetch(`${asset('version.json')}?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const v = (await r.json()) as { commit?: unknown };
    const commit = typeof v.commit === 'string' ? v.commit : '';
    serverBuild.value = commit;
    return commit;
  } catch {
    return null;
  }
}

/** The last check is this old (ms). */
export const sinceLastCheckMs = (): number => (lastCheck ? Date.now() - lastCheck : Infinity);

const TRIED_KEY = 'sv.update.tried';
/**
 * The hard road was taken for the server's current build within the last `withinMs` and the page is STILL behind it:
 * the site's edge cache has not caught up with the deploy yet (GitHub Pages holds a page up to ten minutes). Nothing
 * to do but wait — never a reload every half minute.
 */
export function hardRoadTaken(withinMs = 15 * 60_000): boolean {
  try {
    const v = sessionStorage.getItem(TRIED_KEY);
    if (!v) return false;
    const i = v.lastIndexOf(':');
    const build = v.slice(0, i);
    const at = Number(v.slice(i + 1));
    return build !== '' && build === (serverBuild.peek() ?? '') && Date.now() - at < withinMs;
  } catch {
    return false;
  }
}

/**
 * The hard road to the new build: every service worker gone, every cache dropped, the page loaded afresh past the
 * caches (a query that no cache has seen). Used when the worker's own update does not come forward.
 */
export async function applyUpdate(): Promise<void> {
  try {
    sessionStorage.setItem(TRIED_KEY, `${serverBuild.peek() ?? ''}:${Date.now()}`);
  } catch {
    /* no session storage */
  }
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
  } catch {
    /* no worker to drop */
  }
  try {
    const keys = typeof caches !== 'undefined' ? await caches.keys() : [];
    await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
  } catch {
    /* no caches to drop */
  }
  const url = new URL(location.href);
  url.searchParams.set('v', String(Date.now()));
  location.replace(url.toString());
}
