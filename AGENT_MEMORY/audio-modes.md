# Audio: the two listening modes, their levels and the vocal-loudness requirement

Updated 15 Dec 2026. Read this before touching `apps/web/src/audio/*`, `packages/protocol/src/audio.ts`,
`apps/web/public/worklets/*`, `apps/web/src/video/showRecorder.ts`, `apps/web/src/broadcast/*`.

## The two modes (the owner's words, 23 Nov 2026)

> **PERFORMER MODE:** live singing in progress on stage.
> **PUBLISH MODE:** final recordings saved in the Google Drive `Performances` folder.
> These modes must have independent audio-processing settings. Do not apply changes intended for one mode to
> the other. … My repeated requests for stronger vocals have been intended for PUBLISH MODE, not PERFORMER
> MODE. Previous changes incorrectly boosted PERFORMER MODE while leaving published recordings too weak.

What each mode is in the code (the agent's reading, 23 Nov; the owner has not contradicted it):

| Mode | What a listener hears | Where in the code |
|---|---|---|
| **PERFORMER** | The singer's own voice in their own ears while singing ("Hear myself", headphones), beside the backing track at their listening level ("Backing level in your ears"). In a live meet during a song every singer hears only themselves (Solo foldback) — the same path. | `AudioEngine.rideMonitor` / `setMonitorLevel` (`audio/engine.ts`), `MONITOR_RIDER` (`audio/mixBus.ts`), `PERFORMER_MONITOR` (`audio/loudness.ts`), `BackingPlayer.gain` (`audio/player.ts`), `components/MixBalance.tsx` `EarsLevel` |
| **PUBLISH** | Everything that leaves the stage: the Studio's saved take, a join's take, the live meet's film (Drive › Performances), the broadcast (YouTube/RTMP), the audience's "Hear the stage" mix, Performances playback and the review's Play mix. | `MixBus` (`audio/mixBus.ts`) with `PUBLISH_MIX` = `MIX_TARGETS` (`audio/loudness.ts`); used by `video/showRecorder.ts`, `audio/takePlayback.ts`, `broadcast/publisherBus.ts`, `portals/publishing/broadcast.ts`, `components/SoundPreview.tsx` ("Preview my voice" is PUBLISH MODE on purpose: the voice through a bus of its own, at the Vocal volume — what the recording gets, into the ears; the engine's monitor is muted meanwhile) |

The two never share a setting: the monitor's rider and the player's ears gain take `PERFORMER_MONITOR`, every bus
`PUBLISH_MIX`. The Track / Vocal volume controls belong to PUBLISH MODE; "Your voice in your ears" and "Backing level
in your ears" belong to PERFORMER MODE. **A change to one mode is never a change to the other** (the owner, 24 Nov:
"PERFORMER MODE vocals are already perfect — do not change them").

## The levels (24 Nov 2026)

PUBLISH MODE — `PUBLISH_MIX` in `audio/loudness.ts`:

| | Value | Meaning |
|---|---|---|
| track | **−12.8 LUFS** | the backing, normalised from whatever its file was mastered at (±18 dB range); 24 Nov: −14, a quarter louder than the −16 of 23 Nov (the owner's "+25 %"); **10 Dec: −12.8, +1.2 dB (the owner's "+15 %")** — the ears' track untouched (`EARS_TRACK_TRIM_DB` now −3.2) |
| Grand Studio | plate −13 dB wet | **10 Dec**: `GRAND_STUDIO` in `mixBus.ts` — the music through a 1.8 s plate built from delays, not a convolver (pre-delay 22 ms, 260 Hz–6.5 kHz; four all-passes of diffusion, then eight delay lines of 30–80 ms exchanging energy through a Householder matrix, each damped at 4.5 kHz and breathing 0.6 ms on its own slow sine) at −13 dB under itself (the lab measures the wet at −14.8 / −13.9 under the music), plus +1 dB of air at 9 kHz, between the pocket and the track's own limiter; the voice never goes through it; `new MixBus(ctx, worklets, { grandStudio: false })` turns it off (the lab's tone tests). A convolver was tried first and dropped: its long partitions run on a browser thread of their own that a straining machine starves — the broadcast's sound clicked in the sandbox's live e2e (3–4 steps in 6 s; 0 on the commit before) |
| track ceiling | −4 dBFS | `TRACK_CEILING_DB`: the music's own limiter (2 ms lookahead) after the pocket, so a mastered track brought to −14 does not drive the sum's limiter by itself |
| vocal | **−7.8** (K-weighted, LUFS-like) | each voice's rider target (`VOCAL_RIDER`, +26 dB lift / −12 cut, K-weighted, floor rule); 24 Nov: +1.2 dB (the owner's "+15 %") — **but the ceiling binds** (below) |
| vocal ceiling | −1 dBFS | each voice's own limiter (`VOCAL_CEILING_DB`, release 50 ms) |
| duck | **4 dB** | the music steps back under a voice within 40 ms of a phrase, back over 350 ms after it (`sv-ducker`); **10 Dec: 4, was 3** — the louder music ducks a decibel deeper under the voice, so while a phrase is sung the bed sits where it did and the voice keeps its place (lab §6: 3.2–5 LU over the music, the octave preset 1.9); between phrases the music is the full +1.2 dB louder |
| guard | **−5** (K-weighted) | the sum is only ever turned *down* past this line (controls pushed to +30) |
| ceiling | −1.5 dBFS | `MIX_CEILING_DB`: the limiter + soft clip at the end of every bus (AAC overshoots ~0.5 dB; the e2e measures the file's true peak) |
| track pocket | HPF 30 Hz, −2 dB shelf < 100 Hz, −1.5 dB @ 3 kHz (Q 0.8), +1 dB makeup | static, on every track |

Result on a bass-heavy mastered song (audio lab §6, 24 Nov): the music at −14.3 LUFS; the voice **3.9–6.0 LU over
the music** on every preset (Octave Down 2.8) plus the 3 dB duck; the voice alone −8.3…−10.4 LUFS (Studio −9.5); a sung
phrase **−9.4…−11.9 LUFS** (Octave Down −11.9); the breaks −15.4; limiter 1.7–2.1 LU; peaks ≤ −1.44 dBFS.
Against 23 Nov: the music +1.7–1.9 dB (the quarter asked for), the voice **+0.3–0.6 dB** — the ceiling, not the
target, decides the voice's loudness (next paragraph); the sung phrase +0.4–0.6.

**The physical limit, measured (24 Nov):** a voice whose peaks are held under −1 dBFS cannot be louder than about
−9.5 K-weighted short-term through this chain (its crest factor after the presets' compression is 8–9 dB); the rider
pushes to −7.8, the limiter takes 1.7–2 LU back, and pushing further turns into limiting (density, then pumping), not
loudness. A density compressor between the rider and the limiter was tried and removed (a peak-detecting compressor
with any release holds the gain down between a voice's peaks and *loses* loudness). What is left to make the voice
stronger in the file: the balance (the track under it, the duck), the tone (mid-forward), and the ceilings (raised to
−1 / −1.5 on 24 Nov). The owner's "+15 % vocal" is therefore delivered only in part (+0.3…+0.6 dB, ≈ +5 %), and said
so in the 24 Nov report.

PERFORMER MODE — `PERFORMER_MONITOR` in `audio/loudness.ts`, **its own numbers, independent of PUBLISH_MIX**:
`vocalDb = −15` (K-weighted): the singer's own voice in their ears, about half as loud as the published voice (the
monitor's rider `MONITOR_RIDER`); `trackLufs = −16`: the track under the Backing level — the player's ears gain
carries `EARS_TRACK_TRIM_DB = −16 − PUBLISH_MIX.trackLufs` (−2 dB from 24 Nov, −3.2 dB from 10 Dec) on top of the Backing
level, so the ears' track stayed exactly where it was when the published track rose on 24 Nov and again on 10 Dec. Adjustable per singer: "Your voice in your ears"
(`audioSettings.monitorDb`, ±24 dB, 1.5 dB steps, default 0). Audio lab §7: the ears at −15.1 against the published
rider's −8.0. Measured on the stage (studio e2e): the monitor's rider output −15 dB while the mix bus held the same
voice near −9 dBFS RMS with the music ducked 3.0 dB.

## PERFORMER MODE's latency (24 Nov 2026)

The owner hears their own voice "a fraction of a second" late with Hear myself. What the app holds the voice for
(the chain's lookaheads) was 10 ms with worklets — the browser's WaveShaperNode '2x' oversampling holds the signal
128 frames (2.7 ms) at each of the chain's three shapers (exciter, saturation, the safety's soft clip) plus the
safety limiter's 2 ms. 24 Nov: the three shapers run in our own `sv-shaper` worklet (2× oversampled through two
31-tap half-band filters: 15 frames each, flat to 19 kHz, −54 dB stopband) — **the chain now holds the voice
2.96 ms** (audio lab §1: measured = reported; the parallel paths still aligned, −43 dB). The capture asks for the
shortest buffer (`latency: { ideal: 128/48000 }` in `micConstraints`; Chrome/Safari honour it where the device can).
The rest of what the singer hears is the device: microphone in + speakers out, 20–60 ms on a wired computer, 100–200
more on Bluetooth — not the app's to fix; the Sound sheet says the figures (`EarsDelayNote`: the app's part, the
device's part, measured by the sync check where it has been) and that wired headphones are quickest. The pitch
stage (tune / robot / octave-down / doubler presets) still holds the voice 10–25 ms while it works.

The Track / Vocal volume controls (PUBLISH MODE) start at **0 / 0** (`MIX_TRACK_DEFAULT_DB`, `MIX_VOCAL_DEFAULT_DB`,
`audio/gain.ts`), ±30 dB in 1.5 dB steps; a Default button appears when moved. Every stored balance was reset to
0 / 0 once with the 23 Nov modes (`settings.ts` `mixV4`), because balances set on earlier builds to make up for
the old mix work against the new one.

The vocal chain's own rider (`voxforge.ts` `RIDER_TARGET_DB`) leaves the voice at −16 dBFS RMS; the engine's input
leveller keeps raw mic peaks between −18 and −6 dBFS (trim −6…+12 dB). All 16 presets are level-matched: a −15 dBFS
voice leaves each within 0.6 dB of the others (−16.2…−16.8 dBFS), so a preset tap changes colour, never level.

## How the requirement evolved (why it is as it is)

- Up to 22 Nov: track −19 LUFS, vocal −17 dBFS *plain* RMS, guard −15 dBFS *plain* RMS. The owner reported
  weak vocals repeatedly. The 22 Nov recording (PPD22Nov.mp4) measured: the whole pinned at −15.5 dBFS RMS
  (LRA 2.2 LU) whatever was sung, the lows 10–15 dB over the voice's band, a sung phrase adding 8 dB to the mids
  and nothing to the whole. Cause: the guard measured plain RMS, which a bass-heavy track fills on its own; it
  gave every vocal entry back by turning the whole mix down.
- 22 Nov (commit 0485780): a first, superficial fix — the controls' defaults set to +1.6 / +4.6 dB. Reverted on
  23 Nov (the mix itself must be right; defaults are 0 / 0).
- 23 Nov (commit 7dfcb2a): the real fix — K-weighted riders and guard, track −16, vocal −11, duck 2.5, pocket EQ,
  per-vocal limiter, presets mid-forward and level-matched, the monitor through the mix's rider. **Mistake:** the
  monitor (PERFORMER MODE) was given the publish level (−11): the owner heard their own voice "boosted" on
  stage while the recordings (made with earlier balances still stored) stayed weak (PPD23Nov.mp4: −8.8 LUFS,
  flat, the track dominating — a stored Track offset pushing the sum into the guard).
- 23 Nov (commit cf04b4c): the two modes separated. PERFORMER = half the published voice (−15 K); PUBLISH vocal
  raised to −9 K with the limiter at −1.5 dBFS and the duck at 3 dB; every stored balance reset once.
- 24 Nov: the owner — "the latest fixes are better" — asked for the default TRACK +25 %, the PUBLISH vocal +15 %,
  PERFORMER vocals unchanged ("already perfect"), and the monitoring delay gone. Done: track −14 (+25 %), the vocal
  target −7.8 with the ceilings at −1 / −1.5 (measured +0.3…+0.6 dB: the limit above), the guard −5, the track's own
  ceiling −4; the ears untouched (their track held at −16 by `EARS_TRACK_TRIM_DB`); the chain's hold 10 → 3 ms.

Physical limit to remember: a voice cannot be pushed past about −9.5 K-weighted under a −1 dBFS ceiling — the
rider pushes, the limiter holds, and the energy goes into limiting (density, then pumping), not loudness. Vocal
"strength" beyond that comes from the balance (the track under it, the duck) and the tone (mid-forward EQ).

## 10 Dec 2026: the clean start, the count-in that times the earphones, the phone-call microphone, the music +15 %

The owner's recording of 9 Dec (09DEC2026_Bug.mp4, an iPhone/iPad in Safari) — measured before anything was changed:

- **The microphone was a Bluetooth hands-free one**: the voice's spectrum stops dead at 7 kHz (room noise −36…−40 dB
  above 7.5 kHz; the 14 Nov recording of the same singer ran to 16 kHz+ — wired then). A hands-free line (HFP, a 16 kHz
  codec) is thin, carries the headset's own noise reduction and AGC (the "fluctuations", the 4–7 kHz hiss) and sits
  **300–500 ms** behind — a delay no browser reports (Safari said ≈ 6 ms), so the recording's hold on the track was
  wrong by that much: **the ~0.5 s vocal delay**. The picture and the sound in the file were in step (mouth vs onset
  +0.1–0.2 s): the voice lagged the *music*, not the camera.
- **The startup noises**: the file began 3.7 s before the music (the whole count-in was recorded) with hiss bursts at
  0.5–1.0 s (−12 dBFS RMS, 4–7 kHz: the headset's line opening) and the singer at 2.2–2.8 s, both lifted to singing
  level by the gate (its 'bright' / 'loud' rules measured against a guessed `singRef` before any voice) and the riders.
- **The crown cut** (picture; see defaults-and-preferences.md): the camera was asked for 16:9 and the saved file's
  'solo' stage magnified the cut-out 2.16× (1.5 × 1.44).

What was done (all of it in both modes — PERFORMER is the chain, PUBLISH is the bus; one chain feeds both):

1. **A clean start.** The gate starts closed (−60 dB) and knows nothing until it has heard a voice (`heardVoice`): a
   period on two agreeing hops, or one hop whose NSDF clarity is ≥ 0.8 (`CLARITY_FIRST`: a clean vowel opens it at
   once). Until then the 'loud' and 'bright' rules are off (they compare with `singRef`, which is a guess before a
   voice) and a transient opens it only when dark (`hfRatio < HF_RATIO`): a bright burst before any voice is a line
   opening, a brush on the microphone — not a word. `reset` (a message to the worklet, from `chain.resetInput()` on
   every microphone change) forgets all of it. Measured (audio lab §0b): a −36 dBFS 3.5–7 kHz burst 0.4 s before the
   first phrase −18.7 → −37.0 dBFS at the chain's output, the hiss before it −31.7 → −53.3, the phrase itself within
   0.1 dB and its first 30 ms within 0.5 dB, a later burst in a break −18.6 → −36.7.
   The saved file starts `RECORD_LEAD_S` = 1 s before the kickstart (not at the tap, as until 10 Dec: the whole count-in
   was in every file) and this singer's own voice enters its mix only from `VOCAL_ARM_BEFORE_S` = 0.15 s before the
   song's first beat *in the mix's time* (the kickstart plus the track's hold — the voice and the track meet in the mix
   that much later; `showRecorder.ts armVocalAt`, a gain ramped 0 → 1 over 20 ms); the saved vocal is silence before
   the same point (`Sing.tsx finish`). The count-in — the clicks, the singer counting, the line opening — is never in
   a file. A meet's film is not armed (the stage talk belongs to it).
2. **The count-in answered** (`engine.ts countInClicks`, `sync.ts countAlong`, `COUNT_ALONG`). With the count-in on,
   three clicks (1.2 kHz, 2 ms up / 12 ms fall, 0.25 peak) sound in the singer's ears — into `master`, never the bus or
   the recording — 1.2 s apart, the last 1.2 s before the kickstart (`COUNT_IN_LEAD_S` = 3.6 s); the stage says "Say
   3 · 2 · 1 with the clicks — that times your earphones for the recording" and the countdown shows 3 · 2 · 1 on the
   clicks. The raw microphone (after `trim`, before the chain) is recorded meanwhile and read 0.3 s before the
   kickstart: what answered each click — the singer's "three", "two", "one", or on speakers the clicks themselves —
   gives the round trip (earphones out, singer, microphone in): per click, the first moment within 40–850 ms after it
   where the broadband envelope rises 12 dB over the floor (the room = the 15th percentile of the envelope, capped at
   −40 dB), the onset walked back to the half-rise; a click whose 120 ms before were already loud is 'busy' (a singer
   singing through the count-in, a loud room); the result is the median of the largest group of answers within 90 ms
   of each other (two at least) — one stumble is left out, scatter is nothing. (A singer counting with a steady beat
   anticipates it, so the second and third words land on the clicks within some ±80 ms; the first, reacted to rather
   than counted, lands late and is the stumble the rule leaves out. On wired earphones, 20–60 ms, an anticipated word
   can land before its click — 'busy' or unanswered — and nothing is measured: the browser's figure, right there, stays.
   The measure is worth having where it matters: a Bluetooth line's 200–500 ms.) A figure is remembered for this device
   and microphone (`rememberDeviceLatency(ms, 'count-in')`, localStorage `sv.audio.rtt`), applied to the recording's
   hold on the track *before the music enters its mix* (`show.refreshRoundTrip()`: silent then; refused within 20 ms of
   the music), and the singer is told ("Your earphones' delay: N ms — the recording allows for it"). Nothing measured
   (a loud room, nobody counted, no microphone): the browser's figure stays, as before. Unit tests (`sync.test.ts`):
   words at 60/180/420/650 ms found within 8 ms, a stumble left out, silence / one word / scatter / continuous voice →
   null, speaker ticks at +95 ms found. In a live meet the same clicks sound on a song started from the top (a start is
   cued 8 s ahead; restarts and resumes, 3–4 s, have no clicks) and the host's mix takes the figure before the music;
   the figure is announced to the others for the next song's alignment plan (`MeetRoom.tsx`).
3. **The phone-call microphone** (`gate.js` bandwidth measure; `engine.ts judgeBandwidth`; `voxforge.ts setNarrowband`;
   `MicStatus.tsx PhoneMicNotice`; `lib/mics.ts`). The gate measures, on every hop whose energy above 2 kHz is over
   −75 dBFS, the energy above 11 kHz against the energy above 2 kHz (eighth-order Butterworth high-passes: a 7.5 kHz edge leaks under −24 dB into the top band, a dark voice's harmonics under 1 kHz under −55 dB into the reference), and reports the 90th
   percentile over the last 6 s (`bandRatio`, `bandHops`). After 200 hops, a ratio under 0.015 is a phone-call line
   (`inputBand` 'phone'), over 0.035 a full-band microphone ('full'; hysteresis between; 'unknown' until then and after
   every microphone change). Measured (audio lab §0c): a codec-like line falling off at 7.5 kHz 0.0009, a full-band
   microphone's hiss 0.4; the owner's own files by the same measure (python, the microphone-only lead-ins): the 9 Dec
   Bluetooth one 0.006, the 14 Nov wired one 0.12 — both sides of the line with room; a synthetic voice with nothing
   above 2 kHz at all says nothing (the e2e's fake microphone is judged 'unknown').
   Judged a phone line, the chain is fitted to it: a 7.2 kHz low-pass crossfaded in after the EQ (`NARROWBAND_LPF_HZ`;
   the 8–16 kHz band ≥ 20 dB lower, the voice within 1 dB), the presence boost capped at +2 dB, the high shelf and the
   exciter off (nothing up there to brighten but the codec's noise), the gate's release 0.3 s (its NR gaps hidden).
   The stage bar says "Phone-call microphone (name): thin sound, about half a second behind" with a button — "Use this
   device's microphone" when the device has one of its own (the earphones stay on for listening: the round trip is
   then the earphones' output path alone), or "Pick another microphone" (the Sound sheet). The sample-rate rule
   (`inputInfo.narrowband` for a 16 kHz capture) stays beside it.
4. **The music +15 %**: `PUBLISH_MIX.trackLufs` −14 → **−12.8**; the ears' track untouched (`EARS_TRACK_TRIM_DB`
   −3.2). With the duck left at 3 dB the voice fell to 1.7–2.5 LU over the music in the studio e2e's file (4.7 before:
   the louder bed under the voice drove the sum into the final limiter, which took the voice down a decibel) — so the
   **duck is 4 dB** (was 3): under a phrase the bed sits where it did and the voice keeps its place; between phrases
   the music is the full +1.2 dB louder. Lab §6: the voice 3.2–5 LU over the music (the octave preset 1.9; thresholds
   2.6 / 1.4), a sung phrase −8.5…−11.6 LUFS. In the studio e2e's file the sung phrases stand 1.6–2.6 LU over the
   breaks (4.7 before 10 Dec; the threshold 1.2): the sum sits on the final limiter while a phrase is sung, so a
   louder bed costs the voice some of its lead whatever the duck — the singer's Track / Vocal controls remain the
   way to more voice.
5. **The Grand Studio** (the table above): the music alone through a plate of delays; the mix's loudness within 0.2 LU
   of the plate off (lab §6b), the wet −14.8 / −13.9 dB under the music while it plays, the tail at +0.5 s after the
   music stops −42 dBFS (music −14.4), inaudible by +1.5 s, peaks ≤ −3.9 dBFS. Its impulse response (a support script,
   `grandStudio` is exported through `lab.ts`): −60 dB in 1.8 s, the tail's spectrum smooth below 3 kHz (no bin 15 dB
   over its band's median — a dense tail, not a ringing one), darkening above (4–5 kHz −30 dB, 5 kHz+ under −50).
   WebAudio runs every feedback edge a render quantum (128 frames) late: the all-passes take their forward tap from a
   second delay of exactly the stage's length so the two sides cancel; the lines' decay gains count the quantum in.
   The voice's own reverb (the presets' `rvOn`, a convolver in the vocal chain since long before) is a different thing
   and unchanged.

Not measured here, and said so: a real Bluetooth hands-free line, iOS Safari's own behaviour and the owner's earphones
— every figure above is from synthetic signals (the labs) and Chrome's fake devices (the e2es).

## 15 Dec 2026: lossless capture — the low-latency engine, increment 1 (`docs/audio/`)

The owner's 15 Dec brief: the uploaded "SingersVoice — Low-Latency Audio Engine" specification (kept as
`docs/audio/spec-low-latency.md`), "understand the best practice and implement with thorough and robust coding, test it
for 0 bugs"; a restore point `SVLowLatency` first (branch `restore/SVLowLatency` at `b1167c5`). The audit, the gap
analysis, the plan and the baseline are `docs/audio/current-state.md`, `gap-analysis.md`, `implementation-plan.md`,
`baseline-measurements.md`. **Neither listening mode's sound changed**: the monitor path (PERFORMER) and the mix bus
(PUBLISH) are untouched; the work is the capture and what is kept of it.

- **The recorder worklet** (`public/worklets/recorder.js` v2) captures two channels: input 0 the vocal as it leaves the
  chain (as before, passed through), input 1 the microphone before the leveller and the chain — **the dry original**
  (`engine.ts` connects `micSource` to it, and again after a talk-back swap). A pool of 32 buffers of 2 × 4096 frames
  made once; chunks leave by transfer with `{seq, firstFrame, frames}` and come back with `recycle`; a `start` with
  `hold` captures from the Start tap and keeps the chunks in the pool until the writer is linked (the first frame never
  waits for the worker); **nothing is
  allocated, awaited or locked while recording**. A pool that runs dry (the writer 2.7 s behind) never overwrites an
  unacknowledged chunk: the frames are counted as silence on the timeline and reported as an `overrun`. A skipped
  render quantum (`currentFrame` jumped) is an `xrun`, **a mark with its size — no silence put in**: the browser's
  capture FIFO holds the microphone's frames through a skip and hands them over in order after it, so the voice
  captured next belongs where the file puts it, and a silence put in for the skip would push it late by the skip (the
  sandbox shows a 1 024-frame jump of the counter after quantum 0 of a brand-new context, every time — probed: never on
  a context already running — Chromium's first device callback, so the first 85 ms of a context's life are not watched;
  the files stay exact against the clock). A **stall** of the audio
  thread is measured against the wall clock (`Date.now()` in the worklet: the wait between two render bursts more than
  40 ms longer than the device's own callback period, learnt as it goes a millisecond a step — drift of tens of ppm and
  a phone's 20 ms bursts are never a stall), reported with its depth; a mark too.
- **The take writer** (`audio/takeStore.worker.ts`, client `takeStore.ts`): the chunks go over a MessageChannel from
  the audio thread straight to a worker that appends them to `takes/<id>/wet.pcm` and `dry.pcm` (Float32 LE) in the
  origin-private file system through sync access handles, keeps `journal.bin` (16 bytes a piece: `takeJournal.ts`) and
  `meta.json` (`singersvoice.take.v1`: the song, the settings, the latency report, a heartbeat every 2 s, the status),
  and holds a Web Lock on the take. Without sync handles the worker keeps the take in memory (same path, not
  reload-proof; the manifest says `persistent: false`). The stop verifies the frame count against the worklet's,
  finishes the meta and hands the take back. The copy on disk is forgotten once the save is acknowledged, on Cancel,
  on a restart. **A page closed mid-take** leaves its files: the Studio page lists them (`UnfinishedTakes`: Save → a
  kept performance aligned as the page would have aligned it; Discard); a take locked by another tab is never offered.
- **The files**: the vocal stays `vocal.wav` 16-bit (its noise floor is the chain's; a join decodes it as before);
  the dry original is **`dry.wav`, 24-bit** (`encodeWav24`, no dither: one 24-bit step is −138 dBFS, far under any
  room) — Drive: a third file "… · vocal (dry).wav" (`svMedia: 'dry'`, `svDryId` on the take's file; moved by
  `keepPerformance`, deleted by `deletePerformance`); device mode: the record's `dry`. The manifest gains an optional
  `audio` block (`PerformanceAudio`): encodings; `latency` (the round trip used, `measured` / `reported`, how it was
  measured, the browser's base / output / input figures, the chain's hold — `engine.latencyReport()`); `capture`
  (quantum 128, chunk 4096, the microphone's applied AEC / NS / AGC / channels / rate, `persistent`, overruns, xruns,
  stalls, `discontinuities[]`). Old manifests read as before.
- **The singer is told**: after a take with any discontinuity a toast says how many dropouts and about how long, and
  to close other apps; the unfinished-take offer says how much was sung and how many dropouts.
- **Rollback / support switch**: `localStorage['sv.audio.losslessCapture'] = '0'` → the 14 Dec in-memory path (the
  worklet still captures both channels and reports faults).
- **Not done, by the specification's own gate** (needs the owner's approval, `implementation-plan.md`): a native
  companion (JUCE / ASIO / Core Audio), an SFU, cross-origin isolation for SharedArrayBuffer (would break the Google
  sign-in popup, the Drive picker, the YouTube embeds; the pool measures at zero loss), in-take drift correction
  between devices. Not done, no approval needed: a re-mix from the dry file, chunked upload during the take, telemetry.
- **Measured** (`baseline-measurements.md`): frames captured = frames on the audio clock to the frame (288 000 of
  288 000; through a seek, a pause and a seek back 216 448 of 216 448); both channels at their tones; the files on disk;
  the 24-bit master read back; a take whose writer died read back within one chunk; the Studio's own saved take with
  `dry.wav` and the record, the reload mid-take offered back and saved (6 778 ms for 6 735 sung); 0 discontinuities in
  the sandbox.

## The voice gate and the howl suppressor (24 Nov evening; both modes, at the chain's start)

The vocal chain starts `trim → sv-howl → sv-gate → pitch → …` (`voxforge.ts`); both stages are before every
compressor, add no latency, and serve the singer's ears and the record alike (there is one chain).

**`sv-gate` — a voice-evidence expander** (`public/worklets/gate.js`). The owner's recording of 24 Nov had breaths
as loud as the sung lines (01:33, the interlude): a level-based expander cannot tell a breath taken close to the
microphone from quiet singing, and everything behind the gate (the parallel compressor at −36 dB 10:1, the chain's
rider, the bus's rider) lifts what passes. The gate now opens on evidence of a voice — a period found (NSDF ≥ 0.6
on two agreeing 5-ms hops, a 32 ms window at 12 kHz, 75 Hz–1 kHz), a level within `loudUnder` 3 dB of the voice's
own recent level (`singRef`: the voiced hops' level, falling 2 dB/s, never under −45, starting at −30), a bright
sound (≥ 60 % of the energy over 4 kHz) within 12 dB of it (a sibilant starting a word), or a 10 dB transient — each
standing `offset` 8 dB over the room's floor. Voiced evidence holds 150 ms, the rest 60 ms; without evidence the gain
falls to −range over the 180 ms release (attack 3 ms). `range = 36 · gtAmt` (27 dB at the default 0.75; was 24 · gtAmt)
because the parallel compressor behind the gate lifts anything near its threshold back by ten to one: 27 dB before it
is about 20 dB at the chain's output. Measured (audio lab §0): the room −26 dB; a −28 dBFS breath in a break −17 dB
and a −30 dBFS breath right after a phrase −16 dB (its second half) at the chain's output; the sung phrase, its last
100 ms and its first 30 ms untouched (a hard onset opens it on the transient; a soft onset opens within ~15 ms on the
period), a leading "s" untouched. The singer's control is unchanged (Voice gate on/off, "Room and breaths turned
down"); the gate reports `{ floorDb, gainDb, voiced, singRef, heardVoice, bandRatio, bandHops }` for support and the
e2es. 10 Dec: it starts closed and the 'loud' / 'bright' / bright-transient rules wait for the first voice (above).

**`sv-howl` — a feedback suppressor** (`public/worklets/howl.js`). The squeaks at 00:30 and 01:46 of the same recording
were pure tones (7.1 kHz; 9.25→9.43 kHz) with nothing beside them, growing 20 dB in two seconds: a loop closed by the
earbud of a wired inline-mic earphone near its microphone. The stage looks at the input with a 2048-point FFT every
512 frames; a bin over −55 dB that is a local maximum, ≥ 20 dB over the median of ±500 Hz (28 dB under 1.5 kHz), with
no other peak within ±600 Hz inside 12 dB and no partial at f/2 or f/3 (a voice's harmonic has its fundamental
under it), within 30 dB of the loudest bin, standing within one bin for 8 looks (85 ms; 18 looks under 1.5 kHz)
without falling more than 2 dB between looks, gets a peaking notch of −36 dB at Q 24 for 10 s (renewed while the
tone is heard; four at most, the oldest replaced). The look runs on the input, before the notches, so a tone that
keeps coming (the loop still closed) keeps its notch. Always on (no singer control; the lab turns it off for its
pure-tone measurements with `chain.setHowl(false)`). Measured (audio lab §0a): a 9.3 kHz squeal rising from −60 to
−12 dBFS over 1.5 s leaves at −74 dBFS at 1 s (−44…−34 going in: caught on its way up) and −48 dBFS once steady
(36 dB down); the voice under 4 kHz within 0.01 dB of the render without the tone; a voice alone (its harmonics,
its vibrato) never notched. Real feedback on the owner's earphones could not be reproduced here.

## Presets (`packages/protocol/src/audio.ts`)

All sixteen (Natural, Studio, Natural Tune, Punch, Up Front, Radio-Ready, Vibrant, Pop Star, Warm, Bright, Warm
Ballad, Stadium, Telephone, Doubler, Robot, Octave Down) are mid-forward: body under 300 Hz eased (−1.5…−2.5),
1.2 kHz mid +1.5…+2.5, presence +2…+4.5, HPF 100 Hz, compressor −22 dB 4:1 (characters keep their colour on top).
Makeups (`cMk`) are tuned by the audio lab (§3c): change an EQ or compressor value → re-run the lab and retune the
makeup so the preset stays within the ±2.5 dB band. `applyPreset` keeps the singer's input/output trims.

## Preview / Save (Settings → Voice, the Sound sheets)

"Preview my voice" opens the mic through the real chain and a mix bus's rider (PUBLISH MODE: the voice as the
recording gets it) into the ears (the engine's PERFORMER-MODE monitor is muted meanwhile — `muteMonitor`); every preset tap and tweak applies in place, nothing restarts. "Save my sound"
writes `audio_plugin_settings.json` and `app_settings.json` to the Config folder now (`saveSettingsNow`).
