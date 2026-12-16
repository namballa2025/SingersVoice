/**
 * The takes a closed page left behind (lib/recovery.ts): listed at the top of the Studio, each with a Save and a
 * Discard — nothing else; a take saved goes to Performances (kept, voice only), a take discarded is gone.
 */
import { formatMs } from '@singersvoice/protocol';
import { useEffect, useState } from 'preact/hooks';
import { takeDurationMs, type TakeMeta } from '../audio/takeJournal.ts';
import { discardRecoverable, listRecoverable, recoverAndSave } from '../lib/recovery.ts';
import { errorText, toast } from '../lib/toast.ts';
import { IcMusic, IcTrash } from './icons.tsx';
import { Progress } from './ui.tsx';

export function UnfinishedTakes(props: { onSaved?: () => void }) {
  const [takes, setTakes] = useState<TakeMeta[]>([]);
  const [busy, setBusy] = useState<{ id: string; label: string; fraction: number } | null>(null);
  useEffect(() => {
    let alive = true;
    void listRecoverable().then((l) => alive && setTakes(l));
    return () => {
      alive = false;
    };
  }, []);
  if (!takes.length) return null;
  const save = async (m: TakeMeta) => {
    setBusy({ id: m.id, label: 'Reading the take back', fraction: 0.02 });
    try {
      await recoverAndSave(m, (p) => setBusy({ id: m.id, ...p }));
      setTakes((l) => l.filter((x) => x.id !== m.id));
      toast(`Saved the unfinished take of "${m.track.title}" — it is in Performances`, 'ok', 6000);
      props.onSaved?.();
    } catch (e) {
      toast(`Could not save the take: ${errorText(e)}`, 'error', 10000);
    } finally {
      setBusy(null);
    }
  };
  const discard = async (m: TakeMeta) => {
    if (!confirm(`Throw away the unfinished take of "${m.track.title}"? It cannot be brought back.`)) return;
    setBusy({ id: m.id, label: 'Removing', fraction: 0.5 });
    try {
      await discardRecoverable(m.id);
      setTakes((l) => l.filter((x) => x.id !== m.id));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <section class="card stack" data-unfinished-takes={takes.length}>
      <div>
        <b>Unfinished {takes.length === 1 ? 'take' : 'takes'}</b>
        <p class="muted small" style="margin:4px 0 0">
          The page closed while {takes.length === 1 ? 'this was' : 'these were'} being sung. The voice was kept as far as it went: save it as a performance, or throw it away.
        </p>
      </div>
      <div class="list">
        {takes.map((m) => (
          <div class="item" key={m.id} data-unfinished-take={m.id}>
            <div class="thumb">
              <IcMusic size={20} />
            </div>
            <div class="meta">
              <div class="t">{m.track.title}</div>
              <div class="s">
                {new Date(m.startedAtEpochMs).toLocaleString()} · {formatMs(takeDurationMs(m))} sung{m.discontinuities.length ? ` · ${m.discontinuities.length} dropout${m.discontinuities.length > 1 ? 's' : ''}` : ''}
              </div>
              {busy?.id === m.id && <Progress fraction={busy.fraction} label={busy.label} />}
            </div>
            <div class="row" style="gap:6px">
              <button class="btn sm primary" disabled={busy !== null} onClick={() => void save(m)} data-recover-save>
                Save
              </button>
              <button class="btn icon sm" aria-label={`Throw away the unfinished take of ${m.track.title}`} title="Throw this take away" disabled={busy !== null} onClick={() => void discard(m)} data-recover-discard>
                <IcTrash size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
