# Product and architecture

Updated 24 Nov 2026.

## What SingersVoice is

A Smule-style singing app, built as a lightweight PWA (Preact + signals + Vite) for Android, iOS and the web:
sing a song over a backing track, alone (the Studio) or with up to 10 singers live (Live Meets), with the
performance saved to the singer's own Google Drive and, for publishers, streamed to YouTube/Facebook/Instagram/
Twitch and an in-house portal. The owner (HN) treats it as a commercial product (plans, Stripe, clubs).

Splash tagline: "One Virtual Stage. Endless Musical Possibilities." Splash text (20 Nov): "SingersVoice / For
everyone who lives and breathes music. / Find your songs. Feel every lyric. Sing together and save to your Drive".
**The word "Karaoke" must not appear anywhere in the app** (YouTube searches carry "karaoke track" as a query
only).

## Parts (monorepo)

| Part | Path | Notes |
|---|---|---|
| Web app (PWA) | `apps/web` | Preact + signals, Vite 7, module workers (`new Worker(new URL('./x.worker.ts', import.meta.url), { type: 'module' })`), AudioWorklets in `apps/web/public/worklets`. Budget: ≤ 400 KB gz first load (`tools/ci/check-budget.mjs`), now ~232 KB. **No new npm dependencies.** |
| Protocol | `packages/protocol` | Shared types, presets (`audio.ts`), manifests. |
| Control service | `services/control` | Hono; runs on Node or a Cloudflare Durable Object (the "Control Worker", deployed on push). Meets, catalog (SVT DB), roles, plans, coupons, social posting, admin. |
| Relay | `services/relay` | Fly.io; ffmpeg `-c copy` RTMP leg to YouTube etc., YouTube track fetch jobs. |
| Infra | Terraform in the repo, Cloudflare (Pages, Worker), Fly.io; `terraform apply` in one go. |

Hosting today: GitHub Pages at **`namballa2025.github.io/SingersVoice/`** (repo `namballa2025/SingersVoice`, public —
back in the owner's personal account since 11 Dec 2026; it was `singersvoice.github.io/SingersVoice/` while the repo
lived in the Enterprise org, and that page died with the org: a browser that still had the app open kept serving the
10 Dec build from its service worker's cache until 16 Dec, every recording of 15–16 Dec was made on it, and no deploy
could reach it). The owner wants `www.singersvoice.com` to carry everything once commercial (Cloudflare Pages, not
set up yet: the workflow's cloudflare job is skipped until `CF_PAGES_PROJECT` is set). The app is a PWA: since 16 Dec
it updates itself (lib/update.ts — a waiting worker applied when the page is free, the site's build read past every
cache, the hard road when the worker never comes; Settings › About shows THIS PAGE's build); before that every device
had to close and reopen the app.

## The two user-facing modes (the owner's vocabulary)

- **Performer mode** — the singer's stage view: the lyrics (only ever shown to singers on stage), their own picture
  framed once from the crown to the chest and left still and centred by default (the seat; **AUTOZOOM** — off by
  default since 24 Nov — pushes in on the face while they sing and follows them when they move), the controls.
  Audio in Performer mode = what the singer hears (see `audio-modes.md`: PERFORMER MODE).
- **Publisher / Publish mode** — the show for others and the record of it: the performers huge on an elegant stage,
  **no lyrics**, the backing track blended with every singer's vocal (each with their own voice settings); the
  saved take / film, the broadcast, the audience's stage. Audio = PUBLISH MODE. The sound of a take is changeable
  AFTER the song (16 Dec 23:04: the review's Sound sheet re-renders the dry original through the chain offline; Save
  re-mixes the video; the balance's Vocal to +18) and every saved thing has a Download (the review's video or vocal,
  the meet's film).

Lists (16 Dec 23:04, the housekeeping rule): a list that can be deleted from has a tick on every row, Select all and
Delete selected (N) with one confirmation; a list that can grow long has a search (and a filter where one is natural:
Open / Ended, Saved / Temp, a date range on the publishing history).

The live stream must match what the singer sees of themselves in Performer mode (framing choices strictly kept,
no extra zoom); the stage is one straight row of equal singers (up to 10) **ordered from the middle out** (24 Nov:
the first singer — the Studio's own, a meet's host — in the centre, the next to their right, the next to their
left…; a join fills in on either side of the primary performer); every picture, camera, positioning and zoom choice
is the same component and the same stage code in OFFLINE PERFORMANCES and LIVE MEETS (`components/PictureChoices.tsx`,
`video/stage.ts`, `video/framing.ts`); publisher mode is for Club owners and Super admins only.

## Sign-in, storage

Google sign-in only (16 Dec 17:26: the hour-long access token is renewed ahead, quietly, from the singer's next tap once
it has 15 min left — `state/session.ts renewIfDue` — never while a take or a live song runs; the Reconnect button stays
for a renewal that fails; 16 Dec 19:23: a stored token that ran out while the app was closed is renewed the same way at
the first tap, Google's library loaded at the start of a signed-in session, the "expired" toasts kept for a session
that died in use); the singer's Google Drive is linked at onboarding and holds everything ("everything on Google
Drive"): `SingersVoice/Tracks`, `SingersVoice/Performances` (one level of song files, no per-take folders; the only
option is a permanent Delete), `SingersVoice/Config` (`app_settings.json`, `audio_plugin_settings.json`, and since
24 Nov the saved sound settings files `<initials>_<date>_<time>.svsound.json`), `SingersVoice/Backgrounds` (since
24 Nov the record of the singer's stage backgrounds: the built-in pictures copied in once, their uploads),
`SingersVoice/Debug` (since 16 Dec the session logs, `trial_<build>_<date>_<time>.txt` — `lib/debugLog.ts`, listed
with their links on Admin → Debug). A "device" mode (no Google) exists for tests and local use only. The control service's catalogs: tracks
(`/catalog/tracks`, the SVT DB) and shared sound settings (`/catalog/sounds`: the JSON itself, a few kilobytes). Tracks are shared through the SVT DB catalog
(a central track database: song, artists, movie, year, language, a 12-char id, shareable Drive URL, last-accessed
in UTC; tabs All · My Drive · Public Catalog · YouTube; Sing copies a track into the singer's own Tracks folder).

## How code ships (the owner is not a git user)

Work happens in a sandbox clone (`/home/claude/SingersVoice`, no remote). Every change is committed there (never
amend a shipped commit), bundled (`git bundle create /mnt/user-data/outputs/sv-<hash>.bundle <prevPCHead>..main`),
written to the owner's PC (`C:\Work\MyProjects2026\SingersVoice\_bootstrap\`) through the device bridge and merged
with `git fetch <bundle> main:refs/bundles/main && git merge --ff-only refs/bundles/main` (lock files removed first;
`_bootstrap` removed after). The owner pushes from the PC: `cd C:\Work\MyProjects2026\SingersVoice` then
`git push origin main`. CI (GitHub Actions) runs the labs and e2es and deploys Pages + the Control Worker.
A stop-hook notice "N unpushed commits" refers to the sandbox clone — answer with the PC push instruction.

## Working preferences of the owner

- Maximum automation; simple, generic step-by-step instructions for anything that must be done by hand.
- "Don't make things complicated — keep features straightforward" (a plain button for an action, not a hidden flow;
  no multi-level options).
- Reviews plans before implementation for big features; executes the v2 plan only.
- Hard requirement: no live session or offline session may fail or crash.
- Wants restore points before big steps.
