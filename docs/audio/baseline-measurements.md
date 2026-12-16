# Baseline measurements (15 Dec 2026)

What was measured, on what, with which command, and the numbers. The sandbox is headless Chromium 158 on a two-core
Linux box with a fake audio device (`--use-fake-device-for-media-stream`); its figures are the app's own behaviour,
not a device's. The procedure for a real device is §5 — its figures belong in a table here when the owner has run it.

## 1. The chain (audio lab, `node tools/ci/audio-lab.mjs`, 154 checks)

| Figure | Value | How |
|---|---|---|
| The chain's hold on the voice (worklets) | **5.63 ms** (reported 5.63; 2.96 before 15 Dec's noise suppressor, a 128-frame spectrum in the gate) — plus, on the way to the ears only, the ears' limiter's 1 ms (16 Dec; `engine.earsLatencyMs`, said in the delay note, never in the recording's figures) | an impulse through the chain offline, the peak's position against the reported `latencyFrames` |
| Parallel paths aligned | comb residual −43 dB | the chain's IR |
| The pitch stage (tune / robot / octave / doubler presets) | +10–25 ms while it works | the worklet's `pitchDelayMs` |

## 2. Capture (capture lab, `node tools/ci/capture-lab.mjs`, 27 checks; real-time AudioContext at 48 kHz, the take started on a context already running)

| Figure | Value |
|---|---|
| `AudioContext.baseLatency` (headless Chromium) | 10.02 ms |
| Frames captured in a 6 s take vs frames elapsed on the audio clock between the first captured frame and the stop | **288 000 of 288 000** (a second run 288 128 of 288 128) — exact |
| Both channels: the vocal input's tone / the dry input's tone (zero crossings over the last second) | 440.0 / 880.0 Hz, RMS 0.177 / 0.354 (the sources' own) |
| Files on disk during and after the take | `wet.pcm`, `dry.pcm` = frames × 4 bytes; `journal.bin` 71 entries for 71 chunks; `meta.json` status `stopped` |
| The 24-bit master | `dry.wav`: 24 bits, 288 000 frames, reads back at 880.0 Hz |
| Discontinuities on this machine | overruns 0, stalls 0; an `xrun` of 1 024 frames at frame 128 whenever a take starts on a brand-new AudioContext's very first quanta (`started@0` — probed 8 times: every start at frame 0 shows it, no start on a context already running 0.5 s or more does): Chromium's first device callback, not a recording fault — the recorder ignores a jump in a context's first 85 ms (`CONTEXT_WARMUP_FRAMES`); before that rule it was marked and the files stayed exact against the clock (144 768 = the clock's frames − 1 024) |
| A take whose writer died 3 s in, read back by the next writer | 143 360 of 144 384 frames (the last partial chunk was in the worklet's hands) — within one chunk |
| Seek +2 s, pause 0.8 s, seek −1 s during a take: the file's length vs the song's timeline | 216 448 of 216 448 frames — exact; the gap silent (RMS 0.000), the sung parts at 0.177 |
| The in-memory path (no writer) | 144 256 of 144 256 frames (a second run 145 792 of 145 792) |

## 3. The Studio's own flow (studio e2e, `tools/ci/studio-e2e.mjs`, 118 checks)

| Figure | Value |
|---|---|
| The saved take's files | vocal 16-bit, dry 24-bit, both 1 654 656 frames (34.5 s of a 34 s song: the lead before the kickstart) |
| The manifest's capture record | round trip 42.94 ms (`reported` — the fake device has no count-in answer), chain 2.94 ms, base 10.02 ms; quantum 128, chunk 4096; the microphone AEC / NS / AGC `false`; 0 discontinuities; `persistent: true` |
| The copy on disk after the save | gone (0 folders under `takes/`) |
| A page reloaded 6.7 s into a song | the Studio page offers the take back at once (the lock released); Save → a kept performance of 6 778 ms for 6 735 ms sung; vocal 352 256 frames, dry the same, 24-bit; vocal offset −604 ms, latency compensation 43 ms |
| The count-in answered (a second browser whose fake microphone counts along) | 650 ms measured against the capture clock's own 646 ms; remembered as `count-in`; the recording's hold 903 ms (250 + 650 + 2.9) |
| The saved show's sound | −10.4 LUFS integrated, true peak −1 dBFS; the track's speed in the file within 0.1 ms over 22 s |

Five runs on 15 Dec: 116 / 114 / 115 / 114 / 116 ok of 118 — every new check passed every time. Not passing in
this sandbox, on the previous commit's build too (`AGENT_MEMORY/verification.md`): the push-in group (the feed
worker's queue runs seconds behind on two cores) and the frozen camera's timing; once, the review's "back 10 s"
timing (4.5 s read where < 4.5 was wanted: the page a second late — passed in the other four runs).

## 4. Unit tests (`cd apps/web && npx vitest run`, 206)

The worklet in Node (`recorderWorklet.test.ts`, 12): chunks numbered at their first frames, both channels as fed,
the pool's count before and after a take; the overrun (32 chunks out, 1 280 frames counted as silence, the gap and
the discontinuity reported when a buffer returns, the next chunk starting where the gap ends); the xrun (3 skipped
quanta → a mark of 384 frames, the frames after it following on, nothing put in); the stall (120 ms of wall clock with the frames standing → one `stall` of 110–130 ms, the
timeline unchanged); 10 minutes at 100 ppm drift → no stall; seeks (a gap, a cut, the chunk frames in order);
a pause (the frames inside dropped, nothing reported); the linked port (chunks and the stop to the sink, levels
and `started` to the node, a wrong-sized buffer refused).

The writer in Node (`takeStore.test.ts`, 9): chunks at their frames; gaps as silence (`seek` not a fault; `overrun`
in the record), marks (`xrun`, `stall`) in the record alone; a cut; a lost chunk filled with silence and recorded; the worklet's count as the length
at the stop; the journal's encoding; `placeChunk`, `recoverable`, `takeDurationMs`.

## 5. Measuring a real device (the owner's procedure)

1. Open the app on the device, sign in, Settings → Sound → **Sync check** (clicks through the speakers; the microphone
   hears them): the round trip is shown and remembered for that microphone. Or sing a song with the count-in on and
   say 3 · 2 · 1 with the clicks: the toast says the measured delay.
2. Sing a short take and save it. In Drive › SingersVoice › Performances the take's file has the manifest in its
   description: `audio.latency` holds the round trip used, whether it was `measured` or `reported`, the browser's
   `baseLatencyMs` / `outputLatencyMs` / `inputLatencyMs`, the chain's hold; `audio.capture` holds the microphone's
   applied settings and the faults (`discontinuities[]`, `overruns`, `xruns`, `stalls`).
3. Copy those figures into the table below with the device, OS, browser, output (wired / Bluetooth / speakers) and
   microphone.

| Device · OS · browser | Output · microphone | `baseLatencyMs` | `outputLatencyMs` | `inputLatencyMs` | round trip (how) | stalls / xruns / overruns |
|---|---|---|---|---|---|---|
| (none yet) | | | | | | |

A physical loopback (the specification's §5: an impulse out of the headphone jack into the microphone jack) is the
same measurement the sync check makes acoustically, without the air; the app has no input for a cable loop and does
not need one for its purpose (the singer's own ears and microphone are what the hold must match).
