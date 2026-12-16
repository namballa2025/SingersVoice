/**
 * The take writer — a worker that keeps the take on disk as it is sung (15 Dec).
 *
 * The recorder worklet (public/worklets/recorder.js) sends its chunks here over a MessagePort, never through the
 * page's thread: 4096 frames of the processed vocal and of the dry microphone at a time, with the chunk's sequence
 * number and first frame. The worker appends each to `wet.pcm` / `dry.pcm` (Float32 LE) in the take's folder of the
 * origin-private file system — `takes/<id>/` — through synchronous access handles, writes the journal entry, sends
 * the buffer back to the worklet ('recycle'), and every two seconds rewrites `meta.json` with a heartbeat. Gaps the
 * worklet reports (a seek forward, a skipped render quantum, a writer that fell behind) are written as silence; a cut
 * back truncates both files. A chunk whose first frame is ahead of the file (a message that never arrived) is placed
 * where it belongs, silence before it, and the journal says 'lost'.
 *
 * A page that is closed or reloaded mid-take leaves the files behind: `meta.json` says 'recording' with an old
 * heartbeat, and the Studio page offers the take back (takeStore.ts listUnfinished / recover).
 *
 * Where the browser has no OPFS sync handles (Safari before 17, a private window in some browsers), the writer keeps
 * the take in its own memory instead — the chunks leave the audio thread exactly the same way, the page can still
 * reload-proof nothing, but the take ends the same: finalized here, handed back as two Float32Arrays.
 */
import { CHUNK_FRAMES, JOURNAL_ENTRY_BYTES, decodeJournal, discontinuitiesOf, encodeJournalEntry, type JournalEntry, type TakeMeta } from './takeJournal.ts';

export type StoreIn =
  | { type: 'begin'; meta: TakeMeta; port: MessagePort }
  | { type: 'meta'; patch: Partial<TakeMeta> }
  | { type: 'stop' }
  | { type: 'list' }
  | { type: 'recover'; id: string }
  | { type: 'discard'; id: string }
  | { type: 'ping' };

export type StoreOut =
  | { type: 'ready'; id: string; persistent: boolean }
  | { type: 'done'; id: string; meta: TakeMeta; wet: Float32Array; dry: Float32Array }
  | { type: 'list'; takes: TakeMeta[]; checked: boolean }
  | { type: 'recovered'; id: string; meta: TakeMeta; wet: Float32Array; dry: Float32Array }
  | { type: 'discarded'; id: string }
  | { type: 'error'; op: string; message: string }
  | { type: 'pong'; queueMs: number; persistent: boolean };

/** A worklet → writer message (public/worklets/recorder.js). */
type WorkletMsg =
  | { type: 'chunk'; seq: number; firstFrame: number; frames: number; buffer: ArrayBuffer }
  | { type: 'gap'; frames: number; firstFrame: number; seq: number; reason: 'seek' | 'overrun' }
  | { type: 'mark'; kind: 'xrun' | 'stall'; atFrame: number; frames: number; seq: number }
  | { type: 'truncate'; frames: number; seq: number }
  | { type: 'stopped'; frames: number; contextTime: number; overruns: number; overrunFrames: number; xruns: number; xrunFrames: number; stalls: number; stallMs: number };

interface SyncHandle {
  write(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number;
  read(buffer: ArrayBufferView | ArrayBuffer, options?: { at?: number }): number;
  truncate(size: number): void;
  getSize(): number;
  flush(): void;
  close(): void;
}

interface OpfsFile extends FileSystemFileHandle {
  createSyncAccessHandle(): Promise<SyncHandle>;
}

const TAKES_DIR = 'takes';
const HEARTBEAT_MS = 2000;
const SILENCE = new Float32Array(CHUNK_FRAMES); // zeros for gaps
const BYTES = 4;

/** The lock a page holds on the take it is singing (Web Locks): another tab's list leaves a locked take alone. */
const lockName = (id: string): string => `sv-take:${id}`;
const locks = (): LockManager | null => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null);

/** One open take: its files (on disk, or in memory) and its journal. Exported for the tests; the worker below drives it. */
export class OpenTake {
  frames = 0;
  journal: JournalEntry[] = [];
  private wet: SyncHandle | null = null;
  private dry: SyncHandle | null = null;
  private jnl: SyncHandle | null = null;
  private memWet: Float32Array[] = [];
  private memDry: Float32Array[] = [];
  private memFrames = 0;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private metaHandle: SyncHandle | null = null;
  private jnlView = new DataView(new ArrayBuffer(JOURNAL_ENTRY_BYTES));
  private encoder = new TextEncoder();
  private releaseLock: (() => void) | null = null;

  constructor(
    public meta: TakeMeta,
    public port: MessagePort,
    /** The take is finished (the worklet's stop reached the writer): the whole take, to hand over. */
    private onDone: (out: { meta: TakeMeta; wet: Float32Array; dry: Float32Array }) => void,
    private onError: (op: string, message: string) => void,
  ) {}

  get persistent(): boolean {
    return this.wet !== null;
  }

  async open(root: FileSystemDirectoryHandle | null): Promise<void> {
    await this.lock();
    if (root) {
      try {
        const takes = await root.getDirectoryHandle(TAKES_DIR, { create: true });
        const dir = await takes.getDirectoryHandle(this.meta.id, { create: true });
        const [wet, dry, jnl, metaFile] = await Promise.all([
          dir.getFileHandle('wet.pcm', { create: true }),
          dir.getFileHandle('dry.pcm', { create: true }),
          dir.getFileHandle('journal.bin', { create: true }),
          dir.getFileHandle('meta.json', { create: true }),
        ]);
        const [hw, hd, hj, hm] = await Promise.all([
          (wet as OpfsFile).createSyncAccessHandle(),
          (dry as OpfsFile).createSyncAccessHandle(),
          (jnl as OpfsFile).createSyncAccessHandle(),
          (metaFile as OpfsFile).createSyncAccessHandle(),
        ]);
        hw.truncate(0);
        hd.truncate(0);
        hj.truncate(0);
        this.wet = hw;
        this.dry = hd;
        this.jnl = hj;
        this.metaHandle = hm;
        this.writeMeta();
        this.heartbeat = setInterval(() => this.beat(), HEARTBEAT_MS);
      } catch {
        // No sync handles here: keep the take in memory (closing anything half-opened).
        this.closeHandles();
        this.wet = this.dry = this.jnl = this.metaHandle = null;
      }
    }
    this.port.onmessage = (e: MessageEvent<WorkletMsg>) => this.onWorklet(e.data);
  }

  /** Hold the take's lock while it is open: a list from another tab sees it as live, not as left behind. */
  private lock(): Promise<void> {
    const lm = locks();
    if (!lm) return Promise.resolve();
    return new Promise<void>((held) => {
      void lm
        .request(lockName(this.meta.id), { mode: 'exclusive' }, () => {
          held();
          return new Promise<void>((release) => {
            this.releaseLock = release;
          });
        })
        .catch(() => held());
    });
  }

  private closeHandles(): void {
    for (const h of [this.wet, this.dry, this.jnl, this.metaHandle]) {
      try {
        h?.flush();
      } catch {
        /* nothing to flush */
      }
      try {
        h?.close();
      } catch {
        /* already closed */
      }
    }
  }

  /** Every two seconds: the files to disk, the meta's heartbeat (a page that is gone stops beating). */
  private beat(): void {
    try {
      this.wet?.flush();
      this.dry?.flush();
      this.jnl?.flush();
      this.writeMeta();
    } catch {
      /* the next beat tries again */
    }
  }

  /** The page added to the record: written now, not at the next beat. */
  noteMeta(): void {
    this.writeMeta();
  }

  private writeMeta(): void {
    this.meta.heartbeatAt = Date.now();
    this.meta.frames = this.frames;
    const h = this.metaHandle;
    if (!h) return;
    try {
      const bytes = this.encoder.encode(JSON.stringify(this.meta));
      h.truncate(0);
      h.write(bytes, { at: 0 });
      h.flush();
    } catch {
      /* the next beat tries again */
    }
  }

  private log(e: JournalEntry): void {
    this.journal.push(e);
    if (this.jnl) {
      encodeJournalEntry(e, this.jnlView);
      this.jnl.write(this.jnlView.buffer, { at: (this.journal.length - 1) * JOURNAL_ENTRY_BYTES });
    }
  }

  /** Write `frames` of silence at frame `at` to both files. */
  private silence(at: number, frames: number): void {
    let o = at;
    let left = frames;
    while (left > 0) {
      const n = Math.min(left, CHUNK_FRAMES);
      this.writeFrames(SILENCE.subarray(0, n), SILENCE.subarray(0, n), o);
      o += n;
      left -= n;
    }
  }

  private writeFrames(wet: Float32Array, dry: Float32Array, at: number): void {
    if (this.wet && this.dry) {
      this.wet.write(wet, { at: at * BYTES });
      this.dry.write(dry, { at: at * BYTES });
    } else {
      this.memWrite(wet, dry, at);
    }
    this.frames = Math.max(this.frames, at + wet.length);
  }

  /** The in-memory files: an array of chunks, each CHUNK_FRAMES long (the last may be shorter), indexed by frame. */
  private memWrite(wet: Float32Array, dry: Float32Array, at: number): void {
    let o = 0;
    while (o < wet.length) {
      const idx = Math.floor((at + o) / CHUNK_FRAMES);
      const inChunk = (at + o) % CHUNK_FRAMES;
      const n = Math.min(wet.length - o, CHUNK_FRAMES - inChunk);
      while (this.memWet.length <= idx) {
        this.memWet.push(new Float32Array(CHUNK_FRAMES));
        this.memDry.push(new Float32Array(CHUNK_FRAMES));
      }
      this.memWet[idx]!.set(wet.subarray(o, o + n), inChunk);
      this.memDry[idx]!.set(dry.subarray(o, o + n), inChunk);
      o += n;
    }
    this.memFrames = Math.max(this.memFrames, at + wet.length);
  }

  private truncate(frames: number): void {
    if (this.wet && this.dry) {
      this.wet.truncate(frames * BYTES);
      this.dry.truncate(frames * BYTES);
    } else {
      const keep = Math.ceil(frames / CHUNK_FRAMES);
      this.memWet.length = Math.min(this.memWet.length, keep);
      this.memDry.length = Math.min(this.memDry.length, keep);
      // Zero the tail of the last kept chunk so a shorter take never shows stale frames past its end.
      const last = keep - 1;
      const from = frames - last * CHUNK_FRAMES;
      if (last >= 0 && this.memWet[last] && from < CHUNK_FRAMES) {
        this.memWet[last]!.fill(0, from);
        this.memDry[last]!.fill(0, from);
      }
      this.memFrames = frames;
    }
    this.frames = frames;
  }

  private onWorklet(m: WorkletMsg): void {
    try {
      if (m.type === 'chunk') {
        try {
          const all = new Float32Array(m.buffer);
          const wet = all.subarray(0, m.frames);
          const dry = all.subarray(CHUNK_FRAMES, CHUNK_FRAMES + m.frames);
          if (m.firstFrame > this.frames) {
            // Frames that never reached us: silence where they should be, and the journal says so.
            const lost = m.firstFrame - this.frames;
            this.silence(this.frames, lost);
            this.log({ seq: m.seq, firstFrame: m.firstFrame - lost, frames: lost, kind: 'lost' });
          } else if (m.firstFrame < this.frames) {
            // The worklet cut back (its 'truncate' is on its way or was lost): the chunk's frame is the new end.
            this.truncate(m.firstFrame);
            this.log({ seq: m.seq, firstFrame: m.firstFrame, frames: m.firstFrame, kind: 'truncate' });
          }
          this.writeFrames(wet, dry, m.firstFrame);
          this.log({ seq: m.seq, firstFrame: m.firstFrame, frames: m.frames, kind: 'chunk' });
        } finally {
          // Give the buffer back to the audio thread whatever happened — this is what keeps its pool full. A chunk whose
          // write failed is a hole the next chunk fills with silence and the journal records as lost.
          this.port.postMessage({ type: 'recycle', buffer: m.buffer }, [m.buffer]);
        }
      } else if (m.type === 'gap') {
        const at = Math.min(m.firstFrame, this.frames);
        this.silence(at, m.firstFrame + m.frames - at);
        this.log({ seq: m.seq, firstFrame: m.firstFrame, frames: m.frames, kind: m.reason });
      } else if (m.type === 'truncate') {
        if (m.frames < this.frames) this.truncate(m.frames);
        this.log({ seq: m.seq, firstFrame: m.frames, frames: m.frames, kind: 'truncate' });
      } else if (m.type === 'mark') {
        // Where the browser fell behind (a skipped quantum, a stall): in the record, not in the files.
        this.log({ seq: m.seq, firstFrame: m.atFrame, frames: m.frames, kind: m.kind });
      } else if (m.type === 'stopped') {
        this.finish(m).then(this.onDone, (e: unknown) => this.onError('stop', e instanceof Error ? e.message : String(e)));
      }
    } catch (e) {
      this.onError('write', e instanceof Error ? e.message : String(e));
    }
  }

  /** The stop: the files are complete; read them back, finish the meta, hand the take over. */
  async finish(stopped: WorkletMsg & { type: 'stopped' }): Promise<{ meta: TakeMeta; wet: Float32Array; dry: Float32Array }> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.port.onmessage = null;
    // The worklet's own frame count is the authority on the take's length (a trailing gap has no chunk after it).
    if (stopped.frames > this.frames) this.silence(this.frames, stopped.frames - this.frames);
    else if (stopped.frames < this.frames) this.truncate(stopped.frames);
    const wet = this.readAll('wet');
    const dry = this.readAll('dry');
    this.meta.status = 'stopped';
    this.meta.stoppedAtEpochMs = Date.now();
    this.meta.frames = this.frames;
    this.meta.discontinuities = discontinuitiesOf(this.journal);
    this.meta.capture = { overruns: stopped.overruns, overrunFrames: stopped.overrunFrames, xruns: stopped.xruns, xrunFrames: stopped.xrunFrames, stalls: stopped.stalls, stallMs: stopped.stallMs };
    this.writeMeta();
    this.closeHandles();
    this.wet = this.dry = this.jnl = this.metaHandle = null;
    this.releaseLock?.();
    this.releaseLock = null;
    return { meta: this.meta, wet, dry };
  }

  private readAll(which: 'wet' | 'dry'): Float32Array {
    const h = which === 'wet' ? this.wet : this.dry;
    if (h) {
      const bytes = h.getSize();
      const out = new Float32Array(Math.floor(bytes / BYTES));
      h.read(out, { at: 0 });
      return out.subarray(0, this.frames).slice();
    }
    const src = which === 'wet' ? this.memWet : this.memDry;
    const out = new Float32Array(this.frames);
    for (let i = 0; i < src.length; i++) {
      const at = i * CHUNK_FRAMES;
      if (at >= this.frames) break;
      out.set(src[i]!.subarray(0, Math.min(CHUNK_FRAMES, this.frames - at)), at);
    }
    return out;
  }

  /** The page is leaving the take (the stop never came): close the handles so the files stay readable. */
  abandon(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.port.onmessage = null;
    this.closeHandles();
    this.releaseLock?.();
    this.releaseLock = null;
  }
}

let root: FileSystemDirectoryHandle | null | undefined;
let rootProbe: Promise<FileSystemDirectoryHandle | null> | null = null;

/** The origin-private file system, where this worker can use sync handles (null where it cannot). */
function opfs(): Promise<FileSystemDirectoryHandle | null> {
  if (root !== undefined) return Promise.resolve(root);
  if (!rootProbe) {
    rootProbe = (async () => {
      try {
        const dir = await navigator.storage?.getDirectory?.();
        if (!dir) return (root = null);
        // Probe for sync handles once (a browser without them throws here, not at write time); the probe file is this
        // worker's own, so two tabs probing at once never lock each other out.
        const name = `.sv-probe-${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
        const probe = await dir.getFileHandle(name, { create: true });
        const h = await (probe as OpfsFile).createSyncAccessHandle();
        h.close();
        await dir.removeEntry(name).catch(() => undefined);
        return (root = dir);
      } catch {
        return (root = null);
      }
    })();
  }
  return rootProbe;
}

let current: OpenTake | null = null;

function post(m: StoreOut, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(m, transfer);
}

async function readMeta(dir: FileSystemDirectoryHandle): Promise<TakeMeta | null> {
  try {
    const f = await (await dir.getFileHandle('meta.json')).getFile();
    const meta = JSON.parse(await f.text()) as TakeMeta;
    return meta && meta.schema === 'singersvoice.take.v1' && typeof meta.id === 'string' ? meta : null;
  } catch {
    return null;
  }
}

async function readPcm(dir: FileSystemDirectoryHandle, name: string, frames: number): Promise<Float32Array> {
  try {
    const f = await (await dir.getFileHandle(name)).getFile();
    const buf = await f.arrayBuffer();
    const all = new Float32Array(buf, 0, Math.floor(buf.byteLength / BYTES));
    const out = new Float32Array(frames);
    out.set(all.subarray(0, Math.min(frames, all.length)));
    return out;
  } catch {
    return new Float32Array(frames);
  }
}

/** Whether the take's lock is free (no page is singing it now); true where locks are not to be had (the heartbeat decides then). */
async function unlocked(id: string): Promise<boolean> {
  const lm = locks();
  if (!lm) return true;
  try {
    return await lm.request(lockName(id), { ifAvailable: true }, (lock) => lock !== null);
  } catch {
    return true;
  }
}

/** The takes on disk that no page is singing now; `checked` says the locks were consulted (else the heartbeat must decide). */
async function list(): Promise<{ takes: TakeMeta[]; checked: boolean }> {
  const r = await opfs();
  const checked = locks() !== null;
  if (!r) return { takes: [], checked };
  const out: TakeMeta[] = [];
  try {
    const takes = await r.getDirectoryHandle(TAKES_DIR);
    for await (const [name, handle] of takes as unknown as AsyncIterable<[string, FileSystemHandle]>) {
      if (handle.kind !== 'directory') continue;
      if (current && current.meta.id === name) continue;
      if (!(await unlocked(name))) continue;
      const meta = await readMeta(handle as FileSystemDirectoryHandle);
      if (meta) out.push(meta);
    }
  } catch {
    /* no takes folder yet */
  }
  return { takes: out.sort((a, b) => a.startedAtEpochMs - b.startedAtEpochMs), checked };
}

async function recover(id: string): Promise<{ meta: TakeMeta; wet: Float32Array; dry: Float32Array }> {
  const r = await opfs();
  if (!r) throw new Error('no take store here');
  const takes = await r.getDirectoryHandle(TAKES_DIR);
  const dir = await takes.getDirectoryHandle(id);
  const meta = await readMeta(dir);
  if (!meta) throw new Error('the take has no meta');
  // The files' own length is the truth for an unfinished take (meta.frames lags by a heartbeat).
  let frames = meta.frames;
  try {
    const f = await (await dir.getFileHandle('wet.pcm')).getFile();
    frames = Math.floor(f.size / BYTES);
  } catch {
    /* keep meta.frames */
  }
  const [wet, dry] = await Promise.all([readPcm(dir, 'wet.pcm', frames), readPcm(dir, 'dry.pcm', frames)]);
  let journal: JournalEntry[] = [];
  try {
    const f = await (await dir.getFileHandle('journal.bin')).getFile();
    journal = decodeJournal(await f.arrayBuffer());
  } catch {
    /* no journal: no discontinuities known */
  }
  meta.frames = frames;
  meta.discontinuities = discontinuitiesOf(journal);
  if (meta.status !== 'stopped') {
    meta.status = 'stopped';
    meta.stoppedAtEpochMs = meta.stoppedAtEpochMs ?? meta.heartbeatAt;
  }
  return { meta, wet, dry };
}

async function discard(id: string): Promise<void> {
  const r = await opfs();
  if (!r) return;
  try {
    const takes = await r.getDirectoryHandle(TAKES_DIR);
    await takes.removeEntry(id, { recursive: true });
  } catch {
    /* already gone */
  }
}

function handle(m: StoreIn): void {
  if (m.type === 'begin') {
    void (async () => {
      try {
        if (current) current.abandon();
        const take = new OpenTake(
          m.meta,
          m.port,
          (out) => {
            if (current === take) current = null;
            post({ type: 'done', id: take.meta.id, meta: out.meta, wet: out.wet, dry: out.dry }, [out.wet.buffer, out.dry.buffer]);
          },
          (op, message) => post({ type: 'error', op, message }),
        );
        current = take;
        await take.open(await opfs());
        post({ type: 'ready', id: m.meta.id, persistent: take.persistent });
      } catch (err) {
        post({ type: 'error', op: 'begin', message: err instanceof Error ? err.message : String(err) });
      }
    })();
  } else if (m.type === 'meta') {
    if (current) {
      Object.assign(current.meta, m.patch);
      current.noteMeta();
    }
  } else if (m.type === 'stop') {
    // The worklet's 'stopped' finishes the take; this is the page's belt-and-braces if that never comes.
    const take = current;
    current = null;
    if (take) {
      take
        .finish({ type: 'stopped', frames: take.frames, contextTime: 0, overruns: 0, overrunFrames: 0, xruns: 0, xrunFrames: 0, stalls: 0, stallMs: 0 })
        .then((out) => post({ type: 'done', id: take.meta.id, meta: out.meta, wet: out.wet, dry: out.dry }, [out.wet.buffer, out.dry.buffer]))
        .catch((err: unknown) => post({ type: 'error', op: 'stop', message: err instanceof Error ? err.message : String(err) }));
    }
  } else if (m.type === 'list') {
    list().then(
      (r) => post({ type: 'list', takes: r.takes, checked: r.checked }),
      (err: unknown) => post({ type: 'error', op: 'list', message: err instanceof Error ? err.message : String(err) }),
    );
  } else if (m.type === 'recover') {
    recover(m.id).then(
      (out) => post({ type: 'recovered', id: m.id, meta: out.meta, wet: out.wet, dry: out.dry }, [out.wet.buffer, out.dry.buffer]),
      (err: unknown) => post({ type: 'error', op: 'recover', message: err instanceof Error ? err.message : String(err) }),
    );
  } else if (m.type === 'discard') {
    discard(m.id).then(
      () => post({ type: 'discarded', id: m.id }),
      (err: unknown) => post({ type: 'error', op: 'discard', message: err instanceof Error ? err.message : String(err) }),
    );
  } else if (m.type === 'ping') {
    const sentAt = performance.now();
    opfs().then((r) => post({ type: 'pong', queueMs: performance.now() - sentAt, persistent: r !== null }));
  }
}

// The worker proper (the tests import OpenTake and drive it themselves).
if (typeof self !== 'undefined' && typeof (self as unknown as { importScripts?: unknown }).importScripts === 'function') {
  self.onmessage = (e: MessageEvent<StoreIn>) => handle(e.data);
}
