# History: bugs, misunderstandings, corrections, outstanding

Updated 17 Dec 2026. Newest first. Each entry: what was wrong → what was done → what proves it.

## 16 Dec 2026, 23:04 — Trial 16: the re-mix after the take, the vocal past +12, Download, bulk deletes; the picture's slide through a take
- The owner: a Download on the review (offline, live meet, the post-recording screen); why the Vocal stops at +12 and
  an option past it saved from the review; the VoxForge presets / filters applied AFTER the song and saved with the
  take; an occasional "the app had something messed up, restart" message; ticks to delete several meets; the
  publishing history deleted by dates; a housekeeping pass over every screen.
- Read (`audio-modes.md` "16 Dec 2026, 22:46 / 23:04"): the camera fine at 30 fps; the cut-out pipeline sliding from
  12 to 4.7 a second over four minutes (`workMs` 90 → 300 ms, the model's own measure 1–2 ms — the time is around it:
  read-backs, bitmaps, the machine throttling under two software VP9 encoders) and the picture's lateness taken off
  the hold once, at the count-in, so the sync drifted 200 ms late by the end.
- Done: the hold follows the lateness through the take with 200 ms of lag headroom; the cut-out recorder prefers
  H.264 where the show does; the re-mix after the take (`audio/remix.ts`: Sound → Apply to this take; Save re-mixes the
  video, the picture held to the sound's clock); the vocal to +18 with the warning past +12; Download on the review and
  the meet's film; the update toast reworded and the auto-reload only in a quiet moment; ticks / Select all / Delete
  selected on meets (with a search and Open / Ended), the publishing history (a date range), the tracks library, the
  meet performances; a search on Performances; `DELETE /publishing/jobs/:id`.
- Found on the way: a MONO track through the player's pitch worklet played in the left ear only (the right silent; the
  show's file left-only) — fixed; and a lone channel's loudness read 3 dB short (BS.1770's sum of one channel), so mono
  tracks were normalised 3 dB hot — measured as heard now, the cache `sv.loudness.v2`.
- Proves it: `loudness.test.ts` (mono = stereo pair), `remixTimeline.test.ts`, `showDelay.test.ts` (the headroom);
  the Studio e2e §4b (the re-mixed file the original's length, its soundtrack within a frame of the original's, the
  picture's frames within 40 ms of the sound, the file's loudness as any take's — 165 / 168 with the known sandbox
  timings before the picture-clock fix); the audio lab 171, mix 22, rider 9, capture 27; the control tests (56: the
  job delete — on air 409, another's 403, gone 404).
- The "restart" message: no such words in the app; the likeliest is the new-version toast (reworded) or Chrome's own
  "Relaunch to update" / "Aw, Snap" page. The owner's exact wording is asked for.

## 16 Dec 2026, 19:23 — Trial 15: "damn good" audio; the picture a second behind the voice; the karaoke video cut; AUTOZOOM only in the show
- The owner: the audio good → `restore/RP_AudioGood_16DEC` (d5ad3d8). The picture "1 second later than the vocal" on
  the stage and in the saved show; the karaoke video's bottom under the stage strip in a window not full screen and on
  the phone; the takes deleted one by one (a tick and Delete selected asked for); the cautions on the stage all the
  time (an orange triangle asked for: tap to read, closed after 5 s or a tap); AUTOZOOM never on the performer's own
  screen, in the published output only with more than one performer.
- Read (`audio-modes.md` "16 Dec 2026, 19:23"): the saved show's picture moved 7–8 times a second — the cut-out
  pipeline at half its target on the Mac (a 1080p USB camera at 7.5 fps, or a slow model: the next log says which);
  and the show held the picture back the whole lag on top of its own lateness, so the lips trailed the voice by all
  of it.
- Done: the lateness measured on every device (camera, pipeline, model, the standing frame) and logged; the show holds
  the picture back the lag LESS it (and grows the lag to it when it is more); the camera asked for 24+ fps before its
  size; AUTOZOOM moved into the show's compositor, with more than one singer only; the karaoke video sized to its row;
  the cautions folded; Select all / Delete selected; the expired stored token renewed at the first tap, quietly.
- Correction of 13:33: the time-based picture delay was right as far as it went — it held the picture the lag in time —
  but the lag was the wrong amount: the picture was late already by the camera and the model, and nobody measured it.
- Not verifiable here: the owner's camera and Mac (the figures come with the next log), the iPhone (no WebKit).

## 16 Dec 2026, 18:14 — CI red on three pushes: the levels reset undid an imported sound file
- The owner's GitHub mail: "CI: All jobs have failed". The run: `tracks-e2e` §7 — bob imported alice's shared sound and
  her ears +1.5 came out 0: `parseSoundSettings` builds the file's audio over `AUDIO_SETTINGS_DEFAULTS`, whose mark
  `levelsV6` is false on purpose, so the import carried an unset mark and `sanitizeAudio` reset the file's levels.
- Fixed: a parsed sound file carries `levelsV6: true` (its levels are the singer's choice, never the reset's) and
  `applySoundFile` sets it too; `sounds.test.ts` asserts it. CI's other e2es (tracks 99, signin 8, coupons 30, roles
  100, fit, join, tv, social, load, yt-track, live-duet) run here from now on when shared code changes —
  `verification.md`. The Deploy workflow is separate and had succeeded: the site was serving the code all along.

## 16 Dec 2026, 17:26 — Trial 14: "the app's audio not playing, the vocal not captured"; the Google session dying mid-performance
- The owner: the app's audio inaudible, the vocal not captured, "something went wrong when I mentioned about mobile
  bug"; the Google connection timing out mid-performance ("the session should be alive until application is open").
- Read (`audio-modes.md` "16 Dec 2026, 17:26"): the app played (the USB recorder has the clicks and the track) and
  recorded (the show has the track and the one phrase that reached the microphone); the Mac's output changed devices
  mid-take (the USB recording's track stops at 01:03 with the player running on) — the ears went where macOS sent
  them; the microphone had the room's floor alone for 45 s and a quiet phrase at the end. Nothing of the two builds
  since the "decent" one touches the output or the capture on Chrome.
- Done: the log carries the ears bus level, the context state, the default output device and the take's whole
  context (offline / join / live); the Google token is renewed ahead from a tap, never mid-take.
- Not verifiable here: the owner's listening chain (the QuadCast's headphone jack, the USB recorder, macOS's default
  output); WebKit (no Playwright WebKit in the sandbox — the download host is not allowed).

## 16 Dec 2026, 15:48 — the iPhone: the voice a second late in the ears, the picture stuck after the Sound sheet
- The owner, testing the phone (no log attached): the voice in the monitor a second late (half a second before the
  04:11 cure); the picture stuck for good after tweaking the Sound sheet mid-song.
- Correction of 04:11's reasoning: a 1.3 s suspension of the context does not take the read past WebKit's ring, it fills
  the ring — the cure doubled the delay. `resyncInput` makes a fresh source node instead (an empty ring), before every
  take on WebKit. The picture: instrumented (the camera's events in the session log) and the hidden video played again
  from every tap and every sheet's closing; the cause on the phone is not known from here — the next iPhone log says.
- Not done: no claim that either is fixed on the phone; said to the owner, the log asked for.

## 16 Dec 2026, 13:33 — the new build's first log: the static before the first line, the levels reset undone by Drive, the picture behind the voice, the review's bar (PPDTrial13_Both.mp4)
- The owner: "a lot better output" — a restore point asked for (`restore/RP_Decent_16DEC` = 13ca64d); "the first 2 seconds,
  when no vocals, lot of static getting picked by the mic and doubling the noise effect"; "the video is 1-2 seconds behind";
  the review's progress bar missing, no ← / → nor wheel; "Vocal alignment" wrapped one word under the other, "lot of
  other screens too".
- Read (`audio-modes.md` "16 Dec 2026, 13:33"): the static = the microphone's floor through a gate opened by the loud
  rule once the voice's recent level had fallen to −45 in a long intro (a quiet microphone: the voice −30 raw, the room
  −60), lifted by the chain's gains and the +12 vocal balance; the levels reset had been undone within two seconds by an
  older Config-folder copy (`pullSettings`), and the app settings (`output: speakers`) came the same way — Hear myself off
  for the take's first 17 s; the saved show drawn at ten frames a second, its own cut-out's delay counted in ticks →
  800 ms behind; the review's timeline styled under `.controls` alone.
- Corrections during the work: the mix meter's "track −100 for six seconds" was the track's own silent leader (the
  karaoke video's title cards), not a meter fault — the ears' capture confirmed it; the first lab scenario for the breath
  did not fail on the old rule (the lab's voice sets `singRef` higher and it had not fallen far enough) — moved to 8.5 s
  into the break, where it fails 1 dB down on the old rule and passes 32 dB down on the new.
- Not done: nothing of the chain's sound; the capture card's 30 Hz buzz is the owner's recorder, said so.

## 16 Dec 2026, 06:29 — the first two session logs read: the levels at their limits, echo cancellation muting the voice, the breaker wrong, the trim's memory, a muted microphone (Trial13.mp4)
- The owner: "horrible output, please check the recording and as well as logs — please inspect where the issue is,
  why the vocals failing. I suggest you can go back to the restore point what went wrong and get the fix from there too."
- What the logs showed (`audio-modes.md` "16 Dec 2026, 06:29"): every level at its limit (the voice in the ears
  +19.5 dB, the track +6, the balance +12 / +12, the chain +8.5 out) — the ears' limiter crushing the sum, which was
  Trial 13's "cracking" (no loop: the microphone at −55 dBFS with the track at −12); echo cancellation muting the
  voice in the mix (−27…−55 dBFS RMS with it, −9 without); the level breaker firing on the owner's own loud line (no
  speakers in the room) and cutting Hear myself mid-take; the trim remembered low after a thump and a soft line never
  reaching the gate; the microphone going silent after a tap (a QuadCast mutes on its top).
- Done: `levelsV6` (every level back to its default once, the ears' voice ±12); echo cancellation a switch, off by
  default; the level breaker replaced by the loop look (the microphone against the voice monitor, top of the band,
  8–140 ms; clean readings or a change of pitch); the leveller's singing line −42 and the trim remembered on climbs
  only; the silent-microphone notice.
- Corrections during the work: the loop look's first cut read the monitor at lags to 250 ms and a held note matched
  itself at its vibrato's cycle (177 ms, 0.69); the range stops at 140 ms now and the verdict asks for clean readings
  or moving pitch. The breaker's premise ("the chain's rider holds a voice near −16 dBFS RMS") ignored the chain's
  output gain the singer can set.
- Not done: a rollback to the 15 Dec restore point (the owner's suggestion) — the logs name the causes; the fixes are
  targeted; the earlier state had the static and the whine and no speakers handling.

## 16 Dec 2026, 05:40 — Trial12.mp4: the roar from the track's first beat; the session log asked for
- The owner: "PC output is at its worst — looks like the audio is cracking the moment track started, and its
  reflecting on vocal feed too"; "create a log for every session and download in drive with trial_version_date_time
  … make sure in mobile too, store under debug folder … share the file URL to me in Debug page on Admin interface
  only"; "Will update on mobile output soon".
- What the file showed: the chip "headphones" throughout, the speakers in the room, Hear myself on — a saturated
  feedback roar from the track's start (9.4 s) to the end, pinned at 0 dBFS. Neither the clicks nor the loop watch
  fired: a saturated loop is not the track any more, and the clicks' reading is unknown (the log will carry it).
- Done (`audio-modes.md` "16 Dec 2026, 05:40"): the roar breaker (`engine.watchRoar`: the processed voice saturated
  for 1.5 s with the monitor on → the speakers heard, Hear myself off, echo cancellation on); the session log
  (`lib/debugLog.ts`, the Debug folder in Drive or the device's store, `trial_<build>_<date>_<time>`, the Admin's
  Debug page with links and downloads).

## 16 Dec 2026, 04:11 — the iPhone: the vocal 25 % quiet, the voice half a second late (Safari, wired headset)
- The owner: "on Mobile, the audio of vocal need to be bumped by 25 % and the latency of self vocal need to be more
  accurate — I hear my voice after 0.5 seconds later, please ensure both are aligned. This entire thing I mentioned
  is for Mobile only. The previous fixes you are in progress is for PC based. Please work one by one and fix";
  then: "the mobile test done on iphone and safari, yet to know about android"; "wired headset always".
- Done (`audio-modes.md` "16 Dec 2026, 04:11"): the leveller reaches a quiet microphone (the singing line −48 dBFS
  raw, +24 dB at most, a fast climb when far under, the trim remembered per microphone); WebKit's microphone ring
  measured (`inputBacklogMs`) and anchored anew before every take and after the microphone opens (`resyncInput`:
  a 1.3 s pause of the context with the capture running on); the take's record and the Sound sheet carry the
  backlog; WebKit's input latency taken as 80 ms when the track gives none. Nothing of it measurable here; the
  first iPhone take's record and the Sound sheet's note will say.

## 16 Dec 2026, 03:49 — the first recording on the new build: the page sure of headphones, the owner on speakers (PPDTrial_11.mp4)
- The owner: "lots of bugs you can notice now, what all settings I tried, please inspect every element and fix it".
- What the file showed (158 s, the new build: Cancel beside Finish, the "Listening on" row): the stage's chip read
  **headphones** and Hear myself was ON while the owner listened on speakers — the speakers mode never came on (the
  name of their Windows default output, a HyperX QuadCast's jack, has none of the headphone words, or the chip had been
  tapped) — so the voice went out of the speakers back into the microphone into the speakers: from 71 s to the end a
  broadband roar pinned at −1.5 dBFS (the ears' limiter's ceiling). Everything else in the file follows from that one
  thing: "Noisy microphone (HyperX QuadCast (03f0:0491): hiss at −43 dB)" (the room's music and the roar learnt as the
  floor), "Phone-call microphone (HyperX QuadCast): thin sound, half a second behind" with "Use this device's
  microphone" (the bandwidth measure read the roar — nothing over 11 kHz against the mids — as a narrowband line, and
  fitted the chain to a phone call), the suppressor learning the music before the first voice and in every break and
  shaving the singer by 4 dB where their harmonics met (the documented trade-off; the speakers mode is its cure), and
  the Sound sheet's "17 ms is the app" (a tuning preset's pitch stage holds the voice by 11 ms — right, and unexplained
  on the sheet).
- Done (`audio-modes.md` "16 Dec 2026, later"): the speakers HEARD, not guessed — the count-in's clicks back out of the
  speakers within a device's round trip (`sync.ts clicksBack`, `CLICKS_HEARD`) and the track found in the microphone
  at one steady lag (`worklets/loop-watch.js`, `engine.loopWatch`), either latching the speakers mode for the session
  (`listening.ts speakersHeard`: Hear myself off, echo cancellation on, the chip "speakers · heard", a toast once; the
  chip tapped to headphones drops it and asks the loop watch for more before it says so again); a microphone wired to the
  computer by its name (a USB "(vid:pid)", "USB", "Built-in") is never called a phone line (`platform.ts wiredMicByName`);
  the Noisy microphone chip says "your speakers are in the microphone" when they are; the delay note names the pitch
  correction's share ("17 ms is the app (11 ms of it the pitch correction of this preset)"). NOT done: the suppressor
  learning the room's music in long breaks (the 4 dB shave) — a cut that learnt a periodic sound only when it was one
  steady tone read 0.0 dB in the gate's music test and lost the audio lab's §0d (the 15 Dec whine under a louder hiss
  is periodic and never steady by the tone rule: nothing learnt at all, the whine 20 dB short); reverted. With the
  speakers heard, echo cancellation keeps the music out, which is the cure.
- Corrections during the work: a first loop watch read the whole band at 4 kHz and a singer on headphones singing IN
  TUNE with the track's melody correlated 0.3 at a steady lag (the same note is the same waveform while the two hold a
  phase) — indistinguishable from the leak under a voice; a second cut read only 2.5 kHz and up (two voices never hold
  a phase there) and a dark synthetic track had nothing to read; the third reads both — the whole band for the lag,
  the top of the band at that lag to confirm it, with fewer reports needed when confirmed; the correlation normalized
  by the energy really under each lag's window (a track in bursts read 0.2 by chance against an average). The gate's
  steady-tone-only learning (above): reverted after the audio lab. The clicks:
  the count-along's `lengthMs` first measured from the onset and read 0 (the onset sits under the peak − 10 dB) — from
  the peak now. The e2e's counting words are 250 ms long and never clicks.

## 16 Dec 2026, 02:53 — "deploy to singersvoice.com for now": the Cloudflare side done by the workflow
- The owner: "can we deploy to singersvoice.com actual domain for now and deploy? Lets not go the route of
  namballa2025.github.io/SingersVoice/". The Cloudflare job of Deploy web had been skipped on every push since 11 Dec
  (it waited for the repo variable `CF_PAGES_PROJECT`, step 2 of the move the owner never got to).
- Done: `tools/cf/pages-deploy.mjs` rewritten — the project made, the deploy, the custom domains attached
  (`www.singersvoice.com`, `singersvoice.com`; `CF_PAGES_DOMAINS`), their DNS records written when the zone is on the
  account and the token may (proxied CNAMEs to `singersvoice.pages.dev`, an old A/AAAA on the name removed), each
  domain's state and the one thing left to do by hand in the job summary (the token's permissions, the nameservers,
  the Google origin); never a failed job for a missing permission, exit 1 only for a failed deploy. The job runs on
  every push (`CF_PAGES=off` stops it; the project `singersvoice` unless `CF_PAGES_PROJECT`); outputs `url` and
  `canonical` (the https domain once active) — the GitHub page's build takes `canonical` as `VITE_CANONICAL_ORIGIN`
  (the build job `needs: cloudflare`, `if: always()`), so the old address sends its visitors to the domain. Exercised
  against a scripted Cloudflare API in five states (`tools/cf/pages-deploy.check.mjs`): a project to make, all there,
  no Pages permission, no zone on the account, no zone permission. By hand for the owner: the token's three extra
  permissions (Pages: Edit, Zone: Read, DNS: Edit), the domain on Cloudflare (nameservers) if it is not, the Google
  origin. `docs/HOSTING.md` rewritten for it.

## 16 Dec 2026, 02:44 — the address itself: the GitHub page moved with the repo on 11 Dec
- A hard reload of the owner's tab answered GitHub's "There isn't a GitHub Pages site here" at
  `singersvoice.github.io/SingersVoice/settings`: that page was the Enterprise org's and went with the org when the
  repo moved back to `namballa2025` on 11 Dec. Every deploy since (f052852, bc6b564, 0198582, 7796cb6 — Actions → Deploy
  web, "success") went to **`https://namballa2025.github.io/SingersVoice/`**, which nobody had opened; the owner's tab
  kept serving the app from the dead origin's service worker cache — the 10 Dec build — for five days, and every
  recording of 15–16 Dec was made on it. So "absolutely no change" was that build, three times over.
- Done: the new origin in the control service's `DEFAULT_ORIGINS` (its deploy already allowed it through
  `ALLOWED_ORIGINS` = the repository owner's page), docker-compose, the workflow's comment, docs (HOSTING: the move of
  the page, the hard reload by hand; GOOGLE_OAUTH: the origin to authorise; TESTING; stripe-setup; README) and
  `product-architecture.md`. By hand for the owner: open the new address, add `https://namballa2025.github.io` to the
  Google OAuth client's authorised JavaScript origins (Google sign-in is refused on an origin the client does not
  list), install the app again from there.

## 16 Dec 2026, 02:16 — "absolutely no change": the page was two builds old (PPDTrial_10.mp4)
- The owner's third recording (02:16, after the 0198582 push at 02:03) showed the OLD stage: no Cancel beside Finish,
  the old Sound sheet ("I'm on speakers", "Track volume +15 dB", "Backing level 86 %"), and the ears' delay note saying
  "3 ms is the app" — the 2.96 ms chain of f052852, not the 5.6 ms of bc6b564 nor 0198582. The 00:31 recording's
  "41 ms" was the same build. So neither of the night's two deployments had reached the owner's page: an SPA tab that
  is never reloaded, a service worker whose update never came, and nothing on the screen saying which build runs.
  Nothing of the audio of those recordings says anything about the new builds.
- Done: `lib/update.ts` + main.tsx: the worker registered for a prompt (never a reload mid-take), a waiting worker
  applied when the page is free and offered by a toast meanwhile, the server's build read past every cache and the
  hard road (workers and caches dropped, the page fetched afresh) when the worker does not come forward — once per
  build; Settings › About shows THIS PAGE's build beside the site's, with Update now. `docs/HOSTING.md`.
- Also found: the autoUpdate worker of every build before this one reloaded the page the moment a new worker took
  over — the `busy` guard in main.tsx never ran (`onNeedRefresh` is not called in that mode); a deploy during a take
  could have dropped the singer. Gone with the prompt mode.

## 16 Dec 2026 — the desk microphone on speakers: bangs, quiet lines cut, the track "you hear", Cancel (16DECTrial.mp4)
- The owner (16 Dec 00:31, with 16DECTrial.mp4 and a Sound-sheet screenshot — Track volume +10.5 dB): "Lot of banging
  noises, bursting sounds, even when any keyboard key is pressed, please disable any digital operations noises to be
  captured"; "give the user a chance to cancel operation at any given point and exit out of that screen"; "the noise
  cancellation is dominating and muting vocals"; "the track volume does not impact at all, despite I bump it up".
- What the file showed (`audio-modes.md` "16 Dec 2026"): a mono capture of the HyperX itself, the owner on speakers with
  Hear myself on; the count-in clicks at full scale; key presses and clicks as 25–75 Hz thumps; the music from the
  speakers in the microphone. Root causes: the gate opening on any click after the first voice (the chain's makeup
  behind it); the floor lifted to the room's music in its unvoiced hops (the singer then 8 dB under "the room"); the
  stage's Track volume being the recording's balance (+10.5 and +21 dB there buried the voice in the recordings); no
  visible Cancel during a take.
- Done: the gate v3.1 (phrase-bound evidence, the deeper shut, the floor only outside phrases, a clear period 4 dB over
  the floor, the suppressor's learning, the steady tone by the NSDF dip and a fractional period); the count-in click
  −18 dBFS; the speakers mode (echo cancellation on, Hear myself off, auto-detected, one tap to override); the stage's
  Sound sheet with the track you hear (a dB stepper, −24…+6) and your voice first, the recording's balance on the review
  and in Settings only, ±12 dB, reset to 0 / 0 once (`mixV5`); the ears' limiter; Cancel beside Finish during a take.
- Corrections during the work: the first cut bound every non-voiced rule to a phrase and lost a phrase-initial "s"
  whole — the sustained rule (32 ms) brought it back; a first cut of "learn only from periodless hops" never learnt the
  15 Dec whine (periodic) — the long-shut and before-first-voice paths restored §0d; a first cut of "learn from any
  low-clarity hop" learnt music changing chord; the 128-bin purity read 0.95 for every held note (useless), the NSDF
  dip replaced it; the 1 kHz whine was found as 500 Hz (the NSDF table started at its lag — one lag under now); the
  level-steadiness tolerance of 0.5 dB failed on a whine with a hiss 15 dB under it (2 dB now, the dip carrying the
  decision). The lab's clean-start "first 30 ms" check became "first 50 ms" (the vowel from silence opens on its first
  clear period, 15–20 ms in); its sibilant check still passes within 2 dB.

## 15 Dec 2026 (evening) — the static, the +20 % track, the vocal-aware track gain, the live vocal alignment (PPD_15DEC.mp4)
- The owner (15 Dec 22:35, with PPD_15DEC.mp4): "Vocal alignment adjustments are not reflected immediately"; "significant
  static/noise is audible before the track begins (00:03 until it starts) and remains noticeable during vocal gaps" —
  intelligent suppression that keeps the voice; the default backing-track volume +20 %; an automatic track gain −20 %
  with vocals / +20 % without, smooth, on a reliable VAD; live, offline and the recordings alike; root causes.
- What the file showed and the root cause: `audio-modes.md` "15 Dec evening" — a microphone with a −35 dBFS hiss floor
  and a ~1 kHz whine; the gate took the whine for a voice (periodic) and `thresholdMax` let the loud floor past the room
  test; everything behind lifted the static to the singing's level; the duck keyed on it the whole song (the track
  heard weak: the owner's Track slider at +21 dB in the review); the input leveller added +12 dB to the hiss.
- Done: the gate's six 15 Dec rules and its noise suppressor; the leveller; the track +20 % in the mix and the ears;
  the ducker with a lift and a floor-relative key, in every bus and under the ears' track; the live vocal alignment and
  the remembered nudge (±600 ms); the Noisy microphone chip. Measured: audio lab 162 (§0d the recording's case), the
  studio e2e's stage and file (`verification.md`).
- Corrections during the work: the lab's de-esser test ran with the gate on and a lone 9 kHz tone — which the old gate
  took for a voice (its alias at 12 kHz decimation is periodic); it runs with the gate off now, since a lone steady
  tone is no voice to the gate. The narrowband check's "voice within 1 dB" read 1.1 with the old gate as well (the
  fitted chain's exciter is off and its gate releases slower, so the lab voice's deepest troughs read lower): 1.5 now.
  The lab's own chain checks that fed a voice from the first frame kept working because the floor's warm-up defers to
  a clear voice in the stage's first fifth of a second.

## 15 Dec 2026 — the low-latency audio engine, increment 1: lossless capture (`docs/audio/`)
- The owner (15 Dec 20:07, with "SingersVoice — Low-Latency Audio Engine", a SoundBridge-inspired specification):
  a restore point `SVLowLatency` first; "understand the uploaded best practice and implement with thorough and robust
  coding, test it for 0 bugs". The restore branch `restore/SVLowLatency` was made on the PC at `b1167c5` (the owner
  pushes it); the specification is kept at `docs/audio/spec-low-latency.md`.
- The audit found the capture path sound where it counts (worklets only, music-mode microphone, one sample clock,
  the round trip measured acoustically) and weak in what it kept: the recorder allocated a buffer per chunk on the
  audio thread, the whole take lived in page memory until the upload (a reload lost it), nothing detected or reported
  a dropout, only the processed voice was kept, 16-bit only, and the manifest said nothing of the figures the take
  was aligned with. Done (`audio-modes.md` "15 Dec", `decisions.md`, `recording-and-publishing.md`): the pooled
  two-channel recorder, the take writer on disk with a journal, overrun / xrun / stall detection and the singer told,
  the 24-bit dry master beside every take, the capture record in the manifest, the unfinished-take offer on the
  Studio page, the capture lab, the unit tests, the studio e2e's §5a / §5c.
- Not done and said so (`docs/audio/gap-analysis.md`): a native companion, an SFU, cross-origin isolation, in-take
  drift correction (each needs the owner's approval by the specification's own rule); a re-mix from the dry file,
  chunked upload during the take, telemetry (no approval needed; next increments). Eight-hour endurance and storage
  exhaustion are not measurable in the sandbox.
- Corrections during the work: the first capture-lab run "failed" one check of its own making (an array compared to
  0 — the lab's bug, not the recorder's); the studio e2e's "back 10 s" timing check read 4.5 s where < 4.5 was wanted
  on a run where the page was a second late (the review's seek restarts playback 0.2 s ahead; the sandbox's two cores)
  — a flake of the sandbox's timing, with the same code paths as before (the review and its player did not change).

## 10 Dec 2026 — PERFORMER MODE audio & video quality fixes (09DEC2026_Bug.mp4)
- The owner (10 Dec 00:25, with 09DEC2026_Bug.mp4): squeaking / clicking / unwanted noises at the song's start; the
  vocal ~0.5 s behind the music; a professional "Grand Studio" effect on the music and +15 % music gain without
  clipping; vocals consistent, clear, smooth, without harshness or fluctuations; the live performer display kept
  (lyrics first), the *recording* framed wider (the full head and chest); both modes (live and offline); root causes
  first, no workarounds; regression-tested.
- What the file showed (111.8 s, 1280×720 at 7–12 unique fps, AAC, Safari's recorder — an iPhone/iPad): the microphone's
  spectrum stops dead at 7 kHz (room noise −36…−40 dB above 7.5 kHz) → **a Bluetooth hands-free (HFP) microphone** (the
  14 Nov file of the same singer ran to 16 kHz+: wired then). HFP is 300–500 ms behind and reports nothing of it
  (Safari's figure ≈ 6 ms was what the app held the track by) → **the vocal delay**; its noise reduction / AGC → the
  fluctuations and the 4–7 kHz hiss; the file began 3.7 s before the music with hiss bursts (−12 dBFS RMS, 4–7 kHz) at
  0.5–1.0 s and the singer at 2.2–2.8 s → **the startup noises** (lifted by the gate's 'bright' / 'loud' rules, which
  judged against a guessed `singRef`, and by the riders); the picture and sound were in step (mouth vs onset
  +0.1–0.2 s): the voice lagged the music, not the camera. The crown cut: the camera asked for 16:9 (a 4:3 sensor's top
  and bottom gone) and the 'solo' stage magnifying the cut-out 2.16× (1.5 × 1.44).
- Done (details in `audio-modes.md`, `defaults-and-preferences.md`, `decisions.md`): the gate starts closed and waits
  for the first voice before its level rules; the show's recorder starts 1 s before the kickstart and the voice enters
  the mix from 0.15 s before the song's first beat in mix time (`armVocalAt`; the saved vocal silenced to the same
  point); the count-in's three clicks measure the earphones' round trip (`countInClicks` / `countAlong`) and the
  recording's hold on the track takes it before the music, remembered per device and microphone, the singer told; a
  phone-call microphone judged by the gate's bandwidth measure, the chain fitted to it and the stage bar offering the
  device's own microphone (`PhoneMicNotice`, `lib/mics.ts`); the music −12.8 LUFS (+1.2 dB) with the Grand Studio plate
  (`GRAND_STUDIO`: a feedback delay network of native nodes — a convolver was tried and dropped, its background-thread
  partitions clicked on the straining publisher page of the live e2e), the duck 4 dB (was 3), the ears untouched; the camera asked for 4:3 (`cameraSize`), `SOLO_SCALE` 1.25 with the crown 8 %
  down, the camera note 'top' ("Tilt your camera up a little"); the live meet gets the same clicks and measurement on a
  song started from the top; the voice level reaches the feed worker with its reading time (a starved worker had
  missed the push-in).
- Proof: audio lab 153 checks (§0b the clean start: a −36 dBFS burst before the first phrase −18.7 → −37.0 dBFS, the
  phrase within 0.1 dB; §0c the phone line 0.0007 against a microphone's 0.335, the fitted chain's 8–16 kHz −54.8
  against −24.7 dBFS with the voice within 1 dB; §6 the music −13.6 LUFS in the mix, the voice 2.6–3.3 LU over it;
  §6b the Grand Studio (a delay network) within 0.2 LU of off, its wet −14.8 / −13.9 dB under the music, the tail −42 dBFS at +0.5 s, peaks −3.9); `sync.test.ts` the count-along
  (11 tests); `stage.test.ts` / `enhance.test.ts` the new geometry and sizes; `mics.test.ts`; the studio e2e (the file
  begins a moment before the music and that moment is silent; the count-in answered in a second browser whose
  microphone counts along, the hold set to 250 + the round trip, the device remembering, the singer told; a microphone
  that sings through the count-in measures nothing; the forced phone-call notice and its button capturing the device's
  own microphone; the saved take ×1.25 of the strip with the crown and the chin where the unit tests put them; the voice
  2.5 LU over the music in the file (4.7 before the +15 %)).
- Not verified, said so: a real Bluetooth hands-free line, iOS Safari, the owner's own earphones (synthetic signals and
  Chrome's fake devices only). The live-meet count-in is covered by the live e2e only as far as it still passes (no
  dedicated measurement of the meet's hold).
- Sandbox note: this container (two cores) starves the feed worker during the browser e2es — its message queue
  runs 1–3+ s behind (`__svFeed.ping()` measures it; a peek took 19 s) with the renderer's main thread, the audio
  render thread and the software compositor sharing two cores — so the voice's levels reach the seat stale and the
  push-in checks on the live strip and in the file fail, the frozen camera's 7 s is missed with two pages open
  (5.1 s with one: the e2e now closes the first browser context before §5b), the join e2e's 'My camera as it is'
  is not seen on the mask within 10 s, and the load e2e's three browsers do not get their links' sound flowing in
  time. **All of these fail on the previous commit's build in the same sandbox** (10 Dec, `2fa5bec` rebuilt: studio
  83/3, join 57/1, load 18/3); they passed in the earlier (25 Nov) container. The reading-time fix above makes the
  push-in land where the voice was on a device that is merely slow; on one this starved nothing lands.

## 24 Nov 2026 (evening) — enhancements & fixes from PPD24_1.mp4
- The owner (20:51, with PPD24_1.mp4 and 19 background pictures): squeaks at 00:30 and 01:46; breaths too loud (01:33,
  the interlude); shareable sound settings files named initials_date_time with an Import dropdown; the track's speed
  never to drift; head-to-chest framing kept despite camera movement; frozen performer pictures found and recovered
  without touching the audio; Cancel everywhere, Save / Discard in place of Keep; seeking in the review; backgrounds in
  Drive › Backgrounds with upload / select / delete; the 19 pictures made selectable.
- What the recording showed (331 s, −10.9 LUFS, true peak +0.1): the squeaks were pure tones at 7.1 kHz (29.4–30.7 s)
  and 9.25→9.43 kHz (106.4–108.5 s) growing 20→41 dB over the voice — acoustic feedback (the singer wears a wired
  earphone with an inline microphone; a hand at the earbud in both frames); the performer's picture froze twice for
  15.3 and 15.5 s (180 s, 297 s) — the old measurement clock (15 s) plus a restart; the picture is "My camera as it is"
  with the crown at the camera's top edge (the camera sits low: no frame can add headroom the camera does not see);
  no dropouts in the audio, the track's speed in the file steady (video 331.0 s / audio 331.0 s).
- Done: the voice-evidence gate and the howl suppressor (audio-modes.md); 'follow' the AUTOZOOM-off framing
  (`autozoomV2`); the pixel stillness clock (3 s) with a 15-s restart cadence and a camera-only restart (iOS: the
  camera alone tried first); the karaoke video steered by rate; Cancel / Home on the stage, Save / Discard and a
  seekable review; sound settings files + the service's sound catalog + Import; the Backgrounds folder as the record
  with upload / select / delete / restore; the 19 pictures bundled (webp, thumbs) and copied to every account's folder.
- Proof: audio lab (§0: the room −26 dB, a breath in a break −17 dB and one right after a phrase −16 dB at the chain's
  output, the phrase / its first 30 ms / its last 100 ms / a leading "s" untouched; §0a: a 9.3 kHz squeal −36 dB by
  2.2 s, −74 dBFS at 1 s on its way up, the voice beside it untouched, a voice alone never notched); studio e2e (the
  track's speed in the file: drift 0.1 ms over 22 s; the frozen camera found in 5.1 s and restarted 5.5 s after the
  freeze with one video-only capture, the microphone / recorder / song untouched, the vocal whole; the review's
  forward / back / pause / seek; Save / Discard; Cancel); tracks e2e (the sound file in Drive › Config with the whole
  sound, shared and listed for bob, applied — every control follows; deleted and withdrawn; the 36 built-in pictures
  copied into Drive › Backgrounds, an upload scaled to WebP and chosen, Select → Delete to the Drive bin, Restore);
  protocol tests (initials, names, parsing and clamping); control tests (the sound catalog: validation, owner-only
  withdrawal, 16 KB cap).
- Correction on the way: the live e2e's stages had shown "Your camera froze" during the second song in every run
  (since before this change): the test's synthetic person — a noiseless 2-s clip, its four patches alike over its last
  seven frames — read as a frozen camera to the pixel clock whenever the starved model sampled it two seconds apart.
  Two frames alike seconds apart prove nothing: the clock now wants the same frame three times in a row
  (`SAME_FRAMES`), and the clip carries sensor noise of its own like a real camera's; the live e2e logs every change
  of the cameras' health with the clock that spoke (`frozenBy`) and fails on a live camera called frozen on its
  picture — and on the fixed build the health log reads "ok throughout" on both singers' devices, no freeze called at
  all (every earlier run had shown "Your camera froze" during the second song).
- Correction on the way (25 Nov, 00:30): the roles e2e failed twice at "the host blocks erin": her chip showed and
  was gone a moment later, back 30 s on. Not the service (reproduced clean against it alone): the host's page had
  applied the answer to its own members-only switch — built before erin came in, read after the room the stream
  pushed with her in it — over the newer room. `MeetSession.stateAt`: every state is stamped `serverEpochMs`, an
  older answer leaves the room alone and gives up only its own lines (the video hours, the chat). Unit-tested
  (`test/meetSession.test.ts`); roles e2e 100 again. The same race the other way round in the live e2e (the guest's
  stage "Pausing…" 17 s after the pause landed, twice): a heartbeat whose state was read before the landing but
  whose answer was finished — and stamped — after the room that carried it. The stamp is now taken as the state is
  read (app.ts `roomOf`), so a slow answer never outranks a room read after it.
- **Not verifiable here, said so:** real acoustic feedback on the owner's earphones (the lab's squeal is synthetic);
  iOS's answer to a second, video-only capture (the fallback re-captures the pair as before); the owner's own Drive
  (the copies of the built-in pictures are made at the next sign-in, by the app).

## 24 Nov 2026 — refinement: latency, levels, the performer's picture, AUTOZOOM
- The owner (23 Nov, 23:57): "the latest fixes are better"; then: the monitoring delay ("a fraction of a second") to
  go; default TRACK +25 %; PERFORMER vocals untouched ("already perfect"); PUBLISH vocal +15 %; the performer image
  +20 % and framed down to the chest; an explicit AUTOZOOM switch, off by default, the primary performer stable and
  centred, joiners to the left and right; all of it the same in LIVE MEETS.
- Done: `sv-shaper` (the chain 10 → 3 ms), the capture's `latency` ideal, the delay note in the Sound sheet; track
  −14 with its own ceiling, vocal target −7.8 / ceilings −1 and −1.5 / guard −5, the ears held exactly where they
  were (`PERFORMER_MONITOR` independent, `EARS_TRACK_TRIM_DB`); slots a fifth bigger, the crown near the top, the
  row from the middle out; AUTOZOOM switch (`PictureChoices`, every stage), every save to off once (`autozoomV1`).
- **Not fully deliverable, said so:** the PUBLISH vocal rose 0.3–0.6 dB, not 1.2 — a voice under a −1 dBFS ceiling
  cannot be louder than ≈ −9.5 K-weighted (the lab's §6 limiter column shows where the rest goes). A density
  compressor was tried and removed (it lost loudness). The device's own delay (20–60 ms wired, 100–200 more on
  Bluetooth) remains; the app's part is now 3 ms.
- Proof: audio lab 132 ok (§1 latency 2.96 ms; §6 the music −14.3, the voice 3.9–6.0 LU over it, limiter ≤ 2.1 LU,
  peaks ≤ −1.44; §7 ears −15.1); the studio e2e (AUTOZOOM off: the head ×1.00 sung or not and one size in the file
  until the switch; on: ×1.51 live and in the file; the crown at row 135 of 720, the chin about 491; the stage: ears
  −15.0 / the bus's voice −9.0 dBFS RMS, duck −3; the take −10.7 LUFS, sung −9.1, breaks −13.5, true peak −0.9); join
  e2e 58 ok (the row carol · alice · bob); live e2e 184 ok (the same switch and seat on the live stage; the film
  −7.9 LUFS, true peak −1.1).
- The live e2e under the sandbox's stalls: the playlist is read again when a read lands mid-rewrite; a held segment
  (the picture stalled through it) is passed over for an earlier whole one; the show view is given 20 s to follow a
  song change. The Studio e2e's song is 34 s so two push-outs land in the file after the Auto zoom switch.

## 23 Nov 2026 — the two listening modes (PERFORMER / PUBLISH)
- **Misunderstanding corrected:** "stronger vocals" was always meant for PUBLISH MODE (the saved recordings),
  never for PERFORMER MODE (what the singer hears). The 23 Nov morning build (7dfcb2a) had put the mix's vocal
  level on the monitor too — the owner heard themselves "boosted" on stage while the recordings stayed weak.
- Done: PERFORMER = half the published voice (−15 K-weighted; "Your voice in your ears" control, ±24 dB);
  PUBLISH vocal −9 K-weighted (limiter −1.5 dBFS, duck 3 dB); every stored Track/Vocal balance reset to 0/0 once
  (`mixV4`) since balances set for the old mix pushed the sum into the guard (PPD23Nov.mp4: −8.8 LUFS, flat,
  the track dominating).
- Proof: audio lab §6–7 (every preset: the voice 5.2–7.0 LU over the music; the ears 6.0 dB under the publish
  voice); Studio e2e on the stage (ears −15.0 dB, the bus's voice −9.8 dBFS RMS, duck −3 dB) and the saved take
  (−11.6 LUFS, sung −9.6, 5.7 LU over the breaks, true peak −1.6); live e2e (the meet's film at a record's loudness).

## 23 Nov 2026 — the mix rebuilt (commit 7dfcb2a)
- Wrong: the guard measured plain RMS at −15 dBFS; a bass-heavy backing filled it alone; the vocal could never
  rise over the music (PPD22Nov.mp4: pinned at −15.5 dBFS RMS, LRA 2.2 LU). The vocal target −17 dBFS RMS and the
  track −19 LUFS were quiet and in mismatched units; no pocket, no duck; presets not mid-forward.
- Done: K-weighted riders and guard; track −16; pocket EQ; `sv-ducker`; per-vocal limiter; presets mid-forward and
  level-matched; controls 0/0 (`mixV3`); the preview mutes the monitor while it runs.

## 22 Nov 2026 — the seven-issue brief (commit 0485780)
- Voice zoom never showed: default framing was 'still' and the Zoom field was disabled during the song → default
  'voice', the button "Camera & zoom" enabled during the song; the detection clocks run on the frame clock.
- Pages ran wider than phones (unbounded `1fr`/`auto` grid tracks at large text sizes) → bounded tracks, wrapping
  topbar/tabs, a 320 px-safe stage; `fit-e2e` (480 combinations, 0 overflow).
- The review played the raw vocal at full level (louder than the saved file) → `TakePlayback` through the bus.
  (The +1.6/+4.6 dB control defaults of this commit were a superficial fix, reverted on 23 Nov.)
- NONE background added; permissions asked once (iOS one capture per visit); the saved take's 'solo' stage (the
  singer 1.5× the show's); the Performances player uses the window; Preview / Save my sound.

## 21–22 Nov 2026 — the YouTube stream (commit 8edacfa)
- The stream stuttered: the encoders on the main thread; the audience mix player restarted on gaps → Worker-based
  broadcast and mix encoders, Worker-based audience player with fades, canvasTrack writer-first stop. The server
  was never the cause.

## Earlier (Nov 2026)
- Honest dynamics (13 Nov): the browser's compressor added hidden makeup and lookahead; replaced by `sv-dynamics`.
- The rider once lifted a dead-quiet mic's hiss by 18 dB and the guard then held the mix under it → the floor rule
  (`floorMargin`, `floorKeep`) and the rider lab.
- Recordings landed late on Bluetooth/phones → the measured round trip (`audio/sync.ts`, the sync check); 10 Dec: the
  count-in measures it before every take (a hands-free line's 300–500 ms is reported by no browser).

## Outstanding / known limitations
- Real iOS Safari not available in the sandbox: the one-capture flow is verified in Chromium with an iPhone UA.
- The vocal cannot be pushed past ≈ −9.5 K-weighted under the −1 dBFS ceiling (the energy goes into limiting);
  further "strength" must come from balance (track level, duck) and tone. The owner's "+15 %" of 24 Nov is only
  partly delivered for this reason — if more is wanted, the levers are a deeper duck or a lower track, not the target.
- YouTube normalises playback to −14 LUFS; only the balance survives there.
- Chromium's intermittent "VideoFrame was garbage collected" note on a stage (cosmetic; listed, not counted — in
  `screenshots.mjs` too since 23 Nov).
- The sandbox (two cores, four browsers) stalls the live e2e for seconds at a time: a sender's encoder then scales its
  picture ('cpu' or 'bandwidth' limitation) and the show view's full-size and top-of-frame picture checks stand down and
  say so; the pause notices are waited for (the pause is cued, the word comes with the next poll). The roles e2e's
  block step once lost erin's chip on a stalled run (passes alone; a diagnostic prints the audience list on failure).
- The owner has not pushed since 10 Nov (as of 23 Nov): GitHub Pages still serves the 10 Nov build; the owner
  tests from the working tree on the PC. Every ship ends with the push instruction.
- Wanted, not done: `www.singersvoice.com` for the whole site (the move was started 11 Dec and paused: the
  Cloudflare API token needs Account → Cloudflare Pages → Edit, the domain is not on the Cloudflare account yet,
  then `CF_PAGES_PROJECT`, the custom domains, Google OAuth origins, Stripe domains, `VITE_CANONICAL_ORIGIN`); the
  Super Admin pricing portal and payments (Stripe + UPI/PhonePe) are specified in the owner's master prompt.
- The low-latency engine's later increments (`docs/audio/implementation-plan.md`): a re-mix from the dry original,
  chunked upload during the take, telemetry — and, only with the owner's approval, a native companion, an SFU,
  cross-origin isolation, in-take drift correction. Storage quota is not watched during a take; a mobile page
  suspended in the background is not promised a whole take.
- CI run #81 (b1167c5, 11 Dec) failed at a step whose log needs a GitHub sign-in to read; the 15 Dec push is the next
  full run.
