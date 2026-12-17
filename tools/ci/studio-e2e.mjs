// Studio e2e: the singer's own stage, in the browser against the built app (device mode, no Google) — the fake
// camera is a synthetic person (fake-person.mjs: the real segmentation model cuts them out), the fake microphone
// sings in phrases (6 s of voice, 5 s of silence, on a loop), so what is measured is the real pipeline:
//
//   1. AUTOZOOM (video/framing.ts): off by default — the seat frames the singer once and the picture stays put, sung or
//      not; switched on in the Camera & zoom sheet during the song, the singer's OWN stage still holds them head to
//      chest (16 Dec 19:23: the push-in is the show's, and only with more than one singer on it — a join, a meet;
//      showRecorder.ts), while the seat keeps the zoom it would make behind the scenes (support). A solo saved file
//      keeps the head one size from start to end, switch or no switch.
//   2. The Camera & zoom button works during the song: the sheet opens, the Auto zoom switch reaches the feed live.
//   3. The Sound sheet: Preview my voice / Stop preview — the microphone through the preset, live, a preset change
//      applied without a restart; Save my sound — both config files in the device's Config store, with the word on it.
//   4. The NONE background: the stage shows the camera picture as it is (the room's wall, no cut-out), at once; the
//      choice survives a reload; another background brings the cut-out back.
//   5. The saved performance (the 'solo' stage, video/stage.ts): the singer half as big again in the file as on the
//      live strip's show stage; the Performances player as tall as the window allows, no blank space under it. The
//      take plays back through the mix bus (audio/takePlayback.ts): the review's Play mix is the saved mix.
//   6. The permissions (lib/permissions.ts, video/capture.ts): on a phone that says it is an iPhone, ONE getUserMedia for
//      camera and microphone together per visit to the stage (none at Start, none for the next song); on a computer the
//      camera alone at entry and the microphone at Start, nothing asked twice. The setup's one question for both. A
//      browser that blocks the camera is told so on the stage, with the way back; Settings says what the browser holds.
//
//   npm run build (BASE_PATH=/SingersVoice/) && node tools/ci/studio-e2e.mjs [outDir]
// Exits 1 when any assertion fails. Needs playwright (local install or /opt/npm-tools) and ffmpeg.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeSong } from './e2e-song.mjs';
import { startServers } from './servers.mjs';

const require = createRequire(import.meta.url);
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require('/opt/npm-tools/node_modules/playwright');
}
const out = process.argv[2] ?? 'screenshots';
mkdirSync(out, { recursive: true });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Polls `fn` every quarter second until it answers something truthy (that), or `ms` have passed (null). */
const until = async (fn, ms = 20000) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await wait(250);
  }
};
const work = path.join(tmpdir(), `sv-studio-e2e-${process.pid}`);
mkdirSync(work, { recursive: true });

const servers = await startServers({ base: process.env.BASE_PATH ?? '/SingersVoice/' });
const base = servers.appUrl;
const control = `control=${servers.controlUrl}`;
const url = (p) => `${base}${p.replace(/^\//, '')}${p.includes('?') ? '&' : '?'}${control}`;

// ---- The song (24 s: a take ends on its own), the fake camera (a synthetic person), the fake microphone (phrases) ----
const SONG_S = 34; // two phrases and two breaks after the Auto zoom switch goes on at ~14 s: two push-ins and two push-outs in the file
const song = makeSong(path.join(work, 'song.mp3'), SONG_S);
const trackJson = path.join(work, 'song.track.json');
{
  const t = JSON.parse(readFileSync('apps/web/test/fixtures/sample.track.json', 'utf8'));
  t.durationMs = SONG_S * 1000;
  t.title = 'CI Studio Song';
  writeFileSync(trackJson, JSON.stringify(t));
}
const clip = path.join(work, 'fake-person.y4m');
execFileSync('node', [new URL('./fake-person.mjs', import.meta.url).pathname, clip], { stdio: 'inherit' });
// The voice (as live-duet.mjs: harmonics on 180 Hz with a vibrato) in phrases: silent for a second, sung for six,
// silent for five — a 12 s loop, so a 24 s song hears two phrases and two real breaks (the zoom's hold is 1.4 s).
const PHRASE = { period: 12, from: 1, to: 7 };
const voice = path.join(work, 'fake-voice.wav');
const vib = (h) => `sin(2*PI*${h * 180}*t+${((h * 0.012 * 180) / 5.5).toFixed(4)}*sin(2*PI*5.5*t))`;
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='0.25*(0.7+0.3*sin(2*PI*0.7*t))*between(mod(t,${PHRASE.period}),${PHRASE.from},${PHRASE.to})*(${vib(1)}+0.5*${vib(2)}+0.33*${vib(3)}+0.25*${vib(4)}+0.2*${vib(5)})':s=48000:d=${PHRASE.period}`, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', voice]);

const browser = await pw.chromium.launch({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`, `--use-file-for-fake-audio-capture=${voice}`, '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const errors = {};

/** A page in device mode, onboarded, with the camera on and the count-in off; `opts.ua` for a phone that says what it is. */
async function person(name, opts = {}) {
  const ctx = await browser.newContext({
    viewport: opts.viewport ?? { width: 1280, height: 900 },
    isMobile: Boolean(opts.mobile),
    hasTouch: Boolean(opts.mobile),
    userAgent: opts.ua,
    permissions: opts.permissions ?? ['microphone', 'camera'],
    deviceScaleFactor: 1,
  });
  ctx.setDefaultTimeout(60000);
  // Every getUserMedia the app makes, counted (what it asked for, when): the permission checks read this.
  await ctx.addInitScript(() => {
    const md = navigator.mediaDevices;
    const gum = md.getUserMedia.bind(md);
    window.__gum = [];
    md.getUserMedia = async (c) => {
      window.__gum.push({ audio: Boolean(c && c.audio), video: Boolean(c && c.video), at: Date.now() });
      return gum(c);
    };
  });
  if (opts.init) await ctx.addInitScript(opts.init);
  errors[name] = [];
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors[name].push(String(e)));
  page.on('console', (m) => m.type() === 'error' && !/401|Unauthorized|Failed to load resource/.test(m.text()) && errors[name].push(m.text()));
  page.on('dialog', (d) => void d.accept());
  await page.goto(url('/'), { waitUntil: 'networkidle' });
  await page.evaluate((n) => {
    localStorage.setItem('sv.mode', 'device');
    localStorage.setItem('sv.profile', JSON.stringify({ sub: n, name: n, email: `${n}@dev.local`, picture: '', mode: 'device' }));
    localStorage.setItem('sv.settings.app', JSON.stringify({ onboarded: true, countIn: false, cameraOn: true, socialOffer: false }));
  }, name);
  return { ctx, page, name };
}
const gumCalls = (page) => page.evaluate(() => window.__gum.map((g) => `${g.audio ? 'audio' : ''}${g.audio && g.video ? '+' : ''}${g.video ? 'video' : ''}`));

/** A saved performance's record on the device (the local provider's IndexedDB): the manifest and each file's WAV header. */
async function readPerformance(page, performanceId) {
  return page.evaluate(
    (id) =>
      new Promise((resolve) => {
        const req = indexedDB.open('singersvoice');
        req.onsuccess = () => {
          const tx = req.result.transaction('performances', 'readonly');
          const get = tx.objectStore('performances').get(id);
          tx.oncomplete = async () => {
            const r = get.result;
            if (!r) return resolve(null);
            const header = async (blob) => {
              if (!blob || !blob.size) return null;
              const v = new DataView(await blob.slice(0, 44).arrayBuffer());
              const bits = v.getUint16(34, true);
              const channels = v.getUint16(22, true);
              return { bits, channels, sampleRate: v.getUint32(24, true), frames: v.getUint32(40, true) / (channels * (bits / 8)), bytes: blob.size };
            };
            resolve({ manifest: r.manifest, vocal: await header(r.vocal), dry: await header(r.dry) });
          };
          tx.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      }),
    performanceId,
  );
}

/** Import the song through the Tracks portal's Import sheet; the id the import gives it, from the Studio's list. */
async function importSong(p) {
  await p.page.goto(url('/tracks'), { waitUntil: 'networkidle' });
  await p.page.getByRole('button', { name: 'Import' }).first().click();
  const sheet = p.page.locator('.sheet');
  await sheet.waitFor();
  await sheet.locator('input[type=file][accept*=".json"]').setInputFiles(trackJson);
  await sheet.locator('input[type=file][accept*="audio"]').setInputFiles(song);
  await sheet.getByRole('button', { name: 'Import' }).click();
  await p.page.getByText(/^Imported/).waitFor({ timeout: 60000 });
  await p.page.goto(url('/studio'), { waitUntil: 'networkidle' });
  await p.page.locator('.item[data-track]').first().waitFor({ timeout: 15000 });
  return p.page.locator('.item[data-track]').first().getAttribute('data-track');
}
/** Wait until the segmentation model cuts the singer out (the seat frames a real cut-out alone). */
const waitForModel = (page) => until(async () => (await page.locator('.stagebar').getAttribute('data-blend').catch(() => null)) === 'model', 60000);

/**
 * The fake person on a canvas: the box of their skin-tone head (fake-person.mjs: 8d 55 24, lifted by up to half again
 * at the source — enhance.ts; the show paints the background darker, never the person) and how much of the picture is
 * the bright wall of their room (f2 f2 f2 — on the stage only when the camera picture is shown as it is).
 */
const PERSON_IN_CANVAS = `(c) => {
  const x = c.getContext('2d', { willReadFrequently: true });
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const w = c.width;
  let minX = w, maxX = -1, minY = c.height, maxY = -1, n = 0, wall = 0;
  for (let i = 0, px = 0; i + 3 < d.length; i += 4, px++) {
    const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
    if (a > 200 && r > 110 && r < 240 && g > 60 && g < 150 && b > 10 && b < 85 && r > g + 30 && g > b + 20) {
      const X = px % w, Y = (px / w) | 0;
      if (X < minX) minX = X; if (X > maxX) maxX = X; if (Y < minY) minY = Y; if (Y > maxY) maxY = Y;
      n++;
    } else if (a > 200 && r > 200 && g > 200 && b > 200) wall++;
  }
  return n < 50 ? { n, head: null, wall, w, h: c.height } : { n, head: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }, wall, w, h: c.height };
}`;
/** The person on the stage strip (the live stage canvas) right now, and the seat's word on the voice. */
const stageNow = (page) =>
  page.evaluate(`(() => {
    const person = ${PERSON_IN_CANVAS};
    const c = document.querySelector('canvas.stagecanvas');
    const bar = document.querySelector('.stagebar');
    const range = document.querySelector('.sing .timeline input[type=range]');
    const feed = window.__svFeed;
    return { ...(c ? person(c) : { n: 0, head: null, wall: 0, w: 0, h: 0 }), heard: feed ? feed.seat.heardAt(performance.now()) : null, framing: feed ? feed.seat.framing : null, picture: feed ? feed.picture : null, blend: bar ? bar.dataset.blend : null, songMs: range ? Number(range.value) : null };
  })()`);
/** The person in a frame of a video element (seeked to `atS`), drawn to a canvas. */
const videoFrame = (page, selector, atS) =>
  page.evaluate(`(async () => {
    const person = ${PERSON_IN_CANVAS};
    const v = document.querySelector(${JSON.stringify(selector)});
    if (!v) return null;
    if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
    v.pause();
    v.currentTime = ${atS};
    await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    const r = v.getBoundingClientRect();
    return { ...person(c), shown: { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom) }, win: { w: document.documentElement.clientWidth, h: document.documentElement.clientHeight }, duration: v.duration };
  })()`);

const alice = await person('alice');
try {
  // ======== The stage: the voice zoom, the Camera & zoom sheet, the NONE background, the sound sheet ========
  const trackId = await importSong(alice);
  check(Boolean(trackId), `the song imported (${trackId})`);
  const page = alice.page;
  await page.goto(url(`/studio/sing/${encodeURIComponent(trackId)}`), { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
  check((await waitForModel(page)) !== null, 'the segmentation model is cutting the singer out on the stage');
  // The seat settles on the singer (the frame glides in over a second or so) and holds: the head on the strip stays put.
  const seatHeld = (pg) => until(() => pg.evaluate(() => (window.__svFeed && window.__svFeed.seatState === 'held' ? true : null)), 30000);
  const settled = await until(async () => {
    if (!(await seatHeld(page))) return null;
    const a = await stageNow(page);
    await wait(700);
    const b = await stageNow(page);
    return a.head && b.head && Math.abs(a.head.h - b.head.h) <= 2 ? b : null;
  }, 40000);
  check(Boolean(settled?.head), `the singer is framed on the live stage strip before the song (head ${settled?.head ? `${settled.head.w}×${settled.head.h} of ${settled.w}×${settled.h}` : 'not found'})`);
  const strip = settled;
  check(strip?.framing === 'follow' && strip.picture === 'cutout', `the defaults: AUTOZOOM off (the frame holds the singer head to chest and follows a move), the picture is the cut-out (${strip?.framing}, ${strip?.picture})`);
  check(strip?.heard === false, 'before the song nobody is heard: no push-in');
  // The live strip is the show stage (the meet's size for a singer): the saved file is measured against it below — by the
  // head's WIDTH against the picture's height (the fake person stands close: their chin can meet the riser, their width never).
  const liveHeadFrac = strip?.head ? strip.head.w / strip.h : 0;
  console.log(`info the live strip draws the head ${strip?.head?.w} px wide, ${strip?.head?.h} px tall, on its ${strip?.h} px height`);
  await page.screenshot({ path: path.join(out, 'studio-01-ready.png') });
  // The camera note (10 Dec): the fake person stands close — "sit back"; never "tilt up" (their crown is well inside the picture).
  const stageNote = await page.locator('[data-cam-note]').getAttribute('data-cam-note').catch(() => null);
  check(stageNote === 'close', `the camera note on the stage bar: ${stageNote} (the fake person stands close; their crown is in the picture)`);
  // The cautions are folded behind one orange triangle (16 Dec 19:23): the note is there but out of sight; a tap reads it; it closes by itself after 5 s, or on the next tap.
  {
    const fold = page.locator('[data-cautions]');
    check((await fold.count()) === 1 && (await fold.getAttribute('data-cautions-open')) === '0' && (await page.locator('[data-cam-note]').isVisible()) === false, `the camera note is folded behind the caution triangle (${await fold.getAttribute('data-cautions')} caution), out of sight until tapped`);
    await fold.click();
    check((await fold.getAttribute('data-cautions-open')) === '1' && (await page.locator('[data-cam-note]').isVisible()) === true, 'a tap on the triangle opens the cautions: the note reads in place');
    await fold.click();
    check((await fold.getAttribute('data-cautions-open')) === '0' && (await page.locator('[data-cam-note]').isVisible()) === false, 'a second tap closes them');
    await fold.click();
    const closedBy = await until(async () => ((await fold.getAttribute('data-cautions-open')) === '0' ? Date.now() : null), 8000);
    check(closedBy !== null, 'opened and left alone, the cautions close by themselves within a few seconds');
  }

  // ---- 4. The NONE background, before the song: the camera picture as it is, at once ----
  await page.getByRole('button', { name: 'Stage background' }).click();
  const bgSheet = page.locator('.sheet');
  await bgSheet.waitFor();
  check((await bgSheet.locator('[data-bg-none]').count()) === 1, 'the Stage background sheet offers NONE (the camera as it is) first');
  const before = await stageNow(page);
  await bgSheet.locator('[data-bg-none]').click();
  const noneOn = await until(async () => {
    const s = await stageNow(page);
    return s.picture === 'camera' && s.wall > s.w * s.h * 0.05 ? s : null;
  }, 8000);
  check(Boolean(noneOn), `NONE: the stage shows the camera picture at once — the room's wall is on the strip (${noneOn ? `${noneOn.wall} wall pixels, was ${before.wall}` : 'not within 8 s'})`);
  const bgEl = await page.evaluate(() => {
    const el = document.querySelector('.sing .bg');
    return el ? { bg: el.getAttribute('data-bg'), image: getComputedStyle(el).backgroundImage, video: Boolean(el.querySelector('video')) } : null;
  });
  check(bgEl?.bg === 'none' && bgEl.image === 'none' && !bgEl.video, `NONE: no stage backdrop behind the singer (${JSON.stringify(bgEl)})`);
  check((await page.evaluate(() => JSON.parse(localStorage.getItem('sv.settings.app')).backgroundId)) === 'none', 'NONE is the saved choice');
  await page.screenshot({ path: path.join(out, 'studio-02-none.png') });
  await page.keyboard.press('Escape');
  // The choice survives a reload (and the picker shows it chosen); another background brings the cut-out back.
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
  await waitForModel(page);
  const afterReload = await until(async () => {
    const s = await stageNow(page);
    return s.picture === 'camera' && s.wall > s.w * s.h * 0.05 ? s : null;
  }, 15000);
  check(Boolean(afterReload), 'NONE survives a reload: the camera picture as it is, again');
  await page.getByRole('button', { name: 'Stage background' }).click();
  await bgSheet.waitFor();
  check((await bgSheet.locator('[data-bg-none][aria-selected="true"]').count()) === 1, 'the picker shows NONE as the choice');
  await bgSheet.locator('.bg-grid button:not([data-bg-none])').first().click();
  const cutoutBack = await until(async () => {
    const s = await stageNow(page);
    return s.picture === 'cutout' && s.wall < Math.max(before.wall * 2, s.w * s.h * 0.03) ? s : null;
  }, 8000);
  check(Boolean(cutoutBack), `another background: the cut-out is back, the wall gone (${cutoutBack ? `${cutoutBack.wall} wall pixels` : 'not within 8 s'})`);
  await page.keyboard.press('Escape');

  // ---- 3. The Sound sheet: Preview / Stop preview, a preset change without a restart, Save my sound ----
  await page.getByRole('button', { name: 'Sound' }).click();
  const sound = page.locator('.sheet').last();
  await sound.waitFor();
  const previewBtn = sound.locator('[data-preview-button]');
  check((await previewBtn.count()) === 1 && /Preview my voice/.test(await previewBtn.innerText()), 'the Sound sheet has Preview my voice');
  await previewBtn.click();
  check((await until(() => sound.locator('[data-voice-preview="on"]').count(), 10000)) !== null, 'the preview is on: the microphone through the preset, into the ears');
  const gumBefore = (await gumCalls(page)).length;
  const presets = sound.locator('.preset-grid button');
  const presetCount = await presets.count();
  check(presetCount === 16, `16 presets to preview (${presetCount})`);
  for (const i of [3, 9, 15]) {
    await presets.nth(i).click();
    await wait(300);
  }
  const chosen = await page.evaluate(() => JSON.parse(localStorage.getItem('sv.settings.audio')).activePresetId);
  check((await sound.locator('[data-voice-preview="on"]').count()) === 1 && (await gumCalls(page)).length === gumBefore, `three presets tried with the preview running: it stayed on, nothing restarted (preset now ${chosen}, no new capture)`);
  await sound.locator('[data-preview-button]').click();
  check((await until(() => sound.locator('[data-voice-preview="off"]').count(), 5000)) !== null, 'Stop preview: off');
  // Save my sound: both files in the device's Config store, and the word on it.
  await sound.locator('[data-save-sound-button]').click();
  check((await until(() => sound.locator('[data-save-sound="ok"]').count(), 10000)) !== null, 'Save my sound: saved (the word on when and where)');
  const stored = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('singersvoice');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('config', 'readonly');
          const st = tx.objectStore('config');
          const a = st.get('audio_plugin_settings.json');
          const b = st.get('app_settings.json');
          tx.oncomplete = () => resolve({ audio: a.result ?? null, app: b.result ?? null });
          tx.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      }),
  );
  check(stored?.audio?.activePresetId === chosen && stored.app?.schema === 'singersvoice.app-settings.v2', `the Config store holds audio_plugin_settings.json (preset ${stored?.audio?.activePresetId}) and app_settings.json`);
  check(Math.abs(Number(stored?.app?.trackDb)) < 0.01 && Math.abs(Number(stored?.app?.vocalDb)) < 0.01, `the saved Track / Vocal volume is the default (0 / 0 dB — the mix itself puts the voice in front): ${stored?.app?.trackDb} / ${stored?.app?.vocalDb}`);
  await page.screenshot({ path: path.join(out, 'studio-03-sound.png') });
  await page.keyboard.press('Escape');
  // Back to the natural voice for the take (the preview's last preset was a character one), with Hear myself on: the
  // two listening modes are measured side by side during the song (the monitor's rider against the mix's).
  await page.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('sv.settings.audio'));
    localStorage.setItem('sv.settings.audio', JSON.stringify({ ...a, activePresetId: 'natural', monitor: true }));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
  await waitForModel(page);
  check((await seatHeld(page)) !== null, 'the seat holds the singer again after the reload (the take starts from the held frame)');
  const gumAtEntry = await gumCalls(page);
  check(gumAtEntry.length === 1 && gumAtEntry[0] === 'video', `a computer's Studio opens the camera alone at entry (${gumAtEntry.join(', ')})`);

  // ---- 1. AUTOZOOM off (the default), while the song runs: the picture stays put, sung or not ----
  await page.getByRole('button', { name: 'Start singing' }).click();
  await page.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
  const gumAtStart = await gumCalls(page);
  check(gumAtStart.length === 2 && gumAtStart[1] === 'audio', `Start opens the microphone (${gumAtStart.join(', ')})`);
  const modes = [];
  const median = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);
  /** The stage sampled every 100 ms for `ms`: whether the singer is heard and how wide the fake person's head is on the strip. */
  const sampleStage = async (ms) => {
    const samples = [];
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const s = await stageNow(page);
      samples.push({ t: Date.now() - t0, heard: s.heard, head: s.head ? s.head.w : 0, songMs: s.songMs });
      // The two modes on the real pipeline: what the monitor's rider puts out (PERFORMER, K-weighted) and what the mix bus
      // has of the voice after its rider (PUBLISH, plain RMS of the last 43 ms) — read while the singer is heard.
      if (s.heard) modes.push(await page.evaluate(() => ({ ears: window.__svEngine ? window.__svEngine.monitorOutDb : null, mix: window.__svShow && window.__svShow.mixLevels() ? window.__svShow.mixLevels().vocals.me ?? null : null, duck: window.__svShow && window.__svShow.mixLevels() ? window.__svShow.mixLevels().duckDb : null })));
      await wait(100);
    }
    return samples;
  };
  /** The head while heard for ≥ 0.7 s (a push-in would have landed) against the head while quiet for ≥ 1.6 s (a push-out would have). */
  const headsOf = (samples) => {
    const sinceChange = (i) => {
      let j = i;
      while (j > 0 && samples[j - 1].heard === samples[i].heard) j--;
      return samples[i].t - samples[j].t;
    };
    const inHeads = samples.filter((s, i) => s.heard && sinceChange(i) >= 700 && s.head).map((s) => s.head);
    const outHeads = samples.filter((s, i) => !s.heard && sinceChange(i) >= 1600 && s.head && samples.slice(0, i).some((x) => x.heard)).map((s) => s.head);
    return { inHeads, outHeads, ratio: median(inHeads) / Math.max(1, median(outHeads)) };
  };
  const samples = await sampleStage(12500);
  const heardAt = samples.filter((s) => s.heard);
  const quietAfter = samples.filter((s, i) => !s.heard && samples.slice(0, i).some((x) => x.heard));
  check(heardAt.length > 0, `the singer is heard while the microphone sings (${heardAt.length} of ${samples.length} samples)`);
  check(quietAfter.length > 0, `…and not heard again when the phrase ends (${quietAfter.length} samples after a phrase)`);
  const still = headsOf(samples);
  check(still.inHeads.length > 0 && still.outHeads.length > 0 && still.ratio > 0.92 && still.ratio < 1.08, `AUTOZOOM off: the picture stays put — the head is ${still.ratio.toFixed(2)}× as wide while heard as when quiet (${median(still.inHeads)} px against ${median(still.outHeads)} px; no push-in, nothing unintended)`);
  console.log(`info the camera during the song: ${await page.evaluate(() => window.__svFeed.cameraLine)}`);
  // PERFORMER against PUBLISH, measured on the stage (the second half of the sung samples: both riders have landed).
  {
    const late = modes.slice(Math.floor(modes.length / 2)).filter((m) => typeof m.ears === 'number' && typeof m.mix === 'number' && m.mix > -40);
    const med = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : NaN);
    const ears = med(late.map((m) => m.ears));
    const mix = med(late.map((m) => m.mix));
    const duck = med(late.map((m) => m.duck));
    check(late.length >= 10 && Math.abs(ears - -15) < 3, `PERFORMER MODE on the stage: the singer's own voice reaches their ears at ${ears.toFixed(1)} dB (K-weighted; the mode's level −15, half as loud as the recording's) — ${late.length} readings`);
    check(late.length >= 10 && mix > -13 && mix < -7, `PUBLISH MODE on the same stage: the mix bus holds the voice at ${mix.toFixed(1)} dBFS RMS after its rider (about −10 for a voice at −9 K-weighted), the music moved ${duck.toFixed(1)} dB under it (15 Dec: −1.9 with a voice, +1.6 without)`);
    check(late.length >= 10 && duck < 0, `the vocal-aware track gain in the show's mix: the music ${duck.toFixed(1)} dB while the singer is heard (back by up to 1.9; forward by 1.6 in the breaks)`);
    check(late.length >= 10 && mix - ears >= 3.5, `…the two modes are set apart: the recording's voice ${(mix - ears).toFixed(1)} dB over the ears' (6 wanted, less the measures' own difference)`);
  }
  await page.screenshot({ path: path.join(out, 'studio-04-singing.png') });

  // ---- 2. The Camera & zoom button during the song: AUTOZOOM switched on, live ----
  // The phone-call microphone notice (10 Dec): the fake microphone is full-band — none (the forced one is tried in §8).
  check((await page.locator('[data-phone-mic]').count()) === 0 && (await page.evaluate(() => window.__svEngine.inputBand.value)) !== 'phone', `a full-band microphone: no phone-call notice (the synthetic voice, with nothing above 2 kHz, says nothing either: ${await page.evaluate(() => window.__svEngine.inputBand.value)})`);
  const zoomBtn = page.getByRole('button', { name: 'Camera & zoom' });
  check((await zoomBtn.isEnabled()) === true, 'the Camera & zoom button is enabled during the song');
  await zoomBtn.click();
  const zoomSheet = page.locator('[data-camera-zoom-sheet]');
  await zoomSheet.waitFor({ timeout: 10000 });
  const autozoom = zoomSheet.getByRole('checkbox', { name: 'Auto zoom' });
  check((await autozoom.count()) === 1 && (await autozoom.isChecked()) === false, 'the Camera & zoom sheet opens during the song with the Auto zoom switch, off');
  await autozoom.check();
  check((await until(async () => ((await stageNow(page)).framing === 'voice' ? true : null), 5000)) !== null, 'Auto zoom on: the feed follows the switch live (the seat keeps the zoom it would make behind the scenes; the picture itself never takes it)');
  check((await zoomSheet.locator('[data-autozoom="on"]').count()) === 1, 'the switch shows on');
  await page.screenshot({ path: path.join(out, 'studio-05-camera-zoom-sheet.png') });
  await page.keyboard.press('Escape');
  await zoomSheet.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => undefined);
  // ---- 3. AUTOZOOM on, the rest of the song: the singer's own stage still holds them head to chest; the zoom is kept behind the scenes ----
  // The zoom AUTOZOOM would make, as the page's seat keeps it on the page's clock (`__svFeed.voiceState()`; the worker's
  // seat keeps its own, seconds behind on this starved machine — its ping would tell it late).
  const zoomSamples = [];
  const zoomed = headsOf(
    await (async () => {
      const t0 = Date.now();
      const out = [];
      while (Date.now() - t0 < 16000) {
        const st = await stageNow(page);
        out.push({ t: Date.now() - t0, heard: st.heard, head: st.head ? st.head.w : 0, songMs: st.songMs });
        zoomSamples.push(await page.evaluate(() => ({ heard: window.__svFeed.seat.heardAt(), zoom: window.__svFeed.voiceState(), show: window.__svShow ? window.__svShow.pushInState() : null })));
        await wait(100);
      }
      return out;
    })(),
  );
  check(zoomed.inHeads.length > 0 && zoomed.outHeads.length > 0 && zoomed.ratio > 0.92 && zoomed.ratio < 1.08, `AUTOZOOM on: the singer's own stage still holds them head to chest — the head is ${zoomed.ratio.toFixed(2)}× as wide while heard as when quiet (${median(zoomed.inHeads)} px against ${median(zoomed.outHeads)} px; the push-in is the show's, with more than one singer on it)`);
  const zoomAsked = zoomSamples.filter((z) => z.heard && z.zoom.zoomTo === 1.5);
  const zoomLanded = zoomSamples.filter((z) => z.heard && z.zoom.zoomNow >= 1.45);
  check(zoomAsked.length > 0 && zoomLanded.length > 0, `…behind the scenes the seat keeps the zoom AUTOZOOM would make: ×1.5 asked while heard in ${zoomAsked.length} readings, landed in ${zoomLanded.length}`);
  check(zoomSamples.every((z) => z.show && z.show.pushing === false), `the show pushes nobody in on a solo stage (${zoomSamples.filter((z) => z.show && !z.show.pushing).length} of ${zoomSamples.length} readings)`);
  const autozoomOnAtS = (samples[samples.length - 1]?.songMs ?? 12500) / 1000 + 2; // the song's time when the switch went on, for the file's checks below

  // ---- 5. The take: the review plays through the mix; the saved file has the singer half as big again ----
  await page.locator('[data-review]').waitFor({ timeout: (SONG_S + 40) * 1000 });
  const savedId = await until(() => page.locator('[data-review]').getAttribute('data-saved-id'), 60000);
  check(Boolean(savedId), `the take saved (${savedId})`);
  const review = page.locator('[data-review]');
  check((await review.locator('[data-mix-default]').count()) === 0, 'the review balance stands at the defaults (no Default button to press)');
  await review.locator('[data-review-play]').click();
  await wait(1500);
  const reviewPlaying = await page.evaluate(() => {
    const b = document.querySelector('[data-review] [data-review-play]');
    return Boolean(b && /Pause/.test(b.textContent || ''));
  });
  check(reviewPlaying, 'Play mix plays the take (the track and the vocal through the mix bus) — Pause is offered');
  // The review's timeline (24 Nov): forward and back by ten seconds, and anywhere on the bar, while it plays and while it is paused.
  const posAt = () => page.evaluate(() => Number(document.querySelector('[data-review-timeline] input[type=range]').value));
  const p0 = await posAt();
  await review.locator('[data-review-forward]').click();
  await wait(700);
  const p1 = await posAt();
  check(p1 >= p0 + 9000 && p1 <= p0 + 12000 && reviewPlaying, `forward 10 s while playing: ${(p0 / 1000).toFixed(1)} → ${(p1 / 1000).toFixed(1)} s, and it plays on`);
  await review.locator('[data-review-back]').click();
  await wait(500);
  const p2 = await posAt();
  check(p2 < p1 - 8000 && p2 >= 0, `back 10 s: ${(p1 / 1000).toFixed(1)} → ${(p2 / 1000).toFixed(1)} s`);
  await review.locator('[data-review-play]').click(); // pause
  await wait(400);
  const paused = await posAt();
  await wait(1200);
  check(Math.abs((await posAt()) - paused) < 100 && /Play mix/.test(await review.locator('[data-review-play]').innerText()), `Pause holds the position (${(paused / 1000).toFixed(1)} s) and offers Play mix`);
  await page.evaluate(() => {
    const r = document.querySelector('[data-review-timeline] input[type=range]');
    r.value = String(20000);
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait(300);
  const sought = await posAt();
  check(Math.abs(sought - 20000) < 300, `the bar moves the paused take to any point (${(sought / 1000).toFixed(1)} s)`);
  // The bar is there to see and to take hold of (16 Dec 13:33: the review's timeline had no bar — its styles were the stage's
  // alone — and its two times stood one over the other); the keys and the wheel move the take too.
  const bar = await page.evaluate(() => {
    const track = document.querySelector('[data-review-timeline] .timeline .track');
    const times = [...document.querySelectorAll('[data-review-timeline] .timeline > span')].map((s) => s.getBoundingClientRect());
    const tr = track?.getBoundingClientRect();
    const label = document.querySelector('[data-review-align]')?.previousElementSibling;
    const lr = label?.getBoundingClientRect();
    const line = label ? parseFloat(getComputedStyle(label).lineHeight) || 20 : 20;
    return { height: tr?.height ?? 0, width: tr?.width ?? 0, sameLine: times.length === 2 && Math.abs(times[0].top - times[1].top) < 4, labelLines: lr ? Math.round(lr.height / line) : 0, labelText: label?.textContent ?? '' };
  });
  check(bar.height >= 6 && bar.width >= 200 && bar.sameLine, `the review's bar is drawn (${bar.height} px high, ${Math.round(bar.width)} px wide) with the position and the length on one line beside it`);
  check(bar.labelLines === 1 && /^Vocal alignment/.test(bar.labelText), `"${bar.labelText}" stands on one line (${bar.labelLines}; it broke one word under the other before 16 Dec 13:33)`);
  await page.locator('[data-review] h2').click(); // the focus on nothing in particular
  await page.keyboard.press('ArrowRight');
  await wait(300);
  const keyed = await posAt();
  check(Math.abs(keyed - 25000) < 400, `→ moves the paused take five seconds on (${(keyed / 1000).toFixed(1)} s)`);
  await page.keyboard.press('Shift+ArrowLeft');
  await wait(300);
  const keyedBack = await posAt();
  check(Math.abs(keyedBack - 0) < 400, `Shift+← thirty seconds back, held at the start (${(keyedBack / 1000).toFixed(1)} s)`);
  await page.evaluate(() => {
    const r = document.querySelector('[data-review-timeline] input[type=range]');
    r.value = String(20000);
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait(200);
  const trackBox = await page.locator('[data-review-timeline] .timeline .track').boundingBox();
  await page.mouse.move(trackBox.x + trackBox.width / 2, trackBox.y + trackBox.height / 2);
  await page.mouse.wheel(0, 120);
  await wait(300);
  const wheeled = await posAt();
  check(Math.abs(wheeled - 25000) < 400, `a wheel notch over the bar moves it five seconds (${(wheeled / 1000).toFixed(1)} s)`);
  await page.keyboard.press('Space');
  await wait(600);
  check(/Pause/.test(await review.locator('[data-review-play]').innerText()), 'Space plays the take (Pause is offered)…');
  await page.keyboard.press('Space');
  await wait(400);
  check(/Play mix/.test(await review.locator('[data-review-play]').innerText()), '…and Space again pauses it');
  await page.evaluate(() => {
    const r = document.querySelector('[data-review-timeline] input[type=range]');
    r.value = String(20000);
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await wait(300);
  await review.locator('[data-review-play]').click(); // on from there
  await wait(1500);
  const resumed = await posAt();
  check(resumed > 20800 && resumed < 23500, `Play mix goes on from there (${(resumed / 1000).toFixed(1)} s after 1.5 s)`);
  await review.locator('[data-review-play]').click();
  check((await review.locator('[data-discard-take]').count()) === 1, 'Discard is offered beside Save while the take is only in Temp');
  // ---- 4b. The take made again after it was sung (16 Dec 22:46): the Sound sheet on the review re-makes the voice from the
  // dry original with the settings as they stand; the balance moved; Save re-mixes the video with the voice, the balance and
  // the alignment as they stand — the picture untouched, the soundtrack in the same place to the frame (checked below). ----
  const originalFile = path.join(out, 'take-original.webm');
  {
    const b64 = await page.evaluate(async () => {
      const v = document.querySelector('[data-review] video');
      const blob = await (await fetch(v.src)).blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return { type: blob.type, data: btoa(bin) };
    });
    writeFileSync(originalFile, Buffer.from(b64.data, 'base64'));
    check((await review.locator('[data-review-sound]').count()) === 1 && (await review.locator('[data-download-take]').count()) === 1, 'the review offers Sound (the take has its dry original) and Download');
    await review.locator('[data-review-sound]').click();
    await page.locator('[data-remake-voice]').waitFor({ timeout: 5000 });
    // Another preset: the chain's settings change; Apply renders the dry original through the chain, offline.
    const presets = page.locator('.sheet [role="listbox"][aria-label="Voice preset"] button');
    const nPresets = await presets.count();
    const wasOn = await page.locator('.sheet [role="listbox"][aria-label="Voice preset"] button.on').getAttribute('title').catch(() => '');
    for (let i = 0; i < nPresets; i++) {
      if ((await presets.nth(i).getAttribute('aria-selected')) !== 'true') {
        await presets.nth(i).click();
        break;
      }
    }
    check(nPresets > 1 && (await page.locator('.sheet [role="listbox"][aria-label="Voice preset"] button.on').getAttribute('title')) !== wasOn, `another preset chosen on the review (${nPresets} on offer)`);
    const t0 = Date.now();
    await page.locator('[data-remake-voice]').click();
    await page.locator('[data-voice-remade]').waitFor({ timeout: 120000 });
    check(true, `Apply re-made the voice from the dry original in ${((Date.now() - t0) / 1000).toFixed(1)} s (a ${SONG_S} s take; the rider stepped offline)`);
    await page.keyboard.press('Escape');
    await wait(300);
    // The re-made voice plays: Play mix, from the top, is heard (the mix's own levels say so).
    await page.evaluate(() => {
      const r = document.querySelector('[data-review-timeline] input[type=range]');
      r.value = String(2000);
      r.dispatchEvent(new Event('input', { bubbles: true }));
      r.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await review.locator('[data-review-play]').click();
    await wait(2500);
    check(/Pause/.test(await review.locator('[data-review-play]').innerText()), 'Play mix plays the re-made voice');
    await review.locator('[data-review-play]').click();
    // The Vocal up a step on the review: Save re-mixes the video with it (the button says so).
    await review.locator('[data-mix="vocalDb"] button[aria-label="Vocal in the recording up"]').click();
    check(/re-mix/.test(await review.locator('[data-save-take]').innerText()), `Save says it re-mixes the video (the voice re-made, the Vocal at ${await review.locator('[data-mix="vocalDb"]').getAttribute('data-db')} dB)`);
  }
  const tSave = Date.now();
  await review.getByRole('button', { name: /^Save/ }).click();
  await page.locator('[data-review][data-saved-state="kept"]').waitFor({ timeout: 240000 });
  check((await review.locator('[data-discard-take]').count()) === 0 && /Saved/.test(await review.locator('[data-save-take]').innerText()), `once saved, Discard is gone (a saved performance is never thrown away from here) and the button says Saved (the save with the re-mix took ${((Date.now() - tSave) / 1000).toFixed(0)} s)`);
  // The session log's `remix` line, read now — the page's log starts afresh at the next navigation (the Performances page
  // below): how the picture kept to the sound while it was re-recorded (remix.ts: the presented frames' time against the
  // sound's; the picture's rate nudged on the difference). Checked with the file in §4b.
  const remixLine = await page.evaluate(() => (window.__svDebugLog.text().split('\n').filter((l) => /\] remix: /.test(l)).pop() ?? '').replace(/^.*?\] remix: /, ''));
  await review.locator('[data-mix="vocalDb"] button[aria-label="Vocal in the recording down"]').click(); // the balance back where it was

  // ---- 5a. The take's files (15 Dec): the dry original beside the vocal, 24-bit; the capture record in the manifest; the copy written while singing gone ----
  {
    const rec = await readPerformance(page, savedId);
    check(Boolean(rec) && rec.vocal.bits === 16 && rec.dry && rec.dry.bits === 24, `the saved take holds the vocal (${rec?.vocal?.bits}-bit) and the dry original (${rec?.dry?.bits}-bit, ${rec?.dry?.bytes} bytes)`);
    check(Boolean(rec?.dry) && rec.dry.frames === rec.vocal.frames && rec.vocal.frames > SONG_S * 48000 * 0.9, `both files are the take's length: ${rec?.vocal?.frames} frames (${(rec?.vocal?.frames / 48000).toFixed(1)} s of a ${SONG_S} s song)`);
    const a = rec?.manifest?.audio;
    check(a && a.encoding.vocal.bits === 16 && a.encoding.dry?.bits === 24 && a.encoding.dry.sampleRate === 48000, `the manifest's capture record: vocal ${a?.encoding?.vocal?.bits}-bit, dry ${a?.encoding?.dry?.bits}-bit at ${a?.encoding?.dry?.sampleRate} Hz`);
    check(a && (a.latency.roundTripHow === 'measured' || a.latency.roundTripHow === 'reported') && a.latency.roundTripMs > 0 && a.latency.chainLatencyMs >= 0 && a.capture.quantumFrames === 128 && a.capture.chunkFrames === 4096, `…the latency figures: round trip ${a?.latency?.roundTripMs} ms (${a?.latency?.roundTripHow}${a?.latency?.measuredHow ? `, ${a.latency.measuredHow}` : ''}), chain ${a?.latency?.chainLatencyMs} ms, base ${a?.latency?.baseLatencyMs} ms; quantum ${a?.capture?.quantumFrames}, chunk ${a?.capture?.chunkFrames}`);
    check(a && a.capture.persistent === true, 'the take was written to disk as it was sung (recoverable after a closed page)');
    check(a && a.capture.input && a.capture.input.echoCancellation === false && a.capture.input.noiseSuppression === false && a.capture.input.autoGainControl === false, `the microphone as captured: a music-mode input (AEC ${a?.capture?.input?.echoCancellation}, NS ${a?.capture?.input?.noiseSuppression}, AGC ${a?.capture?.input?.autoGainControl}; ${a?.capture?.input?.channels} ch at ${a?.capture?.input?.sampleRate} Hz)`);
    console.log(`info the take's faults as recorded: ${a?.capture?.discontinuities?.length ?? '?'} discontinuities (overruns ${a?.capture?.overruns}, xruns ${a?.capture?.xruns}, stalls ${a?.capture?.stalls}) — a starved CI machine may stall; the singer is told`);
    const dryEntry = rec?.manifest?.files?.find((f) => f.name === 'dry.wav');
    check(dryEntry && dryEntry.size === rec.dry.bytes && /^[0-9a-f]{64}$/.test(dryEntry.sha256), `the manifest lists dry.wav (${dryEntry?.size} bytes, sha256 ${dryEntry?.sha256?.slice(0, 12)}…)`);
    const left = await page.evaluate(async () => {
      try {
        const root = await navigator.storage.getDirectory();
        const takes = await root.getDirectoryHandle('takes');
        const names = [];
        for await (const [n] of takes) names.push(n);
        return names;
      } catch {
        return [];
      }
    });
    check(left.length === 0, `the copy written while singing is gone once the take is saved (${left.length} left on disk)`);
  }
  // The saved performance in Performances: the player, and the frames.
  await page.goto(url('/studio/performances'), { waitUntil: 'networkidle' });
  // The takes list's ticks (16 Dec 19:23): a tick on every take, Select all, Delete selected (N) — the count follows the
  // ticks; nothing is deleted here (the take is measured below).
  {
    const rows = page.locator('[data-section="takes"] [data-take]');
    const n = await rows.count();
    check(n >= 1 && (await page.locator('[data-delete-selected]').count()) === 0, `the takes list (${n} take) shows no Delete selected while nothing is ticked`);
    await rows.first().locator('input.pick').check();
    check((await rows.first().getAttribute('data-picked')) === '1' && /Delete selected \(1\)/.test(await page.locator('[data-delete-selected]').innerText()), 'a ticked take: Delete selected (1) appears');
    await rows.first().locator('input.pick').uncheck();
    check((await page.locator('[data-delete-selected]').count()) === 0 && (await rows.first().getAttribute('data-picked')) === '0', 'unticked: Delete selected goes with it');
    await page.getByRole('checkbox', { name: 'Select all the takes shown' }).check();
    check(/Delete selected \(\d+\)/.test(await page.locator('[data-delete-selected]').innerText()) && (await page.locator('[data-section="takes"] [data-take][data-picked="1"]').count()) === n, `Select all: every take ticked, Delete selected (${n})`);
    await page.getByRole('checkbox', { name: 'Select all the takes shown' }).uncheck();
    check((await page.locator('[data-section="takes"] [data-take][data-picked="1"]').count()) === 0 && (await page.locator('[data-delete-selected]').count()) === 0, 'Select all unticked: every tick goes');
  }
  await page.getByRole('button', { name: /^Play CI Studio Song/ }).first().click();
  const perfVideo = page.locator('[data-perf-video]');
  await perfVideo.waitFor({ timeout: 60000 });
  // The file, frame by frame (every half second from 2 s on — the seat has settled by then): the smallest head is the
  // held frame (the phrase's breaks), the largest the push-in; the file itself goes to the output folder for a look.
  const frames = [];
  for (let at = 2; at < SONG_S - 1; at += 0.5) {
    const f = await videoFrame(page, '[data-perf-video]', at);
    if (f) frames.push({ at, ...f });
  }
  const withHead = frames.filter((f) => f.head);
  const smallest = withHead.reduce((a, f) => (!a || f.head.w < a.head.w ? f : a), null);
  const largest = withHead.reduce((a, f) => (!a || f.head.w > a.head.w ? f : a), null);
  const quietFrame = smallest;
  const savedHeadFrac = quietFrame?.head ? quietFrame.head.w / quietFrame.h : 0;
  check(withHead.length >= frames.length * 0.9 && frames.length > 30, `the saved file shows the singer in ${withHead.length} of ${frames.length} frames sampled (${quietFrame?.w}×${quietFrame?.h})`);
  console.log(`info the saved file's head widths: ${withHead.map((f) => `${f.at}s:${f.head.w}`).join(' ')}`);
  const soloRatio = liveHeadFrac ? savedHeadFrac / liveHeadFrac : 0;
  check(soloRatio > 1.1 && soloRatio < 1.4, `the saved performance draws the singer a quarter as big again as the live show stage (10 Dec: the whole head and the chest): the head is ${quietFrame?.head?.w} px wide on the ${quietFrame?.h} px frame (at ${quietFrame?.at} s, quiet) against ${strip?.head?.w} px on the strip's ${strip?.h} px (×${soloRatio.toFixed(2)}, expected ×1.25)`);
  check(Boolean(quietFrame?.head) && quietFrame.head.y > quietFrame.h * 0.015 && quietFrame.head.y < quietFrame.h * 0.4, `the head's crown sits near the top edge of the saved frame, inside it (row ${quietFrame?.head?.y} of ${quietFrame?.h}: the singer from the crown to the chest)`);
  // The fake person's skin runs from the crown down the neck (fake-person.mjs: the head 210 tall for 160 wide, the neck under it): the chin is about 1.3 head widths under the crown.
  const chinRow = quietFrame?.head ? Math.round(quietFrame.head.y + quietFrame.head.w * 1.31) : null;
  check(chinRow !== null && chinRow < quietFrame.h * 0.75, `…the whole head in the upper three quarters, the chest below it (the chin about row ${chinRow} of ${quietFrame?.h})`);
  // A solo saved file keeps the head one size from start to end, sung or not, switch or no switch (16 Dec 19:23: the
  // push-in is the show's with more than one singer on it; the switch went on at autozoomOnAtS and changed nothing here).
  const offFrames = withHead.filter((f) => f.at >= 2 && f.at < autozoomOnAtS - 1);
  const onFrames = withHead.filter((f) => f.at >= autozoomOnAtS + 1);
  const allMedian = median(withHead.map((f) => f.head.w));
  const allSpread = withHead.length ? Math.max(...withHead.map((f) => Math.abs(f.head.w - allMedian) / allMedian)) : 1;
  check(offFrames.length >= 10 && onFrames.length >= 10 && allSpread < 0.1, `the solo saved file keeps the head one size through the song (${withHead.length} frames: ${offFrames.length} before the Auto zoom switch at ${autozoomOnAtS.toFixed(1)} s, ${onFrames.length} after; ${allMedian} px, within ${(allSpread * 100).toFixed(0)} % — largest ${largest?.head?.w} px at ${largest?.at} s)`);
  // The file itself, for a look.
  {
    const b64 = await page.evaluate(async () => {
      const v = document.querySelector('[data-perf-video]');
      const blob = await (await fetch(v.src)).blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return { type: blob.type, data: btoa(bin) };
    });
    const takeFile = path.join(out, `take.${/mp4/.test(b64.type) ? 'mp4' : 'webm'}`);
    writeFileSync(takeFile, Buffer.from(b64.data, 'base64'));
    // The re-mixed file against the original (16 Dec 22:46): the same length, the picture the same (its head widths are
    // measured above), and the soundtrack in the same place — the two files' sound lines up at zero lag (the music is in
    // both; cross-correlation over the whole, 48 kHz mono) within a video frame.
    {
      const { decodeToPcm } = await import('./audio-measure.mjs');
      const a = decodeToPcm(originalFile, 48000);
      const b = decodeToPcm(takeFile, 48000);
      const probe = (f) => Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim());
      const da = probe(originalFile);
      const db = probe(takeFile);
      check(Number.isFinite(da) && Number.isFinite(db) && Math.abs(da - db) < 1.0, `the re-mixed file is the original's length (${db.toFixed(2)} s against ${da.toFixed(2)} s)`);
      // Correlate 1 s windows every 8 s over ±150 ms; the lag that wins most windows is the offset.
      const n = Math.min(a.length, b.length);
      const win = 48000;
      const maxLag = Math.round(0.15 * 48000);
      const lags = [];
      // The windows sit in the sung phrases (3.5, 15.5, 27.5 s): the voice's own transients are in both files at the same
      // moments (the re-made voice is the same singing through another preset); the music alone in a break correlates
      // at every 16th note (127 ms at this song's tempo) and says nothing.
      for (const startS of [3.5, 15.5, 27.5]) {
        const start = Math.round(startS * 48000);
        if (start + win + maxLag >= n || start - maxLag < 0) continue;
        let best = 0;
        let bestLag = 0;
        for (let lag = -maxLag; lag <= maxLag; lag += 24) {
          let sum = 0;
          for (let i = 0; i < win; i += 4) sum += a[start + i] * b[start + i + lag];
          if (sum > best) {
            best = sum;
            bestLag = lag;
          }
        }
        lags.push(bestLag);
      }
      const med = median(lags.map((l) => (l * 1000) / 48000));
      check(lags.length >= 2 && Math.abs(med) <= 40, `the re-mixed soundtrack sits where the original's did: ${med.toFixed(0)} ms off across ${lags.length} windows (${lags.map((l) => Math.round((l * 1000) / 48000)).join(', ')} ms; within a frame)`);
      let picture = null;
      try {
        picture = JSON.parse(remixLine).picture;
      } catch {
        /* no line */
      }
      console.log(`info the re-recording's picture against its sound: ${JSON.stringify(picture)}`);
      check(picture && picture.frames > 30 && Math.abs(picture.frameMeanMs) <= 40, `the re-recorded picture kept to the sound: the presented frames ${picture?.frameMeanMs} ms off on average over ${picture?.frames} frames (worst ${picture?.frameWorstMs}, ${picture?.seeks} seeks; the sound from ${picture?.fromMs} ms in)`);
    }
    // The saved file's sound, measured as broadcast measures it (ffmpeg's EBU R128): the whole at a record's loudness, the
    // sung phrases (1–7 s and 13–19 s of the fake microphone's loop, from Start) well over the breaks between them — the
    // voice in front of the music — and no sample near full scale (mixBus.ts MIX_TARGETS; the 22 Nov recording sat at
    // −13 LUFS with the voice adding nothing to the whole).
    const ebu = spawnSync('ffmpeg', ['-nostats', '-i', takeFile, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8' }).stderr; // (ffmpeg reports on stderr)
    const integrated = Number(/\n\s+I:\s+(-?[\d.]+) LUFS/.exec(ebu)?.[1]);
    const peak = Number(/\n\s+Peak:\s+(-?[\d.]+) dBFS/.exec(ebu)?.[1]);
    const shortTerm = [...ebu.matchAll(/t:\s*([\d.]+)\s+TARGET:[^\n]*?S:\s*(-?[\d.]+)/g)].map((m) => ({ t: Number(m[1]), s: Number(m[2]) }));
    const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
    const sung = mean(shortTerm.filter((x) => (x.t > 3 && x.t < 7) || (x.t > 15 && x.t < 19)).map((x) => x.s));
    const between = mean(shortTerm.filter((x) => (x.t > 9 && x.t < 12.5) || (x.t > 21 && x.t < 23.5)).map((x) => x.s));
    check(Number.isFinite(integrated) && integrated >= -13 && integrated <= -7, `PUBLISH MODE — the saved file plays at a record's loudness: ${integrated} LUFS integrated (true peak ${peak} dBFS)`);
    // 24 Nov: the music a quarter louder (−14 LUFS) at the owner's word, the voice at its ceiling: the phrases stand 4 LU and more over the breaks (plus the duck's 3 while sung).
    // 10 Dec: the music 1.2 dB louder (PUBLISH_MIX.trackLufs −12.8, the owner's +15 %; +1.5 with the Grand Studio's air on this
    // song) stands that much closer to the voice, and the sum sits on the final limiter while a phrase is sung: the phrases
    // 1.6–2.6 LU over the breaks on this run's machine (4.7 before 10 Dec) — the music ducks 4 dB under the voice, so the voice
    // itself is 5.6–6.6 dB over the ducked music. Wanted: 1.2 LU (the stable part of that spread) and the phrases at −11 or over.
    // 15 Dec: the music +20 % (−11.2) and following the voice ±20 % at the owner's asking — forward 1.6 dB in the breaks, back
    // 1.9 under a phrase: the breaks are 3.2 dB louder than on 10 Dec and the phrases carry 3.7 dB more music under the voice, so
    // the phrases stand only a little over the breaks now (the voice itself 3.6 LU over the ducked music: the audio lab's §6
    // measures that); wanted here: the phrases over the breaks at all, and at −11 or over.
    check(Math.abs(sung - between) <= 1.5 && sung >= -11, `the file holds together: the sung phrases at ${sung.toFixed(1)} LUFS short-term, the breaks between them at ${between.toFixed(1)} (${(sung - between).toFixed(1)} LU apart, within 1.5 either way; 15 Dec: the music 20 % back under the voice and 20 % forward in the breaks, so a phrase — the voice over the ducked music — and a break — the music alone, forward — land at the same loudness by design (±0.3 run to run); the voice's own standing over the music, 3.5–4.9 LU, is the lab's measure. 16 Dec: was "the phrases over the breaks", a coin toss at 0.0 ± 0.3)`);
    check(peak <= -0.5, `nothing near full scale in the file (true peak ${peak} dBFS: the bus's −1.5 ceiling and the AAC encoder's overshoot)`);
    // The track's speed in the file (24 Nov: "the track must keep its exact speed, no slowing, speeding or drift"): two stretches
    // of the saved file located in the song by its sweep (audio-measure.mjs) — the distance between them on the song's clock is
    // the distance between them in the file, to the millisecond.
    {
      const { decodeToPcm, locate } = await import('./audio-measure.mjs');
      const filePcm = decodeToPcm(takeFile);
      const songPcm = decodeToPcm(song);
      const seg = (from, len) => filePcm.subarray(Math.round(from * 48000), Math.round((from + len) * 48000));
      const [a, b] = [locate(seg(3, 5), songPcm, 48000), locate(seg(25, 5), songPcm, 48000)];
      const spanS = b.positionS - a.positionS;
      const driftMs = (spanS - 22) * 1000;
      check(a.r > 0.3 && b.r > 0.3 && Math.abs(driftMs) <= 15, `the track keeps its speed in the file: 22 s of the file is ${spanS.toFixed(3)} s of the song (drift ${driftMs.toFixed(1)} ms; the stretches matched r ${a.r.toFixed(2)} / ${b.r.toFixed(2)})`);
      // A clean start (10 Dec): the file begins a moment before the music — never the whole count-in — and that moment is
      // silent: the microphone enters the mix at the kickstart (the owner's 9 Dec file opened with 3.7 s of the microphone's
      // noises and the singer, lifted to the singing's level). The song's 0 lies `preRoll` into the file (by the sweep).
      const preRollS = 3 - a.positionS;
      const dbOf = (x) => 20 * Math.log10(Math.sqrt(x.reduce((acc, v) => acc + v * v, 0) / Math.max(1, x.length)) + 1e-9);
      const quietDb = preRollS > 0.3 ? dbOf(seg(0.02, preRollS - 0.25)) : NaN; // the voice is in from 0.15 s before the beat (showRecorder.ts VOCAL_ARM_BEFORE_S)
      check(preRollS >= 0.05 && preRollS <= 1.6, `a clean start: the file begins ${preRollS.toFixed(2)} s before the music (a moment, not the count-in)`);
      check(Number.isFinite(quietDb) && quietDb < -50, `a clean start: that moment is silent — ${quietDb.toFixed(1)} dBFS before the music (the microphone enters the mix at the kickstart)`);
    }
  }
  check(Boolean(quietFrame?.shown) && quietFrame.shown.h >= quietFrame.win.h * 0.45 && quietFrame.shown.bottom <= quietFrame.win.h, `the Performances player uses the window: ${quietFrame?.shown?.w}×${quietFrame?.shown?.h} shown in a ${quietFrame?.win?.w}×${quietFrame?.win?.h} window, inside it`);
  check(Boolean(quietFrame) && Math.abs(quietFrame.shown.w / quietFrame.shown.h - quietFrame.w / quietFrame.h) < 0.05, `…at the file's own aspect (${quietFrame?.w}:${quietFrame?.h})`);
  await page.screenshot({ path: path.join(out, 'studio-06-performance.png') });
  await page.keyboard.press('Escape');

  // The count-in sung through (10 Dec): a microphone that sings through its count-in (this browser's fake voice sings
  // from the first second of every capture) answers no click cleanly — nothing measured, nothing remembered.
  await page.evaluate(() => localStorage.setItem('sv.settings.app', JSON.stringify({ ...JSON.parse(localStorage.getItem('sv.settings.app') || '{}'), countIn: true })));
  await page.goto(url(`/studio/sing/${trackId}`), { waitUntil: 'networkidle' });
  await page.evaluate(() => localStorage.removeItem('sv.audio.rtt'));
  await page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Start singing' }).click();
  await page.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
  await wait(5000);
  const busy = await page.evaluate(() => ({ result: window.__svEngine.countIn.value?.result ?? null, remembered: localStorage.getItem('sv.audio.rtt'), heard: document.querySelector('[data-listening-chip]')?.dataset.listeningHeard ?? null }));
  check(busy.result !== null && busy.result.roundTripMs === null && busy.remembered === null, `a microphone that sings through the count-in measures nothing: ${JSON.stringify(busy.result)}`);
  check(busy.heard === null, `…and its clicks were not heard back out of any speakers (16 Dec: the chip ${busy.heard ?? 'says nothing of it'})`);
  await page.locator('[data-cancel-take]').click();
  await page.locator('.toast', { hasText: /Take cancelled/ }).waitFor({ timeout: 15000 });

  // ======== 5d. Speakers or headphones (16 Dec): on speakers the microphone is captured with echo cancellation and Hear
  //              myself is off; said from the stage's chip, the microphone follows at once; the stage's Sound sheet carries
  //              the track the singer hears and the recording's balance stays on the review ========
  {
    // A save from before 16 Dec: "I'm on speakers" ticked, the stage's Track volume pushed to +21 dB — the tick becomes the
    // speakers choice, the balance goes back to 0 once (mixV5), and the controls' reach is ±12 from here on.
    await page.evaluate(() => {
      const { output: _o, mixV5: _m, ...rest } = JSON.parse(localStorage.getItem('sv.settings.app') || '{}');
      localStorage.setItem('sv.settings.app', JSON.stringify({ ...rest, countIn: false, echoCancellation: true, trackDb: 21, vocalDb: 16.5 }));
    });
    // …and the sound settings as the owner's Drive copy had them on 16 Dec 13:33 — every level at its limit, no mark (`levelsV6`):
    // a copy from anywhere without the mark gets the reset when it is read, and comes out stamped now (the newer one from here).
    await page.evaluate(() => {
      const { levelsV6: _l, ...rest } = JSON.parse(localStorage.getItem('sv.settings.audio') || '{}');
      localStorage.setItem('sv.settings.audio', JSON.stringify({ ...rest, monitor: true, monitorDb: 19.5, backingGain: 1.995, params: { ...(rest.params || {}), inGain: 2.5, outGain: 8.5 }, updatedAt: '2026-12-16T09:07:21.403Z' }));
    });
    await page.goto(url(`/studio/sing/${trackId}`), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    const migrated = await page.evaluate(() => JSON.parse(localStorage.getItem('sv.settings.app') || '{}'));
    check(migrated.output === 'speakers' && migrated.mixV5 === true && migrated.trackDb === 0 && migrated.vocalDb === 0 && !('echoCancellation' in migrated), `an older save migrated: "I'm on speakers" → listening on ${migrated.output}; the +21 / +16.5 dB balance back to ${migrated.trackDb} / ${migrated.vocalDb} once (mixV5 ${migrated.mixV5})`);
    const levels = await page.evaluate(() => JSON.parse(localStorage.getItem('sv.settings.audio') || '{}'));
    check(levels.levelsV6 === true && levels.monitorDb === 0 && Math.abs(levels.backingGain - 0.85) < 0.01 && levels.params?.inGain === 0 && levels.params?.outGain === 0 && levels.monitor === true && levels.updatedAt > '2026-12-16T09:07:21.403Z', `the sound settings without the mark: every level back to its default once (voice in the ears ${levels.monitorDb} dB, track ${levels.backingGain}, chain in / out ${levels.params?.inGain} / ${levels.params?.outGain}; Hear myself kept ${levels.monitor}), the copy stamped now (${levels.updatedAt}) so an older Drive copy never brings the levels back (levelsV6 ${levels.levelsV6})`);
    await page.getByRole('button', { name: 'Start singing' }).click();
    await page.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    await wait(2500);
    const sp = await page.evaluate(() => ({ chip: document.querySelector('[data-listening-chip]')?.dataset.listeningChip, aec: window.__svEngine.inputInfo.value?.echoCancellation ?? null, hear: document.querySelector('[data-hear-myself]')?.dataset.hearMyself, hearDisabled: document.querySelector('[data-hear-myself]')?.disabled, monitorGain: window.__svEngine.monitor.gain.value, aecWanted: window.__svEngine.aecWanted }));
    check(sp.chip === 'speakers' && sp.aec === false && sp.aecWanted === false, `on speakers: the chip says speakers, the microphone captured WITHOUT echo cancellation (16 Dec late: the browser's canceller thins the voice while the music plays — a switch, off by default; AEC ${sp.aec})`);
    check(sp.hear === 'off' && sp.hearDisabled === true && sp.monitorGain < 0.01, `…and Hear myself off and out of reach (button ${sp.hear}, disabled ${sp.hearDisabled}; the monitor at ${sp.monitorGain.toFixed(3)}) though the setting is on`);
    // The echo-cancellation switch on the Sound sheet (speakers only): ticked, the microphone is captured again with it; unticked, without.
    await page.getByRole('button', { name: 'Sound' }).click();
    await page.locator('[data-echo-cancel] input').waitFor({ timeout: 10000 });
    await page.locator('[data-echo-cancel] input').check();
    const aecOn = await until(async () => {
      const r = await page.evaluate(() => ({ aec: window.__svEngine.inputInfo.value?.echoCancellation ?? null, wanted: window.__svEngine.aecWanted, setting: JSON.parse(localStorage.getItem('sv.settings.app') || '{}').echoCancel, sw: document.querySelector('[data-echo-cancel]')?.dataset.echoCancel }));
      return r.aec === true && r.wanted === true ? r : null;
    }, 15000);
    check(aecOn !== null && aecOn.setting === true && aecOn.sw === 'on', `the echo-cancellation switch ticked: the microphone captured again with it (${JSON.stringify(aecOn)})`);
    await page.locator('[data-echo-cancel] input').uncheck();
    const aecOff = await until(async () => {
      const r = await page.evaluate(() => ({ aec: window.__svEngine.inputInfo.value?.echoCancellation ?? null, wanted: window.__svEngine.aecWanted, setting: JSON.parse(localStorage.getItem('sv.settings.app') || '{}').echoCancel }));
      return r.aec === false && r.wanted === false ? r : null;
    }, 15000);
    check(aecOff !== null && aecOff.setting === false, `…unticked: without it again (${JSON.stringify(aecOff)})`);
    await page.keyboard.press('Escape');
    await page.locator('[data-listening-chip]').click(); // "I'm on headphones"
    const hp = await until(async () => {
      const r = await page.evaluate(() => ({ chip: document.querySelector('[data-listening-chip]')?.dataset.listeningChip, aec: window.__svEngine.inputInfo.value?.echoCancellation ?? null, hear: document.querySelector('[data-hear-myself]')?.dataset.hearMyself, monitorGain: window.__svEngine.monitor.gain.value, choice: JSON.parse(localStorage.getItem('sv.settings.app') || '{}').output }));
      return r.chip === 'headphones' && r.aec === false && r.hear === 'on' && r.monitorGain > 0.5 ? r : null;
    }, 15000);
    check(hp !== null && hp.choice === 'headphones', `the chip tapped: headphones — the microphone captured again without echo cancellation, Hear myself back, the choice kept (${JSON.stringify(hp)})`);
    // The loop watch (16 Dec): the song playing, the fake microphone singing its own voice — the track is not found in it
    // (nothing of the speakers reaches this browser's microphone), so headphones it stays and no "speakers · heard".
    const loop = await until(async () => {
      const r = await page.evaluate(() => ({ report: window.__svEngine.loopReport.value, heard: document.querySelector('[data-listening-chip]')?.dataset.listeningHeard ?? null, chip: document.querySelector('[data-listening-chip]')?.dataset.listeningChip }));
      return r.report && r.report.refDb > -60 && r.report.micDb > -70 ? r : null; // a report with the song playing and the voice in the microphone
    }, 25000);
    check(loop !== null && loop.report.corr < 0.2 && loop.heard === null && loop.chip === 'headphones', `the loop watch hears nothing of the speakers in this microphone: correlation ${loop?.report?.corr} at ${loop?.report?.lagMs} ms (the top of the band ${loop?.report?.hf}; the track at ${loop?.report?.refDb} dBFS, the microphone at ${loop?.report?.micDb}), the chip still ${loop?.chip}${loop?.heard ? ` · ${loop.heard}` : ''}`);
    // The loop look (16 Dec late): Hear myself on, the voice monitor going out — no room between them here, so the verdict
    // (audio/loopVerdict.ts) never hears a loop; the reading itself may touch a note's own period, which is why it is a verdict.
    const selfLook = await until(async () => {
      const r = await page.evaluate(() => ({ report: window.__svEngine.loopReport.value, monitor: window.__svEngine.monitor.gain.value, roars: window.__svEngine.roars.value }));
      return r.report && r.report.selfDb > -70 && r.monitor > 0.5 ? r : null; // (a report with the monitor's voice in it)
    }, 25000);
    check(selfLook !== null && selfLook.roars === 0, `…and the loop look hears no loop in it with Hear myself on: self ${selfLook?.report?.self} at ${selfLook?.report?.selfLagMs} ms (the monitor's top band at ${selfLook?.report?.selfDb} dBFS), ${selfLook?.roars} loops heard`);
    await page.locator('[data-cancel-take]').click();
    await page.locator('.toast', { hasText: /Take cancelled/ }).waitFor({ timeout: 15000 });
    await page.goto(url(`/studio/sing/${trackId}`), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'Sound' }).click();
    const sheet = await page.evaluate(() => ({ ears: document.querySelector('[data-what-you-hear] [data-mix="backingGain"]') !== null, voice: document.querySelector('[data-what-you-hear] [data-mix="monitorDb"]') !== null, recordingBalance: document.querySelector('[data-mix="trackDb"]') !== null, choice: document.querySelector('[data-listening-choice]') !== null }));
    check(sheet.ears && sheet.voice && !sheet.recordingBalance && sheet.choice, `the stage's Sound sheet: the track you hear and your voice in your ears first (${sheet.ears}, ${sheet.voice}), the listening choice (${sheet.choice}), the recording's balance not here (${!sheet.recordingBalance}: it sits on the review)`);
    await page.locator('[data-mix="backingGain"] [aria-label$=" up"]').click();
    const bumped = await page.evaluate(() => ({ db: Number(document.querySelector('[data-mix="backingGain"]')?.dataset.db), gain: JSON.parse(localStorage.getItem('sv.settings.audio') || '{}').backingGain }));
    check(bumped.db === 0 && Math.abs(bumped.gain - 1) < 0.01, `the track you hear, stepped up once from its 85 % start: ${bumped.db} dB (backingGain ${bumped.gain?.toFixed(3)})`);
    await page.keyboard.press('Escape');
    await page.evaluate(() => localStorage.setItem('sv.settings.app', JSON.stringify({ ...JSON.parse(localStorage.getItem('sv.settings.app') || '{}'), output: 'auto' })));
    await page.evaluate(() => localStorage.setItem('sv.settings.audio', JSON.stringify({ ...JSON.parse(localStorage.getItem('sv.settings.audio') || '{}'), backingGain: 0.85 })));
  }

  // ======== 5c. A page closed mid-take (15 Dec): the take written while singing is offered back on the Studio page, and saves ========
  {
    await page.evaluate(() => localStorage.setItem('sv.settings.app', JSON.stringify({ ...JSON.parse(localStorage.getItem('sv.settings.app') || '{}'), countIn: false })));
    await page.goto(url(`/studio/sing/${trackId}`), { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    await page.getByRole('button', { name: 'Start singing' }).click();
    await page.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    await wait(7000);
    const sungMs = await page.evaluate(() => window.__svEngine.player.positionMs());
    await page.reload({ waitUntil: 'networkidle' }); // the page gone mid-song (the leave-page dialog is accepted)
    await page.goto(url('/studio'), { waitUntil: 'networkidle' });
    const banner = page.locator('[data-unfinished-takes]');
    check((await until(() => banner.count(), 15000)) !== null && (await banner.getAttribute('data-unfinished-takes')) === '1', `the Studio page offers the unfinished take back (${await banner.getAttribute('data-unfinished-takes')} listed) after ${(sungMs / 1000).toFixed(1)} s sung`);
    const line = await banner.locator('[data-unfinished-take] .s').first().innerText();
    check(/CI Studio Song/.test(await banner.innerText()) && /sung/.test(line), `…named for the song, with how much was sung: ${line}`);
    await banner.locator('[data-recover-save]').click();
    await page.locator('.toast', { hasText: /Saved the unfinished take/ }).waitFor({ timeout: 60000 });
    check((await page.locator('[data-unfinished-takes]').count()) === 0, 'Save: the take is a performance now and the offer is gone');
    const recovered = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('singersvoice');
          req.onsuccess = () => {
            const tx = req.result.transaction('performances', 'readonly');
            const all = tx.objectStore('performances').getAll();
            tx.oncomplete = () => resolve((all.result ?? []).filter((r) => /Recovered/.test(r.manifest.notes)).map((r) => ({ id: r.manifest.performanceId, state: r.manifest.state, durationMs: r.manifest.durationMs, vocalBytes: r.vocal.size, dryBytes: r.dry ? r.dry.size : null, vocalOffsetMs: r.manifest.timeline.vocalOffsetMs, latencyCompMs: r.manifest.timeline.latencyCompMs, persistent: r.manifest.audio?.capture?.persistent })));
            tx.onerror = () => resolve(null);
          };
          req.onerror = () => resolve(null);
        }),
    );
    const rp = recovered?.[0];
    check(recovered?.length === 1 && rp.state === 'kept', `the recovered take is a kept performance (${rp?.id})`);
    check(rp && rp.durationMs >= sungMs - 1500 && rp.durationMs <= sungMs + 2500, `…as long as was sung: ${rp?.durationMs} ms (${Math.round(sungMs)} ms sung when the page went)`);
    const vocalFrames = rp ? (rp.vocalBytes - 44) / 2 : 0;
    check(rp && vocalFrames >= ((sungMs - 1500) / 1000) * 48000 && rp.dryBytes === 44 + vocalFrames * 3, `…its vocal ${vocalFrames} frames (16-bit) and its dry original the same length (24-bit, ${rp?.dryBytes} bytes)`);
    check(rp && rp.latencyCompMs > 0 && rp.vocalOffsetMs < 0, `…aligned as the page would have aligned it: vocal offset ${rp?.vocalOffsetMs} ms, latency compensation ${rp?.latencyCompMs} ms`);
    await page.goto(url('/studio/performances'), { waitUntil: 'networkidle' });
    check((await page.getByRole('button', { name: /^Play CI Studio Song/ }).count()) >= 2, 'Performances lists it beside the first take');
  }
  await alice.ctx.close(); // done with this browser context: one page fewer while the frozen camera below is timed

  // ======== 5b. A frozen camera: found within seconds, restarted by itself — the camera alone, the voice and the song untouched ========
  // The camera is swapped mid-song for a stream that presents the same picture over and over (a canvas drawing one frame of the
  // fake person 15 times a second: the frames flow, the pixels never change — exactly what a camera driver frozen on a frame
  // looks like). localFeed.ts calls it frozen on its pixels within PIXELS_STILL_AFTER seconds, Sing.tsx restarts the camera
  // (capture.ts: closed and opened again, one video-only capture), and the microphone, the recorder and the song go on.
  {
    const cam = await person('cam');
    const camTrack = await importSong(cam);
    const pg = cam.page;
    await pg.goto(url(`/studio/sing/${encodeURIComponent(camTrack)}`), { waitUntil: 'networkidle' });
    await pg.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    check((await waitForModel(pg)) !== null, 'frozen camera: the model runs on the stage');
    await seatHeld(pg);
    await pg.getByRole('button', { name: 'Start singing' }).click();
    await pg.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    await wait(3000);
    const before = await pg.evaluate(() => ({ gum: window.__gum.length, cameraId: window.__svCamera.stream && window.__svCamera.stream.id, micOpen: window.__svEngine.micOpen.value, recording: Boolean(window.__svEngine.recorder && window.__svEngine.recorder.recording), playing: Boolean(window.__svEngine.player && window.__svEngine.player.playing), health: window.__svFeed.health, frame: window.__svFeed.frame }));
    check(before.health === 'ok' && before.micOpen && before.recording && before.playing, `before the freeze: the camera ${before.health}, the microphone open, the recorder recording, the song playing`);
    // The health is logged as it changes (the stage's own handler still runs after): 'frozen' lasts only until the fresh camera attaches, a second or so — too short to be caught by polling on a busy machine.
    await pg.evaluate(() => {
      const feed = window.__svFeed;
      const prev = feed.onHealth;
      window.__healthLog = [];
      feed.onHealth = (h) => {
        window.__healthLog.push({ at: Date.now(), h });
        if (prev) prev(h);
      };
    });
    const frozeAt = Date.now();
    await pg.evaluate(() => {
      const feed = window.__svFeed;
      const v = feed.video;
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(v, 0, 0);
      const snap = document.createElement('canvas');
      snap.width = c.width;
      snap.height = c.height;
      snap.getContext('2d').drawImage(c, 0, 0);
      const stream = c.captureStream(15);
      window.__svFrozen = { stream, timer: setInterval(() => ctx.drawImage(snap, 0, 0), 66) };
      feed.attach(stream, true);
    });
    const frozen = await until(() => pg.evaluate(() => window.__healthLog.find((e) => e.h === 'frozen')?.at ?? null), 15000);
    const frozenAfterS = frozen ? (frozen - frozeAt) / 1000 : null;
    check(frozen !== null && frozenAfterS <= 7, `the frozen camera is found in ${frozenAfterS === null ? 'never' : `${frozenAfterS.toFixed(1)} s`} (its pixels still: localFeed.ts PIXELS_STILL_AFTER)`);
    if (frozen === null || frozenAfterS > 7) console.log(`info the camera's health since the freeze: ${JSON.stringify(await pg.evaluate((t) => window.__healthLog.map((e) => `${((e.at - t) / 1000).toFixed(1)}s ${e.h}`), frozeAt))} — ${await pg.evaluate(() => window.__svFeed.cameraLine)}`);
    // The restart: a new camera stream (not the frozen one), the health back to ok, frames flowing on the strip.
    const restarted = await until(() => pg.evaluate(() => (window.__svCamera.stream && window.__svCamera.stream.id !== window.__svFrozen.stream.id && window.__svFeed.health === 'ok' ? Date.now() : null)), 15000);
    const restartedAfterS = restarted ? (restarted - frozeAt) / 1000 : null;
    check(restarted !== null && restartedAfterS <= 12, `…and restarted by itself: a fresh camera, the health ok again, ${restartedAfterS === null ? 'never' : `${restartedAfterS.toFixed(1)} s after the freeze`}`);
    await wait(2500);
    const after = await pg.evaluate(() => ({ gum: window.__gum.slice(-1)[0], gums: window.__gum.length, cameraId: window.__svCamera.stream && window.__svCamera.stream.id, micOpen: window.__svEngine.micOpen.value, recording: Boolean(window.__svEngine.recorder && window.__svEngine.recorder.recording), playing: Boolean(window.__svEngine.player && window.__svEngine.player.playing), ctxState: window.__svEngine.ctx.state, health: window.__svFeed.health, frame: window.__svFeed.frame, line: window.__svFeed.cameraLine }));
    check(after.gums === before.gum + 1 && after.gum.video && !after.gum.audio, `the restart was one video-only capture (${after.gums - before.gum} capture${after.gums - before.gum === 1 ? '' : 's'}, the last ${after.gum && after.gum.video ? 'video' : ''}${after.gum && after.gum.audio ? '+audio' : ''}): the microphone was never touched`);
    check(after.micOpen && after.recording && after.playing && after.ctxState === 'running', `the voice and the song went on through it: the microphone open, the recorder recording, the song playing, the audio context ${after.ctxState}`);
    check(after.frame > before.frame && after.health === 'ok', `the picture flows again after the restart (${after.frame - before.frame} frames since; ${after.line})`);
    // The session log tells the story (16 Dec 15:48): the freeze, the restart, the fresh camera attached and playing, the health back.
    const camLog = await pg.evaluate(() => window.__svDebugLog.text());
    const camEvents = (camLog.match(/cam: \{[^\n]*/g) || []).map((l) => l.slice(0, 90));
    check(/cam: \{"what":"attached"/.test(camLog) && /cam: \{"what":"played"/.test(camLog) && /cam: \{"what":"health","health":"frozen","by":"pixels"/.test(camLog) && /cam: \{"restart":true/.test(camLog) && /cam: \{"restarted":true/.test(camLog) && /cam: \{"what":"health","health":"ok"/.test(camLog), `…and the session log has the camera attached and playing, the freeze (by its pixels), the restart and the health back: ${camEvents.slice(-6).join(' | ')}`);
    await pg.evaluate(() => clearInterval(window.__svFrozen.timer));
    await pg.getByRole('button', { name: 'Finish' }).click();
    await pg.locator('[data-review]').waitFor({ timeout: 60000 });
    // The vocal recorded through the freeze and the restart is whole: a WAV of the take's length (16-bit mono at 48 kHz: 96 bytes a millisecond).
    const review = await pg.locator('[data-review]').innerText();
    const m = /(\d+):(\d\d) · vocal ([\d.]+) MB WAV/.exec(review);
    const tookS = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
    const wavS = m ? (Number(m[3]) * 1048576) / 96000 : NaN;
    // (the recorder runs from before the song's first beat — the lead-in and the moment before Start — so the WAV is a little longer than the take, never shorter)
    check(m !== null && wavS >= tookS - 0.3 && wavS <= tookS + 4, `the take's vocal is whole: ${wavS.toFixed(1)} s of WAV for a take of ${tookS} s (no gap at the restart)`);
    await pg.screenshot({ path: path.join(out, 'studio-05b-frozen-camera-review.png') });
    // Cancel (24 Nov): on the stage before Start, a way back (Cancel, Home); during a take, Cancel stops everything and throws it away — no review, nothing saved.
    await pg.getByRole('button', { name: 'Sing again' }).click();
    await pg.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    check((await pg.locator('[data-cancel-stage]').count()) === 1 && /\/studio\/sing/.test((await pg.locator('[data-cancel-stage]').getAttribute('href')) ?? '') && (await pg.locator('[data-home]').count()) === 1, 'before Start: Cancel (back to the track list) and Home are on the stage');
    await pg.getByRole('button', { name: 'Start singing' }).click();
    await pg.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    await wait(2500);
    check((await pg.locator('[data-cancel-take]').count()) === 1 && (await pg.locator('[data-cancel-home]').count()) === 1, 'during the take: a plain Cancel beside Finish, and Home (16 Dec: both stop, throw the take away and leave the stage)');
    await pg.locator('[data-cancel-take]').click(); // (the dialog is accepted by the page's handler)
    await pg.locator('.toast', { hasText: /Take cancelled/ }).waitFor({ timeout: 15000 });
    await pg.waitForURL(/\/studio\/sing\/?(\?.*)?$/, { timeout: 15000 }); // the stage left: the track list
    const cancelled = await pg.evaluate(() => ({ review: document.querySelector('[data-review]') !== null, stage: document.querySelector('[data-cancel-stage]') !== null || document.querySelector('[data-cancel-take]') !== null, playing: Boolean(window.__svEngine.player && window.__svEngine.player.playing), recording: Boolean(window.__svEngine.recorder && window.__svEngine.recorder.recording) }));
    check(!cancelled.review && !cancelled.stage && !cancelled.playing && !cancelled.recording, 'Cancel during the take: the song and the recorder stopped, no review, the stage left for the track list');
    await cam.ctx.close();
  }

  // ======== 6. The permissions ========
  // A phone that says it is an iPhone: the camera comes WITH the microphone at the stage's entry (one question), the
  // engine takes that microphone at Start (nothing asked), the next song reuses it (nothing asked).
  const iphone = await person('iphone', { viewport: { width: 390, height: 844 }, mobile: true, ua: pw.devices['iPhone 13'].userAgent });
  const iTrack = await importSong(iphone);
  await iphone.page.goto(url(`/studio/sing/${encodeURIComponent(iTrack)}`), { waitUntil: 'networkidle' });
  await iphone.page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
  await wait(2500);
  const iEntry = await gumCalls(iphone.page);
  check(iEntry.length === 1 && iEntry[0] === 'audio+video', `iPhone: ONE capture at the stage's entry, camera and microphone together (${iEntry.join(', ') || 'none'})`);
  await iphone.page.getByRole('button', { name: 'Start singing' }).click();
  await iphone.page.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
  await wait(3000);
  const iStart = await gumCalls(iphone.page);
  check(iStart.length === 1, `iPhone: Start asked for nothing — the engine took the camera's microphone (${iStart.length} capture in all)`);
  const iMeter = await until(async () => ((await stageNow(iphone.page)).heard ? true : null), 12000);
  check(iMeter !== null, 'iPhone: the adopted microphone is heard (the meter runs and the seat hears the singer)');
  await iphone.page.getByRole('button', { name: 'Finish' }).click();
  await iphone.page.locator('[data-review]').waitFor({ timeout: 60000 });
  await iphone.page.getByRole('button', { name: 'Sing again' }).click();
  await iphone.page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
  await wait(1000);
  await iphone.page.getByRole('button', { name: 'Start singing' }).click();
  await iphone.page.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
  await wait(2000);
  const iSecond = await gumCalls(iphone.page);
  check(iSecond.length === 1, `iPhone: the next song asked for nothing either — the parked microphone sings again (${iSecond.length} capture in all)`);
  await iphone.page.screenshot({ path: path.join(out, 'studio-07-iphone-stage.png') });
  await iphone.page.getByRole('button', { name: 'Finish' }).click();
  await iphone.page.locator('[data-review]').waitFor({ timeout: 60000 });
  // Away from the stage the capture is let go: the camera light goes off.
  await iphone.page.goto(url('/studio'), { waitUntil: 'networkidle' });
  await iphone.ctx.close();

  // The setup's one question for both: Allow both → one getUserMedia for camera + microphone, the step ticked. (A browser
  // that has not been asked yet: no permissions granted up front; the fake UI says yes when asked.)
  const fresh = await person('fresh', { permissions: [] });
  await fresh.page.evaluate(() => localStorage.setItem('sv.settings.app', JSON.stringify({ onboarded: false, countIn: false, cameraOn: true, socialOffer: false })));
  await fresh.page.goto(url('/setup'), { waitUntil: 'networkidle' });
  const step = fresh.page.locator('[data-media-step]');
  await step.waitFor({ timeout: 30000 });
  check((await step.getAttribute('data-media-step')) !== 'ok', 'the setup has the Camera & microphone step, not yet answered');
  await fresh.page.locator('[data-allow-media]').click();
  check((await until(async () => ((await step.getAttribute('data-media-step')) === 'ok' ? true : null), 15000)) !== null, 'Allow both: the step is ticked');
  const setupGum = await gumCalls(fresh.page);
  check(setupGum.length === 1 && setupGum[0] === 'audio+video', `…with ONE question for both (${setupGum.join(', ')})`);
  check(Boolean((await fresh.page.evaluate(() => JSON.parse(localStorage.getItem('sv.settings.app')).mediaAskedAt))), 'the setup remembers that the question was put (mediaAskedAt)');
  await fresh.page.screenshot({ path: path.join(out, 'studio-08-setup-media.png') });
  await fresh.page.getByRole('button', { name: 'Go to my stage' }).click();
  await fresh.page.waitForURL(/\/home/);
  await fresh.ctx.close();
  // Settings says what the browser holds (a browser that allows both).
  const settled2 = await person('settled');
  await settled2.page.goto(url('/settings'), { waitUntil: 'networkidle' });
  await settled2.page.locator('[data-permission]').first().waitFor({ timeout: 15000 });
  const perms = await settled2.page.evaluate(() => [...document.querySelectorAll('[data-permission]')].map((e) => `${e.dataset.permission}:${e.dataset.permissionState}`));
  check(perms.includes('microphone:granted') && perms.includes('camera:granted'), `Settings shows the browser's word: ${perms.join(', ')}`);
  await settled2.ctx.close();

  // A browser that blocks the camera: the stage says so, with the way back; Settings says blocked.
  const blocked = await person('blocked', {
    init: () => {
      const md = navigator.mediaDevices;
      const gum = md.getUserMedia.bind(md);
      md.getUserMedia = async (c) => {
        if (c && c.video) throw new DOMException('Permission denied', 'NotAllowedError');
        return gum(c);
      };
      const q = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = async (d) => (d && d.name === 'camera' ? { state: 'denied', addEventListener() {}, removeEventListener() {} } : q(d));
    },
  });
  const bTrack = await importSong(blocked);
  await blocked.page.goto(url(`/studio/sing/${encodeURIComponent(bTrack)}`), { waitUntil: 'networkidle' });
  await blocked.page.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
  const camNote = await until(() => blocked.page.locator('[data-cam-blocked]').textContent().catch(() => null), 15000);
  check(Boolean(camNote) && /lock|address bar|Allow/.test(camNote), `the stage says the camera is blocked, with the way back: "${(camNote || '').slice(0, 90)}…"`);
  await blocked.page.getByRole('button', { name: 'Start singing' }).click();
  await blocked.page.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
  check(true, 'a blocked camera never costs the song: the take runs with the microphone');
  await blocked.page.screenshot({ path: path.join(out, 'studio-09-camera-blocked.png') });
  await blocked.page.getByRole('button', { name: 'Finish' }).click();
  await blocked.page.locator('[data-review]').waitFor({ timeout: 60000 });
  await blocked.page.goto(url('/settings'), { waitUntil: 'networkidle' });
  // 8. The count-in answered (10 Dec): a browser whose microphone "counts along" — a quiet moment, then three words 1.2 s
  //    apart, as a singer saying 3 · 2 · 1 with the clicks — measures the round trip before the music: the three answers
  //    agree, the recording's hold on the track takes the figure before the kickstart, the device remembers it, the singer
  //    is told. (The main browser's microphone sings through the count-in: busy, nothing measured — checked below too.)
  {
    const counting = path.join(work, 'fake-counting.wav');
    // Start captures the microphone anew (openMicWithCamera), and Chrome's fake microphone plays its file from the top
    // at every capture: the words land 0.8, 2.0 and 3.2 s into the capture, 0.25 s each — the clicks sound at +0.15,
    // +1.35, +2.55 s after the start's own moment (the capture 0.2–0.6 s earlier on this machine once the song's buffer
    // and the layers are warm), so each word answers its click some 0.2–0.7 s later, as a singer saying 3 · 2 · 1
    // would; then a phrase from 5 s, as the song plays. The expected lag is worked out from the capture's own time
    // (the file runs from about when the capture's promise resolves — measured some 140 ms before it).
    const word = (at) => `between(t,${at},${at + 0.25})`;
    const WORD_AT_S = 0.8;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='0.3*(${word(WORD_AT_S)}+${word(WORD_AT_S + 1.2)}+${word(WORD_AT_S + 2.4)}+0.8*between(mod(t,12),5,9))*(${vib(1)}+0.5*${vib(2)}+0.33*${vib(3)})':s=48000:d=12`, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', counting]);
    const browser2 = await pw.chromium.launch({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`, `--use-file-for-fake-audio-capture=${counting}`, '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
    const ctx2 = await browser2.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone', 'camera'], deviceScaleFactor: 1 });
    ctx2.setDefaultTimeout(60000);
    await ctx2.addInitScript(() => {
      const md = navigator.mediaDevices;
      const gum = md.getUserMedia.bind(md);
      window.__gum = [];
      md.getUserMedia = async (c) => {
        const entry = { audio: Boolean(c && c.audio), video: Boolean(c && c.video), at: Date.now(), done: 0 };
        window.__gum.push(entry);
        const s = await gum(c);
        entry.done = Date.now(); // the capture runs from about here (the fake microphone's file from its top)
        return s;
      };
    });
    const pg = await ctx2.newPage();
    const errs2 = [];
    pg.on('pageerror', (e) => errs2.push(String(e)));
    pg.on('dialog', (d) => void d.accept());
    await pg.goto(url('/'), { waitUntil: 'networkidle' });
    await pg.evaluate(() => {
      localStorage.setItem('sv.mode', 'device');
      localStorage.setItem('sv.profile', JSON.stringify({ sub: 'carla', name: 'carla', email: 'carla@dev.local', picture: '', mode: 'device' }));
      localStorage.setItem('sv.settings.app', JSON.stringify({ onboarded: true, countIn: true, cameraOn: false, socialOffer: false }));
      localStorage.removeItem('sv.audio.rtt');
    });
    const carla = { ctx: ctx2, page: pg, name: 'carla' };
    const trackId2 = await importSong(carla);
    await pg.goto(url(`/studio/sing/${trackId2}`), { waitUntil: 'networkidle' });
    await pg.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    // A first take, thrown away: the song's buffer decoded, the layers ready — the next Start reaches its clicks quickly.
    await pg.getByRole('button', { name: 'Start singing' }).click();
    await pg.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    await wait(1500);
    await pg.locator('[data-cancel-take]').click();
    await pg.locator('.toast', { hasText: /Take cancelled/ }).waitFor({ timeout: 15000 });
    await pg.goto(url(`/studio/sing/${trackId2}`), { waitUntil: 'networkidle' }); // (Cancel leaves the stage since 16 Dec)
    await pg.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    await pg.evaluate(() => localStorage.removeItem('sv.audio.rtt'));
    await pg.getByRole('button', { name: 'Start singing' }).click();
    await pg.locator('[data-count-along]').waitFor({ timeout: 15000 });
    const countChip = await pg.locator('[data-count-along]').innerText();
    check(/Say 3 · 2 · 1 with the clicks/.test(countChip), `the count-in says what to do: "${countChip}"`);
    const nums = new Set();
    const tNums = Date.now();
    while (Date.now() - tNums < 4500) {
      const n = await pg.evaluate(() => document.querySelector('.lyrics .countdown')?.textContent ?? '');
      if (/^[123]$/.test(n.trim())) nums.add(n.trim());
      await wait(100);
    }
    check(nums.has('3') && nums.has('2') && nums.has('1'), `the countdown shows 3 · 2 · 1 on the clicks (${[...nums].join(' ')})`);
    await pg.locator('.toast', { hasText: /earphones' delay/ }).waitFor({ timeout: 10000 }).catch(() => undefined);
    const ci = await pg.evaluate((wordAtS) => {
      const e = window.__svEngine;
      const show = window.__svShow;
      const c = e.countIn.value;
      const rtt = JSON.parse(localStorage.getItem('sv.audio.rtt') || 'null');
      // What the words should have answered with: the capture began at the last audio capture's resolve; the words `wordAtS` into it, 1.2 s apart like the clicks.
      const cap = [...window.__gum].reverse().find((g) => g.audio && g.done);
      const ctxEpoch = Date.now() - e.ctx.currentTime * 1000;
      const expected = cap && c ? c.clicksAt.map((at, k) => Math.round(cap.done + (wordAtS + 1.2 * k) * 1000 - (ctxEpoch + at * 1000))) : null;
      return { clicks: c ? c.clicksAt.length : 0, result: c ? c.result : null, expected, roundTripMs: e.roundTripMs, chainMs: e.chainLatencyMs, holdMs: show.trackHoldMs, remembered: rtt, toast: document.querySelector('.toast')?.textContent ?? '', heard: document.querySelector('[data-listening-chip]')?.dataset.listeningHeard ?? null, chip: document.querySelector('[data-listening-chip]')?.dataset.listeningChip };
    }, WORD_AT_S);
    const rt = ci.result?.roundTripMs ?? null;
    console.log(`count-in: ${JSON.stringify(ci)}`);
    const expectedLag = ci.expected ? ci.expected[0] : null;
    check(ci.clicks === 3 && rt !== null && rt >= 40 && rt <= 850, `the count-in answered: three clicks, the round trip read off the answers — ${rt} ms (${JSON.stringify(ci.result?.clicks)})`);
    check(ci.heard === null && ci.result?.clicks?.every((k) => k.lagMs === null || k.lengthMs === null || k.lengthMs > 60), `…by a person's words (each ${JSON.stringify(ci.result?.clicks?.map((k) => k.lengthMs))} ms long), not the clicks back out of speakers: the chip says ${ci.chip}${ci.heard ? ` · ${ci.heard}` : ''}`);
    if (expectedLag !== null && expectedLag >= 60 && expectedLag <= 1000) check(rt !== null && rt <= expectedLag + 60 && rt >= expectedLag - 250, `…and it is the words' own lag: ${rt} ms against the ${expectedLag} ms the capture's clock says (the file runs from up to a quarter second before the capture's promise resolves; ${JSON.stringify(ci.expected)})`);
    else console.log(`info the words' expected lag (${expectedLag} ms) fell outside the count-along's window on this machine: the figure itself is not compared`);
    check(ci.result !== null && ci.result.clicks.filter((c) => c.lagMs !== null).length >= 2 && ci.result.clicks.every((c) => !c.busy), 'at least two answers agree, none of the clicks was busy');
    check(ci.remembered !== null && ci.remembered.how === 'count-in' && Math.abs(ci.remembered.ms - rt) <= 1, `the device remembers it for this microphone (${JSON.stringify(ci.remembered)})`);
    check(Math.abs(ci.holdMs - (250 + rt + ci.chainMs)) <= 25, `the recording holds the track back by the lag plus the measured round trip before the music: ${ci.holdMs} ms (250 + ${rt} + the chain's ${ci.chainMs.toFixed(1)})`);
    check(/earphones' delay: \d+ ms/.test(ci.toast), `the singer is told: "${ci.toast}"`);
    await pg.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    await wait(2000);
    // The phone-call microphone notice, forced (the fake microphone is full-band): the chip, and its button captures this device's own microphone anew.
    await pg.evaluate(() => { window.__svEngine.inputBand.value = 'phone'; });
    await pg.locator('[data-phone-mic]').waitFor({ state: 'attached', timeout: 5000 });
    const phoneChip = await pg.locator('[data-phone-mic]').evaluate((el) => el.textContent ?? '');
    check(/Phone-call microphone .*about half a second behind/.test(phoneChip), `judged a phone-call microphone, the stage bar says so (behind the caution triangle): "${phoneChip.slice(0, 90)}…"`);
    await pg.locator('[data-cautions]').click(); // the cautions open: the notice and its button in reach
    await pg.locator('[data-phone-mic-switch]').waitFor({ timeout: 5000 });
    const gumsBefore = await pg.evaluate(() => window.__gum.length);
    await pg.locator('[data-phone-mic-switch]').click();
    await pg.locator('.toast', { hasText: /the earphones stay on for listening/ }).waitFor({ timeout: 10000 });
    // (The new capture takes a moment: the notice goes, the capture is asked for, the microphone opens again — waited for as a whole.)
    const switched = await until(async () => {
      if ((await pg.locator('[data-phone-mic]').count()) !== 0) return null;
      const st = await pg.evaluate(() => ({ gums: window.__gum.length, band: window.__svEngine.inputBand.value, id: JSON.parse(localStorage.getItem('sv.settings.app') || '{}').audioInputId || '', micOpen: window.__svEngine.micOpen.value }));
      return st.gums > gumsBefore && st.micOpen && st.band === 'unknown' && st.id !== '' ? st : null;
    }, 20000);
    const switchedNow = switched ?? (await pg.evaluate(() => ({ gums: window.__gum.length, band: window.__svEngine.inputBand.value, id: JSON.parse(localStorage.getItem('sv.settings.app') || '{}').audioInputId || '', micOpen: window.__svEngine.micOpen.value })));
    check(switched !== null, `"Use this device's microphone": the microphone captured anew (${switchedNow.id.slice(0, 12)}…), the judgement starts over (${switchedNow.band}), the microphone open (${switchedNow.micOpen}), the notice gone`);
    await pg.locator('[data-cancel-take]').click();
    await pg.locator('.toast', { hasText: /Take cancelled/ }).waitFor({ timeout: 15000 });
    check(errs2.filter((e) => !/favicon|401|Unauthorized|Failed to load resource|VideoFrame was garbage collected/.test(e)).length === 0, 'carla: no page errors');
    await browser2.close();
  }

  // ======== 9. A quiet microphone (16 Dec — the owner's iPhone with a wired headset: Safari without echo cancellation
  //              gives a voice 20–30 dB under a desk microphone's): a third browser whose fake microphone sings at
  //              −40 dBFS. The leveller brings it up within the first lines (+18 dB and more within 12 s; the mix
  //              bus's voice at its level all the same), the trim is remembered for the microphone, and the next take
  //              on it starts there. ========
  {
    const quiet = path.join(work, 'fake-quiet.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='0.004*(0.7+0.3*sin(2*PI*0.7*t))*between(mod(t,12),0.5,9)*(${vib(1)}+0.5*${vib(2)}+0.33*${vib(3)}+0.25*${vib(4)}+0.2*${vib(5)})':s=48000:d=12`, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', quiet]);
    const browser3 = await pw.chromium.launch({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${clip}`, `--use-file-for-fake-audio-capture=${quiet}`, '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
    const ctx3 = await browser3.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone', 'camera'], deviceScaleFactor: 1 });
    ctx3.setDefaultTimeout(60000);
    await ctx3.addInitScript(() => {
      const md = navigator.mediaDevices;
      const gum = md.getUserMedia.bind(md);
      window.__gum = [];
      md.getUserMedia = async (c) => {
        window.__gum.push({ audio: Boolean(c && c.audio), video: Boolean(c && c.video), at: Date.now() });
        return gum(c);
      };
    });
    const pq = await ctx3.newPage();
    const errs3 = [];
    pq.on('pageerror', (e) => errs3.push(String(e)));
    pq.on('dialog', (d) => void d.accept());
    await pq.goto(url('/'), { waitUntil: 'networkidle' });
    await pq.evaluate(() => {
      localStorage.setItem('sv.mode', 'device');
      localStorage.setItem('sv.profile', JSON.stringify({ sub: 'dana', name: 'dana', email: 'dana@dev.local', picture: '', mode: 'device' }));
      localStorage.setItem('sv.settings.app', JSON.stringify({ onboarded: true, countIn: false, cameraOn: false, socialOffer: false, output: 'headphones' }));
      localStorage.removeItem('sv.audio.trim');
    });
    const dana = { ctx: ctx3, page: pq, name: 'dana' };
    const trackId3 = await importSong(dana);
    await pq.goto(url(`/studio/sing/${trackId3}`), { waitUntil: 'networkidle' });
    await pq.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    await pq.getByRole('button', { name: 'Start singing' }).click();
    // The 'phone' reach (−48 dBFS counts as singing, +24 dB at most) is WebKit's by platform; this Chromium is told to use it.
    const reach = await until(async () => pq.evaluate(() => (window.__svEngine ? ((window.__svEngine.levelReach.value = 'phone'), window.__svEngine.levelReach.value) : null)), 20000);
    await pq.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    const trimAtStart = await pq.evaluate(() => window.__svEngine.inputTrimDb.value);
    check(reach === 'phone', `the leveller at the 'phone' reach for this browser (${reach}; 'desk' by platform here, WebKit's by default)`);
    const levelled = await until(async () => {
      const r = await pq.evaluate(() => ({ trim: window.__svEngine.inputTrimDb.value, raw: window.__svEngine.inputInfo.value?.label ?? '', me: window.__svShow && window.__svShow.mixLevels() ? window.__svShow.mixLevels().vocals.me ?? null : null, remembered: localStorage.getItem('sv.audio.trim') }));
      return r.trim >= 18 ? r : null;
    }, 14000);
    check(trimAtStart === 0 && levelled !== null, `a −40 dBFS microphone: the leveller's trim starts at ${trimAtStart} dB and climbs to +${levelled?.trim} dB within the first lines (every reading while far under the line; +24 at most)`);
    // The mix bus's voice meter, read every 300 ms for nine seconds (the fake voice sings 8.5 s of every 12): its loudest reading.
    let loudest = -200;
    let trimNow = 0;
    for (const t0 = Date.now(); Date.now() - t0 < 9000; ) {
      const m = await pq.evaluate(() => ({ trim: window.__svEngine.inputTrimDb.value, me: window.__svShow && window.__svShow.mixLevels() ? window.__svShow.mixLevels().vocals.me ?? null : null }));
      if (m.me !== null && m.me > loudest) loudest = m.me;
      trimNow = m.trim;
      await wait(300);
    }
    check(loudest >= -16 && loudest <= -6, `…and the mix bus holds that voice at ${loudest.toFixed(1)} dBFS RMS when sung (−16…−6: at its level all the same, the trim at +${trimNow})`);
    const rememberedTrim = JSON.parse((await pq.evaluate(() => localStorage.getItem('sv.audio.trim'))) || 'null');
    check(rememberedTrim !== null && rememberedTrim.db >= 18 && typeof rememberedTrim.input === 'string', `…the trim remembered for the microphone: ${JSON.stringify(rememberedTrim)}`);
    // The trim at its top (+24) through eight seconds of singing: the stage says the microphone is quiet (16 Dec 13:33) — what helps is at the microphone.
    const quietChip = await until(async () => pq.evaluate(() => ({ chip: document.querySelector('[data-quiet-mic]')?.textContent ?? null, quiet: window.__svEngine.inputQuiet.value, trim: window.__svEngine.inputTrimDb.value })).then((r) => (r.quiet ? r : null)), 16000);
    check(quietChip !== null && quietChip.chip !== null && /lifting it \+24 dB/.test(quietChip.chip), `…and the stage says the microphone is quiet once the trim has sat at its top through eight seconds of singing: "${quietChip?.chip?.slice(0, 80)}…" (trim +${quietChip?.trim})`);
    await pq.locator('[data-cancel-take]').click();
    await pq.locator('.toast', { hasText: /Take cancelled/ }).waitFor({ timeout: 15000 });
    // The next take on the same microphone starts at the remembered trim, before any climb: the trim read the moment
    // the microphone is open again (the page's engine is set at Start; a climb from 0 would show 0–2 dB this soon).
    await pq.goto(url(`/studio/sing/${trackId3}`), { waitUntil: 'networkidle' });
    await pq.getByRole('button', { name: 'Start singing' }).waitFor({ timeout: 60000 });
    await pq.getByRole('button', { name: 'Start singing' }).click();
    let startsAt = null;
    for (const t0 = Date.now(); Date.now() - t0 < 20000 && startsAt === null; ) {
      startsAt = await pq.evaluate(() => {
        if (!window.__svEngine) return null;
        window.__svEngine.levelReach.value = 'phone'; // (a fresh engine on this page: the reach again, before the microphone opens)
        return window.__svEngine.micOpen.value ? window.__svEngine.inputTrimDb.value : null;
      });
      if (startsAt === null) await wait(50);
    }
    check(startsAt !== null && startsAt >= 18, `the next opening of that microphone starts at the remembered +${startsAt} dB (no climb to sit through)`);
    await pq.locator('button', { hasText: 'Finish' }).waitFor({ timeout: 30000 });
    // WebKit's microphone ring (16 Dec, the iPhone): nothing of it on this browser — no backlog read, no re-sync done, the latency record saying 0.
    const ring = await pq.evaluate(async () => ({ backlog: window.__svEngine.inputBacklogMs, resynced: await window.__svEngine.resyncInput(), report: window.__svEngine.latencyReport().inputBacklogMs, resyncs: window.__svEngine.latencyReport().inputResyncs, state: window.__svEngine.ctx.state }));
    check(ring.backlog === 0 && ring.resynced === false && ring.report === 0 && ring.resyncs === 0 && ring.state === 'running', `the microphone's backlog (WebKit's ring) is nothing here: ${JSON.stringify(ring)}`);
    // The session log (lib/debugLog.ts, 16 Dec): written to the store's Debug folder (the device's own store here) at the
    // end of the cancelled take, named trial_<build>_<date>_<time>, with the take, the latency record, the engine's
    // snapshots and the loop watch's reports in it; this visit's log carries the file's id once written.
    await wait(6000); // (a few seconds of the take: snapshots every 2 s, the loop watch's reports every second)
    await pq.locator('[data-cancel-take]').click();
    await pq.locator('.toast', { hasText: /Take cancelled/ }).waitFor({ timeout: 15000 });
    const logged = await until(async () => {
      const r = await pq.evaluate(
        () =>
          new Promise((resolve) => {
            const req = indexedDB.open('singersvoice');
            req.onsuccess = () => {
              const tx = req.result.transaction('config', 'readonly');
              const keys = tx.objectStore('config').getAllKeys();
              tx.oncomplete = async () => {
                // (every page load is a visit with a log of its own: this page's is the one its file id names)
                const mine = window.__svDebugLog.state.fileId;
                const ks = (keys.result ?? []).map(String).filter((k) => k.startsWith('debug:'));
                if (!mine || !ks.includes(mine)) return resolve(null);
                const tx2 = req.result.transaction('config', 'readonly');
                const get = tx2.objectStore('config').get(mine);
                tx2.oncomplete = () => resolve({ key: mine, logs: ks.length, text: get.result?.text ?? '', state: { name: window.__svDebugLog.state.name, fileId: mine, lines: window.__svDebugLog.state.lines } });
                tx2.onerror = () => resolve(null);
              };
              tx.onerror = () => resolve(null);
            };
            req.onerror = () => resolve(null);
          }),
      );
      return r && /save: take cancelled/.test(r.text) ? r : null;
    }, 20000);
    const has = (re) => Boolean(logged && re.test(logged.text));
    check(logged !== null && /^debug:trial_[0-9a-z]+_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(logged.key), `the session log written to the device's Debug store at the end of the take: ${logged?.key} (${logged?.state?.lines} lines; ${logged?.logs} visits' logs in the store)`);
    check(has(/take: \{"start":true/) && has(/latency: \{"userAgent"/) && has(/snap: \{"t":/) && has(/loop: \{"corr"/) && has(/trim: /) && has(/toast: ok: Take cancelled/) && has(/listening: /), `…with the take's start, the latency record, the engine's snapshots, the loop watch's reports, the trim, the toasts and the listening state in it`);
    check(has(/"mixPeak":\{"track":-?\d+,"me":-?\d+\}/) && has(/"opened":\{"voiced":\d+/), `…and (16 Dec 15:48) the mix's loudest moment between snapshots and what opened the gate`);
    check(logged !== null && logged.state.name === logged.key.replace(/^debug:/, ''), `…and this visit's log is the file it names (${logged?.state?.name})`);
    check(errs3.length === 0, `the quiet microphone's browser: no page errors (${errs3.join(' | ')})`);
    await browser3.close();
  }

  const bPerms = await blocked.page.evaluate(() => [...document.querySelectorAll('[data-permission]')].map((e) => `${e.dataset.permission}:${e.dataset.permissionState}`));
  check(bPerms.includes('camera:denied') && bPerms.includes('microphone:granted'), `Settings shows the blocked camera and the way back: ${bPerms.join(', ')}`);
  await blocked.ctx.close();

  for (const [who, errs] of Object.entries(errors)) {
    // "Failed to load resource" is the browser noting a non-2xx fetch (device mode has no account on the service: 401s); a
    // VideoFrame the browser collected unclosed is its own note on a frame dropped inside a stopped track (not an error of
    // the page — it is listed, not counted).
    const real = errs.filter((e) => !/favicon|401|Unauthorized|Failed to load resource/.test(e));
    const notes = real.filter((e) => /VideoFrame was garbage collected/.test(e));
    if (notes.length) console.log(`info ${who}: ${notes.length} VideoFrame-collected note(s) from the browser`);
    const counted = real.filter((e) => !/VideoFrame was garbage collected/.test(e));
    check(counted.length === 0, `${who}: no page errors${counted.length ? ` — ${counted.slice(0, 3).join(' | ').slice(0, 300)}` : ''}`);
  }
} catch (e) {
  failed = true;
  console.log(`FAIL ${e && e.stack ? e.stack : e}`);
  await alice.page.screenshot({ path: path.join(out, 'studio-error.png') }).catch(() => undefined);
}
await browser.close();
await servers.stop();
process.exit(failed ? 1 : 0);
