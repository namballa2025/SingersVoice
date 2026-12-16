# Implementation plan — the low-latency engine in increments (15 Dec 2026)

The specification's delivery plan (`spec-low-latency.md` §11, §14) mapped onto this repository. Each increment is
small, additive, has a rollback and is not called done until `AGENT_MEMORY/verification.md`'s labs and e2es pass
and the recorded output has been measured. The "first executable milestone" (§14 — one backing track, one microphone,
wired monitoring, gain/EQ/compression/reverb, dry lossless recording, a recovery journal, measured capture-offset
calibration, playback and capture on one sample clock, the exported WAV verified) is **increment 1**, delivered.

## Increment 1 — lossless capture (delivered 15 Dec 2026)

**What it does.** The take is captured twice on the audio thread — the processed vocal and the dry microphone — into
pre-allocated buffers, written to the origin-private file system as it is sung by a worker, with a journal and a
heartbeat; every fault on the way (a writer that fell behind, a skipped render quantum, a chunk that never arrived,
a stall of the audio thread) is recorded in the take and told to the singer; the dry original is saved as a 24-bit
WAV beside the take; a take whose page closed is offered back on the Studio page with Save / Discard; every take's
manifest carries the latency figures of the day and where they came from.

**Changed files.**

| File | Change |
|---|---|
| `apps/web/public/worklets/recorder.js` | v2: a pool of 32 × (2 × 4096) Float32 buffers, `recycle`; two inputs; chunks `{seq, firstFrame, frames, buffer}` to a linked port or the node; `overrun` / `xrun` / `stall` detection; `link` / `unlink` |
| `apps/web/src/audio/takeJournal.ts` | new: the journal's encoding, `TakeMeta`, `LatencyReport`, `Discontinuity`, the pure bookkeeping |
| `apps/web/src/audio/takeStore.worker.ts` | new: the writer worker (OPFS sync handles; in-memory fallback; Web Locks; list / recover / discard) |
| `apps/web/src/audio/takeStore.ts` | new: the page's end of the writer; `takeStoreSupported()` with the rollback switch |
| `apps/web/src/audio/recorder.ts` | `Take` gains `dry`, `dryWav`, `discontinuities`, `capture`, `stored`, `persistent`; `start(take?)` links the writer; the in-memory path keeps both channels and recycles |
| `apps/web/src/audio/engine.ts` | the microphone into the recorder's second input (and again after an AEC swap); `latencyReport()` |
| `apps/web/src/lib/wav.ts` | `encodeWav24`, `decodeWav`; `wavInfo` reads the bit depth |
| `packages/protocol/src/performance.ts` | `PerformanceManifest.audio?` (`PerformanceAudio`, `AudioDiscontinuity`) |
| `apps/web/src/lib/takes.ts` | `TakeResult.dry`, `.audio`, `.storedTakeId`; `dry.wav` in `files[]`; the `settings` override for a recovered take |
| `apps/web/src/lib/storage/types.ts`, `drive.ts`, `local.ts` | the dry file saved, moved (`keepPerformance`), deleted (`deletePerformance`), listed (`svDryId`) |
| `apps/web/src/lib/recovery.ts`, `recoveredTake.ts` | new: list / save / discard the takes a closed page left |
| `apps/web/src/components/UnfinishedTakes.tsx` | new: the Studio page's offer (Save / Discard) |
| `apps/web/src/portals/studio/Sing.tsx` | the take's meta at Start; the capture record and the dropout notice at the finish; the on-disk copy forgotten once saved, cancelled or restarted |
| `apps/web/src/portals/studio/StudioHome.tsx` | the offer at the top |
| `apps/web/src/audio/captureLab.ts`, `tools/ci/capture-lab.mjs` | new: the capture lab |
| `apps/web/test/recorderWorklet.test.ts`, `takeStore.test.ts`, `recovery.test.ts`, `wav.test.ts` | new / extended unit tests |
| `tools/ci/studio-e2e.mjs` | §5a the take's files and record; §5c the page closed mid-take |
| `docs/audio/*`, `docs/RESTORE_POINTS.md`, `docs/TESTING.md`, `docs/ARCHITECTURE.md`, `AGENT_MEMORY/*` | this record |

**Measured results.** `baseline-measurements.md` §2–4: frames captured = frames elapsed on the audio clock to the
frame; both channels; the files on disk; the 24-bit master verified by reading it back; the recovery within one
chunk; the Studio's own flow (the saved take's files and record, the reload mid-take → Save) in the e2e.

**Migration notes.** None. The manifest's `audio` block is optional; older performances read as before; a saved
performance without `svDryId` simply has no dry file. The take store's folder (`takes/`) is created on first use.
A device whose browser has no OPFS sync handles (Safari 16, a private window in some browsers) records exactly as
before, in memory, and the manifest says `audio.capture.persistent: false`.

**Rollback.** `localStorage['sv.audio.losslessCapture'] = '0'` on the device returns the recorder to the 14 Dec
in-memory path (the worklet still captures both channels and reports faults; nothing is written to disk; no
recovery). Reverting the commit restores the previous files; takes already saved keep their dry file (an extra file
in Drive, harmless to the old code, which ignores unknown app properties).

**Known limitations.** The stall detector measures the thread's lateness, not the frames the browser's input buffer
dropped during it (the browser does not say); a stall is reported with its depth and the timeline left as the
browser gave it. The copy on disk is per browser profile: a take sung in one browser is offered back in that browser
only. Storage quota is not watched during a take (a write error is reported after; the sandbox could not provoke
one). Mobile browsers may suspend a background page: a take sung with the screen off is not promised
(`keepAwake` holds the screen while a song runs).

## Increment 2 — render from the dry original (not started; no approval needed)

A "Re-mix" on the Performances page: the dry file through the chain with the manifest's `fx` (or new settings) and
the mix bus, offline (`OfflineAudioContext`), producing a new vocal and show mix without re-singing. Tests: the lab
renders a known dry file and matches the live chain within 0.5 dB; the e2e re-mixes a saved take. Rollback: the
button alone.

## Increment 3 — chunked upload during the take (not started; no approval needed)

Upload the take's chunks to Drive as they are written (a resumable session opened at Start, 8 MiB at a time,
md5 per chunk, the manifest committed at the stop), so a long take is in Drive seconds after it ends and a page
that dies mid-upload resumes. Needs: the Drive adapter's resumable session kept open across chunks; a journal entry
per uploaded chunk; the e2e's network-loss case. Rollback: a switch back to the whole-file upload.

## Increment 4 — telemetry (not started; no approval needed)

The take's capture record aggregated per device (overruns, xruns, stalls, the round trip and how it was measured)
into the owner's admin view, so devices that struggle are seen. No per-sample logs; nothing identifying the singer
beyond what the admin already sees.

## Needs the owner's approval before starting

- **Native companion** (§4, §6.1): a C++/JUCE desktop helper with ASIO / Core Audio for a ≤ 10 ms round trip. A
  second product with its own build, signing, distribution and licensing review. Recommended only after real-device
  browser figures (the manifests' `audio.latency`) show the need.
- **SFU** for larger meets (§8.1): new infrastructure (a media server), new cost.
- **Cross-origin isolation** for a SharedArrayBuffer ring buffer (§6.4): would break the Google sign-in popup, the
  Drive picker and the YouTube embeds unless each is reworked; the transferable pool measures at zero loss, so there
  is nothing to gain now.
- **Drift correction between devices** during a take (§8.3): a change to the meet's alignment and to the film; the
  post-take alignment covers a song's length today.

## Feature flags

The specification names `audio_engine_v2`, `lossless_capture`, `live_dsp`, `remote_studio`, `native_companion`.
The owner's standing preference is plain features over hidden options, so there is one switch, for support only:
`sv.audio.losslessCapture` (`'0'` turns increment 1's writer off). The others are not needed until their increments
exist; each will get a switch of the same shape when it does.
