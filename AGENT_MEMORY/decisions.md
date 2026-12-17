# Implementation decisions (and why)

Updated 24 Nov 2026 (evening). Dated where it matters; the newest line on a subject wins.

## Audio
- **16 Dec (13:33) — the levels reset is a mark in the settings themselves, never a device-local one**
  (`AudioPluginSettings.levelsV6`): the Config folder's copy comes back within seconds of a start and wins when it is
  newer; a reset that the pull can undo is no reset. The reset copy is stamped now, so it is the newer one everywhere.
- **16 Dec (13:33) — outside a phrase, nothing within 18 dB of the room opens the gate** (`OUT_OF_PHRASE_OVER_ROOM_DB`):
  the loud and bright rules measure against the voice's recent level, which falls between phrases; on a quiet microphone
  it fell to the breaths. A word's "s" or a shout starting a phrase stands 20 dB and more over any room.
- **16 Dec (13:33) — the picture's delay is measured in time, never in frames** (`pickDelayedFrame`): a ring of ticks
  holds the picture back by however slowly the timer runs; on a straining computer that was 800 ms.
- **16 Dec (13:33) — the loop verdict reads clean or saturated readings only**: a period's comb has a tooth every few
  milliseconds, so "the lag stays while the pitch moves" could only ever fire on singing; and no loop is shorter than the
  device's own round trip.
- **16 Dec (13:33) — a quiet microphone is said, not compensated further**: the leveller's +12 (+24 on a phone) is the
  app's whole reach; what helps past it is at the microphone (closer, or its gain), and the stage says so.
- **16 Dec (06:29) — echo cancellation is the singer's switch, off by default** (`appSettings.echoCancel`, `aecOn`): the
  browser's canceller suppresses the singer as an echo while the music plays (the logs: −27…−55 dBFS in the mix with
  it, −9 without) — the "noise cancellation muting vocals" of every complaint since 10 Dec. On speakers the loop is
  kept out by Hear myself being off, not by the canceller; the music then reaches the recording faintly and the voice
  stays whole. The switch stays for a singer who minds the music more.
- **16 Dec (06:29) — a loop is heard as the voice monitor back in the microphone, never as a level** (`loopVerdict.ts`;
  the level breaker of 05:40 is gone): it fired on the owner's own loud line with the chain's output gain at +8.5 —
  the premise that the chain holds a voice near −16 dBFS RMS ignored the gains a singer can set. The loop look reads
  the loop itself; a held note's own match is told apart by clean readings (no voice that second) or by the lag
  staying while the pitch moves. A loop that is never caught costs the take; the owner's two logs show the loop was
  not even there.
- **16 Dec (06:29) — every level back to its default once, and the ears' voice held to ±12 dB** (`levelsV6`): the
  logs showed all of them at their limits, pushed there against a muted voice; with the muting fixed they only
  distort. A singer's taste is theirs from here on, within reach of the ears' limiter.
- **16 Dec (06:29) — the trim is remembered on the way up only**: a thump or a shout drops it 2 dB a reading, rightly
  for the moment, and the next take must not start there (a soft line then never reaches the gate).
- **16 Dec (05:40) — the session log lives in the singer's own store, listed to the admin** (`lib/debugLog.ts`): the
  Debug folder of the Drive the singer linked (or the device's store), never the service — the owner tests on their
  own devices and the file link on the Admin's Debug page is what they send; nothing of other singers' sessions is
  gathered anywhere.
- **16 Dec (15:48) — WebKit's microphone is anchored anew by a fresh source node, never by a pause** (`engine.resyncInput`):
  the 04:11 cure — the context suspended 1.3 s so the read would fall past the one-second ring — made the owner's
  iPhone a full second late (half a second before it): a pause fills the ring, and on resume Safari reads it from the
  oldest sample. A new `MediaStreamAudioSourceNode` on the same track is a new provider with an empty ring (no second
  getUserMedia — that would end the camera on iOS); connected under the chain, the leveller and the dry recorder before
  the old node is let go, as the echo-cancellation swap does. Before every take always (the ring's fill is invisible from
  the page; the stalls of the audio thread, `inputBacklogMs`, are only part of it), 3 s after the microphone opens when
  the backlog is 40 ms and more; never mid-song. Not measurable here; the owner's next iPhone log says.
- **16 Dec (04:11) — the leveller reaches a phone's quiet microphone, on WebKit only** (`levelReach` 'phone':
  `LEVEL_SINGING_PHONE` −48 dBFS raw, `LEVEL_MAX_DB_PHONE` +24; 'desk' elsewhere stays at −34 / +12; a climb on every
  reading while far under on both; the trim remembered per microphone): Safari without echo cancellation gives a
  very low level, and the gate's own voice detection (15 Dec) keeps hiss from being lifted. Not on a desk: a room's
  speakers 30 dB down read "voiced" to the gate (music is periodic) and a 24 dB lift would feed the loop the loop
  watch exists to catch. A remembered trim is a device calibration, like `sv.audio.rtt`; never a setting.
- **16 Dec (late) — the speakers are heard, never only guessed** (`audio-modes.md` "16 Dec 2026, later"): a device's
  name said headphones on the owner's machine while they sat at speakers, and the night's recording was a feedback
  roar. The count-in's clicks back out of the speakers (`sync.ts clicksBack`) and the track found in the microphone
  (`worklets/loop-watch.js`) latch the speakers mode for the session; a tap to headphones is believed, and the loop
  watch then asks for more. Chosen over asking the singer every time (the owner: no hidden flows, a plain chip) and
  over a louder guess from names (names lie). The loop watch reads two bands — the whole band for the lag, the top of
  the band to confirm it — because a singer in tune with the melody correlates with the track in the whole band alone;
  a dark track can only be confirmed slowly (8 reports). A false "speakers" costs one tap; a missed one cost the night.
- **16 Dec (late) — a microphone wired to the computer by its name is never a phone-call line** (`wiredMicByName`): the
  bandwidth measure is a measure of what the microphone HEARS, and a room's roar has nothing over 11 kHz either.
- **16 Dec (late) — the suppressor's learning paths stay as they were** (`gate.js`): a cut that learnt a periodic sound
  only when it was one steady tone took the 4 dB music shave to 0 in the gate's test and lost the lab's §0d whine
  under hiss (periodic, never steady under hiss: nothing learnt). Music in the room is echo cancellation's work, and
  the speakers mode comes on by itself now; the whine is the suppressor's.
- **10 Dec — the earphones' delay is measured by the count-in, not guessed from the browser** (`countInClicks`,
  `countAlong`; `audio-modes.md`): a Bluetooth hands-free line sits 300–500 ms behind and no browser reports it (the
  owner's 9 Dec file: the voice half a second behind the music). The three clicks the singer counts along with are the
  measurement — earphones out, singer, microphone in, with the earphones on, before a note is sung; the figure is applied
  to the recording's hold before the music enters the mix and remembered for the device and microphone. On speakers the
  clicks answer themselves. Nothing measured → the browser's figure, as before. The post-take `bleedOffset` stays as a
  second line of defence; its ±600 ms search window is not de-aliased (a known gap: a round trip near 600 ms could be
  read as −600 by it; the count-in's figure makes that case rare).
- **10 Dec — the gate knows nothing until it has heard a voice**: its 'loud' and 'bright' rules compare with `singRef`,
  a guess before any voice; the owner's file opened with the headset's hiss bursts lifted to singing level by them. Now
  the gate starts closed, those rules wait for the first voice (a period on two hops, or one hop at NSDF ≥ 0.8), and a
  transient before a voice opens it only when dark. The first phrase's onset is untouched (lab §0b: within 0.5 dB).
- **10 Dec — the count-in is never in a file**: the show's recorder starts 1 s before the kickstart (not at the tap) and
  the singer's own voice enters the mix from 0.15 s before the song's first beat in the mix's time (`armVocalAt`;
  the saved vocal silenced before the same point). The breath on the beat is in; "three, two, one" is not.
- **10 Dec — a phone-call microphone is judged by its spectrum and the chain fitted to it** (`bandRatio` in the gate:
  energy above 11 kHz against above 2 kHz through eighth-order high-passes, 90th percentile over 6 s, on hops whose reference band is over −75 dBFS):
  a 7.2 kHz low-pass, presence capped, high shelf and exciter off, a slower gate release — and the stage bar offers
  the device's own microphone (the earphones stay on for listening). The sample-rate rule (a 16 kHz capture) stays.
  Nothing is saved unless the singer taps the button.
- **10 Dec — the music at −12.8 LUFS (+1.2 dB, the owner's "+15 %") and the Grand Studio plate on the track** (−13 dB
  wet, 1.8 s, 260 Hz–6.5 kHz, +1 dB air at 9 kHz): a feedback delay network of native nodes (diffusion all-passes, eight
  breathing damped lines, a Householder exchange), **not a convolver** — a ConvolverNode's long partitions run on a
  browser thread of their own that a straining machine starves, and the broadcast's sound clicked with one in the
  sandbox's live e2e (3–4 steps in 6 s where the commit before had 0); delays, filters and gains run on the audio thread
  itself. The loudness within 0.2 LU of the plate off. **The duck 4 dB (was 3)**:
  with the louder bed and the duck at 3 the voice fell to 1.7–2.5 LU over the music in the e2e's file (the sum into the
  final limiter), so the bed ducks a decibel deeper under a phrase — where it sits as before — and is the full +1.2 dB
  louder between phrases (lab §6: 3.2–5 LU); the singer's Track / Vocal controls remain; the ears untouched.
- **10 Dec — the voice level reaches the worker's seat with the time it was read** (`feedWorker.ts voice`): a worker
  busy with the model read a whole phrase's levels in one go and never saw the singer "on" for `onMs`; the push-in
  now lands where the voice did (the e2e sandbox, two cores, starved the worker for seconds).
- **24 Nov evening — the voice gate opens on evidence of a voice, not on a level** (`sv-gate`, `audio-modes.md`): a
  breath taken close to the microphone is as loud as quiet singing, and a level-based expander (threshold −34 dBFS /
  floor + 8) let the owner's breaths through at the voice's own level (PPD24_1.mp4, 01:33). Evidence: a period found
  (NSDF ≥ 0.6 on two agreeing hops, 75 Hz–1 kHz), a level within 3 dB of the voice's recent level, a bright sibilant near
  it, or a transient; voiced evidence holds 150 ms, the rest 60 ms; without evidence the gain goes to −range over the
  release. The range at full amount is 36 dB (27 at the default 0.75) because the parallel compressor behind the gate
  lifts anything near its −36 dB threshold ten to one: 27 dB before it is ≈ 20 at the chain's output (lab §0). Still an
  expander: a doubted phrase is softened, never cut; the singer can turn the amount down or the gate off (FxPanel).
- **24 Nov evening — a howl suppressor at the chain's start** (`sv-howl`): the squeals at 00:30 and 01:46 of PPD24_1.mp4
  were pure tones at 7.1 and 9.3 kHz growing 20 dB in two seconds — acoustic feedback (the earbud of a wired inline-mic
  earphone by the microphone). A 2048-point FFT every 512 frames; a lone peak (≥ 20 dB over the ±500 Hz median, no
  other peak within ±600 Hz inside 12 dB, no partial at f/2 or f/3) standing within a bin for ≥ 85 ms (190 ms and 28 dB
  under 1.5 kHz) without falling is notched (−36 dB, Q 24) for 10 s, up to four at a time; the look runs on the input
  so a tone still there keeps its notch. Always on; no latency; the lab switches it off for a pure-tone measurement
  (`chain.setHowl(false)`) because to it a lone 9 kHz tone IS a squeal.
- **24 Nov evening — the karaoke video is steered, not jumped**: a video element drifts from the audio clock; it used to
  be jumped back whenever it was a fifth of a second off (a visible stutter every few seconds on a slow device). Now its
  playback rate is bent by up to 4 % of the tempo to bring it back over 2 s, and only an offset past 0.5 s (a seek, a
  pause, the first frame) is a jump. The track's own speed was never in doubt: the backing plays from an
  AudioBufferSourceNode on the audio clock (the studio e2e now measures the saved file: 22 s of file = 22.000 s of song,
  drift 0.1 ms).
- **24 Nov — the two modes' numbers are independent constants** (`PERFORMER_MONITOR.vocalDb = −15`, `.trackLufs = −16`;
  nothing derived from `PUBLISH_MIX`): a change to the published levels never moves the ears. The player's ears gain
  carries `EARS_TRACK_TRIM_DB` so the Backing level means the same whatever the published track is.
- **24 Nov — the published track at −14 LUFS with its own −4 dBFS limiter; the vocal target −7.8 K under a −1 dBFS
  ceiling; the mix ceiling −1.5; the guard −5.** The voice's loudness is ceiling-bound (≈ −9.5 K): the target is what
  the rider aims for, the limiter what the file gets. A density compressor was tried and removed (see audio-modes.md).
- **24 Nov — the chain's shapers are our own `sv-shaper` worklet** (2× oversampled, 31-tap half-band filters, 15 frames
  each) instead of WaveShaperNode '2x' (128 frames each): the chain holds the voice 3 ms instead of 10. The capture asks
  for its shortest buffer. The device's own delay is told in the Sound sheet; it is not the app's to remove.
- **23 Nov — two listening modes.** PERFORMER (the singer's ears) and PUBLISH (every output) have their own
  level sets (`PERFORMER_MONITOR`, `PUBLISH_MIX`); the monitor's rider never takes the bus's target. See
  `audio-modes.md`.
- **23 Nov — the riders and the guard measure K-weighted** (BS.1770 biquads passed into the `sv-leveler`
  worklet). A bass-heavy track is judged by its loudness, not its unweighted RMS; the guard's line sits above a
  record's loudness so it never pins a normal mix.
- **23 Nov — the music gets a pocket and a duck** (`trackPocket`, `sv-ducker`): the voice in front without
  being louder than it is. Static pocket EQ; the duck keyed by the voices after their riders and the Vocal offset.
- **23 Nov — a limiter per vocal** (`sv-dynamics`, 2 ms lookahead, −1.5 dBFS) after its rider: a record's vocal
  density; the sum limiter then works lightly (≈ 1.5 LU).
- **23 Nov — every preset mid-forward and level-matched** (makeups tuned by the audio lab, spread 0.6 dB).
- **23 Nov — controls start at 0 / 0**; the mix itself is right. Offsets set on earlier builds were reset once.
- **22 Nov — the review plays the take through the mix bus** (`TakePlayback`): the review is the file.
- **13 Nov — honest dynamics**: our own `sv-dynamics` worklet (explicit makeup, chosen lookahead) instead of the
  browser's DynamicsCompressorNode (hidden +7…+14 dB makeup, 6 ms lookahead); every parallel path delay-matched.
- The engine's input leveller (raw mic peaks −18…−6 dBFS) and the chain's rider (−16 dBFS RMS) are kept: they
  feed the mesh and the ears; the bus rider does the final publish level.

- **Lossless capture (15 Dec)** — transferable buffer pool, not SharedArrayBuffer: the site is not cross-origin
  isolated and cannot be without breaking the Google sign-in popup, the Drive picker and the YouTube embeds; the
  pool (32 × 85 ms) loses nothing in the lab. OPFS sync access handles in a worker (the only synchronous, durable file
  write a browser has) with the worker's memory as the fallback — not IndexedDB chunks (an async write per chunk on
  a straining device is what the pool is there to absorb; every browser with OPFS sync handles is one the app
  supports). The files are the timeline (contiguous PCM; gaps as zeros; a cut truncates) rather than numbered chunk
  files: recovery needs no reassembly and a 24-bit WAV is one header plus the file. The dry master alone is 24-bit;
  the vocal stays 16-bit (its noise floor is the chain's, −60 dBFS and up; a join decodes the 16-bit file as before).
  No dither at 24 bits. A stall is detected against the wall clock (`Date.now()` is what a worklet has: the wait between
  two render bursts against the device's own callback period, learnt slowly so neither drift nor a phone's 20 ms
  bursts count) and reported, never "repaired" by inserting silence; a skipped quantum (`currentFrame` jumped) the
  same — the browser's capture FIFO delivers the frames in order after a skip, so a hole put in would push the voice
  late by the skip (tried first as silence; measured in the sandbox: a 1 024-frame skip at a take's second block
  whenever the take starts on a brand-new context's first quanta, the files exact against the clock without it). The dry tap is before the leveller's trim
  (the original, untouched by any gain). Web Locks say whether another tab is singing a take (a heartbeat alone
  cannot tell a slow tab from a dead one within 30 s). One support switch (`sv.audio.losslessCapture`), no UI flags:
  the owner wants plain features. The manifest keeps the project's own schema (`audio` block, `singersvoice.take.v1`
  on disk) rather than the specification's illustrative one — the fields are the same facts under this app's names.

- **The static of 15 Dec (evening)** — the noise suppressor lives INSIDE the gate worklet (one STFT, the gate's own voice
  judgement decides when the noise is learnt; a second worklet would re-derive it) and in the chain, not in the mix bus:
  there is one chain for both listening modes and the owner's brief wants both clean; the cost is 2.7 ms in the ears, a
  128-frame frame at hop 64 (a frame of 256 would cost 5.3 ms for 187 Hz bins instead of 375 — for hiss and a whine the
  coarse bins do as well; the overlap-add stream is a frame late whatever the hop — measured, not assumed). The gate's
  delay is there with the switch off too (the chain's hold never moves with a setting). A steady tone is told from a
  voice by steadiness (period within 0.4 %, level within 0.5 dB over a third of a second, for 1.5 s) and purity, never by
  clarity alone (a −34 dBFS whine in a −36 hiss reads 0.87, a clean voice 0.98 — too close), and the floor starts from
  the stage's first fifth of a second unless a clear voice was in it (a voice present when the stage starts — the lobby,
  a reset mid-phrase — is gated until its first pause; the clean start of a take weighs more). `thresholdMax` is gone
  rather than raised: the floor frozen under a voiced hop is what it was standing in for. The browser's own
  `noiseSuppression` stays off (speech-trained; it chops singing). The vocal-aware gain is the ducker with a lift, not a
  second stage; its key is read against the voice bus's own floor (8 dB) because a noisy bus keyed the old duck for a
  whole song; the same worklet sits under the ears' track so the two modes move alike. The review's alignment moves the
  vocal's source alone (`swapVocal`) rather than restarting the mix: a rider restarted from 0 dB dips the voice for
  seconds. A kept nudge is remembered as a device figure ('review') because it is a correction of exactly that figure.

- **The desk microphone on speakers (16 Dec)** — the gate's non-voiced rules (loud, bright, transient) are bound to a
  phrase because nothing in a click's own signal tells it from a plosive within the 2.7 ms the stage can wait; what
  tells them apart is what follows (a vowel) or how long they last (an "s"), so a transient between phrases is never
  evidence, a sustained loud or bright sound is, and a phrase-initial plosive after a rest is softened for the 15–20 ms
  until its vowel opens the gate — the owner's "disable any digital operations noises" outweighs a softened "p"; the
  old rule opened on any jump and every key press was a bang through the chain's makeup. The shut gate goes 12 dB deeper
  outside a phrase because the stages behind it bring a softened click halfway back. The floor rises only outside a
  phrase (not merely in unvoiced hops) because music from the room's speakers is periodic most of the time and not all
  of it, and the floor it lifted shut the gate on the singer. The suppressor's learning asks for a run of periodless
  hops, or a long shut, or the time before the first voice — not a single low-clarity hop, because music changing
  chord gives one or two every change and would be learnt bit by bit, and not any closed moment, because a doubted
  quiet line must never become the noise. The steady tone's purity moved from the 128-bin spectrum (0.95 for every low
  voice) to the NSDF's half-period dip, and its period to a fraction of a sample at 0.15 %, because a held straight
  note at 300 Hz with ±5 cents of drift met the old 0.4 % / 0.5 dB test; a false tone would shut the gate on a singer,
  a missed whine only lets a whine through, so the rule errs toward missing. Speakers are a MODE, decided from the
  output device's name and overridable with one tap, rather than a tick the singer must know to find: the owner never
  found "I'm on speakers", and on speakers Hear myself is a loop and the music in the microphone is the floor; the
  guess errs toward speakers because the wrong guess there costs a tap, the wrong guess the other way costs a take.
  The recording's balance left the stage's Sound sheet because a control that changes nothing audible where it is
  shown gets pushed to its stop (+21 dB) and wrecks what it does change; the ears' track became a dB stepper like its
  neighbours so "bump it up" does what it says, and the ears got a limiter so +6 dB cannot clip. Cancel leaves the
  screen because that is what the owner asked for, with one confirm because a 5-minute take is not thrown away by a
  mis-tap.

- **Updates (16 Dec, 02:16)** — the service worker is registered for a prompt and applied only when the page is free,
  because an auto-updating worker reloads the page the moment it takes over, and that is the middle of a take as
  often as not; and because the owner's page sat on a build two deployments old for hours with nothing on the screen
  to say so, the page now reads the site's build itself and, when the worker does not come forward, drops every
  worker and cache and fetches itself afresh — once per build, never a reload loop against an edge cache that has not
  caught up. Settings says which build THIS PAGE is; the site's build alone misled.
  **16 Dec, 23:04**: the page reloads itself for a new build only in a QUIET moment — nothing busy and nothing
  touched for 60 s (`main.tsx quiet()`) — and the toast says in words that nothing is wrong and nothing is lost
  ("…reloads by itself in a quiet moment, or tap Update now"): the owner read the earlier offer as "the app had
  something messed up, restart it".

- **The re-mix after the take (16 Dec, 23:04)** — the sound of a take is changeable AFTER the song: the review's
  Sound sheet re-renders the dry original through the VoxForge chain OFFLINE (`audio/remix.ts renderVocal`, the same
  worklets and chain as the stage, the rider stepped by hand every 250 ms) and Save re-mixes the show's video with the
  new soundtrack (`renderShowMix` on the MixBus offline + `rerecordShow`, real time). Why offline and not a second
  pass through the live graph: the dry is already perfect, the chain is deterministic, and an OfflineAudioContext runs
  the worklets as they are — no new code path for the sound. Why the video is re-recorded in real time: MediaRecorder
  is the one encoder every browser has; a 4-minute song takes 4 minutes, and the button says so. A take with a tempo
  or key change is not re-mixed (the player's transformation is not in the render) — the toast says so.

- **The vocal's top (16 Dec, 23:04)** — the Track / Vocal balance's vocal goes to +18 dB (was +12; the track stays
  −24…+12). Past +12 the figure turns orange with a tooltip: the voice cannot go above the ceiling, so from there the
  guard and the limiter press the music down under it — that is what "louder" buys past +12 (pumping, a thinner
  music), not a bigger voice. The owner asked for the room; the warning says what it costs.

- **A mono track is heard in both ears (16 Dec, 23:04)** — the player's pitch worklet, made with two output channels,
  wrote only channel 0 for a mono input (the right ear silent, the show's file left-only); its extra output channels
  now carry channel 0. And a lone channel's loudness is measured as heard, L = R, +3 dB over BS.1770's one-channel sum
  (`measureLoudness`): mono tracks were normalised 3 dB hot against stereo ones. The loudness cache key is
  `sv.loudness.v2` so every mono track is measured again.

- **Bulk deletes and downloads are the same everywhere (16 Dec, 23:04)** — a tick on every row that can be deleted,
  Select all, Delete selected (N) with one confirmation that counts what is open/live, beside the row's own Delete and
  Delete all where there was one: takes, meet performances, my meets, the publishing history (with a date range →
  Select these dates), the tracks library (`lib/picks.ts usePicks`). Download on the review (the show's video, else the
  vocal) and on the meet's film switch. A list that can grow long has a search (Performances, my meets with Open/Ended).

## Picture
- **16 Dec 19:23 — the picture's own lateness is measured and taken off the show's hold** (`localFeed.ts behindMs`:
  the camera's capture to its presentation where the browser says it, the frame read off the camera to its cut-out
  drawn — the worker's and the page's share one clock, `performance.timeOrigin + performance.now()` — and half a frame
  of standing; `showRecorder.ts setPictureBehind`, `pictureHoldMs = max(0, lag − behind)`; the lag grown to the
  lateness when it is more — the Studio's `setLag(behind)`, a meet's `alignPlan(…, max(LAG_MIN_MS, behind))`). The
  show had held the picture the whole lag on top of what the camera and the model already took: the lips trailed the
  voice by all of it. The live strip's lateness is what it is — shown in the camera line, logged in every snapshot.
- **16 Dec 19:23 — the camera is asked for a rate before a size** (`camera.ts cameraConstraints`: `advanced:
  [{ frameRate: { min: 24 } }]`, then 30 ideal, then 1080p / 720p ideal): a USB camera on a computer gives 1080p at
  5–7.5 a second (uncompressed over USB 2) beside smaller sizes at 30, and asked for the size first the browser had
  taken the slow one (the owner's saved show moved 7–8 times a second). A camera that cannot do 24 is not refused.
- **16 Dec 19:23 — AUTOZOOM is the show's, with more than one singer on it** (`framing.ts VoiceZoom`, `stage.ts
  StagePerformer.pushIn`, `showRecorder.ts setAutozoom`): the singer's own stage never pushes in — head to chest,
  still, in every framing ("the space is limited, let the performer shape remain stable"); the recording, the film and
  the audience's picture push in on whoever is heard in the mix, only when a join or a meet puts more than one singer
  on the stage ("autozooms make more sense when more than 1 performer from the perspective of PUBLISHED MODE"). The
  seat keeps the zoom it would make behind the scenes (support); a solo recording stays head to chest.
- **16 Dec 19:23 — the cautions behind one orange triangle** (`components/Cautions.tsx`): the stage's warnings (the
  microphone's, the camera's distance, soft-focus) are out of sight until tapped, close by themselves after 5 s or on
  the next tap; nothing shown while there is none. Actions (a frozen camera's restart) and status chips stay as they are.
- **16 Dec 19:23 — the karaoke video is sized to its row, never to the screen** (`.lyrics.karaoke`: one definite grid
  row; the video at most the row's width and height, 16:9, whole above the strip; edge to edge on a phone). "Half the
  screen" had run under the stage strip in a window that is not full screen and on a phone held sideways.
- **10 Dec — the camera is asked for 4:3 and the saved take is a quarter (not half) bigger than the show stage**
  (`cameraSize` 1440×1080 / 960×720; `SOLO_SCALE` 1.25, the crown 8 % down): a phone's 4:3 sensor asked for 16:9 cuts
  its top and bottom — the crown on a camera that sits low — and the 'solo' stage then magnified the cut-out 2.16×
  (the owner's 24 Nov and 9 Dec recordings). The live performer display (the strip, the lyrics first) is untouched; the
  recording's framing is the show's cut-out source from the camera's full picture. A head at the camera's top edge
  gets the camera note 'top' ("Tilt your camera up a little"): no frame can show what the camera does not see.
- **24 Nov evening — AUTOZOOM off = 'follow'**: the owner asked for head-to-chest framing kept "despite camera movement";
  'still' (the morning's default: framed once, the wide `STILL` margins, 6 s) let a bumped phone leave the singer off
  centre. 'follow' re-frames with one glide when the singer or the camera has moved beyond the seat's margins for 2.5 s;
  it never pushes in. Every 'still' save went to 'follow' once (`autozoomV2`); 'voice' stays. The geometry (head 22 % of
  the frame, crown 8 % down, the chest in) is unchanged: it IS head to chest; when the camera itself cuts the picture at
  the head (the owner's camera sits low), no frame can add what the camera does not see.
- **25 Nov — a meet page never turns its clock back** (`meetSession.ts` `stateAt`; app.ts `roomOf`): every room the
  stream pushes and every answer (heartbeat, action) carries the service's `serverEpochMs`, stamped as the state was
  read (not as the answer was finished); an older one than the state held is not applied as the room (its own lines
  — the video hours, the chat — are taken). A late answer to the host's own action had wiped a listener who came in
  meanwhile off the host's list until the next heartbeat; a heartbeat answered across a cued pause's landing had
  left the guest's stage "Pausing…" until the next change.
- **24 Nov evening — a frozen camera is caught on its pixels** (`video/stillness.ts`): four 16-px patches of every camera
  frame at the camera's own pixels (never a scaled copy: scaling averages the sensor's noise away) compared with the
  frame before; byte-identical for 3 s (`PIXELS_STILL_AFTER`) and three frames in a row at least (`SAME_FRAMES`: two
  frames alike seconds apart from a sampler that runs now and then — the model slow on a straining device — prove
  nothing; the live e2e's noiseless clip looped under load had read as frozen that way, and the clip now carries sensor
  noise like a real camera's) is frozen — a live camera's frames never repeat, a still singer's included. The
  model-measurement clock (15 s) stays as the fallback; frames stopping (5 s, as before — a shorter clock called a straining device's late frames frozen in the live e2e) too; a sampler that was itself starved for seconds judges nothing on that stretch. The owner's
  recording showed two 15-s freezes: exactly the old clock. The restart cadence is 15 s (was 60) and the restart is the
  camera alone (capture.ts): on iOS the camera is asked for by itself first and the microphone watched for 400 ms; only
  a microphone the browser ended is re-captured with the camera as before.
- **24 Nov — AUTOZOOM is one switch, off by default** (`framing: 'still'`): the seat frames once and holds, stable and
  centred; on (`'voice'`) = the push-in with the voice and the seat following a move (the seat's own margins; 'still'
  keeps the wide ones). Every save went to off once (`autozoomV1`). The same component everywhere (`PictureChoices`).
- **24 Nov — the performer a fifth bigger in every stage mode, the crown near the top** (`rowTop`: the slot placed for
  the crown — 5 % down the solo take's frame, 8 % down the show's — so the picture is the singer from the crown to the
  chest, not air over the head); a fuller row still stands on the riser.
- **24 Nov — the row from the middle out** (`rowOrder`): slot 1 in the centre, then right, left, right… — a join or a
  meet fills in around the primary performer, who stays where they were. The row stays one straight line of equal
  singers; only the order changed.
- **22 Nov — the seat** frames the singer once (settle → glide → held), never breathes with the voice; the voice
  zoom is a crop of the held frame (×1.5 on the face, 0.6 s in / 1.1 s out, hysteresis 0.56/0.44, hold 1.4 s,
  clocks run on the frame clock so a meter reading 0 still ends the hold). Default framing 'voice' — until 24 Nov ('still').
- **22 Nov — stage modes** 'stage' (performer), 'show' (publisher, meets' film), 'solo' (the Studio's saved take:
  the show slot ×1.5, top at the row top). The live strip never changes with these.
- **22 Nov — NONE background** = the camera picture as it is (no cut-out, no backdrop); the model still measures
  the head so the frame and the zoom work.
- The stage is one straight row of equal singers; the live stream matches what the singer sees; no mirroring.

## Workflows, files, sharing
- **16 Dec 19:23 — the takes list: a tick on every take, Select all, Delete selected (N)** beside Delete all and the
  row's Delete (the owner deleted twenty-three one by one). The ticks are the list's as shown: a filter change or a
  reload unticks what is gone.
- **16 Dec 19:23 — a stored Google token that ran out while the app was closed is renewed at the first tap**, quietly
  (`session.ts tokenLeftMs` = 0 for a signed-in session, `renewIfDue`; Google's library loaded at the start of a
  signed-in session so the tap can open its window); the "session expired" toasts are kept for a session that died in
  use or a renewal that failed (`renewPendingAtTap`).
- **24 Nov evening — Save / Discard, Cancel, a review timeline**: the review's Keep became Save (the word the owner
  uses); Discard removes the Temp copy only and disappears once the take is saved (a saved performance is deleted from
  Performances, with its own confirmation — never from the review); Cancel stands beside Start (back to the list) and,
  during a take, in the Home icon's place (stops everything, throws the take away, no review); the review has a seek bar,
  Back / Forward 10 s and Pause (`TakePlayback` keeps a timeline; the show video follows it).
- **24 Nov evening — sound settings are files, shared through the service**: Drive's `drive.file` scope cannot list what
  another account shared, so sharing a saved sound (a few kilobytes of JSON) goes through the control service's sound
  catalog (`/catalog/sounds`, like `/catalog/tracks`); the file itself lives in the owner's Config folder under
  `<initials>_<date>_<time>.svsound.json`. Importing validates and clamps (`parseSoundSettings`) and applies through the
  same signals every control reads, so every control follows.
- **24 Nov evening — the Backgrounds folder is the record of the singer's backgrounds**: the built-in pictures are copied
  in once per account (stamped `svStock`), uploads go in scaled (≤ 1920 px), deletions go to the Drive bin, a deleted
  built-in is hidden on the account (`hiddenBackgrounds`, with the app settings) and restorable. The built-ins stay in
  the bundle too (every device has them offline; a meet's shared stage names only those). The 19 pictures the owner
  sent on 24 Nov are built-in (`public/backgrounds/<name>.webp` + thumbs) and so reach every account's folder.

## Permissions, settings, layout
- **22 Nov — one getUserMedia for both at setup**; one capture per Studio visit on iOS (camera with mic, the
  engine adopts, the mic parked between songs); Permissions API read at launch/setup/Settings; recovery text per
  browser; a camera allowed again is re-opened without a reload.
- **22 Nov — settings restore at start**: localStorage at once; on Drive the Config copy pulled with newer-wins;
  "Save my sound" writes now.
- **22 Nov — every screen fits a phone**: bounded grid tracks (`minmax(0, 1fr)`), wrapping topbar/tabs/chips, a
  stage that keeps Start and two readable lyric lines on a 320 px phone at 2× text; audited by `fit-e2e`.
- **21–22 Nov — Worker-based encoders and audience mix player**; the stream issue was never the server.

## Testing strategy
- Nothing is claimed without a lab or e2e that measures it; audio changes are proven in the audio lab (offline
  renders of the real chain and bus) and in the Studio e2e (the saved take measured with ffmpeg R128) and the live
  e2e (the meet's film measured). See `verification.md`.
- Chromium's intermittent "VideoFrame was garbage collected" console note is listed, not counted, by the e2es
  (one source fixed: the packed track stopped before its writer; one intermittent case remains).
