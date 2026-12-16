/**
 * Takes a closed page left behind (15 Dec): the recorder writes every take to disk as it is sung
 * (audio/takeStore.ts); a page closed or reloaded mid-song leaves its files. This lists them, saves one
 * as a performance (its vocal and its dry original, aligned as the page would have aligned them) and
 * removes it once saved — or when the singer says to throw it away.
 */
import { recoverable, type TakeMeta } from '../audio/takeJournal.ts';
import { takeStore, takeStoreSupported } from '../audio/takeStore.ts';
import { takeResultOf } from './recoveredTake.ts';
import { buildManifest, saveTake } from './takes.ts';
import type { PerformanceSummary, Progress } from './storage/types.ts';

export { preSongFrames, takeResultOf } from './recoveredTake.ts';

/** The takes that can be offered back: left by pages that are gone (not one being sung in another tab), oldest first. */
export async function listRecoverable(now = Date.now()): Promise<TakeMeta[]> {
  if (!takeStoreSupported()) return [];
  try {
    const { takes, checked } = await takeStore().listUnfinished();
    return takes.filter((m) => (checked || recoverable(m, now)) && m.frames > 0);
  } catch {
    return [];
  }
}

/** Read the take back, save it as a kept performance (voice only), and remove the copy on this device. */
export async function recoverAndSave(meta: TakeMeta, onProgress?: Progress): Promise<PerformanceSummary> {
  onProgress?.({ label: 'Reading the take back', fraction: 0.05 });
  const got = await takeStore().recover(meta.id);
  const take = takeResultOf(got.meta, got.wet, got.dry);
  const manifest = await buildManifest(take, { trackId: meta.track.trackId, title: meta.track.title, artist: meta.track.artist }, { state: 'kept', mode: 'offline', slot: meta.singer.slot, meetId: null, settings: { playback: meta.playback, fx: meta.fx } });
  manifest.notes = 'Recovered after the page closed mid-take.';
  const summary = await saveTake(manifest, take, onProgress);
  await takeStore().discard(meta.id).catch(() => undefined);
  return summary;
}

/** Throw a left-behind take away. */
export async function discardRecoverable(id: string): Promise<void> {
  await takeStore().discard(id);
}

/** After a take was saved: its copy on this device goes (best effort; a copy left behind is offered again, never lost). */
export function forgetStoredTake(id: string | null | undefined): void {
  if (!id || !takeStoreSupported()) return;
  void takeStore()
    .discard(id)
    .catch(() => undefined);
}
