/**
 * Debug (/admin/debug, 16 Dec) — the super admin's page for the session logs (lib/debugLog.ts): this visit's log
 * (its name, how many lines, Save the log now — written to the store's Debug folder, Drive when linked), and every log
 * in that folder newest first with its date, size, the file's link (Drive's, to open or share) and a Download. The
 * logs are the singer's own store's — the admin's, on the device they test with — never anyone else's.
 */
import { useEffect, useState } from 'preact/hooks';
import { Page } from '../components/Shell.tsx';
import { Empty, Spinner } from '../components/ui.tsx';
import { debugLog } from '../lib/debugLog.ts';
import { href } from '../lib/nav.ts';
import type { DebugLogEntry } from '../lib/storage/types.ts';
import { errorText, toast } from '../lib/toast.ts';
import { isDrive, isSuperAdmin } from '../state/session.ts';

const when = (iso: string): string => (iso ? new Date(iso).toLocaleString() : '—');
const size = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function AdminDebug() {
  const [logs, setLogs] = useState<DebugLogEntry[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const load = async () => {
    try {
      setLogs(await debugLog.list());
    } catch (e) {
      toast(errorText(e), 'error', 8000);
      setLogs([]);
    }
  };
  useEffect(() => {
    if (isSuperAdmin.value) void load();
  }, [isSuperAdmin.value]);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);

  const saveNow = async () => {
    setBusy('save');
    try {
      const r = await debugLog.save('saved from the Debug page');
      if (r) {
        toast(`Saved: ${r.name}${r.link ? ' — the link is in the list' : ''}`, 'ok', 6000);
        await load();
      } else toast('The log could not be written (see the log itself for the reason, next time it is)', 'error', 8000);
    } finally {
      setBusy(null);
    }
  };
  const download = async (e: DebugLogEntry) => {
    setBusy(e.id);
    try {
      const t = e.id === debugLog.state.fileId ? debugLog.text() : await debugLog.read(e.id);
      if (t === null) {
        toast('The file could not be read', 'error', 6000);
        return;
      }
      const url = URL.createObjectURL(new Blob([t], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${e.name}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } finally {
      setBusy(null);
    }
  };
  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast('Link copied', 'ok', 2500);
    } catch {
      toast(link, 'info', 8000);
    }
  };
  const remove = async (e: DebugLogEntry) => {
    if (!confirm(`Delete ${e.name}?`)) return;
    setBusy(e.id);
    try {
      await debugLog.remove(e.id);
      await load();
    } catch (err) {
      toast(errorText(err), 'error', 8000);
    } finally {
      setBusy(null);
    }
  };

  if (!isSuperAdmin.value)
    return (
      <Page title="Debug">
        <Empty title="Super admins only" body="The session logs are for the owner's own testing.">
          <a class="btn" href={href('/home')}>
            Home
          </a>
        </Empty>
      </Page>
    );

  const s = debugLog.state;
  void tick;
  return (
    <Page title="Debug">
      <div class="stack" data-admin-debug>
        <section class="card stack pad-sm">
          <div class="row between wrap">
            <div>
              <h3 style="margin:0">This visit's log</h3>
              <div class="small muted">
                <code>{s.name}</code> · {s.lines} lines{s.fileId ? ' · written' : ' · not written yet'}{s.dirty ? ' · changed since' : ''} — every take writes it; so does leaving a stage, and every minute while a microphone is open. Kept in {isDrive.value ? "your Drive's SingersVoice/Debug folder" : "this device's own store (link your Drive in Settings for a file you can share)"}.
              </div>
            </div>
            <button class="btn primary" data-debug-save disabled={busy !== null} onClick={() => void saveNow()}>
              {busy === 'save' ? <Spinner /> : 'Save the log now'}
            </button>
          </div>
        </section>
        <section class="card stack pad-sm">
          <div class="row between wrap">
            <h3 style="margin:0">Logs</h3>
            <button class="btn" onClick={() => void load()} disabled={busy !== null}>
              Refresh
            </button>
          </div>
          {logs === null ? (
            <Spinner />
          ) : logs.length === 0 ? (
            <div class="small muted">No logs yet.</div>
          ) : (
            <div class="stack" style="gap:6px">
              {logs.map((e) => (
                <div class="row between wrap" key={e.id} data-debug-log={e.name} style="gap:8px;align-items:center">
                  <div style="min-width:0">
                    <div style="overflow-wrap:anywhere">
                      <code>{e.name}</code>
                    </div>
                    <div class="small muted">
                      {when(e.createdAt)} · {size(e.bytes)}
                      {e.link && (
                        <>
                          {' · '}
                          <a href={e.link} target="_blank" rel="noopener" style="overflow-wrap:anywhere">
                            {e.link}
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                  <div class="row" style="gap:6px;flex-wrap:wrap">
                    {e.link && (
                      <button class="btn sm" onClick={() => void copy(e.link!)}>
                        Copy link
                      </button>
                    )}
                    <button class="btn sm" data-debug-download disabled={busy !== null} onClick={() => void download(e)}>
                      Download
                    </button>
                    <button class="btn sm" disabled={busy !== null} onClick={() => void remove(e)}>
                      Delete
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
