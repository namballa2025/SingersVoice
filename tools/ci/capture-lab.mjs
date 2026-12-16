// The capture lab (15 Dec): the real recorder worklet, the take writer (a worker with the origin-private file system)
// and the recorder class, run in Chromium with a real-time AudioContext on synthetic tones, measured:
//   - a stored take: the frames captured match the clock to the quantum, both channels carry their tone, the files are
//     on disk while it runs and gone once forgotten, the dry master is a 24-bit WAV that reads back;
//   - a take whose writer dies mid-song is listed by the next writer and read back as far as it went;
//   - the in-memory path (no writer) records the same;
//   - seeks and a pause while recording keep the file on the song's timeline.
//   node tools/ci/capture-lab.mjs
// Exits 1 when any check fails. Needs playwright (local install or /opt/npm-tools) and esbuild.
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require('/opt/npm-tools/node_modules/playwright');
}
const esbuild = require('esbuild');

const root = path.resolve(new URL('../..', import.meta.url).pathname);
const build = (entry) => esbuild.buildSync({ entryPoints: [path.join(root, entry)], bundle: true, format: 'esm', platform: 'browser', write: false, alias: { '@singersvoice/protocol': path.join(root, 'packages/protocol/src/index.ts') } }).outputFiles[0].text;
const labJs = build('apps/web/src/audio/captureLab.ts');
const workerJs = build('apps/web/src/audio/takeStore.worker.ts');
const page_html = '<!doctype html><meta charset="utf-8"><title>capture lab</title><script type="module" src="/lab.js"></script>';
const server = http.createServer((req, res) => {
  if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(page_html);
  if (req.url === '/lab.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(labJs);
  if (req.url === '/takeStore.worker.ts') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(workerJs);
  const m = /^\/worklets\/([a-z-]+\.js)$/.exec(req.url ?? '');
  if (m) return res.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(path.join(root, 'apps/web/public/worklets', m[1])));
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await pw.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log('console', m.text()));
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.svCaptureLab));

let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const RATE = 48000;
const QUANTUM = 128;

// 1. A stored take.
{
  const r = await page.evaluate((s) => window.svCaptureLab.stored(s), 6);
  console.log('stored:', JSON.stringify({ ...r, discontinuities: r.discontinuities.length }));
  check(r.persistent === true, `the take is written to disk as it is recorded (OPFS sync handles in the writer worker)`);
  check(r.frames === r.expectedFrames, `the frames captured are the frames the audio clock ran from the first to the stop, to the frame: ${r.frames} of ${r.expectedFrames} (${r.capture.xrunFrames} skipped by the browser and marked)`);
  check(r.frames >= r.askedFrames && r.frames <= r.askedFrames + 2400, `…and the stop lands within 50 ms of the page's asking (${r.frames - r.askedFrames} frames after)`);
  check(r.pcmFrames === r.frames && r.dryFrames === r.frames, `both channels are the take's length (${r.pcmFrames} / ${r.dryFrames})`);
  check(near(r.wetHz, 440, 4) && near(r.dryHz, 880, 6), `the vocal channel carries its tone (${r.wetHz.toFixed(1)} Hz of 440) and the dry channel its own (${r.dryHz.toFixed(1)} Hz of 880): two inputs, two files`);
  check(r.wetRms > 0.15 && r.wetRms < 0.2 && r.dryRms > 0.3 && r.dryRms < 0.4, `…at their levels (wet ${r.wetRms.toFixed(3)} RMS of 0.177, dry ${r.dryRms.toFixed(3)} of 0.354)`);
  check(r.storedStatus === 'stopped' && r.storedFrames === r.frames, `the writer's record agrees: status ${r.storedStatus}, ${r.storedFrames} frames`);
  check(r.onDisk && r.onDisk.files['wet.pcm'] === r.frames * 4 && r.onDisk.files['dry.pcm'] === r.frames * 4, `the files on disk after the stop: wet.pcm ${r.onDisk?.files['wet.pcm']} bytes, dry.pcm ${r.onDisk?.files['dry.pcm']} (${r.frames} frames × 4)`);
  check(r.onDisk && r.onDisk.meta?.status === 'stopped' && r.onDisk.meta?.frames === r.frames && r.onDisk.meta?.originCtxTime > 0, `meta.json on disk says stopped, ${r.onDisk?.meta?.frames} frames, the origin annotated (${r.onDisk?.meta?.originCtxTime?.toFixed?.(3)} s)`);
  check(r.onDisk && r.onDisk.journal >= Math.floor(r.frames / 4096), `the journal has an entry per chunk (${r.onDisk?.journal} for ${r.frames} frames)`);
  check(r.dryWav && r.dryWav.bits === 24 && r.dryWav.frames === r.frames && near(r.dryWavHz, 880, 6), `the dry master is a 24-bit WAV of ${r.dryWav?.frames} frames that reads back as its tone (${r.dryWavHz?.toFixed(1)} Hz)`);
  check(r.afterDiscard === null, 'forgotten after the save: the files are gone');
  // The machine's own faults (a skipped quantum, a stall) are reported, not hidden — and not the recorder's failing; the recorder's own would be an overrun (its pool) or a lost chunk (its writer).
  const own = r.discontinuities.filter((d) => d.kind === 'overrun' || d.kind === 'lost');
  check(own.length === 0 && r.capture.overruns === 0, `nothing of the recorder's own went wrong: ${own.length} overrun / lost (the machine's: ${r.discontinuities.filter((d) => d.kind === 'xrun').length} xrun, ${r.discontinuities.filter((d) => d.kind === 'stall').length} stall — ${JSON.stringify(r.discontinuities)})`);
  check(r.capture.xruns === r.discontinuities.filter((d) => d.kind === 'xrun').length && r.capture.stalls === r.discontinuities.filter((d) => d.kind === 'stall').length, `the counts agree with the list (xruns ${r.capture.xruns}, stalls ${r.capture.stalls})`);
}

// 2. A take recovered after its writer died.
{
  const r = await page.evaluate((s) => window.svCaptureLab.recovered(s), 3);
  console.log('recovered:', JSON.stringify(r));
  check(r.listed === true && r.listedStatus === 'recording', `the next writer lists the take its predecessor left mid-song (status ${r.listedStatus}; locks consulted: ${r.checked})`);
  check(r.frames !== null && near(r.frames, r.expectedFrames, 4096 + 3 * QUANTUM), `read back as far as it went: ${r.frames} frames of ${r.expectedFrames} sung when the writer died (within a chunk)`);
  check(near(r.wetHz ?? 0, 330, 4) && near(r.dryHz ?? 0, 660, 6), `both channels are there (${r.wetHz?.toFixed(1)} Hz of 330, ${r.dryHz?.toFixed(1)} of 660)`);
  check(r.metaStatus === 'stopped' && r.metaFrames === r.frames, `the recovered record is finished: ${r.metaStatus}, ${r.metaFrames} frames`);
  check(Array.isArray(r.discontinuities) && !r.discontinuities.some((d) => d.kind === 'lost' || d.kind === 'overrun'), `nothing lost on the way to the writer (${r.discontinuities?.length} discontinuities, the machine's own: ${JSON.stringify(r.discontinuities)})`);
  check(r.gone === true, 'discarded: no longer listed');
}

// 3. In memory.
{
  const r = await page.evaluate((s) => window.svCaptureLab.inMemory(s), 3);
  console.log('in memory:', JSON.stringify({ ...r, discontinuities: r.discontinuities.length }));
  check(r.persistent === false && r.storedId === null, 'no writer: the take stays in memory');
  check(r.frames === r.expectedFrames && r.pcmFrames === r.frames, `the frames are the clock's, to the frame (${r.frames} of ${r.expectedFrames}; ${r.capture.xrunFrames} skipped and marked)`);
  check(near(r.wetHz, 220, 3) && near(r.dryHz, 1760, 12), `both channels carry their tones (${r.wetHz.toFixed(1)} / ${r.dryHz.toFixed(1)} Hz)`);
}

// 4. Seeks and a pause.
{
  const r = await page.evaluate(() => window.svCaptureLab.edited());
  console.log('edited:', JSON.stringify(r));
  check(near(r.frames, r.expectedFrames, 0.15 * RATE), `seek forward, pause, seek back: the file is ${(r.frames / RATE).toFixed(2)} s for ${(r.expectedFrames / RATE).toFixed(2)} s expected on the song's timeline`);
  check(r.rmsAt.sung0 > 0.15 && r.rmsAt.gap1 < 0.001 && r.rmsAt.gap2 < 0.001 && r.rmsAt.sung3 > 0.15 && r.rmsAt.end > 0.15, `the sung parts are there and the seek's gap is silence (RMS ${Object.entries(r.rmsAt).map(([k, v]) => `${k} ${v.toFixed(3)}`).join(', ')})`);
  check(!r.discontinuities.some((d) => d.kind === 'lost' || d.kind === 'overrun'), `no fault of the recorder's own for seeks and pauses (${JSON.stringify(r.discontinuities)})`);
}

check(errors.length === 0, `no page errors (${errors.join('; ')})`);
await browser.close();
server.close();
console.log(failed ? 'CAPTURE LAB FAILED' : 'CAPTURE LAB OK');
process.exit(failed ? 1 : 0);
