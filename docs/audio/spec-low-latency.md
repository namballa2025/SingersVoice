# SingersVoice — Low-Latency Audio Engine
## Technical implementation specification and AI coding-agent instructions

**Status:** Proposed engineering specification. **Scope:** Original implementation inspired by publicly described SoundBridge capabilities, not its proprietary source code or verified internal architecture. All latency figures are engineering targets, not measured product results.

## 1. Mission and non-negotiable requirements

Upgrade the existing SingersVoice application to support low-latency vocal monitoring, backing-track playback, multitrack recording, remote instruments and remote studio collaboration. Preserve existing functionality, authentication, project data, Google Drive integration and user workflows. Do not replace the application wholesale.

- Local audio processing must never depend on a cloud API, database, NAS, GPU service or network response.
- Separate live monitoring, remote preview and lossless master recording into independent paths.
- Use a hardware-driven sample clock, not UI timers, for audio scheduling.
- Target native measured round-trip latency <=10 ms on certified wired devices; browser latency is best-effort and must be measured separately.
- Default to 48 kHz, 24-bit PCM master files, float32 internal DSP, and native 64–128-frame buffers where supported.
- Never claim zero internet latency. Remote recordings can be aligned after capture; geographically separated musicians cannot always perform interactively without perceptible delay.
- Preserve dry originals; effects and AI enhancement must be reversible.

## 2. Instructions to the coding agent

1. Inspect the repository, existing audio graph, microphone acquisition, recording, playback, Track Maker, remote instruments, PWA, storage, authentication and deployment code. Identify exact paths and dependencies before changing anything.
2. Produce `docs/audio/current-state.md`, `docs/audio/gap-analysis.md`, `docs/audio/implementation-plan.md` and baseline latency measurements. Identify unsupported assumptions explicitly.
3. Reuse the existing stack wherever feasible. The stack below is a reference, not permission to replace working services. Obtain approval before adding a native companion, paid dependency, breaking API, database migration or new infrastructure.
4. Implement in small feature-flagged increments. Maintain backward compatibility and rollback paths. Do not delete existing recordings or credentials. Use synthetic fixtures for tests.
5. For each increment deliver working code, tests, measured results, changed-file list, migration notes and rollback instructions. Do not mark untested functionality complete.
6. Prioritize the PWA local recording path first if that is the existing product. Introduce native desktop support when browser measurements establish the need or professional mode is approved.

## 3. End-to-end architecture

```mermaid
flowchart TD
  MIC[Microphone / local instrument] --> DEV[Native driver or browser audio device]
  DEV --> CAP[Capture + sample timestamps]
  TRACK[Locally cached backing tracks] --> MIX[Real-time mixer and transport]
  CAP --> DSP[Low-delay DSP]
  DSP --> MIX
  MIX --> OUT[Wired headphone monitoring]
  CAP --> Q[Bounded recording queue]
  Q --> WR[Background lossless writer]
  WR --> LOCAL[Local durable recording]
  LOCAL --> UP[Resumable upload + checksum]
  UP --> STORE[Existing Drive / NAS / object storage]
  CAP --> ENC[Background preview encoder]
  ENC --> RTC[WebRTC / Opus]
  RTC --> PEER[Remote preview + jitter buffer]
  PEER --> MIX
  CTRL[Session signaling + clock synchronization] --> MIX
  STORE --> ALIGN[Timeline alignment + drift correction]
  STORE --> AI[Offline AI / rendering]
  ALIGN --> PROJECT[Project manifest and final mix]
```

The remote preview branch must never feed the local dry microphone recording. Use mix-minus routing to prevent feedback. Local instruments use the same capture and timestamp path as vocals. Remote MIDI/control events use a separate timestamped control channel; network delay remains unavoidable.

## 4. Technology decisions

| Layer | Proposed implementation |
|---|---|
| Existing web/PWA | Existing UI framework; React/TypeScript if already used |
| Browser DSP | Web Audio API, AudioWorklet, optional WASM |
| Native professional mode | C++20, JUCE, ASIO/WASAPI on Windows, Core Audio on macOS |
| Shared DSP | Portable C++ compiled to native and WASM, after profiling |
| Native plugins | VST3 / Audio Units, optional later phase |
| Preview | WebRTC, Opus, ICE/STUN/TURN; coturn if self-hosted |
| Control | Existing authenticated WebSocket or WebRTC DataChannel |
| Backend | Existing API/database; FastAPI/PostgreSQL/Redis only if justified |
| Master storage | Local SSD or browser OPFS, then existing Google Drive/NAS/object storage |
| Offline processing | FFmpeg, optional ONNX Runtime/PyTorch |
| Telemetry | Existing monitoring or OpenTelemetry/Prometheus/Grafana |

Review JUCE, ASIO and plugin SDK licensing before distributing binaries. Browser capability, device permission and storage persistence vary by platform; detect rather than assume support.

## 5. Latency budget and measurement

`block_ms = 1000 * frames / sample_rate`. Illustrative round-trip estimate: `input_buffer_ms + output_buffer_ms + driver/converter_ms + algorithmic_delay_ms`. Actual hardware buffering may differ.

| Frames at 48 kHz | Block duration | Two equal buffers |
|---:|---:|---:|
| 32 | 0.67 ms | 1.33 ms |
| 64 | 1.33 ms | 2.67 ms |
| 128 | 2.67 ms | 5.33 ms |
| 256 | 5.33 ms | 10.67 ms |
| 512 | 10.67 ms | 21.33 ms |
| 1024 | 21.33 ms | 42.67 ms |

Measure physical loopback using an impulse or correlation sequence through wired hardware. Record device, OS, driver, sample rate, buffer, DSP graph, p50/p95/p99/max and xruns. At 64 frames, target callback p99 <0.67 ms, with no deadline misses in the certified test. Do not infer actual round-trip latency from `baseLatency` or buffer size alone. Higher sample rates increase CPU load.

## 6. Local audio engine implementation

### 6.1 Device and callback layer

- Enumerate input/output devices, supported sample rates, channel layouts and buffer sizes. Persist settings per device. Detect hot unplug, permission revocation and sample-rate changes.
- Native: use ASIO when supported, WASAPI low-period fallback, Core Audio on macOS. Start at 128 frames and benchmark 64/256; reconfigure only at safe boundaries.
- Browser: create AudioContext after user gesture, request `latencyHint: 'interactive'`, inspect actual sample rate and latency properties. Acquire music-mode microphone with echoCancellation, noiseSuppression and autoGainControl disabled where supported; verify actual track settings. Provide separate speech mode for speaker use.
- Route through AudioWorklet, never React render loops or ScriptProcessorNode. Handle actual block length rather than hardcoding 128. Load worklet/WASM before starting recording.
- Use wired headphones or interface direct monitoring; avoid double monitoring and Bluetooth latency.

### 6.2 Real-time safety

Preallocate buffers, delay lines, event queues and DSP state. No allocations, blocking locks, filesystem, HTTP, database, logging, promises or GPU synchronization inside the callback. Use bounded SPSC queues with atomic indices for single-producer/single-consumer transfer. Validate memory ordering and overflow handling. Publish immutable graph snapshots at block boundaries; reclaim old graphs on a background thread. Smooth gain and parameter changes to avoid zipper noise.

```cpp
// Illustrative contract; adapt to existing framework and channel layout.
void processBlock(AudioBlock in, AudioBlock out, int frames) noexcept {
    const auto start = sampleClock.current();
    out.clear();
    controls.applyDueEvents(start, frames);
    if (recording.active()) {
        if (!recordQueue.tryPushCopy(in, start, frames))
            counters.recordOverruns.fetch_add(1, std::memory_order_relaxed);
    }
    backing.renderCached(out, start, frames);
    dsp.processIntoPreallocatedScratch(in, frames);
    mixer.addMonitor(out, dsp.scratch(), frames);
    mixer.addRemoteMixMinus(out, frames);
    sampleClock.advance(frames);
}
```

Queue overflow must mark an explicit discontinuity and alert the user; never silently overwrite uncommitted audio. Underflow on playback produces bounded silence/fade and telemetry. UI meters consume decimated snapshots. Keep audio-thread counters lock-free on supported architectures.

### 6.3 DSP, graph and transport

- Implement gain/pan, minimum-phase IIR EQ, non-lookahead compression, gate, efficient algorithmic reverb and peak protection. Validate pitch correction algorithmic delay before enabling live. Non-lookahead limiters cannot guarantee the same peak control as lookahead algorithms.
- Use SIMD (SSE/AVX2/NEON) where benchmarks justify it. Use dependency-aware parallel processing only after single-thread baseline; never spawn workers per callback. On macOS evaluate Audio Workgroups for cooperating real-time workers.
- Maintain 64-bit sample position, separate monotonic device clock from project transport, support play/pause/seek/loop/record/punch-in and sample-offset automation/MIDI events.
- Cache backing tracks locally, decode/resample outside callback, prefetch upcoming blocks and invalidate cache safely on seek. Freeze expensive tracks into rendered files when needed.
- Build directed acyclic routing graph with explicit feedback-delay nodes if feedback is supported. Calculate cumulative path delay; at each merge insert delay `max(input_path_latency) - input_path_latency` for shorter paths. Recalculate when graph/plugin latency changes. Low-latency recording mode bypasses high-delay effects instead of delaying live monitor to match them.
- Calibrate capture placement using physical loopback; avoid double compensation. Keep original timestamp and applied offset in metadata.

### 6.4 Browser recording and persistence

AudioWorklet captures float32 blocks; transfer to a worker using SharedArrayBuffer ring buffer when cross-origin isolation is available. Configure COOP/COEP only after testing OAuth, embedded content and third-party assets; otherwise use bounded transferable-buffer pools with measured performance. Worker writes PCM chunks to OPFS where supported; fallback to IndexedDB or supported durable storage. Detect quota, eviction and background suspension. Do not promise uninterrupted recording when mobile browsers suspend the page. Use MediaRecorder only as a compatibility fallback; its output is not guaranteed lossless PCM.

## 7. Recording and storage pipeline

1. Create recording ID and immutable session metadata before arming.
2. Capture dry PCM with sample position and discontinuity flags.
3. Background writer persists numbered chunks and a recovery journal. Use WAV/RF64 or FLAC as appropriate; handle large files and interrupted headers.
4. On stop, flush queue, finalize manifest, verify sample counts and checksum. Preserve local copy until durable remote acknowledgement.
5. Upload chunks asynchronously using existing storage adapter, resumable transfer, bounded retries with backoff, idempotency key and SHA-256 validation.
6. Commit final manifest atomically after all chunks are verified. Support offline restart and recovery. Never write directly to NAS/Drive from the callback.
7. Render processed takes and final mix as separate assets linked to original dry recording.

Example manifest (schema proposal):

```json
{
  "schemaVersion": 1,
  "recordingId": "uuid",
  "sessionId": "uuid",
  "trackId": "uuid",
  "sampleRate": 48000,
  "channels": 1,
  "encoding": "PCM_S24LE",
  "projectStartSample": 0,
  "deviceStartSample": 0,
  "captureOffsetSamples": 0,
  "clockDriftPpm": 0,
  "totalFrames": 0,
  "chunks": [],
  "discontinuities": [],
  "status": "recording"
}
```

Each chunk includes sequence, first sample, frame count, byte length, checksum and storage reference. Validate authorization, contiguous sample ranges and duplicate requests. Quantize float32 to 24-bit only at export, with appropriate dither if needed.

## 8. Remote studio and instruments

### 8.1 Three independent channels

- Preview: WebRTC/Opus with adaptive jitter buffering, packet-loss recovery, RTP timestamps and ICE connectivity. Test direct P2P and TURN relay. For larger rooms evaluate SFU rather than full mesh. Do not route local self-monitor through WebRTC.
- Control: authenticated session messages for play, pause, seek, arm, scheduled start, tempo, track updates and remote MIDI. Reliable ordered delivery for state changes; optionally unordered expiring messages for transient events. Include session ID, epoch, sequence and idempotency ID.
- Master: lossless local recording and resumable HTTPS transfer. Preview packet loss must not corrupt master audio.

### 8.2 Session state machine

`CREATED -> JOINING -> SYNCING -> READY -> ARMED -> RECORDING -> FINALIZING -> UPLOADING -> ALIGNED -> COMPLETE`.

Handle `RECONNECTING`, `RECOVERABLE_ERROR`, `ABORTED` and `PARTIAL` explicitly. A network disconnect must not stop local capture. Reject stale commands from previous epochs. Authorize producer versus performer actions server-side.

### 8.3 Synchronization algorithm

1. Distribute immutable backing-track version/hash, tempo map and project sample rate. Cache and verify before READY.
2. Exchange repeated four-timestamp clock probes using monotonic clocks. Estimate offset `(t2-t1 + t3-t4)/2` and RTT `(t4-t1)-(t3-t2)`; prefer low-RTT samples and track uncertainty. Asymmetric network delay limits accuracy.
3. Schedule a future start sufficiently ahead of measured network jitter. Each client converts session time to its local audio clock and schedules playback/capture at the corresponding sample boundary.
4. Record hardware/sample-clock anchors throughout the take. Keep local backing track and local microphone on the same device clock where possible.
5. Estimate affine mapping `projectSample = a * deviceSample + b` using clock anchors and calibration; use robust regression, reject outliers, optionally correlate a known reference signal. At 100 ppm, five minutes can drift 30 ms.
6. Apply high-quality fractional resampling and offset correction offline. Preserve original audio and alignment confidence. Flag uncertain alignment for manual adjustment.
7. Producer hears delayed preview; final master is imported at corrected timeline position. For live duets offer latency-aware modes (local backing track, turn-taking, delayed ensemble); never promise global synchronous jamming.

Example control event:

```json
{"type":"SCHEDULE_RECORD","sessionId":"uuid","epoch":2,"sequence":15,"commandId":"uuid","startSessionTimeNs":"123456789000","projectStartSample":0,"backingTrackHash":"sha256:..."}
```

Use strings or BigInt for nanosecond timestamps to avoid JavaScript integer precision loss. Acknowledge readiness and scheduled start; late clients must report missed start rather than silently shifting timeline.

## 9. Backend contracts and security

Adapt existing APIs; illustrative endpoints: `POST /audio/sessions`, `POST /audio/sessions/{id}/join`, `POST /audio/recordings`, `PUT /audio/recordings/{id}/chunks/{seq}`, `POST /audio/recordings/{id}/finalize`, `GET /audio/recordings/{id}/status`, `POST /audio/recordings/{id}/align`. Use existing identity, project permissions and storage OAuth. Enforce tenant isolation, role-based control, short-lived TURN credentials, TLS, WebRTC DTLS-SRTP, rate limits, upload size limits and signed URLs where supported. Never expose Drive tokens or permanent storage credentials to peers. Obtain recording consent; expose clear recording indicators, retention and deletion controls. Sanitize filenames and validate media formats. Avoid logging audio contents or secrets.

## 10. Suggested repository boundaries

```text
audio-engine/{device,realtime,dsp,mixer,transport,recording,wasm}/
web-pwa/{audio-worklet,recording-worker,device-adapter,recording-ui}/
desktop-client/{native-bridge,device-settings}/
collaboration/{webrtc,signaling,clock-sync,drift-correction,transfer}/
backend/{session-service,storage-adapter,project-service}/
ai-processing/{offline-render,enhancement}/
infrastructure/{docker,monitoring,turn}/
tests/{dsp,latency,recording,synchronization,network,stress}/
docs/audio/
```

Map these logical modules to the existing repository instead of blindly creating duplicate services.

## 11. Delivery plan and gates

| Phase | Indicative weeks | Work | Exit gate |
|---|---|---|---|
| 0 | Before implementation | Repository audit, baseline, device matrix | Approved architecture and measured baseline |
| 1 | 1–3 | Local device adapter, callback/worklet, monitoring | Stable wired loopback, no blocking operations |
| 2 | 4–6 | Transport, backing cache, recording queue, durable writer | Lossless take survives network disconnect and restart |
| 3 | 7–9 | DSP, mixer, calibration, delay compensation, freeze | Aligned tracks; measured effect latency |
| 4 | 10–12 | PWA integration, optional native companion, shared DSP | Existing workflows pass regression; platform results documented |
| 5 | 13–16 | WebRTC, signaling, remote control, drift alignment | Remote preview plus verified lossless master |
| 6 | 17–18 | Storage integration, offline AI, recovery | Verified upload and retry; AI never blocks audio |
| 7 | 19–20 | Stress, security, compatibility, packaging | Release gates passed and rollback tested |

Timeline assumes an experienced small team and focused recording product, not full DAW parity. Re-estimate after audit. P0: local monitoring, transport, lossless capture, measurement. P1: DSP, remote recording, sync, native mode as justified. P2: advanced plugins, MIDI sequencing, AI enhancement.

## 12. Test and acceptance matrix

| Test | Acceptance |
|---|---|
| Native physical loopback | <=10 ms on explicitly certified wired hardware; report actual measurements |
| Browser loopback | Report by browser/device; no unsupported universal guarantee |
| Callback timing | p99 <50% of block deadline as initial target; zero missed deadlines in certified workload |
| Deterministic local alignment | Within one sample in synthetic/calibrated tests; physical uncertainty reported |
| Remote alignment | Establish measured target and confidence; initial goal <=5 ms on controlled fixtures, not universal |
| Eight-hour endurance | No unreported gaps, memory growth or corrupted files |
| CPU/disk/UI stress | No xruns under documented certified workload |
| Network loss | Local capture continues; upload resumes without duplicate chunks |
| Packet loss/jitter | Test 1/3/5% loss, varying RTT and jitter; master remains intact |
| Clock drift | Inject +/-100 ppm and verify corrected alignment |
| Storage exhaustion | Explicit warning and recoverable stop, no silent loss |
| Device unplug | Safe stop/recovery, clear discontinuity metadata |
| Plugin delay | Impulse tests verify graph compensation; live mode bypass works |
| Security | Unauthorized join/control/upload denied; tenant isolation tested |
| Compatibility | Chrome, Edge, Firefox, Safari, iOS/Android as supported; native Windows/macOS |
| Regression | Existing SingersVoice recording, playback, Drive and project workflows unchanged |

Automate DSP impulse/frequency tests, queue wraparound and concurrency tests, manifest validation, deterministic render comparisons, network simulation and recovery tests. Hardware loopback and mobile background behavior require real devices; CI alone cannot certify them.

## 13. Deployment and operations

- Musician device: real-time audio, local recording, backing-track cache.
- Existing Synology DS1821+ or cloud storage: background project assets, backup and service hosting where appropriate; never real-time callback I/O.
- Windows workstation/GPU: offline separation, enhancement and rendering; do not add GPU dependency to live monitoring.
- Internet-facing signaling/TURN: authenticated TLS endpoints, regional relay placement based on measured RTT, firewall and capacity planning. Keep NAS management private.
- Track callback p50/p95/p99/max, xruns, queue fill, recording gaps, upload retries, device changes, RTT, jitter, packet loss, relay usage, drift and alignment confidence. Collect telemetry asynchronously; no per-sample logs.
- Feature flags: `audio_engine_v2`, `lossless_capture`, `live_dsp`, `remote_studio`, `native_companion`. Roll out to internal users, then pilot cohorts, then general release. Keep old playback/recording path available until migration is proven; do not downgrade or delete new master assets on rollback.

## 14. First executable milestone

Implement one local backing track, one microphone, wired monitoring, gain/EQ/compression/reverb, dry lossless recording, recovery journal and measured capture-offset calibration. Demonstrate playback and capture on the same sample clock, show real measured latency and verify the exported WAV. Only then enable remote preview and master transfer. Deliver a runnable POC, reproducible commands tailored to the repository, test report and known limitations.

## 15. Reference documentation

- SoundBridge product and public feature documentation: https://soundbridge.io/
- Microsoft low-latency audio: https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/low-latency-audio
- JUCE documentation: https://docs.juce.com/
- PortAudio callback guidance: https://www.portaudio.com/docs/v19-doxydocs/writing_a_callback.html
- Web Audio AudioWorklet: https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet
- WebRTC: https://webrtc.org/getting-started/overview
- Opus RTP payload format: https://www.rfc-editor.org/rfc/rfc7587

These are implementation references, not evidence of SoundBridge's private algorithms. Validate current SDK APIs, browser support and licensing before coding.
