# The audio engine as it stands — current state (15 Dec 2026)

The repository audit the low-latency specification (`spec-low-latency.md`, §2.1) asks for: what exists, where, with
what figures, and which of the specification's assumptions the code does not support. Written against commit
`b1167c5` (the `restore/SVLowLatency` restore point) and updated for increment 1 (the lossless capture, same day).
Everything measured is measured in the sandbox (headless Chromium 158 on a two-core Linux box) unless it says
otherwise; nothing here is a figure for a real device.

## 1. Shape of the product

SingersVoice is a PWA (Preact + signals, Vite) with two services: `sv-control` (a Cloudflare Worker with D1: sign-in,
catalog, meets, roles, plans) and the relay (Fly.io: `yt-dlp`, the broadcast's RTMP leg). All audio runs on the
device in the Web Audio API with AudioWorklets (`apps/web/public/worklets/*.js`); nothing in the audio path waits on
a network response, a database or a GPU. Masters go to the singer's own Google Drive (or the device's IndexedDB in
device mode). There is no native client. See `docs/ARCHITECTURE.md` and `AGENT_MEMORY/product-architecture.md`.

## 2. Device and callback layer (`apps/web/src/audio/engine.ts`)

| Specification asks (§6.1) | The code | Verified by |
|---|---|---|
| AudioContext after a gesture, `latencyHint: 'interactive'`, actual rate and latency inspected | `new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })` on the Start tap; a browser that cannot run at 48 kHz gets its own rate and the block resamplers (`audio/resample.ts`) do the rest; `baseLatency` / `outputLatency` read in `outputLatencyMs`, `inputLatencyMs`, and now `latencyReport()` | studio e2e (the context is at 48 kHz; `baseLatency` 10.0 ms in headless Chromium) |
| Music-mode microphone: AEC / NS / AGC off where supported, actual track settings verified | `micConstraints`: `echoCancellation` (the singer's talk-back choice; off on the stage), `noiseSuppression: false`, `autoGainControl: false`, `channelCount: 1`, `latency: { ideal: 128/48000 }`; the applied settings are read back (`inputInfo`, `latencyReport().input`) and written into every take's manifest (`audio.capture.input`) | studio e2e §5a: the saved manifest says AEC / NS / AGC `false` |
| AudioWorklet only, never ScriptProcessor or render loops; worklets loaded before recording | every stage is a worklet or a native node; `WORKLET_MODULES` are loaded before the microphone opens (`workletAvailable`); ScriptProcessorNode is not used anywhere | `grep ScriptProcessor` → none |
| Actual block length, not a hard-coded 128 | the worklets read `src.length` per call; the recorder counts frames, not blocks | unit tests (`recorderWorklet.test.ts`) |
| Device enumeration, hot unplug, permission revocation, per-device settings | `listInputs`, the Settings page's microphone picker (`lib/mics.ts`), the unplug watch (`onended` on the track → the instrument closes, the stage says so), the measured round trip kept **per microphone label** (`sv.audio.rtt`) | tracks / studio e2es |
| Wired headphones, no double monitoring, Bluetooth warned | "Hear myself" is the one monitor path (PERFORMER MODE, `AGENT_MEMORY/audio-modes.md`); the Sound sheet says wired is quickest; a Bluetooth hands-free line is detected on its bandwidth (10 Dec, `inputBand`) and the chain fitted to it | audio lab §0c |

Not supported / assumed: the browser gives no way to choose the hardware buffer; 128 frames is Chromium's render
quantum, the capture side runs at whatever the OS driver gives (10 ms on Windows WASAPI shared mode, 128–256 frames on
macOS Core Audio, 10–20 ms on Android). `outputLatency` is unreliable on several platforms (0 on headless Linux,
absent in Safari), so the app never derives the round trip from it alone (§5 below).

## 3. The vocal chain and its delay (`apps/web/src/audio/voxforge.ts`)

mic → trim (input leveller) → `sv-howl` → `sv-gate` → pitch → HPF → EQ → [narrowband LPF] → comp → punch → de-esser →
exciter → saturation → chorus / delay / reverb → rider → safety. All IIR EQ is native BiquadFilterNode (minimum phase);
the compressor is the browser's DynamicsCompressorNode (it has a fixed lookahead the chain accounts for); the three
shapers are our own 2× oversampled worklet (15-frame half-band filters each); the safety limiter has a 2 ms lookahead.
**Measured hold on the voice: 2.96 ms** (audio lab §1, impulse through the chain, reported = measured), plus 10–25 ms
when a pitch preset works (`pitchDelayMs`). Parallel paths are delay-aligned at their merges (lab: −43 dB comb
residual). The chain's figure is part of every take's record (`audio.latency.chainLatencyMs`).

## 4. Monitoring, preview and master: three paths

- **Monitoring** (PERFORMER MODE): the chain's output through the monitor rider into the ears; the track at the ears'
  level. Nothing of the recording path is in it. Untouched by this work.
- **Preview / remote** (meets): the chain's output into a WebRTC mesh (Opus; ICE with Cloudflare TURN), the mix-minus
  being each peer's own voice left out (every singer hears only themselves during a song — solo foldback). The mesh
  never feeds the take recorder.
- **Master** (PUBLISH MODE): the `sv-recorder` worklet after the chain (the vocal) and — from 15 Dec — the raw
  microphone before anything touched it (the dry original), written to the origin-private file system as the take is
  sung; the `ShowRecorder` films the stage with the published mix (`MixBus`). The audience's and the broadcast's mixes
  run on buses of their own.

## 5. The clock and the alignment

Playback and capture are on one sample clock: the backing player schedules the song's kickstart at an AudioContext
time (`player.play(t0)`), the recorder reports the context time of its first captured frame (`startCtxTime`, exact to
the render quantum), and the manifest keeps `vocalOffsetMs = (startCtxTime − origin) × 1000`. The recording holds the
track back by the round trip — speakers out, the singer, microphone in, the chain — which is **measured, never
inferred**: the count-in's three clicks answered by the singer (10 Dec, `countAlong`), the sync check in Settings
(clicks through the speakers, `clicksHeard`), or a take whose microphone heard the track (`bleedOffset`, ±600 ms);
the browser's `outputLatency + inputLatency` only until one of those has run. The figure and its provenance are in
every take's manifest (`audio.latency.roundTripHow`: `measured` / `reported`, `measuredHow`). A Bluetooth hands-free
microphone's 300–500 ms is the reason this exists (the 9 Dec file).

Measured in the sandbox: the count-in's round trip 630–770 ms against the fake device's own 643–909 (studio e2e §8),
the live meet's hold 293 ms (live e2e). Real devices: the owner's wired iPhone recording of 14 Nov aligned within the
camera's frame; the 9 Dec Bluetooth one half a second late before the count-in existed.

## 6. Recording and persistence (`apps/web/src/audio/recorder.ts`, `public/worklets/recorder.js`, `takeStore*.ts`)

Before 15 Dec: the worklet allocated a 4096-frame Float32Array per chunk on the audio thread and posted it to the
main thread, which kept the whole take in memory and encoded a 16-bit WAV at the stop; nothing was on disk until the
upload; a reload lost the take; nothing detected or reported a dropout; only the processed vocal was kept.

From 15 Dec (increment 1, `AGENT_MEMORY/audio-modes.md` "15 Dec"):

- the worklet captures two channels into a **pool of 32 pre-allocated buffers** (2 × 4096 frames each; ≈ 2.7 s of
  slack) that leave by transfer and come back with `recycle` — nothing is allocated while recording; a pool that
  runs dry never overwrites an unacknowledged chunk: the frames become silence on the timeline, counted and reported
  (`overrun`);
- the worklet starts capturing at the Start tap itself and holds the chunks in its pool until the writer is linked
  (the first frame never waits for a worker to open its files);
- the chunks go straight to a **writer worker** over a MessagePort (bounded transferable-buffer pool — the
  specification's fallback where cross-origin isolation is not available; see `gap-analysis.md` on COOP/COEP);
  the worker appends them to `wet.pcm` / `dry.pcm` (Float32 LE) in `takes/<id>/` of the origin-private file system
  through synchronous access handles, keeps a 16-byte-per-entry **journal** and a `meta.json` with a heartbeat; without
  sync handles the worker keeps the take in its own memory (the same path, not reload-proof);
- the record keeps every **discontinuity**: `overrun` (the pool ran dry — exact; silence in the files), `lost` (a
  chunk that never reached the writer — exact, from the journal; silence in the files), `xrun` (a render quantum the
  browser skipped: `currentFrame` jumped — exact in size; a mark, the files left as captured, because the browser's
  capture FIFO holds the frames through a skip and delivers them in order after it), `stall` (the audio thread's wait
  between two render bursts more than 40 ms past the device's own callback period — measured depth; a mark);
- the stop verifies the sample count (the worklet's own count is the authority), finalizes the meta and returns the
  whole take; the page encodes the vocal as 16-bit and the **dry original as 24-bit WAV** and saves both beside the
  show; the copy on disk goes once the save is acknowledged;
- a page closed mid-take leaves its files: the Studio page lists them (`UnfinishedTakes`), with **Save** (a kept
  performance, aligned as the page would have aligned it) and **Discard**; a take being sung in another tab holds a
  Web Lock and is never offered.

Measured (`tools/ci/capture-lab.mjs`, real-time AudioContext in Chromium): frames captured = frames elapsed on the
audio clock to the frame (288 000 of 288 000 in 6 s; 216 448 of 216 448 through a seek forward, a pause and a seek
back); both channels at their tones and levels; the files on disk at `frames × 4` bytes; the 24-bit master reading
back; a take whose writer died read back to within one chunk (143 360 of 144 384 frames) by the next writer.

## 7. Upload and storage

A performance is one Drive file (the show, or the vocal) with the manifest JSON in its description and the summary in
its app properties; the cut-out and now the dry original are files beside it (`svCutoutId`, `svDryId`), moved with
it from Temp to Performances and deleted with it. Uploads are **resumable** (8 MiB chunks, the local md5 checked
against Drive's `md5Checksum` before the local copy is released); every file entry carries a SHA-256 computed before
upload. Device mode keeps the same record in IndexedDB. What the specification asks beyond this (§7.5–6): chunked
upload *during* the take with per-chunk checksums and an idempotency key — not done (gap-analysis §4).

## 8. Remote studio (meets)

A WebRTC mesh with Opus (`apps/web/src/live/*`, `packages/protocol/meet.ts`): `sv-control` signals; Cloudflare TURN
credentials are short-lived; the control channel is the authenticated WebSocket with epochs and sequence numbers
(stale commands rejected); the host's kickstart is scheduled ahead on a shared clock (four-timestamp probes,
`live/clock.ts`); each device records its own take on its own clock and the film is aligned after (`video/align.ts`,
`bleedOffset`). No SFU, no in-take drift correction (a take is at most a song long: at 100 ppm, 5 minutes drift
30 ms — found by the post-take alignment, not corrected during). See `docs/LIVE_MEET_FLOW.md`.

## 9. What cannot be measured here

Physical loopback on wired hardware, Bluetooth, iOS Safari's capture buffer, Android, the behaviour of a suspended
mobile page — the sandbox has none of them. The app measures the round trip on the singer's device instead (§5) and
writes the figures into the take. The procedure for a real device is in `baseline-measurements.md`.
