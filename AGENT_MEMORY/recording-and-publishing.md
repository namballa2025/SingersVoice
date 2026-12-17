# Recording and publishing workflows

Updated 15 Dec 2026. Both listening modes (`audio-modes.md`) apply to every workflow here: what the singer
hears is PERFORMER MODE; every saved or sent output is PUBLISH MODE through the one mix bus.

## Offline takes (the Studio, `apps/web/src/portals/studio/Sing.tsx`)

- A song from the singer's Tracks (Drive or device). Start → count-in (optional; 10 Dec: three clicks in the ears
  1.2 s apart that the singer counts along with — the earphones' round trip measured and the recording's hold on the
  track set from it before the music, `audio-modes.md`) → the song plays through `BackingPlayer` (normalised to the
  publish track target; the singer's ears get it at their Backing level); the mic goes through the VoxForge chain
  (`audio/voxforge.ts`); the take recorder keeps the vocal (`vocal.wav`, 48 kHz); the `ShowRecorder` ('solo' stage)
  films the stage and mixes the track + the voice through the **mix bus** (PUBLISH MODE) into the saved video. The
  monitor (PERFORMER MODE) is a separate path.
- The saved file (10 Dec) starts `RECORD_LEAD_S` = 1 s before the kickstart — a moment of stage, never the count-in —
  and the singer's voice enters its mix from `VOCAL_ARM_BEFORE_S` = 0.15 s before the song's first beat in the mix's
  own time (the kickstart plus the track's hold); the saved vocal is silence before the same point (`finish`). The
  clicks never reach the recording (they go to `master`); the stage shows "Say 3 · 2 · 1 with the clicks" and the
  countdown counts them; a measured delay is told in a toast.
- Review (24 Nov evening): Play mix / Pause plays the take through the same bus (`audio/takePlayback.ts`: a timeline of its
  own — `positionMs`, `seek`, `pause`, `resume`) — the review is the file; the seek bar moves anywhere, Back / Forward
  10 s, the show video kept on the take's timeline (`syncVideo`). **Save** (was Keep) files it in Drive › SingersVoice ›
  Performances (one level of files; a manifest `performance.json`, the vocal, the video); **Discard** removes the Temp
  copy only and goes back to the stage — it is gone once the take is saved (a saved performance is deleted from the
  Performances page, with its own confirmation, never from the review — and from 16 Dec 19:23 a tick on every take with
  Delete selected (N), beside Delete all). The Performances page says Saved (was Kept)
  and plays saved takes through the bus too; a meet's film plays as a video.
- The review from 16 Dec 23:04 — **Sound** (when the take has its dry original): the stage's presets and filters in a
  sheet, **Apply to this take** re-renders the dry through the chain offline (`audio/remix.ts`) and the review plays
  the re-made voice; the balance's Vocal goes to +18 (orange past +12); **Save (re-mix the video)** when the voice was
  re-made or the balance / nudge differ from the recording's: the show's soundtrack is mixed offline and the picture
  re-recorded with it in real time (a 4-minute song: 4 minutes; the Save button is busy meanwhile), the earlier Temp
  copy replaced. **Download** — the show's video (`<title> <date> show.mp4|webm`), else the vocal (.wav). A meet's
  film has Download the film on its switch (`MeetRoom.tsx`).
- Cancel (24 Nov evening): before Start the stage has Cancel (back to the track list / the performances for a join) and a
  Home button; during a take Cancel (the Home icon, with a confirmation) stops the song, the recorder and the show,
  throws the take away — nothing saved, no review — and returns to the stage as before Start (the camera stays on).
- The camera's health on the stage: a frozen camera (its pixels still for 3 s, `video/stillness.ts`) is restarted by
  itself within seconds — the camera alone; the microphone, the recorder and the song go on (studio e2e §5b measures it:
  found in ~5 s, restarted ~6 s after the freeze, one video-only capture, the vocal whole).
- **The take's files (15 Dec, `audio-modes.md` "15 Dec")**: the vocal (`vocal.wav`, 16-bit) and the **dry original**
  (`dry.wav`, 24-bit — the microphone before the chain) beside the show, with a capture record in the manifest
  (`audio`: encodings, the latency figures used and where they came from, the microphone's settings, every dropout).
  The take is written to disk as it is sung; a page closed mid-song leaves it, and the Studio page offers it back —
  **Save** (a kept performance, voice only) or **Discard** — until it is saved or thrown away. After a take with a
  dropout the singer is told how many and how long. Drive keeps the dry file as a third file beside the take; it moves
  and goes with it.
- 16 Dec: during a take a plain **Cancel** beside Finish (from the count-in on, while paused too) stops, throws the take
  away and leaves the stage for the track list (a join: the performances); the Home icon does the same and goes Home;
  one confirm each. The recording's Track / Vocal balance is set on the review (beside the playback, heard) and in
  Settings — not on the stage's Sound sheet, which carries what the singer HEARS (the track you hear, your voice in your
  ears). On speakers (`lib/listening.ts`) the take is captured with echo cancellation (the music out of the room taken
  back out of the microphone); on headphones without.
- The review's Vocal alignment (15 Dec evening): ±600 ms, heard on the spot while the take plays (the vocal's source
  alone restarted at its new place through the same rider — `TakePlayback.setVocalAt`); a nudge of 20 ms or more kept
  with a saved take is remembered for the next take on this device ('review'), with a toast saying so. A noisy
  microphone (hiss over −45 dBFS at the input) gets a chip on the stage with what to do; the chain keeps the static out
  of the take (`audio-modes.md` "15 Dec evening").
- Sync: the recording holds the track back by the device's measured round trip (`audio/sync.ts`: the count-in's
  figure, else the sync check's or a take's, else the browser's); after each take the vocal is laid against the
  track and corrected when a clear lag is found (`bleedOffset`, ±600 ms).
- The picture against the voice (16 Dec 19:23): the show holds the singer's own voice back the lag (250 ms, or a meet's
  plan) and their picture the lag LESS the picture's own measured lateness (`localFeed.ts behindMs`: the camera, the
  cut-out's making, half a frame of standing — `showRecorder.ts setPictureBehind`, `pictureHoldMs`); a picture later
  than the lag grows the lag to it before the take (the Studio) or in the plan (a meet). The cut-out beside the show
  (joins) carries the lateness in its offset. The take's `show` log line and every snapshot's `cam` say the figures.
- AUTOZOOM in the recording (16 Dec 19:23): the show's compositor pushes in on whoever is heard in the mix, only with
  more than one singer on the stage (a join, a meet) and the switch on; a solo recording and the singer's own live
  stage never push in (`decisions.md` "Picture").
- **Joins:** a solo performance can be shared; another singer opens it from the portal and adds their own video
  and vocal to the same song (video allowed for everyone offline); the share link is view-only.
- The rotating SV logo sits top-right on every stored recording.
- The recording's framing (10 Dec) is the show's cut-out source from the camera's full 4:3 picture ('solo': the singer
  a quarter bigger than the show stage, the crown 8 % down, the chest at the bottom); the live strip the singer sees
  (lyrics first) is its own stage and never changes with it.
- Sound settings files and the singer's backgrounds: `defaults-and-preferences.md` (Save Sound Settings / Import Sound
  Settings / Share; the Backgrounds folder as the record, upload / select / delete / restore).

## Live meets (`apps/web/src/portals/meets/*`, `services/control`)

- The host is on stage the moment they start a meet; anyone entering the stage appears on it instantly; the
  audience asks to sing and gets on stage only if the admin permits; only the host removes anyone; open stage by
  default; one song at a time; meets expire after 5 idle minutes.
- Listening: while a song plays, singers on stage hear **only themselves** (Solo foldback — PERFORMER MODE); while
  paused or between songs they hear each other (talk-back); the audience hears every voice blended with the
  track, in time (PUBLISH MODE, the host's device's mix bus, sent out a second at a time — `MixBroadcaster`).
- The show (publish mode) begins when the meet starts and runs as its own process; the host's device keeps one mix
  bus up for the whole time it is on stage; the film of the meet (ShowRecorder 'show' stage) is saved to
  Performances in chapters: every song, restart, pause or stage stretch is its own timestamped chunk, never merged;
  recording and streaming start at Publish and never stop for play/pause/stop/restart.
- Video in live meets is plan-gated (SVV / SVVPro / Club); audio meets are free. The Studio camera is for everyone.
- Recordings and streams must never be mirror-imaged (the live e2e checks the film's badges).
- A TV in the room can show the stage; the TV's token is its credential.

## Broadcast (Publishing portal)

- Publisher mode for Club owners and Super admins: YouTube/Facebook/Instagram/Twitch settings, a Preview tab
  that shows exactly what the platforms get, the relay on Fly.io (RTMP `-c copy`). Stream keys never return in
  full or reach the browser. The broadcast audio is the same PUBLISH MODE bus (`broadcast/publisherBus.ts`,
  Worker-based encoders). YouTube normalises playback to −14 LUFS: the balance, not the absolute level, is what
  the viewer gets.
- The History tab (16 Dec 23:04): a tick on every finished job, Select all, a date range with "Select these dates",
  Delete selected (`DELETE /publishing/jobs/:id` — refused with 409 `job_on_air` for a job that is requested, starting,
  live or stopping; the owner's own jobs only, 403 without publishing).

## Roles and plans

Audio only / Dual / Club owners / Super admin. Free (audio meets), SVV ($5/month, video, 10 h), SVVPro ($50/month,
100 h), Club Owner ($250, 15 users, 300 h; the owner adds the emails). Super Admin portal sets pricing and durations;
Stripe primary (UPI/PhonePe per the owner's master prompt). Social posting (X, Facebook, Instagram) with the user's
own handles; Snapchat removed.
