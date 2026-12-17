# Defaults and preferences

Updated 16 Dec 2026. Read before changing any default. A default is what a new singer gets; a singer's own
setting replaces it and is kept (device localStorage + the Config folder in Drive), except where a dated
migration below says otherwise.

## Audio (see `audio-modes.md` for the why)

- The take's files (15 Dec): the vocal 16-bit, the dry original 24-bit, both 48 kHz mono (the engine's rate; a browser
  that cannot run at 48 kHz records at its own rate and the manifest says which).
- 15 Dec evening (`audio-modes.md`): the published track −11.2 LUFS (+20 %), the ears' track −14.4 (+20 %); the music
  follows the voice ±20 % (−1.94 dB with a voice, +1.58 without) in every bus and in the ears; the review's Vocal
  alignment ±600 ms (was ±300), heard live, a kept nudge remembered for the next take; the voice gate's noise suppressor
  always on with the gate (no setting; the gate's own switch turns both off); the "Noisy microphone" chip over −45 dBFS.

| Setting | Default | Where |
|---|---|---|
| Preset | Studio | `AUDIO_SETTINGS_DEFAULTS.activePresetId` |
| Listening on (16 Dec) | auto — the browser's guess from the default output device's name; speakers when no headphones are named (the safe side). Speakers: Hear myself off, echo cancellation only with its switch (06:29: off by default — it muted the voice). Headphones: echo cancellation off, Hear myself the singer's. The stage's chip flips it; kept. **16 Dec late: the microphone's own word wins over the name — the count-in's clicks back out of the speakers (`sync.ts clicksBack`), the track found in the microphone (`worklets/loop-watch.js`) or the voice monitor found in it (the loop look, `audio/loopVerdict.ts` — 06:29, in place of the level breaker that fired on loud singing) latch speakers for the session (`speakersHeard`: the chip "speakers · heard", a toast once); a tap to headphones drops it. The clicks and a roar also set the choice itself to speakers (kept); the loop watch's verdict is the session's only.** | `appSettings.output` ('auto' / 'speakers' / 'headphones'; `lib/listening.ts`) |
| Hear myself (monitor) | off (headphones only; speakers feed back — 16 Dec: forced off on speakers whatever the switch says) | `audioSettings.monitor` (effective: `monitorOn`) |
| Echo cancellation (16 Dec 06:29) | off — a switch on the Sound sheet's listening choice, speakers only: the browser's canceller keeps the music out of the recording but suppresses the singer as an echo while the music plays (the logs: the voice at −27…−55 dBFS in the mix with it). On speakers the loop is kept out by Hear myself being off instead. | `appSettings.echoCancel` (effective: `aecOn` = speakers && the switch) |
| Levels reset (16 Dec 06:29; 13:33) | once per settings copy — the mark `levelsV6` IN the sound settings (13:33: a device-local mark was undone by an older Config-folder copy pulled two seconds later): the voice in the ears → 0 dB, the track in the ears → 85 %, the recording's balance → 0 / 0, the chain's in/out gains → 0; the reset copy stamped now; a toast once on a load. The voice in the ears ±12 dB from here on (was ±24). | `state/settings.ts sanitizeAudio`, `migrateApp` |
| Your voice in your ears (PERFORMER MODE) | 0 dB = about half as loud as the published voice (−15 K-weighted; its own number, untouched on 24 Nov) | `audioSettings.monitorDb` |
| The track you hear ("Track in your ears" / "Track from the speakers") | 85 % of the performer track level (−1.4 dB; −14.4 LUFS at 0 dB since 15 Dec evening) — 16 Dec: a 1.5 dB stepper, −24…+6 dB (`EARS_TRACK_GAIN_MIN/MAX`), first on the stage's Sound sheet; the ears' own limiter at −1 dBFS behind it | `audioSettings.backingGain` (a plain gain; never touches the recording) |
| Track / Vocal balance (PUBLISH MODE) | 0 / 0 dB (reset once for everyone on 23 Nov, `mixV4`; **and on 16 Dec, `mixV5`** — set on the stage to hear the music, it had buried the voice in every recording); track −24…+12 dB, vocal −24…+18 dB (16 Dec 23:04; was ±12; the vocal's figure orange past +12 with the tooltip: the music ducks under it); on the review and in Settings, not on the stage's sheet; labelled "in the recording" / "for the audience" / "in the broadcast" | `appSettings.trackDb / vocalDb` |
| Tempo / key shift | 1.00× / 0 st (a join sings the show as it was sung) | `audioSettings` |
| Voice gate | on, amount 0.75 (= 27 dB of range before the compressors; 24 Nov evening: a voice-evidence gate — the room AND the breaths turned down whenever no voice is heard; `audio-modes.md`) | `params.gtOn / gtAmt` |
| Howl suppressor | always on (no control: a feedback squeal is never wanted); the lab can switch it off (`chain.setHowl`) | `voxforge.ts` 'sv-howl' |
| Echo cancellation on the microphone | 16 Dec 06:29: only on speakers WITH the switch above (off by default), and during talk-back (the old "I'm on speakers" tick became `output: 'speakers'` once) | `engine.setSpeakers(aecOn)` / `setTalkback` |
| The microphone's trim (16 Dec) | the leveller's figure, −6…+24 dB, remembered on the device per microphone name (`sv.audio.trim` `{ db, input, at }`) — a device calibration like the round trip; the next opening of that microphone starts there. 06:29: remembered on the way UP only (a thump or a shout drops it for the moment, never for the next take); the 'desk' singing line −42 dBFS raw (was −34: a soft line at a distance never reached it and stayed under the gate), 'phone' −48 | `engine.inputTrimDb` (never a setting) |
| Count-in | on — 10 Dec: three clicks in the ears 1.2 s apart (16 Dec: −18 dBFS, 1 kHz — at −12 they came out of a room's speakers as bangs) (`COUNT_ALONG`, `COUNT_IN_LEAD_S` 3.6 s), the singer counting with them measures the earphones' round trip for the recording (`audio-modes.md`); off: 0.6 s of lead and no clicks. The remembered figure: localStorage `sv.audio.rtt` `{ ms, input, how: 'count-in' \| 'sync-check' \| 'take', at }` | `appSettings.countIn` |
| Instrument input | off (not on iOS: one capture per page) | `appSettings.instrumentOn` |

The publish mix targets (`PUBLISH_MIX`, 24 Nov; the track 10 Dec): track **−12.8 LUFS** (its own ceiling −4 dBFS; the
Grand Studio plate on it, `GRAND_STUDIO`), vocal −7.8 K (ceiling −1 dBFS), duck **4 dB** (10 Dec; was 3), guard −5 K,
mix ceiling −1.5 dBFS.
The performer monitor (`PERFORMER_MONITOR`): vocal −15 K, track −16 LUFS — never touched. A phone-call microphone
(judged by the gate's bandwidth measure, 10 Dec) fits the chain to the line by itself (`setNarrowband`) and the stage bar
offers the device's own microphone; nothing is saved from that unless the singer taps the button (`audioInputId`).

## Picture and stage

| Setting | Default |
|---|---|
| AUTOZOOM (framing) | **off** = `framing: 'follow'` (24 Nov evening: "head to chest, kept so when the camera moves" — the frame holds the singer head to chest, centred, and re-frames with one glide when they or the camera have moved beyond the seat's margins; never a push-in). On = `'voice'`: the same frame on the singer's own stage (**16 Dec 19:23: the performer's screen never pushes in**), and in the SHOW — the recording, the film, the audience's picture — with more than one singer on it (a join, a meet), a close-up on whoever is heard in the mix (`showRecorder.ts setAutozoom`); a solo recording stays head to chest. Every save went to off once on 24 Nov morning (`autozoomV1`, then `'still'`), and every `'still'` save went to `'follow'` once in the evening (`autozoomV2`); a switch turned on stays on. `'still'` (framed once, left alone, the wide `STILL` margins) remains a valid value an older save may hold; nothing sets it any more. One switch, the same in Settings → Camera, the Studio's Camera & zoom sheet and the meet's My picture drawer. |
| Camera health | a camera whose pixels stand exactly still for 3 s (`PIXELS_STILL_AFTER`, the same frame three times over at least), whose frames stop for 5 s (`FROZEN_AFTER`; not fewer: a device straining presents frames late and in bursts) or whose model measurement is identical for 15 s (`STILL_AFTER`) is frozen; restarted by itself at most once in 15 s (`AUTO_RESTART_EVERY_MS`), the camera alone — the microphone, the recorder and the song untouched (capture.ts `closeCamera` / `openCameraKeepingMic` / `restartCamera`; the camera button goes the same way: on iOS the video tracks alone are stopped and the camera alone is asked for again, the pair re-captured only if the microphone did not survive it) |
| Performer image size | 24 Nov: a fifth bigger in every stage mode (`SHOW_SCALE` 1.44, `STAGE_SLOT_FRAC` 0.6 for one singer); the crown 8 % down the show's frame. **10 Dec: `SOLO_SCALE` 1.5 → 1.25 and the saved take's crown 5 → 8 %** (the owner's "the full head and chest"): the head about 40 % of the saved picture, the chest at the bottom (unit tests: the crown at 8 %, the chin 42–50 % down a 720 frame; the e2e: ×1.25 of the live strip) |
| Camera request | **16 Dec 19:23: a rate first** — `advanced: [{ frameRate: { min: 24 } }]`, then `frameRate` 30 ideal / max, then the size (`camera.ts cameraConstraints`; a USB camera's 1080p at 7.5 fps had been taken over its 30-fps smaller sizes; what the camera gave is logged as `given`). **10 Dec: 4:3** — 1440×1080 on a computer, 960×720 on a phone (`cameraSize`, was 1920×1080 / 1280×720): a phone's or tablet's 4:3 sensor asked for 16:9 gives its middle with the top and bottom cut — the crown, on a camera that sits low (the owner's 24 Nov and 9 Dec recordings); a 16:9 webcam asked for 4:3 keeps all its rows. The stage frame crops its 3:4 picture from the camera's |
| Camera note | the feed's word on the camera (`framing.ts cameraNote`): 'close' (sit back — the frame reaches well past the picture, ≥ 1.3 frames), 'far' (come closer, ≤ 0.4), **'top' (10 Dec: tilt the camera up — the head's top within 1.5 % of the picture's top edge; no frame can show what the camera does not see)**; a chip on the Studio's stage bar (`[data-cam-note]`) **behind the caution triangle (16 Dec 19:23, `components/Cautions.tsx`: tap to read, closed after 5 s or a tap — the quiet / noisy / silent / phone-call microphone notices and soft-focus with it)** and in the meet's stage notices |
| Picture lateness | measured, never assumed (`localFeed.ts behindMs` = the camera's capture→presentation where the browser says it + the frame-to-cut-out pipeline + half a frame of standing); the show holds the own picture back `lag − behind` (≥ 0) and the lag grows to the lateness when it is more; the camera line says "picture N fps, N ms behind"; every log snapshot carries `cam` |
| Row order | the first singer in the middle, the others to the right and left in turn (`rowOrder`) — offline joins and live meets alike |
| Picture | cut-out (the virtual stage); **NONE — my camera as it is** is a valid background choice (`backgroundId: 'none'`, picture 'camera') |
| Background | the first built-in picture (`mytestbg1`); the choice is saved (`appSettings.backgroundId`: a built-in's id, `none`, or an upload's `mybg:<store id>`). 24 Nov evening: the Backgrounds folder (Drive › SingersVoice › Backgrounds, or this device) is the record — the 37 built-in pictures copied in once per account (`svStock`), uploads from the device (scaled to ≤ 1920 px, WebP/JPEG), Select → Delete (an upload to the Drive bin; a built-in hidden on the account: `hiddenBackgrounds`, synced with the app settings, and its copy binned) and Restore built-in backgrounds. A live meet's shared stage names built-in pictures only (every device has them). |
| Camera | on, facing user; device choices saved (`cameraDeviceId`, `audioInputId`) |
| Text size (Display) | 1× (1.3 / 1.6 / 2 offered; every screen must fit a 320 px phone at 2×) |
| Studio saved take stage | 'solo' (the singer 1.25× the show stage's size since 10 Dec — 1.5× from 24 Nov to 10 Dec); the live strip is the show stage, untouched. The live performer display (lyrics first) and the recording's framing are independent: the show's cut-out source frames the recording from the camera's full 4:3 picture, the strip is what the singer sees |

## Permissions

The camera and the microphone are asked for once, together, at setup ("Allow both"); the browser's own permission
state is read at launch, at setup and in Settings; on iPhone/iPad one capture per Studio visit (camera opened with
the mic, the engine adopts the mic at Start, the mic parked between songs). A saved device choice never assumes the
browser still allows the device; a blocked device is said so on the stage with the browser's own way back.

## Persistence

- localStorage first (`sv.settings.app`, `sv.settings.audio`, `sv.loudness.v2`, …), the Config folder 2.5 s after each
  change (`SingersVoice/Config/app_settings.json`, `audio_plugin_settings.json`), "Save my sound" writes now.
- At start: localStorage at once; signed in to Drive the Config copy is pulled and the **newer copy wins, file by
  file** (`updatedAt` on both files; `restoreSettingsAtStart`, `pullSettings`); a newer local copy is pushed up.
- A take while it is sung (15 Dec): `takes/<id>/{wet.pcm, dry.pcm, journal.bin, meta.json}` in the origin-private file
  system of the browser profile (`audio/takeStore.worker.ts`); removed once the take is saved, cancelled or restarted;
  a left-behind take is offered on the Studio page until saved or discarded. Per browser profile, never synced.
  `sv.audio.losslessCapture` = `'0'` turns the writer off (support's rollback; no UI).
- Migrations live in `settings.ts` `migrateApp` (`framingV2`, `autozoomV1`, `autozoomV2`, `mixV2`, `mixV3`, `mixV4`): each runs once per device.
- Sound settings files (24 Nov evening, `lib/sounds.ts`, protocol `sounds.ts`): "Save Sound Settings" writes the complete sound
  (the preset and every tweak, monitor + its level, tempo, key, Backing level, the Track / Vocal balance) to the Config folder as
  `<initials>_<YYYYMMDD>_<HHMMSS>.svsound.json` (the two settings files refreshed too); "Import Sound Settings" lists the files
  saved here and the ones shared by other singers (the service's sound catalog, `/catalog/sounds`) and applies one — every
  control follows; Share / Withdraw share / Delete for the singer's own. A file is validated and clamped on the way in
  (`parseSoundSettings`); an unknown preset id becomes 'custom' (the params carry the sound).

## The owner's working preferences (apply always)

- Keep features straightforward; no hidden flows; no multi-level options.
- Automate; when something must be done by hand give simple numbered steps (the owner is not familiar with git/
  GitHub best practice).
- Never claim something works without verifying it (labs, e2es, measured output).
- Reports: concise, bottom line first; list files changed, settings changed, verification results, and what could
  not be verified.
