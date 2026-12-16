# Gap analysis — the specification against the code (15 Dec 2026)

Each line of `spec-low-latency.md` that asks for something, what the code did before this work (`b1167c5`), what it
does after increment 1, and what remains. Status: **done** (and verified — `verification.md` says by what),
**partial**, **not done**, **needs approval** (the specification's §2.3: a native companion, a paid dependency, a
breaking API, a migration or new infrastructure is not started without the owner's yes), **not applicable**.

## 1. Non-negotiables (§1)

| Requirement | Before | After increment 1 | Status |
|---|---|---|---|
| No cloud / DB / NAS / GPU / network dependency in local audio | none (all Web Audio on the device) | same | done |
| Monitoring, remote preview and lossless master as independent paths | monitoring (PERFORMER), mesh preview, the take recorder after the chain — but the master was the *processed* vocal, in memory | the dry original captured before the chain, written to disk as it is sung, beside the processed vocal; the monitor and the mesh untouched | done |
| Hardware sample clock for scheduling, not UI timers | the player schedules on `AudioContext.currentTime`; the recorder stamps its first frame on it; pauses and seeks carry context times into the worklet | same, now verified to the frame (capture lab) | done |
| Native round trip ≤ 10 ms on certified wired devices | no native client | no native client | needs approval (a native companion is new infrastructure and a new binary) |
| Browser latency measured, best-effort | measured by the count-in / sync check / a take; the figure remembered per microphone | the figures and their provenance written into every take's manifest | done |
| 48 kHz, 24-bit PCM masters, float32 DSP, 64–128-frame buffers where supported | 48 kHz float32 DSP; 16-bit WAV only; 128-frame quantum asked for (`latency: { ideal: 128/48000 }`) | the dry master a 24-bit WAV; the vocal stays 16-bit (its noise floor is the chain's, far above the 16th bit; a join's playback decodes it as before) | done (the vocal's 16 bits are a choice, `decisions.md`) |
| Never claim zero internet latency; remote aligned after capture | meets record locally and align after (`video/align.ts`) | same | done |
| Dry originals preserved; effects reversible | not preserved | `dry.wav` beside every take (Drive: `svDryId`; device mode: the record's `dry`); the effects are the chain's parameters in the manifest (`fx`) — a re-render from the dry file is possible, not built | partial (the render-from-dry tool is not built) |

## 2. Agent instructions (§2)

| Requirement | Status |
|---|---|
| Audit with exact paths | done — `current-state.md` |
| `docs/audio/current-state.md`, `gap-analysis.md`, `implementation-plan.md`, baseline measurements | done — this folder; `baseline-measurements.md` |
| Reuse the stack; approval before native / paid / breaking / migration / infra | followed: no new dependency, no schema migration (the manifest gained an optional block; old manifests read as before), no infrastructure |
| Small feature-flagged increments, rollback paths, no deletion of recordings or credentials | increment 1 has a rollback switch (`sv.audio.losslessCapture = '0'` → the in-memory path, exactly the 14 Dec behaviour); nothing is deleted; the new files are additive |
| Per increment: code, tests, measured results, changed files, migration notes, rollback | `implementation-plan.md` §Increment 1 |
| PWA local recording path first | yes |

## 3. Local engine (§6)

| Requirement | Before | After | Status |
|---|---|---|---|
| Device enumeration, persisted per-device settings, unplug / revocation detection (§6.1) | microphone picker, measured round trip per microphone label, unplug watch, permission help | same | done (the capture buffer cannot be chosen in a browser) |
| `latencyHint: 'interactive'`, actual rate and latency inspected | yes | the figures also recorded per take | done |
| Music-mode microphone, settings verified | NS / AGC off, AEC the singer's choice; settings read back | recorded per take (`audio.capture.input`) | done |
| AudioWorklet only; worklets loaded before recording; actual block length | yes | yes | done |
| No allocation / blocking / promises in the callback (§6.2) | the recorder allocated a Float32Array per chunk on the audio thread | a pool of 32 buffers allocated once; nothing allocated while recording; no promise, no lock, no I/O in `process()` | done (verified by the unit tests' pool accounting; the other worklets were already allocation-free in their hot path — the gate's hop buffers, the shaper's filters are pre-allocated) |
| Bounded SPSC queue with overflow → explicit discontinuity + user alert; never overwrite uncommitted audio | none | the pool is the bounded queue (audio thread → writer, one producer, one consumer); overflow = `overrun`: the frames counted as silence, reported, the singer told after the take; nothing unacknowledged is ever overwritten; a skipped quantum (`xrun`) and a stall are marks with their size (the files hold every frame delivered, in order) | done |
| Underflow on playback → bounded silence + telemetry | the backing player is a buffer source (no underflow); the mesh's jitter buffer is the browser's | not changed | not applicable in the browser |
| UI meters from decimated snapshots | the recorder's level every 50 ms; the voice meter via an AnalyserNode | same | done |
| Immutable graph snapshots at block boundaries; smoothed parameters (§6.2–6.3) | parameters move through `AudioParam` ramps; the graph is rebuilt only between takes | same | done |
| Minimum-phase IIR EQ, gate, non-lookahead compression, algorithmic reverb, peak protection | all present (`voxforge.ts`, `mixBus.ts`); the safety limiter and the shapers carry 2.96 ms (measured) — the compressor's lookahead is the browser's | same | done (the delay is measured and compensated, not zero) |
| Pitch correction's delay validated before live | `pitchDelayMs` from the worklet, added to the round trip | same | done |
| 64-bit sample position, device clock vs project transport, play / pause / seek / loop / record / punch-in | JS numbers (53-bit, enough for 5 million years at 48 kHz); the player's `originCtxTime` is the project clock, the context the device clock; play / pause / seek / record; no loop, no punch-in | same | partial (loop and punch-in are not product features) |
| Backing tracks cached and decoded outside the callback; prefetch | decoded once into an AudioBuffer (`BackingPlayer`), played by buffer sources | same | done |
| DAG routing with path-delay compensation at merges; low-latency mode bypasses high-delay effects | the chain's parallel paths are aligned (lab); the pitch stage is bypassed unless a preset asks for it | same | done |
| Capture placement calibrated by physical loopback; original timestamp and applied offset kept | the count-in / sync check measure the round trip acoustically; the manifest keeps `vocalOffsetMs`, `latencyCompMs` | plus `audio.latency` (reported vs measured, how) | done |
| SharedArrayBuffer ring buffer where cross-origin isolated; else bounded transferable pool (§6.4) | neither | the transferable pool (the site is not cross-origin isolated: COOP/COEP would break the Google sign-in popup, the Drive picker and the YouTube embeds — `decisions.md`) | done (the pool), SAB not applicable |
| Worker writes PCM chunks to OPFS; IndexedDB fallback; quota / eviction / suspension detected | nothing on disk during a take | OPFS sync handles in a worker; fallback: the worker's memory (an IndexedDB chunk writer was not built — the sync handles exist in every browser that has a worker and OPFS: Chrome 102+, Edge, Safari 17+, Firefox 111+); quota: `navigator.storage.estimate` is read at start-up (`platform.ts`) but not watched during a take | partial |
| MediaRecorder only as a fallback; not lossless | the show video (the stage film) uses MediaRecorder by design — it is the picture; the vocal has always been PCM | same | done |

## 4. Recording and storage pipeline (§7)

| Requirement | Before | After | Status |
|---|---|---|---|
| Recording id and immutable session metadata before arming | none | `meta.json` (`singersvoice.take.v1`: id, the song, settings, the latency report) written before the first frame | done |
| Dry PCM with sample position and discontinuity flags | no | `dry.pcm` + journal (seq, first frame, frames, kind) | done |
| Background writer with numbered chunks and a recovery journal | no | the writer worker; the files are the timeline (contiguous), the journal is the chunk record | done |
| WAV / RF64 / FLAC; interrupted headers handled | 16-bit WAV at the stop | raw PCM while recording (no header to interrupt); WAV written at the stop (24-bit dry, 16-bit vocal); RF64 not needed under 4 GB (a 24-bit mono hour is 518 MB) | done |
| On stop: flush, finalize manifest, verify sample counts, checksum; keep the local copy until the remote acknowledges | no | the stop verifies the count against the worklet's; SHA-256 of each file in the manifest; the OPFS copy is removed only after the provider's save returns | done |
| Chunked resumable upload with backoff, idempotency key, SHA-256 | whole-file resumable upload (8 MiB chunks, md5-verified) after the take | same | partial (no per-chunk upload during the take; the Drive API's resumable session is the idempotency; a retry re-sends the file) |
| Commit the manifest atomically after all chunks verified | the manifest is written into the Drive file's description after the upload | same | done (one file, one PATCH) |
| Processed takes and the mix as separate assets linked to the dry original | the vocal and the show | plus `dry.wav`; all three linked by the manifest's `files[]` and the Drive properties | done |
| Manifest fields (`schemaVersion`, `recordingId`, `sampleRate`, `encoding`, `captureOffsetSamples`, `clockDriftPpm`, `totalFrames`, `chunks[]`, `discontinuities[]`, `status`) | `timeline`, `files[]` | `audio.encoding`, `audio.capture.discontinuities[]`, `audio.latency`; the take's own `meta.json` has `frames`, `status`, `startCtxTime`/`originCtxTime` (= the capture offset); `clockDriftPpm` is not measured (one clock, one device); `chunks[]` is the journal | done, in the project's own schema (`decisions.md`) |
| Quantize to 24-bit only at export, dither if needed | — | at the stop; no dither (the voice's own noise and the room's stand far above one 24-bit step at −138 dBFS) | done |

## 5. Remote studio (§8)

| Requirement | State | Status |
|---|---|---|
| Preview over WebRTC/Opus with jitter buffering, TURN; mix-minus | the meets' mesh with Cloudflare TURN; solo foldback is the mix-minus | done (pre-existing) |
| SFU for larger rooms | mesh only (meets are small) | not done — new infrastructure, needs approval |
| Control channel with session, epoch, sequence, idempotency | the meet WebSocket (epochs, sequence numbers, stale commands rejected) | done (pre-existing) |
| Master: lossless local recording + resumable transfer, unaffected by preview loss | each device's own take, uploaded after | done (pre-existing; the master is now dry + processed) |
| Session state machine incl. RECONNECTING / PARTIAL | the meet's states (`docs/LIVE_MEET_FLOW.md`) | partial (no PARTIAL state: a device that drops out saves what it has) |
| Four-timestamp clock probes, scheduled start, anchors, affine mapping, offline resampling, alignment confidence | the shared clock and the scheduled kickstart exist; the post-take alignment finds an offset, not a rate; no confidence figure | partial (drift correction and a confidence figure are not built; a take is a song long, where 100 ppm is 30 ms at 5 minutes — found by the post-take alignment) |

## 6. Backend, security (§9)

Existing: the authenticated service, short-lived TURN credentials, TLS, DTLS-SRTP, the secret scan, no Drive token
ever leaves the device, filenames sanitized (`cleanName`). Not done: the illustrative `/audio/*` endpoints — there is
no server-side recording store (the singer's Drive is the store); nothing to add.

## 7. Tests (§12)

| Test | Status |
|---|---|
| Native physical loopback | not applicable (no native client) |
| Browser loopback, reported per device | the count-in / sync check on the singer's device; the figure in the manifest | done (reported, not guaranteed) |
| Callback timing p99 | not measurable from JS without `performance.now()` in the worklet; the stall detector measures the audio thread against the wall clock instead (any stall > 40 ms is recorded with its depth) | partial |
| Deterministic local alignment within one sample | the capture lab: frames = clock frames exactly; seeks and pauses to the frame | done |
| Eight-hour endurance | not run (the sandbox is shared; a 6-s take and a 34-s song are measured) | not done |
| CPU / disk / UI stress: no unreported gaps | the pool's overrun path and the xrun path are unit-tested; a stall is reported | done (reported), the stress run itself not done |
| Network loss: local capture continues, upload resumes | capture never touches the network; the upload is resumable | done (pre-existing) |
| Clock drift ±100 ppm | the stall detector's reference creeps 500 ppm so drift is never a false stall (unit test: 10 min at 100 ppm, no event); no correction | partial |
| Storage exhaustion | not watched during a take (OPFS write errors are reported as a writer error; the take goes on in the worklet's pool until it overruns) | not done |
| Device unplug | the microphone's `ended` closes the capture; the take's frames stop; no discontinuity entry for the unplug itself | partial |
| Plugin delay impulse tests | audio lab §1 (the chain's IR) | done |
| Security, compatibility, regression | the existing e2es (Chromium only in the sandbox; iOS Safari verified with an iPhone UA); the studio e2e re-run with the new checks | done for Chromium |

## 8. Unsupported assumptions in the specification, stated

- "native 64–128-frame buffers where supported": a browser cannot choose its capture buffer; 128 is asked for and the
  applied figure is read back (`inputLatencyMs` where the track reports it — Chrome on Windows reports none).
- "callback p99 < 0.67 ms at 64 frames": not measurable from an AudioWorklet (no high-resolution clock there); the
  stall detector is the honest substitute.
- "SharedArrayBuffer when cross-origin isolated": this site cannot be isolated without breaking sign-in; the pool is
  the design, not a fallback.
- "`clockDriftPpm`": meaningless within one device (one clock); between devices the post-take alignment measures an
  offset only.
- "JUCE / ASIO / Core Audio native mode": would be a second product; not started.
