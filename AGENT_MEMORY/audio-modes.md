# Audio: the two listening modes, their levels and the vocal-loudness requirement

Updated 16 Dec 2026. Read this before touching `apps/web/src/audio/*`, `packages/protocol/src/audio.ts`,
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
| track | **−11.2 LUFS** | the backing, normalised from whatever its file was mastered at (±18 dB range); 24 Nov: −14, a quarter louder than the −16 of 23 Nov (the owner's "+25 %"); 10 Dec: −12.8, +1.2 dB (the owner's "+15 %"); **15 Dec evening: −11.2, +1.6 dB (the owner's "+20 %")** — and the ears' track up the same 20 % this time (`PERFORMER_MONITOR.trackLufs` −14.4; `EARS_TRACK_TRIM_DB` stays −3.2). Alone on the bus (no voice to duck under) it comes forward another 1.6 dB (the lift below): the lab measures the music alone at −10.7 (−9.6 wanted; the track's own −4 dBFS ceiling costs a decibel on a bass-heavy song this loud) |
| Grand Studio | plate −13 dB wet | **10 Dec**: `GRAND_STUDIO` in `mixBus.ts` — the music through a 1.8 s plate built from delays, not a convolver (pre-delay 22 ms, 260 Hz–6.5 kHz; four all-passes of diffusion, then eight delay lines of 30–80 ms exchanging energy through a Householder matrix, each damped at 4.5 kHz and breathing 0.6 ms on its own slow sine) at −13 dB under itself (the lab measures the wet at −14.8 / −13.9 under the music), plus +1 dB of air at 9 kHz, between the pocket and the track's own limiter; the voice never goes through it; `new MixBus(ctx, worklets, { grandStudio: false })` turns it off (the lab's tone tests). A convolver was tried first and dropped: its long partitions run on a browser thread of their own that a straining machine starves — the broadcast's sound clicked in the sandbox's live e2e (3–4 steps in 6 s; 0 on the commit before) |
| track ceiling | −4 dBFS | `TRACK_CEILING_DB`: the music's own limiter (2 ms lookahead) after the pocket, so a mastered track brought to −14 does not drive the sum's limiter by itself |
| vocal | **−7.8** (K-weighted, LUFS-like) | each voice's rider target (`VOCAL_RIDER`, +26 dB lift / −12 cut, K-weighted, floor rule); 24 Nov: +1.2 dB (the owner's "+15 %") — **but the ceiling binds** (below) |
| vocal ceiling | −1 dBFS | each voice's own limiter (`VOCAL_CEILING_DB`, release 50 ms) |
| duck | **−1.94 / +1.58 dB** | **15 Dec evening — the owner's "vocal-aware track gain": the music follows the voice: 20 % back (−1.94 dB, `duckDb`) while a voice is sung, 20 % forward (+1.58 dB, `liftDb`) while none is** — a swing of 3.5 dB around the track's level, within 40 ms of a phrase, 100 ms of hold after it, back over 350 ms (`sv-ducker`); the key is heard over −40 dBFS **and 8 dB over the voice bus's own floor** (a microphone's hiss between phrases is the floor, never a voice — the 15 Dec recording's duck stood on the static the whole song). 10 Dec: 4 dB back and nothing between (24 Nov: 3). Lab §6: the voice 3.5–4.9 LU over the music as it plays under it (Octave Down 2.5); the same ducker sits under the ears' track (engine.ts `earsDuck`, keyed by the singer's own voice) |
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
monitor's rider `MONITOR_RIDER`); `trackLufs = −14.4` (15 Dec evening: +20 % on the −16 of 24 Nov, the owner's word — the
one time the ears' track moved with the published one): the track under the Backing level — the player's ears gain
carries `EARS_TRACK_TRIM_DB = PERFORMER_MONITOR.trackLufs − PUBLISH_MIX.trackLufs` (−2 dB from 24 Nov, −3.2 dB from 10 Dec and
still −3.2 from 15 Dec) on top of the Backing level, so the ears' track stayed exactly where it was when the published
track rose on 24 Nov and 10 Dec, and rose with it on 15 Dec. The ears' track follows the singer's own voice the way the
record's does (`earsDuck`, ±20 %). Adjustable per singer: "Your voice in your ears"
(`audioSettings.monitorDb`, ±24 dB, 1.5 dB steps, default 0). Audio lab §7: the ears at −15.1 against the published
rider's −8.0. Measured on the stage (studio e2e): the monitor's rider output −15 dB while the mix bus held the same
voice near −9 dBFS RMS with the music ducked 3.0 dB.

## PERFORMER MODE's latency (24 Nov 2026)

The owner hears their own voice "a fraction of a second" late with Hear myself. What the app holds the voice for
(the chain's lookaheads) was 10 ms with worklets — the browser's WaveShaperNode '2x' oversampling holds the signal
128 frames (2.7 ms) at each of the chain's three shapers (exciter, saturation, the safety's soft clip) plus the
safety limiter's 2 ms. 24 Nov: the three shapers run in our own `sv-shaper` worklet (2× oversampled through two
31-tap half-band filters: 15 frames each, flat to 19 kHz, −54 dB stopband) — **the chain held the voice
2.96 ms** (audio lab §1: measured = reported; the parallel paths still aligned, −43 dB). **15 Dec evening: 5.6 ms** —
the gate's noise suppressor is a 128-frame short-time spectrum (2.7 ms, with the gate on or off, so the chain's hold
never moves with the switch); the owner's brief of that evening (the static) weighed more than 2.7 ms, and the
`EarsDelayNote` says the figure as it is (`chainLatencyMs`). The capture asks for the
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
leveller keeps raw mic peaks between −18 and −6 dBFS (trim −6…+12 dB; 16 Dec: on WebKit the 'phone' reach — the
"singing" line −48 dBFS raw instead of −34, +24 dB at most — a climb on every reading while 12 dB and more under, the
trim remembered per microphone in `sv.audio.trim`; the owner's iPhone with a wired headset) — and raises the trim only when the gate has heard
a voice within the last two seconds (15 Dec: a loud microphone's hiss peaks over the "singing" line too, and was lifted
to +12 dB as quiet singing). All 16 presets are level-matched: a −15 dBFS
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

## 15 Dec 2026 (evening): the static, the +20 % track, the vocal-aware track gain, the live vocal alignment

The owner's brief ("SingersVoice – Audio Quality & Vocal/Track Gain Fixes", with PPD_15DEC.mp4 — the saved show of a
5:24 song, 1920×1080 at 30 fps, AAC): (1) vocal alignment adjustments not reflected immediately — every change to take
effect at once, the vocals synchronized throughout playback and recording; (2) significant static before the track
begins (00:03 until it starts) and in the vocal gaps — intelligent noise suppression / gating that keeps the voice
whole; (3) the default backing-track volume +20 %; (4) a vocal-aware track gain: −20 % with vocals, +20 % without,
smooth, on a reliable VAD; (5) live and offline playback and the recordings alike, no duplicate processing, root causes.

**What the file showed** (`ffmpeg`, spectrograms): 1.1 s of digital silence (the clean start of 10 Dec), then from 1.1
to 11.3 s — before the music — broadband noise flat to 20 kHz at −14 dBFS RMS, as loud as the singing (−11), with two
steady lines at ~1000 and ~1150 Hz (a whine: a USB line's 1 kHz, a monitor's coil) that run through the whole file;
the hiss (12–20 kHz, where neither voice nor music has anything) at −34 dBFS before the music, −43 in the gaps, −36
under the voice — 15–20 dB over a clean mix's; the music at −11.2 LUFS integrated, the Track volume at +21 dB and the
Vocal at +16.5 in the review (the owner fighting the balance). **Root cause** (the lab reproduced it with a −36 dBFS
hiss and the whines at −40, "0d"): the gate took the whine for a voice — a steady tone is periodic, the one thing the
gate asked of a first voice — and `thresholdMax` let a floor over −34 dBFS past the room test; open, the microphone's
static went through the parallel compressor's makeup, the chain's rider and the mix bus's rider (whose floor rule
measured the floor after the gate's own closing and so saw a quiet "room") up to the vocal target: −19 dBFS at the
chain's output in the lab (−52.7 now), −11 in the file; the duck keyed on it and held the music 4 dB down the whole
song. The input leveller added +12 dB of trim on top, taking the hiss's peaks for quiet singing.

**Done** (the gate's six rules and the suppressor: "The voice gate" below; the duck and the levels: the tables above):
- the gate rebuilt and the noise suppressor inside it (2.7 ms, both modes — there is one chain); the leveller raises
  the trim only after a voice; the "Noisy microphone" chip (`NoisyMicNotice`, `engine.inputNoiseDb`, over −45 dBFS);
- `PUBLISH_MIX.trackLufs` −12.8 → −11.2 (+20 %), `PERFORMER_MONITOR.trackLufs` −16 → −14.4 (+20 %);
- the duck replaced by the vocal-aware gain: `duckDb` 1.94 (−20 %) with a voice, `liftDb` 1.58 (+20 %) without, 100 ms
  hold, the key 8 dB over the voice bus's own floor (`sv-ducker` v2, `DUCK`); the same stage under the ears' track
  (`engine.earsDuck`, keyed by the singer's own voice) — live stage, Studio stage, every bus;
- the review's Vocal alignment slider (±600 ms now, was ±300: the owner's take needed the whole +300) heard on the spot
  while the take plays (`TakePlayback.setVocalAt`: the vocal's source alone started again at its new place, through
  its own rider and limiter — `MixBus.swapVocal`; nothing rebuilt, nothing dips); a nudge of 20 ms or more kept with a
  saved take is remembered for the next take on this device (`rememberDeviceLatency(…, 'review')`), and said so.
- What was NOT done and why: the browser's own `noiseSuppression` stays off (a speech suppressor mangles singing); no
  second processing path for PUBLISH — the one chain serves both modes, the mix bus adds no suppression of its own.

**Measured**: audio lab 162 (§0d above; §6: the music alone −10.7 LUFS — the target −11.2 plus the 1.6 lift, less what
the track's −4 dBFS ceiling costs a bass-heavy song this loud; the voice 3.5–4.9 LU over the music as it plays under
it, Octave Down 2.5; the limiter 2.6–2.8 LU on the sung part, up to 3 allowed now; the vocal-aware gain −3.4 dB under
a phrase against the music between phrases, back within 0.9 dB a second after); the studio e2e's stage readings and
saved file (`verification.md`). The owner's own file cannot be re-rendered (it is the mix, not the microphone): the
lab's §0d is the before/after on its case.

## 16 Dec 2026: the desk microphone on speakers — bangs between phrases, quiet lines cut, the track "you hear"

The owner's recording of that night (16DECTrial.mp4, 95 s, a screen recording whose sound is the HyperX QuadCast's own
capture — mono, the room as the microphone hears it, boosted ~12 dB and clipped): "lot of banging noises, bursting
sounds, even when any keyboard key is pressed — disable any digital operations noises"; "the noise cancellation is
dominating and muting vocals"; "the track volume does not impact at all, despite I bump it up"; "give the user a chance
to cancel at any point and exit that screen".

**What the file showed**: the owner listens on SPEAKERS (the "headphones recommended" chip on, "I'm on speakers" off,
Hear myself ON): the music comes out of the room into the microphone; the three count-in clicks (1.2 s apart, 4.7 /
5.9 / 7.1 s) reach full scale in the file; every key press and mouse click is a thump at 25–75 Hz (the mouse click on
Finish at 93 s the biggest); the voice goes out of the speakers back into the microphone again (Hear myself on
speakers: a loop). **Root causes**: (1) the gate's 'loud' / 'bright' / 'transient' rules opened on any click or thump
once a voice had been heard, and the chain behind (the parallel compressor's makeup, the rider) lifted it to the
voice's level — a bang; (2) the 15 Dec gate let its floor rise in every unvoiced hop — the room's music, periodic most
of the time but not always, lifted the floor to itself and the singer then had to stand 8 dB over the MUSIC to open the
gate: quiet lines cut ("muting vocals"); a quiet line over a loud hiss fell under the same 8 dB; (3) the Track volume on
the stage's Sound sheet was PUBLISH MODE's balance — it moves only the saved mix, where the guard holds the whole under
its line, so the owner's +10.5 (and +21 on 15 Dec) buried the voice in every recording while changing nothing in their
ears; (4) during a take the only way out was the Home icon (a cancel with a confirm) — nothing said Cancel.

**Done** (the gate's rules below; `lib/listening.ts`; `MixBalance.tsx`; `Sing.tsx`):
- the gate (v3.1): loud / bright / transient count only WITHIN A PHRASE (within 0.6 s of a voiced hop); outside one a
  loud or bright sound counts only once it has lasted 32 ms within 6 dB of its loudest (a word's "s", never a click's
  ring); the shut gate goes 12 dB deeper than its range outside a phrase; the floor rises only outside a phrase; a
  clear period (clarity ≥ 0.75) is a voice 4 dB over the floor; one very clear hop opens a closed gate (a phrase's
  first vowel 5 ms sooner; the plosive before it is softened for the ~15–20 ms until the vowel — the price of no bangs);
  the suppressor learns only from hops with no period at all for 53 ms on end, or after 2 s shut, or before the first
  voice — never a quiet line, never music changing chord; a steady tone is told by a fractional period within 0.15 %,
  a level within 2 dB and the NSDF's half-period dip ≥ 0.9 (a sine), for 1.5 s — a held note is never one; a tone found
  once is known at once when it returns; a tone the level leaves upward gives the floor back;
- the count-in click −18 dBFS (was −12), 1 kHz;
- **the speakers mode** (`appSettings.output` auto / speakers / headphones; `lib/listening.ts` `onSpeakers`, `monitorOn`):
  on speakers echo cancellation is on (the room's music and the count-in out of the microphone — `engine.setSpeakers`,
  swapped in place like talk-back) and Hear myself is OFF (the loop); on headphones the cleanest voice and Hear myself
  the singer's. 'auto' goes by the default output device's name (`headphonesLikely`: "Headphones (…)", earbuds, a
  headset → headphones; "Speakers (HyperX QuadCast)" → speakers — the safe side; a browser's fake devices → unknown =
  headphones); the stage's chip says which and flips on a tap; the Sound sheet and Settings carry the choice. The old
  "I'm on speakers" tick (echo cancellation) became `output: 'speakers'` once;
- **the track you hear** (`EarsTrack`): the stage's Sound sheet opens with the two things the singer hears — "Track in
  your ears" / "Track from the speakers" (`backingGain`, now a 1.5 dB stepper, −24…+6 dB on the performer track level,
  the 85 % default = −1.4 dB kept) and "Your voice in your ears" — and the recording's balance is NOT on the stage any
  more: it sits on the review (beside the playback, heard) and in Settings, its labels say "in the recording" / "for the
  audience" / "in the broadcast", its range is ±12 dB (`MIX_BALANCE_DB_MAX`; was ±30) and every stored balance went back
  to 0 / 0 once more (`mixV5`). The ears' sum (the track up to +6 dB, the voice, the count-in) runs under the ears' own
  limiter now (`engine.earsLimiter`, −1 dBFS, 1 ms of lookahead counted in `earsLatencyMs` and the delay note);
- **Cancel during the take**: a plain Cancel beside Finish from the count-in on (and while paused) — stops, throws the
  take away, leaves for the track list (a join: the performances); the Home icon does the same and goes Home. Both ask
  once ("Stop and throw this take away?").

**Measured**: audio lab §0e (the desk, through the whole chain: a key press −21 → −43 dBFS, a thump −25 → −62, a mouse
click −15 → −45; the phrases and the "s" within 2 dB; a 3 s held note untouched, ripple 0.5 dB; a −31 dBFS line over a
−38 hiss at the same level as over a clean room); the gate's unit tests (17: a quiet line 5 dB over the floor; clicks
≥ 20 dB down while the "s" and the vowel pass; held notes at 120 / 250 / 440 Hz with a singer's slightest drift never
steady; a whine after a phrase caught within 2 s and known when back; music in the room never lifting the floor into
the singer; a quiet voice never learnt); the studio e2e §5d (speakers: AEC on, Hear myself off and out of reach; the
chip tapped: AEC off, Hear myself back; the sheet's order; the track-you-hear stepper). **Not verifiable here**: the
owner's own room — the lab's leak is synthetic; echo cancellation's residual on their speakers; whether the HyperX's
jack reads as speakers on their Windows (one tap fixes it either way).

**Trade-offs taken** (`decisions.md`): a phrase's first plosive after a rest is softened for 15–20 ms (no bang is worth
more); without echo cancellation the room's music is learnt as the noise in long breaks and shaves the next phrase
by up to 4 dB (the speakers mode is the cure — and the microphone itself switches it on now, below); a whine within
6 dB of the singing is not caught by the steady rule.

## 16 Dec 2026, later: the speakers HEARD, not guessed (PPDTrial_11.mp4 — the first recording on the new build)

The recording showed the chip saying **headphones** with Hear myself ON while the owner listened on speakers: the
default output's name on their machine carries none of the headphone words (or the chip had been tapped), the speakers
mode never came on, and the voice went speakers → microphone → speakers: a broadband roar at the ears' limiter's
ceiling from 71 s to the end. A guess from a device's name is not enough; the microphone itself says whether it hears
the speakers, and that word wins.

**Two pieces of physical evidence** (`lib/listening.ts` `speakersHeard`, `reportSpeakersHeard`, `loopEvidenceNeeded`):
1. **The count-in's clicks back** (`sync.ts` `CLICKS_HEARD`, `clicksBack`; `engine.countInClicks`): the count-in's
   recording read a second time with rules for this one question — an answer from 4 ms on (a wired device's round trip
   can be under the 40 ms a person needs), none past 160 ms, two within 30 ms of each other, and each over within
   120 ms (`CountAlongClick.lengthMs`: from the onset until the envelope first falls 10 dB under its peak — a click is
   a burst and the room's reverb after it (05:40: 60 was the click alone; a room lets its envelope fall 10 dB in
   60–100 ms), a counted word stands 150 ms and more). On speakers this says so before a note is sung; the latency
   measure (`COUNT_ALONG`, unchanged) reads the same clicks as the device's round trip, as on 10 Dec.
2. **The loop watch** (`public/worklets/loop-watch.js` 'sv-loop-watch'; `engine.makeLoopWatch`, `loopReport`): input 0
   the player's output (the track as it goes to the speakers — never the voice monitor, which the microphone always
   correlates with a chain's hold later), input 1 the microphone after `trim`. Two looks every second: the WHOLE BAND
   (low-passed, 4 kHz; the last second of the microphone against the track at every lag 5–400 ms, normalized by the
   energy under each lag's window, 24 lags a block) finds the lag; the TOP OF THE BAND (2.5 kHz and up at 12 kHz, the
   last 0.25 s, at that lag ± 2 ms only) confirms it — a singer on headphones singing in tune with the melody
   correlates in the whole band (the same note is the same waveform while the two hold a phase) but never above
   2.5 kHz, where the track's brightness comes back out of the speakers at the one lag. Report
   `{ corr, lagMs, hf, hfDb, refDb, micDb }`. The engine counts reports in a row at one lag (± `LOOP_LAG_AGREE_MS` 10)
   with `corr ≥ LOOP_CORR` 0.2, the track over −50 dBFS and the microphone over −70: `LOOP_HITS` 3 when the top band
   confirms (`hf ≥ LOOP_HF_CORR` 0.12), `LOOP_HITS_UNCONFIRMED` 8 when it cannot (a dark track). Cost: ~6 M multiply-adds
   a second in the whole band, a few dozen lags in the top band; the node is kept alive by a silent sink.

**What follows**: `onSpeakers` is true while `speakersHeard` is set (whatever `appSettings.output` says) → Hear myself off,
echo cancellation on (the existing speakers mode), the chip "speakers · heard" (`data-listening-heard` clicks | loop)
and a toast once ("Your speakers reach the microphone (the count-in came back | the music is in it, N ms) — Hear
myself is off and echo cancellation on. On headphones after all? Tap the speakers chip."). The chip tapped to
headphones drops the latch (`setOutput('headphones')`) and the loop watch then needs 6 confirmed reports at 0.25 and
never an unconfirmed verdict; the clicks are believed again whatever was tapped. Nothing is stored: the evidence is
the session's.

**Also from the recording** — what the roar had done, fixed on its own account:
- the bandwidth measure called the HyperX QuadCast a phone-call line (the roar: nothing over 11 kHz against the mids)
  and the chain was fitted to a phone call: a microphone wired to the computer by its name — a USB "(vid:pid)", "USB",
  "Built-in", "Internal" — is never 'phone' (`platform.ts wiredMicByName`, `engine.judgeBandwidth`);
- the suppressor learnt the room's music before the first voice and in every break of 2 s, and shaved the next
  phrase by 4 dB where their harmonics met: tried and REVERTED — a cut that let those paths learn a periodic sound only
  when it was one steady tone (`steady || clarity < NS_LEARN_CLARITY`) read 0.0 dB in the gate's music test but lost
  the audio lab's §0d: the 15 Dec whine under a louder hiss is periodic and never steady by the tone rule (the NSDF dip
  fails under hiss), so nothing was learnt at all and the whine stood 20 dB short. The music's 4 dB stays a documented
  trade-off of the headphones mode with speakers in the room; with the speakers heard, echo cancellation is the cure;
- the Noisy microphone chip, with the speakers heard, says "Your speakers are in the microphone (N dB of room sound)"
  instead of blaming the microphone (`data-noisy-room`);
- the delay note names the pitch stage's share: "17 ms is the app (11 ms of it the pitch correction of this preset)"
  (`engine.pitchDelayMs`): a tuning preset (Natural Tune, Pop Star, Robot) holds the voice by a few periods.

**Measured**: `loopWatchWorklet.test.ts` (8: headphones — both looks under the chance line; speakers — found at 60 ms
and confirmed report after report under a voice; nobody singing — near 1 with the top band; a singer in tune with the
melody — the whole band over the bar, the top band never; the track silent — nothing; the clicks back at 28 ms heard
(and the latency measure reading the same 28); counted words 60 ms after the clicks not clicks; one click or nothing —
nothing); the studio e2e (the loop watch hears nothing of the speakers in the fake
microphone during a take: correlation under 0.2, the chip headphones; the count-in sung through and the counting
browser's words: the chip never "heard"). **Not verifiable here**: the owner's room — whether their speakers' leak
reads over 0.2 at their microphone (the roar did, by a mile) and what lag; whether the clicks come back through their
speakers at the count-in's −18 dBFS.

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
**15 Dec evening (the owner's recording of the day — ten seconds of static at the level of the singing before the
music, static in every gap, a whine throughout; see "15 Dec evening" below):** (1) `thresholdMax` (a level over −34 dBFS
counting as singing whatever the floor) is gone — it let a loud floor through; instead the floor no longer rises while a
voiced hop holds the gate, so a long phrase cannot lift it into itself (the reason the escape existed); (2) the floor
starts right: the quietest 4 ms of the stage's first fifth of a second is the floor it starts from (unless a clear voice
was in that fifth — a reset mid-phrase, the lobby's talk — then the room is not known yet and the floor climbs instead),
nothing opens the gate during that fifth, and the floor then climbs 60 dB/s for two seconds; (3) before any voice has
been heard a voiced hop also wants an ONSET (6 dB over the quietest of the last third of a second) or a window that is
alive (periods moving over 1 % or levels over 1.5 dB — a voice already singing when the stage starts; a whine shows
neither); (4) a STEADY TONE — periods within 0.4 % and levels within 0.5 dB of themselves over a third of a second, the
spectrum pure (three adjacent bins of the suppressor's frame carrying 80 % of the energy), for 1.5 s on end — is a
machine, not a singer: it closes the gate and raises the floor to itself; (5) a note that is going (voiced within the
last 0.3 s) is followed down to 2 dB over the floor, so a phrase's quiet end and a held note's fade stay a voice; (6)
**the noise suppressor** (same worklet): a 128-frame / 64-hop short-time spectrum (root-Hann in and out, 2.7 ms of
delay) learns the noise's spectrum while the gate is closed and the input within 10 dB of its floor (a one-second
follower, the same up and down — a one-sided one reads the noise low), then takes it out of every frame with a
decision-directed Wiener gain per bin (Ephraim–Malah's smoothing, 0.98 per 128 frames: no musical noise), never
deeper than 15 dB; the gate's own gain is applied after, on the delayed signal. A clean microphone's noise is too quiet
to learn as anything and nothing is changed; the gate off is a plain 128-frame delay. Reports `noiseDb` (the microphone's
noise as learnt, at the chain's input), `nsDb` (what the suppressor took out of the last quarter second), `steady`,
`steadyTones`, `delayFrames` — engine.ts turns `noiseDb` less the trim into `inputNoiseDb` and the stage shows a
"Noisy microphone" chip over −45 dBFS (`NoisyMicNotice`: turn off the system's microphone boost, keep the microphone
away from the computer, try another). Measured (audio lab §0d, the recording's case — hiss −36 dBFS, whines at 1000 and
1150 Hz at −40, phrases at −16): the noise before the first phrase leaves the chain at −52.7 dBFS (−19.2 with the gate
off — the chain's own makeup had lifted it), a take with no voice at all −52.7 throughout and no voice ever heard, the
breaks 35 dB under the sung phrase, the whine −67 (−40 in), the voice within 0.1 dB of the clean render, the hiss under
the voice (8–16 kHz) 12.6 dB down; through the mix bus the voice bus sits 25–45 dB under the singing in every break
(the recording's: 3 dB under). Unit (`gateWorklet.test.ts`): the spectrum path bit-exact one frame late, a −33 dBFS
floor never opening the gate, a 1 kHz whine at the start never, one arriving later made the room within 1.5 s, a voice
over a −36 hiss kept within 1.5 dB with the hiss under it 10 dB down, the gate off a plain delay.
**16 Dec (the desk microphone on speakers; "16 Dec 2026" above):** (7) `loud`, `bright` and `transient` only within a
phrase (`PHRASE_S` 0.6 s of a voiced hop) — outside one a loud or bright sound counts once it has lasted `SUSTAIN_HOPS`
(6, 32 ms) within `SUSTAIN_DB` (6) of its loudest; (8) the shut gate `DEEP_DB` (12) deeper than its range outside a
phrase; (9) the floor rises only outside a phrase (15 Dec: only in unvoiced hops); (10) a period of clarity ≥
`CLARITY_CLEAR` (0.75) is a voice `VOICED_OVER_ROOM_DB` (4) over the floor, the full `offset` otherwise; (11) one hop of
clarity ≥ 0.8 opens a CLOSED gate (not only the first voice); (12) the period is found on every hop that carries
anything and the suppressor learns only from runs of `NS_LEARN_RUN` (10) hops under `NS_LEARN_CLARITY` (0.35), or after
`NS_LEARN_CLOSED_S` (2) shut, or before the first voice, within 6 dB of the floor — and uses its model only after
`NS_INIT_HOPS`; (13) the steady tone: the period to a fraction of a sample (a parabola over the NSDF peak), within
`STEADY_PERIOD` 0.15 %, the level within `STEADY_LEVEL_DB` 2, the NSDF half a period in at least `STEADY_DIP` 0.9 below
zero (a sine; the 128-bin purity is gone — it read 0.95 for every low voice), for 1.5 s; a tone found once is known
(`STEADY_KNOWN_DB` 2, 1 % of period) and steady at once; a tone the level leaves UPWARD gives the floor back
(`floorBeforeSteady`); the NSDF table starts one lag under 1 kHz so a 1 kHz tone is found as itself.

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

## 16 Dec 2026, 04:11: the iPhone — the vocal 25 % quiet, the voice half a second late in the ears (Safari, a wired headset)

The owner (04:11): "on Mobile, the audio of vocal need to be bumped by 25 % and the latency of self vocal need to be
more accurate — I hear my voice after 0.5 seconds later, please ensure both are aligned. This entire thing I
mentioned is for Mobile only." iPhone + Safari, a wired headset always. Nothing of it can be measured here (no
iPhone): the two fixes below follow from what Safari is known to do and what WebKit's source says, and the take's
record and the Sound sheet now carry the figures that will say whether they held.

**The level.** Safari without echo cancellation (our headphones mode) gives a very low input level — a known Safari
≥ 16 trait (others report a 50× gain needed) — and the leveller's "singing" line (a raw peak over −34 dBFS) never let
such a voice count, its cap (+12 dB) could not have reached anyway, and the chain's and the bus's riders then
stopped short of their targets. Done (`engine.ts startLeveller`, `levelReach`): on WebKit (iOS, Safari) the 'phone'
reach — the singing line −48 dBFS raw (the gate's own word that a voice is there within 2 s keeps hiss out, as since
15 Dec), the cap +24 dB; elsewhere the 'desk' reach stays (−34, +12: a room's speakers 30 dB down must never be
lifted into a loop — the owner's PC case); on both a climb on every reading (100 ms) while 12 dB and more under the
−18 line (every third otherwise), and the trim remembered per microphone name (`sv.audio.trim`, like the round trip)
so the next take starts at it. Measured: the studio e2e §9 (the Chromium told to use the 'phone' reach) — a −41 dBFS
fake microphone brought to +18 dB and more within 12 s, the mix bus's voice at its level all the same, the trim
remembered and the next opening of that microphone starting at it.

**The delay.** WebKit hands the microphone to Web Audio through `WebAudioSourceProviderCocoa`: a one-second ring
(`kRingBufferDuration = 1`) written by the capture thread and read one quantum per quantum rendered — `provideInput`
pulls at `m_readCount` and only ever adds `framesToProcess` to it; `AudioSampleDataSource` anchors the read offset
once (`endFrame − timeStamp − minimumBuffer`) and never skips ahead, re-anchoring only when the read falls outside
the ring. So every stall of the audio thread since the microphone node was made — the worklets compiling, the song
decoding, the camera starting, a GC — stays as that much delay on the voice (ears and recording alike) until the
backlog is longer than the ring. The owner's half second is a backlog, not the device. Done (`engine.ts`):
- `inputBacklogMs`: the render clock's shortfall against the wall clock since the node was made (a stall is exactly
  a quantum not rendered while the capture went on) — on WebKit only (`WEBKIT_INPUT_RING` = iOS or Safari; Chrome's
  FIFO drops on overflow and has no backlog); the signal `inputBacklog` read by the leveller's timer;
- `resyncInput()`: when the backlog is `INPUT_RESYNC_MS` 40 and more — never mid-song or mid-recording — the context
  suspended for `INPUT_RESYNC_S` 1.3 s with the capture running on, then resumed (allowed without a gesture while the
  page captures, WebKit's own rule; a resume not back within 3 s is asked again and not waited for): the next pull
  falls outside the ring and Safari anchors anew, a chunk behind. Called before every take's clock is read
  (`Sing.tsx`, after the song and the layers are ready) and 3 s after the microphone opens; `inputResyncs` counts;
- the take's record carries `inputBacklogMs` at the start and `inputResyncs` (`LatencyReport`); the Sound sheet's delay
  note says "Right now the microphone is also running N ms behind (Safari's capture fell behind at a stall) — put
  right when you start a take" while it is (`data-input-behind`);
- `inputLatencyMs` on WebKit, when the track gives no figure: `WEBKIT_INPUT_MS` 80 (20 ms pushes, three held before
  the first read — the data source's minimum buffer — plus the push itself), not the context's 10 ms: the recording's
  hold on the track 70 ms longer on an iPhone that has not counted its count-in. The count-in's measure overrides.

**Not verifiable here**: all of the iPhone — the level Safari gives, whether the backlog is what the owner hears,
whether a 1.3 s pause clears it (the ring is 1 s in every WebKit revision read; were it ever longer, the pause would
add to the backlog instead — the record would show it), whether `resume()` comes back without a gesture on their
iOS. The studio e2e only shows the ring logic inert on Chromium (backlog 0, no re-sync). What the owner can read off
the phone: the Sound sheet's delay note during a take ("N ms is this device (measured)" once they have counted the
count-in; the "running behind" line before a take), the mic line's "auto level +N dB".

## 16 Dec 2026, 05:40: the roar breaker and the session log (Trial12.mp4)

The owner: "PC output is at its worst — looks like the audio is cracking the moment track started, and its reflecting
on vocal feed too"; and "create a log for every session and download in drive with trial_version_date_time so we
can inspect when I upload here for quicker debugging … make sure in mobile too, store under debug folder … As Admin,
please ensure to share the file URL to me in Debug page on Admin interface only".

**What the file showed** (60 s, the system's output captured): the chip "headphones" start to end, the count-in's
three clicks at 1.0 / 2.2 / 3.4 s, and from the track's start (9.4 s) to the end a saturated feedback roar — RMS
−1…−4 dBFS pinned at 0 dBFS, thousands of sample jumps a second, energy from the bass to 16 kHz (harmonics of a
clipped loop; 94 / 188 Hz the fundamentals). The speakers in the microphone with Hear myself on, as in Trial 11 —
and neither new piece of evidence fired: a saturated loop is no longer the TRACK (the loop watch's correlation has
nothing to find in a signal that is mostly its own recirculation), and the clicks were not heard back (why, the log
will say: the count-in's reading is in it now).

**Done**:
- **The roar breaker** (`engine.watchRoar`, in the leveller's 100 ms tick beside `watchVoice`): the processed voice's
  RMS at `ROAR_RMS` −9 dBFS and more for `ROAR_READINGS` 15 readings on end (1.5 s) with the monitor on is a loop — the
  chain's rider holds a voice near −16 dBFS RMS and its safety ceiling is −3, so no singer sits there for that long;
  `reportSpeakersHeard(0, 1, 'roar')` latches the speakers mode (Hear myself off, echo cancellation on — the loop
  cannot stand without the monitor), chip "speakers · heard", a warn toast "(a feedback loop, stopped)"; `engine.roars`
  counts. A chip tapped back to headphones is believed and the breaker fires again within 1.5 s if the loop returns.
  The clicks back and a roar — hard evidence — also make the CHOICE itself speakers (`appSettings.output`, kept): a
  chosen "headphones" on a machine with speakers (Trial 12: "headphones" start to end) started every take in a loop;
  the next visit now starts safe, and one tap undoes it.
- **The session log** (`lib/debugLog.ts`): one text file per visit, `trial_<build>_<YYYY-MM-DD>_<HH-MM-SS>`, in the
  store's Debug folder (`DRIVE_TREE.debug` 'Debug', svType `debugLog`; the device's own store under `debug:` keys when
  Drive is not linked — the same code on the phone). In it: the build, the device, the settings and every change, the
  listening state and the microphone's word on the speakers, every toast / error / warning, the count-in's reading,
  the loop watch's reports, the trim, the gate's report and the engine's figures every 2 s while a microphone is open
  (`watch(engine)` from Sing.tsx and MeetRoom.tsx), each take's start / latency record / finish / cancel. Written at
  the end of every take, when a stage or a meet is left, every 60 s while a microphone is open, and from the Admin's
  Debug page (`/admin/debug`, super admins only: this visit's log, Save the log now, every log newest first with its
  Drive link, Copy link, Download, Delete; `screens/AdminDebug.tsx`; linked from the Admin page). `window.__svDebugLog`
  for support. Nothing load-bearing: a failed write is a line in the next one.

**Measured**: the studio e2e §9 — the log written to the device's Debug store at the end of a cancelled take, named
trial_<build>_<date>_<time>, with the take's start, the latency record, the snapshots, the loop watch's reports, the
trim, the toasts and the listening state in it, and the visit's log knowing its file. The roar breaker: not reachable
in the e2e (no loop in a browser with a fake microphone); its rule is a level the chain cannot hold without a loop.
**Not verifiable here**: the owner's room again — the next log will say what the count-in heard and what the loop
watch read before the roar.

## 16 Dec 2026, 06:29: the first two session logs — what was really wrong (Trial13.mp4, trial_fa71feae090d_06-21-01 / 06-22-46)

The owner: "horrible output, please check the recording and as well as logs — please inspect where the issue is, why the
vocals failing. I suggest you can go back to the restore point what went wrong and get the fix from there too."

**What the logs said** (the first evidence of the night that was not a screen recording):
- **Every level at its limit**: `monitorDb` +19.5 (the voice in the ears), `backingGain` 1.995 (+6 dB, the track in the
  ears), `trackDb` / `vocalDb` +12 / +12 (the recording's balance), the chain's `inGain` +2.5 and `outGain` +8.5 —
  pushed there, one by one, while the voice was being muted. The ears' sum ran 20 dB into the ears' limiter: the
  "cracking" of Trial 13 (the system's output pinned at 0 dBFS the whole song, no loop in it — the loop watch read
  the microphone at −55 dBFS with the track at −12: nothing of any speakers).
- **Echo cancellation muted the voice** (visit 2, take 1, the speakers mode of that build: AEC on): the voice in the
  mix bus at −27…−55 dBFS RMS while singing, against −9 without it. Chrome's canceller takes the singer for an echo
  while the music plays and suppresses them — the owner's "noise cancellation muting vocals" since 10 Dec, named.
- **The level breaker fired on the owner's own singing** (visit 1, 00:59: `roar: 1` with no speakers in the room):
  the chain's output at +8.5 dB sat over −9 dBFS RMS for 1.5 s on a loud line — Hear myself cut mid-take, the choice
  set to speakers, the microphone captured again with echo cancellation (a gap in the take). Wrong on every count.
- **The leveller's floor and its memory**: a visit that ended on a thump (the trim dropping 2 dB a reading to +2) left
  +2 remembered; the next take's soft lines at a distance peaked under −34 dBFS raw — never "singing" to the 'desk'
  reach — and stayed under the gate's floor: `gate.gain −39, voiced false` through the whole phrase, the mix at −54.
- **The microphone went silent** (visit 2, take 4, 02:50): seven readings over −6 dBFS (a thump), the trim down to −3,
  then −98 dBFS for the rest of the take — a HyperX QuadCast mutes when its top is tapped (its light goes off).
- The count-in heard no clicks back in either visit — rightly: no speakers were in the microphone.

**Done**:
- `levelsV6` (`state/settings.ts`): every level back to its default once per device — the ears' voice and track, the
  recording's balance, the chain's in/out gains — and a toast saying so once; the voice in the ears clamped to ±12 dB
  (`EARS_DB_MIN/MAX`, was ±24).
- **Echo cancellation is a switch, off by default** (`appSettings.echoCancel`; `lib/listening.ts aecOn`; the Sound
  sheet's listening choice, speakers only): on speakers Hear myself stays off (the loop) and the microphone is captured
  WITHOUT the browser's canceller unless the singer ticks it — the switch says plainly that it thins the voice while
  the music plays. The music then reaches the recording faintly; the voice is whole.
- **The level breaker is gone**; in its place **the loop look** (`worklets/loop-watch.js` input 2 = the voice monitor;
  `audio/loopVerdict.ts`): the microphone against the monitor's output in the top of the band at lags 8–140 ms (under
  a vibrato's own cycle, 170–250 ms, where a held note matches itself) — a positive lag can only be the room, the
  voice back out of the speakers. A strong reading (`self` ≥ 0.25) counts clean when the gate heard no voice for most
  of that second (two clean in a row at one lag: the loop), or while singing when the lag stays over a change of
  pitch of 15 % and more across three readings (a period's comb moves, a room's lag does not), or saturated when the
  microphone's whole band is pinned near full scale (−9 dBFS RMS and over — a crest no voice holds; a shout reads −12
  and under) with a match of 0.6 and more, two readings; a held note on headphones says nothing. Always believed,
  whatever was tapped (`speakersHeard` 'roar'): Hear myself off.
- The leveller: the 'desk' singing line −42 dBFS raw (was −34; the gate's own word keeps hiss out, and on speakers
  the monitor is off, so a lifted leak cannot loop); the trim remembered on the way UP only (a shout or a tap drops it
  for the moment, never for the next take).
- `engine.inputSilent` + `SilentMicNotice`: the raw peak under −80 dBFS for 3 s after sound had been heard → "The
  microphone has gone silent — muted at the device? A HyperX QuadCast mutes when its top is tapped".

**Measured**: `loopWatchWorklet.test.ts` 12 (the loop look: a held note on headphones reads its own period and the
verdict says nothing; the monitor back 45 ms later under the voice found at 45 ms — the verdict clean between
phrases, or over moving pitch, never on one held note; a saturated roar — the microphone at −3…−5 dBFS RMS, the match
0.67–0.88 at 60 ms — heard even voiced on one pitch; a shout on headphones at −12 dBFS RMS is no roar); the studio e2e §5d (speakers:
captured WITHOUT echo cancellation, Hear myself off; the switch ticked → captured with it, unticked → without; the
loop look with Hear myself on: `self` under 0.25, no loop heard). **Not verifiable here**: the owner's room — the next
log says whether the loop look ever fires on them.

**On "go back to the restore point"**: the 15 Dec state (SVLowLatency) had the static, the whine, the +21 dB track and
no speakers handling at all; the logs point at four exact causes, all fixed above, and the log itself is what tells
them apart — a rollback would have thrown that away. Said to the owner.

## 16 Dec 2026, 13:33: the first log of the new build (trial_13ca64d3b31b_2026-12-16_13-33-34, PPDTrial13_Both.mp4)

The owner: "a lot better output" — then: static in the first seconds before the vocals ("picked by the mic and doubling the
noise effect"), the video 1–2 s behind the audio in the saved file, the review's progress bar missing (no keys, no wheel),
"Vocal alignment" broken one word under the other (and the like on other screens). The restore point `restore/RP_Decent_16DEC`
= 13ca64d.

**Measured** (the merged file: 0–69.9 s the owner's capture card recording of the screen and the ears; 69.9 s on, the saved
show, its first 4.4 s trimmed by the owner's cut):
- The capture's first seconds carry a 30 Hz buzz with harmonics to 17 kHz at −30 dB — the capture card's own (the frame
  rate), louder while the screen is still; the app's ears were silent then (`ears −120`, Hear myself off) — not ours.
- The saved file's intro (the track's first 4 s are near-silent, the owner's cut keeps 0.4 s of them) carries broadband
  bursts of 0.5 s at −12 dB RMS, 2–12 kHz flat (72.2–72.7 s, 74.5–75.2 s) that the ears' capture does NOT have at the same
  moments of the song — so not the track. The loop watch read the microphone at −59…−61 dBFS over those seconds (the
  room), the mix's voice meter −83…−89 at the snapshots either side of them: a half-second burst between two readings two
  seconds apart. The shape (the chain's presence boost at 3.4 kHz on hiss, the HPF under it) and the gate's own rules say
  what they were: the microphone's floor through an OPEN gate — the gate's loud rule measures against the voice's recent
  level (`singRef`), which falls 2 dB/s between phrases to −45; on this microphone (the voice at −30 dBFS raw, the room at
  −60) a breath or a whisper 13 dB over the room passed it after seven seconds of intro, and the chain's +18.5 dB (the
  owner's +2.5 / +8.5 and the compressor's makeup) with the review's +12 dB vocal balance made it −12 dB RMS of "static".
  The gate's bright rule was one hop from the same.
- The levels reset of 06:29 had NOT held: the sound settings at 13:33 carried monitorDb 12 (the clamp), backingGain +6,
  inGain 2.5 / outGain 8.5 from before — `pullSettings` had brought an older copy back from the Config folder within two
  seconds of the reset (the reset was keyed by a device-local mark; the Drive copy had no mark and a newer `updatedAt`).
  The app settings came the same way (`output: speakers`, trackDb / vocalDb 12 / 12 from an 11:43 session on another
  device or profile): the take started with Hear myself OFF for its first 17 s, until the chip was tapped.
- The saved show's picture ran at ten frames a second (every third frame of the 30 fps file new): the show's timer starved on
  the owner's Mac. The own cut-out's delay was a ring of eight TICKS (250 ms at 30 a second) — at ten a second, 800 ms:
  the picture 0.8 s behind the voice, plus the camera's own path. The owner's "1–2 seconds".
- The loop look read `self` 0.3–0.58 at 8–13 ms on the owner's held notes (the voice's own period: lag = k·period − the
  chain's hold); never a verdict (`roars 0`) — but the "sung" rule (the lag staying while the pitch moves) could have: a
  period's comb has a tooth every 3–10 ms, closer than any agreement window.
- The count-in heard nothing back (headphones); two xruns (5 ms); the trim started at −3 (the old build's last write).

**Done**:
- `levelsV6` is a mark IN the audio settings (`AudioPluginSettings.levelsV6`): any copy without it — local, or pulled
  from the Config folder — gets the reset when it is read, and comes out stamped now (the newer copy on every device).
- The gate (`worklets/gate.js`): outside a phrase the loud and bright rules also want the hop `OUT_OF_PHRASE_OVER_ROOM_DB`
  (18 dB) over the floor — a breath on a quiet microphone stays the room, the "s" that starts the next word (24 dB over)
  comes through. The gate reports `openedBy` (voiced / loud / bright / transient counts); the log's snapshot carries it.
- `engine.inputQuiet` + `QuietMicNotice`: the trim at the reach's top for 8 s of singing → "Your microphone is quiet: the
  app is lifting it +N dB, as far as it goes, and its hiss comes up with it — sing closer, or turn its gain up".
- The show's own cut-out delay in TIME (`pickDelayedFrame`, `DelayedCanvas` stamped frames): the frame drawn a lag ago,
  whatever the timer's rate.
- The review: the timeline's styles apply wherever it is drawn (`.timeline`, not `.controls .timeline`) — the bar is there;
  ← / → five seconds (Shift: thirty), Space plays / pauses, the wheel over the bar five seconds a notch; "Vocal alignment"
  on one line (`flex: 1 1 14em; min-width: 12em`, nowrap). `.row > *` keeps its width and wraps as a whole (`flex-shrink:
  0; max-width: 100%`) — the one-word-under-the-other wrapping everywhere; the phone stage's status row keeps shrinking.
- The loop verdict: the sung rule gone; clean or saturated only; saturated reads the raw peak too (the leveller pulls the
  trim on a roar); nothing under the device's round trip (`outputLatencyMs + inputLatencyMs`) counts.
- The log's snapshot: `mixPeak` (the track's and the voice's loudest 43 ms over the two seconds, read ten times a second).

**Measured**: `loopWatchWorklet.test.ts` 13 (the owner's own readings never a loop; the loop at 45 ms found clean; the roar
with the trim pulled down found by the raw peak); `showDelay.test.ts` 5; the audio lab §0e (a quiet microphone: a breath
8.5 s into a break 32 dB down — 1 dB down before, the chain lifting it to −29 dBFS); the studio e2e: the sound settings
without the mark reset and stamped (§5d), the review's bar / keys / wheel / label (§3), the quiet-microphone chip (§9).
**Not verifiable here**: the owner's room and microphone — the next log's `opened` counts and `mixPeak` say whether the
intro is clean now, and the next saved file whether the picture meets the voice.

## 16 Dec 2026, 15:48: the iPhone — the voice a second late in the ears; the picture stuck for good after the Sound sheet

The owner (no log yet): "on mobile, I noticed singer voice audible in monitor 1 second later" (half a second at 04:11, before
that day's cure); "while song in progress, when I tweak the audio settings screen, and back to PERFORMER MODE screen, my
visual is stuck for ever".

**Reasoned, not measured** (the iPhone is not here; the next iPhone log says):
- The 04:11 cure for WebKit's capture ring — the context suspended 1.3 s so the read would fall past the one-second
  ring — is the one thing that changed on the phone between half a second and a full second: a pause FILLS the ring, and
  on resume Safari reads it from the oldest sample. Gone. `resyncInput` now makes a FRESH `MediaStreamAudioSourceNode` on
  the same track (a new provider, an empty ring; no second getUserMedia — that ends the camera on iOS), connected under
  the chain, the leveller's analyser and the dry recorder before the old node is let go (as the echo-cancellation swap).
  Done before every take on WebKit, always (`Sing.tsx resyncInput(true)`: the ring's fill is invisible from the page —
  only the audio thread's stalls are), and 3 s after the microphone opens when the backlog reads 40 ms and more.
- The picture stuck: the frozen-camera clock and the restart exist (e2e §5b, Chromium) — on iOS the restart is the camera
  alone (`openCameraKeepingMic`) and the hidden camera `<video>` is played again on a pause; what cannot be seen from
  here is WHY it stops after the Sound sheet on the phone, or whether iOS refuses the `play()` outside a tap. So:
  the camera's doings go to the session log (`LocalFeed.onEvent` → `cam:` lines: attached, played, play refused with the
  error, video paused, track muted / unmuted / ended, health with its cause and the camera's fps, mode; `capture.ts
  restartCamera`: restart, restarted, restartFailed), and the hidden video is asked to play again from every tap while
  the camera is not 'ok' or its video is paused (`feed.kick('tap')`, a pointer-down anywhere — a tap is what iOS wants
  for a play) and when any sheet over the stage closes (`kick('sheet closed')`). The strip's "Your camera froze —
  restart it" button stands as before.

**Measured**: `feedHealth.test.ts` 8 (the events; a refused play said with its error; the next tap plays it); the e2e
§5b (the log has the freeze by its pixels, the restart, the health back) and §9 (the log carries the camera's attached /
played, `mixPeak`, `opened`). **Not verifiable here**: both phone findings — the owner's next iPhone log (Admin → Debug)
is what settles them: `resync` lines, `backlog`, and the `cam:` lines around the Sound sheet.

## 16 Dec 2026, 17:26: Trial 14 (trial_937cbcfea8cf_2026-12-16_17-13-06, PPDTrial14_S.mp4 the saved show, PPDTrial14_U.mp4 the USB recorder)

The owner: "the audio from SingersVoice App is not playing… vocal when I feed, its not capturing… something went wrong
when I mentioned about mobile bug… google connection getting timed out in middle of performance".

**Measured**:
- The saved show (S, 47.1 s): 1.0 s of lead, 5 s of the track's own silent leader (the karaoke video's title cards),
  then the track at −10…−13 dB RMS to the end; the voice in it at 38–43 s (the band above the track's 15 kHz: the
  microphone's full band and the exciter) — the one phrase the microphone received. The app's output was playing:
  the USB recorder (U) has the count-in clicks at −24 dB and the track at −5 dB from 15.5 s — the Mac's output went
  to the USB device, and the track in U stops at 47.5 s (log 01:03) while the player ran on to 01:14: the Mac's
  default output changed under the app at that moment (a device plugged, a switch) — the ears went wherever macOS
  sent them. Nothing of the build's two commits touches the output (no setSinkId anywhere; `master → destination`).
- The microphone: `micDb −46/−47` from 00:22 to 01:04 — the QuadCast's floor at the +12 dB trim (raw −58), flat: no
  voice reached it. The gate stayed shut (`gain −39`, `opened` all 0), the monitor read −120 (nothing to carry), the
  mix's voice −84. At 01:05–01:11 a phrase arrived at raw −45…−35 (quiet, far): the gate opened by `voiced`, the
  monitor read −14, the mix's voice −8, the show has it. The levels: inGain / outGain 0, monitorDb 0, backingGain
  0.85 (the 13:33 reset held), trackDb / vocalDb 12 / 12 (the owner's review balance, equal, harmless), output
  headphones, Hear myself on, echo cancellation off, no xruns, no resync (Chrome).
- So: the app played and recorded; the device played the sound where macOS pointed it, and the voice was not at the
  microphone until the last phrase. What the log could NOT say: where the ears went (only the monitor's own level was
  logged) and which output device the browser called the default.

**Done**:
- The log: `earsOut` (an analyser on the ears bus — the track, the voice, the count-in as they leave for the device)
  and `ctx` (the context's state) in every snapshot; `devices` (the default audio output's label, the outputs, the
  inputs) whenever the microphone opens; the take's start line carries the mode (offline / join / live), the join or
  the meet, the listening choice, echo cancellation, the review balance, the storage mode, the camera; a live song in a
  meet logs a `take` line of its own (start / ended, with the song's number).
- The Google session renewed ahead (`state/session.ts renewIfDue`): a token with 15 min or less to live is re-issued
  quietly from the singer's next tap or key (Google's popup, opened from the tap, closes by itself with the account
  signed in); never while a take or a live song runs on this stage (`renewHeld`); a failed renewal leaves the
  Reconnect button and is not retried for 2 min. The hour-long token no longer dies mid-performance: a take that
  starts with less than 15 min left renews at its own Start tap.
- Not changed: the audio path. The next log will show `earsOut` and the default output device — the two figures this
  trial lacked.

## 16 Dec 2026, 19:23: Trial 15 (trial_d5ad3d8c25b1_2026-12-16_18-17-56, SVOutput.mp4) — "damn good output from audio perspective"; the picture a second behind the voice

The owner: the audio good (restore point `restore/RP_AudioGood_16DEC` = d5ad3d8); "the visual shows up 1 second later
than audio vocal in, both in PERFORMER MODE and PUBLISHER MODE"; the karaoke video cropped under the stage strip in a
window that is not full screen (and on the phone); the takes list deleted one by one (23 deletions in the log); the
cautions on the stage all the time; AUTOZOOM: "let the performer shape remain stable face and chest level… the
autozooms make more sense when more than 1 performer from perspective of PUBLISHED MODE".

**Measured** (SVOutput.mp4 — the owner's export of the saved show, 159.6 s of the 325.7 s take, re-encoded at a constant
30 fps; the audio: the mix, the voice at −8…−10 dBFS when sung, the track at 0…+2 — the log's `mixPeak`):
- The singer's picture in the file changes only 7–8 times a second (consecutive-frame differences over the whole
  frame: median gap 133 ms, p90 200 ms, p99 300 ms) — the cut-out pipeline on the owner's Mac ran at 7.5 fps, half the
  worker's `TARGET_FPS` of 15. With `USB Camera (1ff7:0501)` asked for 1080p "ideal", 7.5 a second is the USB-2
  uncompressed rate of such a camera at 1080p; the alternative is the model at 100–130 ms a frame. Which — the next
  log says: the `cam` snapshot (below) and the `attached` line's `given` (the track's settings: size, frameRate).
- The lip-sync offset itself could not be measured by landmarks here (no face-landmark model reachable; the YuNet
  detector found the face in every frame but mouth openness from a 7.5-fps picture with 30-fps audio is noise). The
  arithmetic: the show held the picture back the full lag (250 ms) ON TOP of the picture's own lateness — the camera's
  capture-to-presentation, the cut-out's making (bitmap → model → framing → handover), half a frame of standing at
  7.5 fps (65 ms) — so the saved picture trailed the voice by the whole of that lateness (≈ 250–450 ms by the
  parts), and the live strip by the same less the lag. "One second" is the owner's eye; a lip 300 ms late reads as one.

**Done**:
- The picture's lateness is MEASURED, continuously (`video/localFeed.ts` `behindMs`, smoothed): `camMs` — the camera's
  capture to its presentation (`requestVideoFrameCallback`'s `captureTime`, where the browser gives it; null on Safari),
  `pipeMs` — the frame read off the camera (epoch ms `inAt`, the one clock the page and the worker share:
  `performance.timeOrigin + performance.now()`) to its cut-out drawn on the page, `modelMs` the model's part, and half a
  frame of standing at the cut-out's rate. The stage's camera line says "picture N fps, N ms behind"; the session log's
  every snapshot carries `cam: {camFps, fps, camMs, pipeMs, modelMs, workMs, behindMs, pipeline, streamed}` (the Studio
  and the meet's room), and the take's `show` line the lag, the lateness and the hold.
- The show (PUBLISH MODE) takes the lateness OFF the picture's hold (`showRecorder.ts` `setPictureBehind`,
  `pictureHoldMs = max(0, lag − behind)`): the picture of a moment goes into the file `lag` after it, like the voice.
  A picture later than the lag grows the lag to it (the Studio: `show.setLag(behind)` before `show.start`; a meet:
  `alignPlan(…, max(LAG_MIN_MS, behind))`) — the voice and the track wait for the picture, nothing the singer hears
  changes. The cut-out beside the show (joins) carries the lateness in its offset (`cutoutOffsetMs − pictureBehindMs`).
  `showDelay.test.ts` has the arithmetic.
- The camera is asked for a RATE first (`camera.ts cameraConstraints`): `advanced: [{ frameRate: { min: 24 } }]` before
  the size (1080p ideal on a computer) — a browser that can give 30 a second at a smaller size does, and a camera that
  cannot is not refused (the advanced set is dropped where it cannot be met). A 7.5-fps picture is late by its own
  frame time before anything else; 30 a second is the better picture. What the camera gave is logged (`given`).
- PERFORMER MODE's own lateness is what the camera and the model take — now visible (the camera line, the log) and
  smaller with a 30-fps camera; it cannot be compensated on a live screen (the voice is live).
- AUTOZOOM (framing.ts `VoiceZoom`, stage.ts `pushIn`, showRecorder.ts `setAutozoom`): the push-in is the SHOW's —
  the recording, the film, the audience's picture — and only with more than one singer on it (a join, a live meet), on
  whoever is heard in the mix (the bus's levels, 0..1 over −60..0 dB, the same thresholds and eases as before); the
  singer's OWN stage never pushes in — head to chest, still, in every framing; a solo recording the same. The seat keeps
  the zoom AUTOZOOM would make behind the scenes (`voiceState`, support). The switch's words say so.
- The karaoke video (`.lyrics.karaoke`): one grid row of a definite size, the video `max-width/max-height: 100 %` of it,
  16:9, whole above the stage strip at every window size; edge to edge on a phone. The yt-track e2e measures it at
  1280×600, 1024×640, 390×844 and 844×390.
- The cautions (the quiet / noisy / silent / phone-call microphone notices, the camera's sit back / come closer /
  tilt up, soft-focus) are folded behind one small orange triangle (`components/Cautions.tsx`): a tap opens them in
  place, they close by themselves after 5 s or on the next tap; nothing at all while there is no caution. The meet's
  bar folds its microphone notices the same way (its notice bell is as it was).
- The takes list: a tick on every take, Select all, Delete selected (N) — beside Delete all and the row's Delete.
- A stored Google token that ran out while the app was closed is renewed quietly at the first tap (`tokenLeftMs` 0 for
  a signed-in session; `renewPendingAtTap` keeps the "expired" toasts for a session that died in use), and Google's
  sign-in library is loaded at the start of a signed-in session, so that tap can open Google's window.

**Not verified here**: the owner's camera and Mac (which of the two slow things it is — the next log's `cam` and
`given` say); the lip-sync of the next saved show (measure it: the voice's onsets against the lips); the iPhone.

## 16 Dec 2026, 22:46 / 23:04: Trial 16 (trial_f0b7a3ca86a1_2026-12-16_22-46-18) — the re-mix after the take, the vocal past +12, the picture's slide

The owner (23:04): a Download button on the review after an offline take, in a live meet and on the "post recording"
screen; "why is the Vocal max limited to 12 db? does it hurt or sound bad if more than that?" — an option to go past it
and save it from the review; the VoxForge sound (the presets and the filters) to be changeable AFTER the song and saved
with the take; an occasional "the app had something messed up, restart" message; ticks to delete several meets; a
delete of the publishing history by dates; a housekeeping pass over every screen.

**The log** (the Studio take 235 s, then a meet song):
- The camera is FINE: `given {1440×1080, frameRate 30}`, `camFps` 19–25 through the take. The cut-out pipeline is
  not: its `fps` slides 11.9 → 9.3 → 8.4 → 6.8 → 5.2 → 4.7 over four minutes while `pipeMs`/`workMs` grow 91 → 106 →
  126 → 144 → 200 → 296 ms; `modelMs` reads 1–2 ms the whole way — so the model's measure (asked → answered) does not
  hold the real time; the time is in the worker's own work around it (the frame's `createImageBitmap`, three canvas
  read-backs a frame — the mask, the probe, the luma — and the two `transferToImageBitmap`s), and it GROWS over a take,
  which reads as the machine warming up: the Intel Mac's GPU/CPU throttling under the show's VP9 encoding (software) +
  the cut-out's. `behindMs` 141 at the count-in → 340 by the end: the picture's lateness was taken off the hold ONCE,
  at the count-in, so the sync drifted late through the take — 200 ms by its end.
- The meet song: `show {lagMs 412, pictureBehindMs 412, pictureHoldMs 0}` — the lag grown to the lateness, the hold 0.
- One xrun ("1 dropout, about 3 ms"); the mix's `me` −8…−12 dBFS when sung — the voice as before.

**Done**:
- The hold FOLLOWS the lateness through the take (`Sing.tsx`: a 1-s interval → `show.setPictureBehind(feed.behindMs)`
  while playing / counting in / paused; `showRecorder.ts` no longer refuses it while recording; `DelayedCanvas` sizes its
  ring by the lag, so the hold can move live), and the count-in's lag carries 200 ms of headroom over the lateness then
  (`LAG_HEADROOM_MS`, `show.setLag(behind + 200)`) so the hold has room to shrink as the pipeline slows — a picture
  later than lag + headroom still slides, and the log's `show` line says by how much (the next trial). A meet the same
  (`roomStage.ts`: `alignPlan(…, behind + LAG_HEADROOM_MS)` at the count-in, `setPictureBehind` every second through
  the song — the film's hold alone moves; the others' playout delays stay as planned).
- The cut-out recorder prefers H.264 in MP4 where the show does (`pickCutoutMime()` → `hardwareShow()`): one software
  VP9 encoder less on the machine.
- **The re-mix after the take** (`audio/remix.ts`): the review's **Sound** button opens "Sound — this take" (the same
  PresetChips + FxPanel as the stage's); **Apply to this take** renders the DRY original through the VoxForge chain
  offline (`renderVocal`: OfflineAudioContext 48 k, the worklets, the rider stepped every 250 ms by `tickRider`, the
  trim applied, the count-in silenced, the output the dry's length) and replaces the take's vocal (`remade`); the
  review's Play mix plays it at once. The balance's Track/Vocal (now to +18 on the vocal) and the nudge are the
  recording's; Save with any of these changed says **Save (re-mix the video)**: `renderShowMix` (the MixBus offline,
  the same normalisation as the live show) + `rerecordShow` (the saved picture re-recorded with the new soundtrack,
  real time: a 4-min song takes 4 min; the sound starts at the picture's `currentTime` after the first frame) →
  `showTimeline` puts the track at `(−videoOffsetMs + roundTripMs)/1000` and the vocal `alignMs` after it. The Studio
  e2e (§4b) measures the re-mixed file against the original: the same length (<1 s) and the picture aligned by
  cross-correlation (median within 40 ms). A take with a tempo or key change is not re-mixed (the player's
  transformation is not in the offline render) — the toast says so.
- **The vocal's +12** (the owner's question): the ceiling is not the number — above about +12 the voice sits at the
  ceiling and the guard/limiter press the MUSIC down under it, which pumps; the range is now to +18 (`MIX_VOCAL_DB_MAX`)
  with the figure orange and a tooltip past +12 ("the music ducks under it"); the track stays −24…+12.
- **Download**: the review (the show's video as `<title> <date> show.mp4|webm`, else the vocal as .wav) and the meet's
  film switch (`MeetRoom.tsx` "Download the film").
- **The restart message**: the app has no such text. The one thing that reloads the page is the new-version toast — now
  "SingersVoice has a new version ready. Nothing is wrong and nothing is lost — it reloads by itself in a quiet
  moment, or tap Update now", and it reloads by itself only when nothing is busy AND nothing was touched for 60 s
  (`main.tsx quiet()`); Chrome's own "Relaunch to update" (the browser's) was on the owner's screenshot too. If the
  owner's message is neither, its exact words are needed.
- A MONO track through the player's pitch worklet (`outputChannelCount: [2]`) wrote only channel 0: the right ear
  silent, the show's file left-only (−3 dB in EBU terms against the re-mix, which up-mixes L = R). Fixed in the
  worklet (both paths: the extra output channels carry channel 0). And a mono track's loudness is now measured as
  HEARD — both ears, +3 dB over one channel (`measureLoudness` weights a lone channel 2×) — so mono tracks are
  normalised to the same loudness as stereo ones (before: 3 dB hot). The loudness cache is `sv.loudness.v2`.
- Housekeeping: ticks + Select all + Delete selected on my meets (with a search and an Open/Ended filter), the
  publishing history (with a date range: Select these dates), the tracks library, the meet performances; a search over
  the Performances page.

**Not verified here**: the owner's Mac through a whole take with the hold following (the next log's `show` line:
`pictureBehindMs` against `lagMs`); the real-time re-mix on the owner's machine; the iPhone's offline render time.
