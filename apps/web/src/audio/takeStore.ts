/**
 * The page's end of the take writer (takeStore.worker.ts): opens a take on disk before the first frame, links the
 * recorder worklet to it (a MessageChannel: the audio thread posts straight to the worker), collects the finished
 * take, and lists / recovers / discards the takes a closed page left behind (15 Dec).
 *
 * One writer per page; `begin` while a take is open abandons the earlier one (its files stay for recovery).
 */
import type { TakeMeta } from './takeJournal.ts';
import type { StoreIn, StoreOut } from './takeStore.worker.ts';

export interface StoredTake {
  meta: TakeMeta;
  wet: Float32Array;
  dry: Float32Array;
}

/** The rollback switch (support): `localStorage['sv.audio.losslessCapture'] = '0'` keeps takes in memory as before 15 Dec. */
const LOSSLESS_KEY = 'sv.audio.losslessCapture';

/**
 * Whether a take can be written as it is sung here at all (a worker; the worker says whether to disk or memory) and
 * the switch is on (it is, unless support turned it off on this device).
 */
export function takeStoreSupported(): boolean {
  if (typeof Worker !== 'function' || typeof MessageChannel !== 'function') return false;
  try {
    return localStorage.getItem(LOSSLESS_KEY) !== '0';
  } catch {
    return true;
  }
}

export class TakeStore {
  private worker: Worker | null = null;
  private pending: { done: ((t: StoredTake) => void) | null; fail: ((e: Error) => void) | null } = { done: null, fail: null };
  private waits = new Map<string, Array<{ ok: (m: StoreOut) => void; fail: (e: Error) => void }>>();
  /** Whether the take now open is on disk (false: the writer keeps it in memory — a reload loses it). */
  persistent = false;
  /** The take now open, or null. */
  openId: string | null = null;
  /** Chunks the writer could not write during the take now open (each a hole the record says 'lost' for). */
  writeErrors = 0;
  lastWriteError: string | null = null;

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./takeStore.worker.ts', import.meta.url), { type: 'module', name: 'sv-takes' });
    w.onmessage = (e: MessageEvent<StoreOut>) => this.onMessage(e.data);
    w.onerror = (e) => {
      const err = new Error(e.message || 'the take writer failed');
      this.pending.fail?.(err);
      this.pending = { done: null, fail: null };
      for (const list of this.waits.values()) for (const wait of list) wait.fail(err);
      this.waits.clear();
    };
    this.worker = w;
    return w;
  }

  private send(m: StoreIn, transfer: Transferable[] = []): void {
    this.ensure().postMessage(m, transfer);
  }

  private wait(type: string): Promise<StoreOut> {
    return new Promise((ok, fail) => {
      const list = this.waits.get(type) ?? [];
      list.push({ ok, fail });
      this.waits.set(type, list);
    });
  }

  private onMessage(m: StoreOut): void {
    if (m.type === 'done') {
      this.openId = null;
      this.pending.done?.({ meta: m.meta, wet: m.wet, dry: m.dry });
      this.pending = { done: null, fail: null };
      return;
    }
    if (m.type === 'error') {
      const err = new Error(m.message);
      if (m.op === 'write') {
        // A chunk the writer could not write: the take goes on (the hole is silence in the file, 'lost' in the record).
        this.writeErrors += 1;
        this.lastWriteError = m.message;
        console.warn('[sv] take writer:', m.message);
        return;
      }
      if (m.op === 'stop') {
        this.pending.fail?.(err);
        this.pending = { done: null, fail: null };
        return;
      }
      const list = this.waits.get(m.op === 'begin' ? 'ready' : m.op === 'list' ? 'list' : m.op === 'recover' ? 'recovered' : m.op === 'discard' ? 'discarded' : m.op);
      list?.shift()?.fail(err);
      return;
    }
    const list = this.waits.get(m.type);
    list?.shift()?.ok(m);
  }

  /**
   * Open a take: its folder and files are made (or its memory), the meta written; resolves with the port for the
   * worklet's 'link' message and whether the take is on disk.
   */
  async begin(meta: TakeMeta): Promise<{ port: MessagePort; persistent: boolean }> {
    this.writeErrors = 0;
    this.lastWriteError = null;
    const channel = new MessageChannel();
    const ready = this.wait('ready');
    this.send({ type: 'begin', meta, port: channel.port1 }, [channel.port1]);
    const m = (await ready) as StoreOut & { type: 'ready' };
    this.persistent = m.persistent;
    this.openId = meta.id;
    return { port: channel.port2, persistent: m.persistent };
  }

  /**
   * Wait for the take to finish: the worklet's 'stopped' reaches the writer over the link and the writer answers with
   * the whole take. If nothing comes in `graceMs` (the worklet's stop never reached the writer), the writer is told to
   * finish with what it has.
   */
  finished(graceMs = 4000): Promise<StoredTake> {
    return new Promise<StoredTake>((done, fail) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) this.send({ type: 'stop' });
      }, graceMs);
      this.pending = {
        done: (t) => {
          settled = true;
          clearTimeout(timer);
          done(t);
        },
        fail: (e) => {
          settled = true;
          clearTimeout(timer);
          fail(e);
        },
      };
    });
  }

  /** Add to the open take's record (its first frame's clock time once the worklet reports it, the song's kickstart). */
  annotate(patch: Partial<TakeMeta>): void {
    if (!this.openId) return;
    this.send({ type: 'meta', patch });
  }

  /**
   * The takes left behind by pages that are gone (and finished takes never collected), oldest first. `checked`: the
   * writer consulted the takes' locks (a take being sung in another tab is left out); false where locks are not to be
   * had — then a 'recording' take with a fresh heartbeat may still be live (takeJournal.ts `recoverable`).
   */
  async listUnfinished(): Promise<{ takes: TakeMeta[]; checked: boolean }> {
    if (!takeStoreSupported()) return { takes: [], checked: true };
    const p = this.wait('list');
    this.send({ type: 'list' });
    const m = (await p) as StoreOut & { type: 'list' };
    return { takes: m.takes, checked: m.checked };
  }

  /** Read a take back from disk: its frames, as far as they were written, and what the journal says of them. */
  async recover(id: string): Promise<StoredTake> {
    const p = this.wait('recovered');
    this.send({ type: 'recover', id });
    const m = (await p) as StoreOut & { type: 'recovered' };
    return { meta: m.meta, wet: m.wet, dry: m.dry };
  }

  /** Remove a take's files (after it was saved, or when the singer says so). */
  async discard(id: string): Promise<void> {
    const p = this.wait('discarded');
    this.send({ type: 'discard', id });
    await p;
  }

  /** Start the worker ahead of the take (its first message otherwise waits on the module's load and the file system's probe). */
  warm(): void {
    if (!takeStoreSupported()) return;
    this.send({ type: 'ping' });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.openId = null;
  }
}

let shared: TakeStore | null = null;

/** The page's one writer. */
export function takeStore(): TakeStore {
  if (!shared) shared = new TakeStore();
  return shared;
}
