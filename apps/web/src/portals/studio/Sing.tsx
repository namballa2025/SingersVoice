import { createTrack, formatMs, newId, nextSlot, planParts, singersLine, songTimeMs, SLOT_COLORS, type CatalogTrack, type JoinInvite, type PerformanceAudio, type SingerSlot, type TrackPackageV2 } from '@singersvoice/protocol';
import { effect, useSignal } from '@preact/signals';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { COUNT_IN_LEAD_S, getEngine, noteName, type AudioEngine } from '../../audio/engine.ts';
import { bleedOffset, COUNT_ALONG, lagIsStrong, monoOf } from '../../audio/sync.ts';
import { takeStore, takeStoreSupported } from '../../audio/takeStore.ts';
import { encodeWav } from '../../lib/wav.ts';
import { forgetStoredTake } from '../../lib/recovery.ts';
import { backgroundById, backgroundSrc, backgrounds, loadBackgrounds, StageBackground, BackgroundPicker, pickBackground } from '../../components/BackgroundPicker.tsx';
import { isMyBackground, loadMyBackgrounds, myBackgrounds } from '../../lib/backgrounds.ts';
import { ClipSheet } from '../../components/ClipSheet.tsx';
import { VirtualStage } from '../../components/VirtualStage.tsx';
import { FxPanel, PresetChips } from '../../components/FxPanel.tsx';
import { IcCamera, IcCameraOff, IcDownload, IcFlip, IcHeadphones, IcHome, IcImage, IcPause, IcPlay, IcShare, IcSkipBack, IcSliders, IcStop, IcTv, IcZoom } from '../../components/icons.tsx';
import { KaraokeVideo } from '../../components/KaraokeVideo.tsx';
import { CueDeck, LyricsPanel } from '../../components/LyricsPanel.tsx';
import { Cautions } from '../../components/Cautions.tsx';
import { LevelDot, MicStatus, NoisyMicNotice, PhoneMicNotice, SilentMicNotice, QuietMicNotice } from '../../components/MicStatus.tsx';
import { EarsDelayNote, EarsLevel, EarsTrack, ListeningChip, ListeningChoice, MixBalance } from '../../components/MixBalance.tsx';
import { SeekBar } from '../../components/SeekBar.tsx';
import { SoundSettingsPanel, VoicePreview } from '../../components/SoundPreview.tsx';
import { PictureChoices } from '../../components/PictureChoices.tsx';
import { TvPanel } from '../../components/TvPanel.tsx';
import { tvLink } from '../../lib/tv.ts';
import { Page } from '../../components/Shell.tsx';
import { Empty, Field, Progress, Sheet, Spinner, Switch } from '../../components/ui.tsx';
import { catalogAvailable, isSameTrack, myCatalogUserId, pullCatalogTrack, searchCatalog } from '../../lib/catalog.ts';
import { ensureRegistered, recordAccess } from '../../lib/registry.ts';
import { go, href } from '../../lib/nav.ts';
import { isIOS, keepAwake } from '../../lib/platform.ts';
import { aecOn, monitorOn, onSpeakers, watchOutputs } from '../../lib/listening.ts';
import { inviteOf, invitePerformance, inviteShow, JoinLayers, joinOfTake, loadInvite, type JoinMaterial } from '../../lib/joins.ts';
import { decodeAt, renderShowMix, renderVocal, rerecordShow, showTimeline, type RerecordReport } from '../../audio/remix.ts';
import { downloadBlob, shareOrCopy } from '../../lib/download.ts';
import { buildManifest, saveTake as persistTake, type TakeResult } from '../../lib/takes.ts';
import type { LoadedTrack, TrackSummary } from '../../lib/storage/types.ts';
import { errorText, toast } from '../../lib/toast.ts';
import { accountUserId, isDrive, profile, role, withProvider, renewHeld } from '../../state/session.ts';
import { appSettings, audioSettings, updateApp, updateAudio } from '../../state/settings.ts';
import { Camera } from '../../video/camera.ts';
import { closeCamera, openCameraKeepingMic, openMicWithCamera, releaseMicAfterSong, restartCamera } from '../../video/capture.ts';
import { isPermissionDenied, mediaPermissions, permissionHelp } from '../../lib/permissions.ts';
import type { CameraNote } from '../../video/framing.ts';
import { AUTO_RESTART_EVERY_MS, LocalFeed, type FeedHealth } from '../../video/localFeed.ts';
import { LAG_HEADROOM_MS, ShowRecorder, VOCAL_ARM_BEFORE_S } from '../../video/showRecorder.ts';
import { TakePlayback } from '../../audio/takePlayback.ts';
import { StageCompositor } from '../../video/stage.ts';
import { debugLog } from '../../lib/debugLog.ts';

type Phase = 'loading' | 'ready' | 'starting' | 'countdown' | 'playing' | 'paused' | 'finishing' | 'review';
export type { TakeResult };

/** Track picker (/sing): my library first, then anything in the public catalog (pulled on demand). */
export function SingPicker() {
  const [tracks, setTracks] = useState<TrackSummary[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogTrack[]>([]);
  const [q, setQ] = useState('');
  const [pulling, setPulling] = useState<{ id: string; label: string; fraction: number } | null>(null);
  const reload = () =>
    withProvider(async (p) => {
      await p.ready();
      setTracks(await p.listTracks());
    }).catch(() => setTracks([]));
  useEffect(() => void reload(), []);
  useEffect(() => {
    if (!catalogAvailable()) return;
    const t = setTimeout(() => void searchCatalog(q, { limit: 24 }).then((r) => setCatalog(r.items)).catch(() => undefined), 250);
    return () => clearTimeout(t);
  }, [q]);

  const me = myCatalogUserId();
  const mine = (tracks ?? []).filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q.toLowerCase()));
  const publicOnly = catalog.filter((c) => c.ownerUserId !== me && !(tracks ?? []).some((t) => isSameTrack(t.trackId, c.trackId)));

  const pullAndSing = async (c: CatalogTrack) => {
    setPulling({ id: c.trackId, label: 'Fetching', fraction: 0.05 });
    try {
      const saved = await pullCatalogTrack(c, (pr) => setPulling({ id: c.trackId, ...pr }));
      toast(`"${saved.title}" added to ${isDrive.value ? 'your Drive' : 'this device'}`, 'ok', 4000);
      go(`/studio/sing/${encodeURIComponent(saved.trackId)}`);
    } catch (e) {
      toast(errorText(e), 'error', 8000);
    } finally {
      setPulling(null);
    }
  };

  return (
    <Page title="Pick a track">
      <div class="stack">
        <input class="input" placeholder="Search my tracks and the public catalog" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
        {tracks === null && (
          <div class="row">
            <Spinner /> Loading…
          </div>
        )}
        {tracks && !tracks.length && !publicOnly.length && (
          <Empty title="No tracks yet" body="Make one in Track Maker first — it takes a song file and your lyrics — or pull a public one below.">
            <a class="btn primary" href={href('/studio/trackmaker')}>
              Open Track Maker
            </a>
          </Empty>
        )}
        {mine.length > 0 && <h3 class="small muted" style="margin:0">My tracks</h3>}
        <div class="list">
          {mine.map((t) => (
            <a class="item" key={t.trackId} href={href(`/studio/sing/${encodeURIComponent(t.trackId)}`)}>
              <div class="thumb">{t.title.charAt(0).toUpperCase()}</div>
              <div class="meta">
                <div class="t">{t.title}</div>
                <div class="s">
                  {t.artist || 'Unknown artist'} · {formatMs(t.durationMs)} · {t.singerCount} singer{t.singerCount > 1 ? 's' : ''}
                </div>
              </div>
              <span class="btn sm primary">Sing</span>
            </a>
          ))}
        </div>
        {publicOnly.length > 0 && (
          <>
            <h3 class="small muted" style="margin:0">Public catalog — pulled into {isDrive.value ? 'your Drive' : 'this device'} when you pick one</h3>
            <div class="list">
              {publicOnly.map((c) => (
                <div class="item" key={c.trackId}>
                  <div class="thumb">{c.title.charAt(0).toUpperCase()}</div>
                  <div class="meta">
                    <div class="t">{c.title}</div>
                    <div class="s">
                      {c.artist || 'Unknown artist'} · {formatMs(c.durationMs)} · {c.singerCount} singer{c.singerCount > 1 ? 's' : ''}
                    </div>
                    {pulling?.id === c.trackId && <Progress fraction={pulling.fraction} label={pulling.label} />}
                  </div>
                  <button class="btn sm accent" disabled={pulling !== null} onClick={() => void pullAndSing(c)}>
                    <IcDownload size={16} /> Add & sing
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Page>
  );
}

/** The part a joiner sings by default: the first part of the song nobody on the stage sang, else the parts round again by stage slot. */
function partFor(join: JoinMaterial, singerCount: number): number {
  const taken = new Set(join.invite.layers.map((l) => l.slot));
  for (let part = 1; part <= singerCount; part++) if (!taken.has(part)) return part;
  return ((join.slot - 1) % Math.max(1, singerCount)) + 1;
}

/**
 * The lyrics-first stage (/sing/:id) — and, with `joinId`, the same stage sung over another singer's
 * performance (/studio/join/:id, lib/joins.ts): the show so far is the backing track, every earlier
 * singer stands on the stage from their cut-out video, and the take saved has everyone on it. A
 * joiner's camera is as free as any Studio singer's: a plan gates the picture in live meets alone.
 */
export function Sing(props: { id?: string; joinId?: string }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const phaseRef = useRef<Phase>('loading');
  phaseRef.current = phase;
  const [loaded, setLoaded] = useState<LoadedTrack | null>(null);
  const [join, setJoin] = useState<JoinMaterial | null>(null);
  const [loading, setLoading] = useState<{ label: string; fraction: number } | null>(null);
  /** A join's landing: the invitation as it stands (watch the performance first), until Join is tapped. */
  const [preview, setPreview] = useState<JoinInvite | null>(null);
  const [previewUrl, setPreviewUrl] = useState<{ url: string; blob: Blob } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [joinGo, setJoinGo] = useState(false);
  /** The earlier singers' cut-outs on my stage (a join), on the show's clock. */
  const layers = useMemo(() => (join ? new JoinLayers(join.invite.layers, join.cutouts) : null), [join]);
  // The song's position, written every frame: a signal, read by the lyrics and the seek bar alone (the stage never re-renders for it).
  const tMs = useSignal(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [fxOpen, setFxOpen] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [take, setTake] = useState<TakeResult | null>(null);
  /** Speakers or headphones (lib/listening.ts): read here so the stage follows a change at once. */
  const speakers = onSpeakers.value;
  const engineRef = useRef<AudioEngine | null>(null);
  /** What the microphone heard of the track on the last take: the lag found beyond the device's figures (ms), or null. */
  const [heardShift, setHeardShift] = useState<number | null>(null);
  const camera = useMemo(() => new Camera(), []);
  const feed = useMemo(() => new LocalFeed(), []);
  const compositor = useMemo(() => new StageCompositor('show'), []); // the singers fill their strip under the lyrics
  /** The take's video is the show: my cut-out on the stage background with the mix — the singers half as big again as a meet's show (no lyrics to share the picture with), no empty stage under them. */
  const show = useMemo(() => new ShowRecorder(undefined, undefined, undefined, 'solo'), []);
  useEffect(() => takeStore().warm(), []); // the take writer ready before Start (15 Dec)
  useEffect(() => {
    (window as unknown as { __svFeed?: LocalFeed; __svShow?: ShowRecorder; __svCamera?: Camera }).__svFeed = feed; // support / e2e hooks
    (window as unknown as { __svShow?: ShowRecorder }).__svShow = show;
    (window as unknown as { __svCamera?: Camera }).__svCamera = camera;
  }, [feed, show, camera]);
  // The session log (lib/debugLog.ts, 16 Dec): the engine watched while this stage is on, the file written when it is left.
  useEffect(() => {
    debugLog.log('stage', { sing: props.id ?? null, join: props.joinId ?? null });
    return () => {
      debugLog.log('stage', 'left');
      debugLog.unwatchEngine();
      void debugLog.save('stage left');
    };
  }, []);
  const [blend, setBlend] = useState<'loading' | 'model' | 'oval' | 'off'>('off');
  const startedEpoch = useRef(0);
  const raf = useRef(0);

  const app = appSettings.value;
  const audio = audioSettings.value;
  const track: TrackPackageV2 | null = loaded?.track ?? null;
  /** The part a joiner sings, chosen on the stage setup (null: the first part nobody on the stage has, else round the parts). */
  const [joinPart, setJoinPart] = useState<SingerSlot | null>(null);
  const mySlot = (join ? (joinPart ?? partFor(join, track?.singerCount ?? 1)) : Math.min(app.singerSlot, track?.singerCount ?? 1)) as SingerSlot;

  // The TV in the room (lib/tv.ts): this stage's show picture while the Studio is open, the song's words and its clock while it runs.
  const [tvOpen, setTvOpen] = useState(false);
  useEffect(() => {
    tvLink.attach(show);
    void tvLink.autoConnect();
    return () => tvLink.detach(show);
  }, [show]);
  useEffect(() => tvLink.setLook(app.tvLook, profile.value?.name || 'You'), [app.tvLook]);
  useEffect(() => {
    if (!track) return;
    tvLink.setSong({ title: track.title, lines: track.lyrics, singerCount: track.singerCount, mySlot, plan: planParts(track.singerCount, []) });
    return () => tvLink.setSong(null);
  }, [track, mySlot]);
  const tvPlaying = phase === 'playing';
  const tvCountdown = phase === 'countdown' ? countdown : null;
  useEffect(() => effect(() => tvLink.clock(tMs.value, tvPlaying, tvCountdown)), [tvPlaying, tvCountdown]);

  // Load the track — or, for a join, the performance to sing over: its show (the backing track from here on), the
  // singers' cut-outs and the song from the track database (its lyrics; the show carries the song without them).
  useEffect(() => {
    setPhase('loading');
    if (props.joinId && !joinGo) {
      // The landing first: who sang it, how long it is, a way to watch it — then Join.
      void inviteOf(decodeURIComponent(props.joinId)).then((inv) => {
        if (inv) setPreview(inv);
        else {
          toast('This performance is not open for joining (or was closed)', 'error', 9000);
          go('/studio/performances', true);
        }
      });
      return;
    }
    void withProvider(async (p) => {
      if (props.joinId) {
        const m = await loadInvite(decodeURIComponent(props.joinId), setLoading, { show: previewUrl?.blob });
        if (!m.slot) throw new Error('This stage is full — ten singers are on it already');
        const song = m.trackId ? await p.getTrack(m.trackId).catch(() => null) : null;
        const track = song?.track ?? createTrack({ trackId: `join-${m.invite.performanceId}`, title: m.invite.trackTitle, artist: m.invite.trackArtist, durationMs: m.invite.durationMs, lyrics: [], singerCount: 1 });
        setJoin(m);
        setLoaded({ track, audio: m.show, audioMime: m.show.type || m.invite.show.mimeType });
        setPhase('ready');
        if (song?.track.registryId) void recordAccess(song.track.registryId, 'sing');
        return;
      }
      const id = decodeURIComponent(props.id ?? '');
      const t = await p.getTrack(id);
      if (!t) throw new Error('Track not found (was it deleted?)');
      setLoaded(t);
      setPhase('ready');
      // Opened for performance: the song is known to the SingersVoice track database (registered and shared on the
      // first Sing of a track of my own; not for a failed load) and this access is on record — never a search.
      void (t.track.registryId ? Promise.resolve(t.track.registryId) : ensureRegistered(id, { loaded: t }).catch(() => null)).then((rid) => recordAccess(rid, 'sing'));
    }).catch((e) => {
      toast(errorText(e), 'error', 9000);
      go(props.joinId ? '/studio/performances' : '/studio/sing', true);
    });
    const stopWatching = watchOutputs(); // speakers or headphones: the browser's guess, kept fresh while on the stage
    return () => {
      stopWatching();
      cancelAnimationFrame(raf.current);
      camera.close();
      feed.dispose();
      show.dispose();
      void engineRef.current?.close();
      engineRef.current = null;
      void keepAwake(false);
    };
  }, [props.id, props.joinId, joinGo]);
  useEffect(() => () => previewUrl && URL.revokeObjectURL(previewUrl.url), [previewUrl]);
  /** Watch the performance on the landing: the show, fetched once (and handed to the stage when Join follows). */
  const watch = async () => {
    if (!props.joinId || previewUrl) return;
    setPreviewBusy(true);
    try {
      const blob = await inviteShow(decodeURIComponent(props.joinId));
      setPreviewUrl({ url: URL.createObjectURL(blob), blob });
    } catch (e) {
      toast(errorText(e), 'error', 8000);
    } finally {
      setPreviewBusy(false);
    }
  };
  useEffect(() => {
    (window as unknown as { __svJoin?: unknown }).__svJoin = layers ? { layers } : undefined; // support / e2e: the earlier singers' players
    return () => layers?.dispose();
  }, [layers]);

  // My cut-out on the virtual stage follows the camera stream, framing and slot.
  void camera.gen.value; // (a video track replaced in place — an iOS camera restart — re-renders: `camera.stream` is read fresh)
  const camStream = camera.stream;
  const camOn = camera.on.value;
  // The camera's health: a camera the browser muted or ended, or one frozen on a picture (localFeed.ts: its pixels still for a
  // few seconds), is restarted by itself — the camera alone, never the microphone or the song (capture.ts) — at most once in
  // AUTO_RESTART_EVERY_MS; the button on the strip does it any time.
  const [camHealth, setCamHealth] = useState<FeedHealth>('ok');
  /** The feed's word on my camera (framing.ts cameraNote): sit back, come closer, tilt the camera up — or nothing. */
  const [camNote, setCamNote] = useState<CameraNote>(null);
  /** The browser said no to the camera (its own setting): said on the stage, with the way back. */
  const [camBlocked, setCamBlocked] = useState(false);
  const autoRestartAt = useRef(0);
  const restartCam = () => restartCamera(engineRef.current, camera).catch((e) => toast(errorText(e), 'warn'));
  useEffect(() => {
    feed.onHealth = (h) => {
      setCamHealth(h);
      if (h === 'ok' || !camera.on.value || Date.now() - autoRestartAt.current < AUTO_RESTART_EVERY_MS) return;
      autoRestartAt.current = Date.now();
      void restartCam();
    };
    // The camera's doings in the session log (16 Dec 15:48: the owner's iPhone picture stuck for good after the Sound sheet).
    feed.onEvent = (what, detail) => debugLog.log('cam', { what, ...(detail ?? {}) });
    // A tap anywhere while the camera is not well plays its hidden video again from that tap (iOS refuses a play outside one).
    const onTap = () => {
      if (feed.health !== 'ok' || feed.video.paused) feed.kick('tap');
    };
    document.addEventListener('pointerdown', onTap, true);
    return () => {
      feed.onHealth = null;
      feed.onEvent = null;
      document.removeEventListener('pointerdown', onTap, true);
    };
  }, []);
  // A sheet closed over the stage (16 Dec 15:48): the camera's hidden video asked to play again if it was paused meanwhile.
  const anySheet = fxOpen || tvOpen || setupOpen || bgOpen;
  useEffect(() => {
    if (!anySheet) feed.kick('sheet closed');
  }, [anySheet]);
  useEffect(() => {
    feed.onMode = (m) => setBlend(m);
    feed.onNote = (n) => setCamNote(n);
    feed.attach(camOn ? camStream : null, true);
  }, [camStream, camOn]);
  // My picture and AUTOZOOM choices reach the feed live; my meter reaches the seat once the take runs (whether I am heard: the
  // camera note, support). The push-in itself is the show's — with more than one singer on it (a join); never my own stage (16 Dec 19:23).
  useEffect(() => feed.setLook(app.picture, app.framing), [app.picture, app.framing]);
  useEffect(() => show.setAutozoom(app.framing === 'voice'), [app.framing]);
  useEffect(() => {
    const level = engineRef.current?.recorder?.level;
    if (!level || !(phase === 'playing' || phase === 'countdown' || phase === 'paused')) return;
    return effect(() => feed.voice(level.value));
  }, [phase]);
  // The Track / Vocal volume of the recorded mix (the same controls as the live stage; kept on the device).
  useEffect(() => show.setBalance(app.trackDb, app.vocalDb), [app.trackDb, app.vocalDb]);
  const facing = camera.facing.value;
  /** My place in the row: a join takes the next slot after everyone on the stage so far; a solo take stands alone at its part's slot. */
  const stageSlot = join ? join.slot : mySlot;
  useEffect(() => {
    const me = { id: 'me', slot: stageSlot, label: `You · S${mySlot}`, color: SLOT_COLORS[mySlot], source: feed.source, mirror: facing === 'user', isMe: true } as const;
    const others = layers?.performers ?? [];
    compositor.setPerformers([...others, me]);
    show.setPerformers([...others, { ...me, label: 'You' }]);
    // My cut-out beside the show (join.ts): what the next singer's stage will draw me from.
    show.setCutoutSource(camOn && feed.source.kind === 'person' ? { person: feed.canvas, mask: feed.maskCanvas } : null);
  }, [camStream, camOn, mySlot, stageSlot, facing, layers]);
  // The recording draws the same background the stage shows (an upload of the singer's own once the Backgrounds folder is listed).
  const bgItems = backgrounds.value;
  const myBgItems = myBackgrounds.value;
  useEffect(() => {
    void loadBackgrounds();
    if (isMyBackground(app.backgroundId)) void loadMyBackgrounds();
    const item = backgroundById(app.backgroundId);
    show.setBackground(item ?? null, backgroundSrc(item));
  }, [app.backgroundId, bgItems.length, myBgItems]);

  // Apply FX whenever settings change — and the listening (16 Dec): on speakers Hear myself is off, and echo cancellation only when switched on.
  const aec = aecOn.value;
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.applyFx(audio.params);
    e.setMonitor(monitorOn.peek());
    e.setSpeakers(aec);
    e.setMonitorLevel(audio.monitorDb);
    e.player?.setGain(audio.backingGain);
    e.player?.setTempo(join ? 1 : audio.tempo); // a join sings the show as it was sung: no tempo, no key shift
    e.player?.setKeyShift(join ? 0 : audio.keyShift);
  }, [audio, join, speakers, aec]);

  // Camera on/off follows settings while on stage — never for an audio-only account (roles.ts): its takes carry the voice alone.
  const videoAllowed = role.value !== 'audio'; // a solo take with a picture is everyone's; only an audio-only role has none
  // The browser's word on the camera (lib/permissions.ts): a camera it blocked and then allowed again (its own switch) is opened again without a reload.
  const cameraAllowedAgain = camBlocked && mediaPermissions.value.camera === 'granted';
  useEffect(() => {
    if (phase === 'loading' || phase === 'review') return;
    if (app.cameraOn && videoAllowed && !camera.on.value) {
      // (on iOS the microphone comes with it: one prompt, one capture for the whole visit — capture.ts; with the microphone
      // already open, the camera alone joins it: the voice is never touched by the camera button)
      openCameraKeepingMic(engineRef.current, camera)
        .then(() => setCamBlocked(false))
        .catch((e) => {
          if (isPermissionDenied(e)) {
            setCamBlocked(true);
            toast(`The camera is blocked in this browser — singing without video. ${permissionHelp('camera')}`, 'warn', 12000);
          } else toast('Camera unavailable — singing without video', 'warn');
        });
    } else if ((!app.cameraOn || !videoAllowed) && camera.on.value) closeCamera(engineRef.current, camera);
  }, [app.cameraOn, app.cameraFacing, app.cameraDeviceId, phase, videoAllowed, cameraAllowedAgain]);

  // No Google renewal popup while a take runs (state/session.ts renewIfDue): the Start tap has renewed a token that was short.
  useEffect(() => {
    renewHeld.value = phase === 'playing' || phase === 'countdown' || phase === 'paused';
    return () => {
      renewHeld.value = false;
    };
  }, [phase]);
  // The picture's lateness, kept up to date through the take (16 Dec 22:46: it grows as the device tires): only the show's
  // hold of the picture moves with it, never the sound.
  useEffect(() => {
    if (phase !== 'playing' && phase !== 'countdown' && phase !== 'paused') return;
    const t = setInterval(() => {
      if (appSettings.peek().cameraOn) show.setPictureBehind(feed.behindMs);
    }, 1000);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (phase === 'playing' || phase === 'countdown' || phase === 'paused') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [phase]);

  const start = async () => {
    if (!loaded) return;
    setPhase('starting');
    try {
      const engine = engineRef.current ?? getEngine();
      engineRef.current = engine;
      (window as unknown as { __svEngine?: AudioEngine }).__svEngine = engine; // support / e2e hook
      debugLog.watch(engine, () => ({ mix: show.mixLevels(), phase: phaseRef.current, tMs: Math.round(tMs.value), cam: app.cameraOn ? feed.report() : null }));
      debugLog.log('take', { start: true, mode: props.joinId ? 'join' : 'offline', joinId: props.joinId ?? null, join: join ? { slot: join.slot, singers: join.invite.layers.length, owner: join.invite.ownerName } : false, track: loaded.track.title, countIn: app.countIn, preset: audio.activePresetId, monitor: audio.monitor, backingGain: audio.backingGain, monitorDb: audio.monitorDb, output: app.output, echoCancel: app.echoCancel, trackDb: app.trackDb, vocalDb: app.vocalDb, storage: profile.value?.mode ?? null, cameraOn: app.cameraOn });
      await engine.resume(); // inside the tap gesture
      await openMicWithCamera(engine, camera); // on iOS the camera comes with it: one capture per page there
      const player = engine.player!;
      if (!player.buffer) await player.load(loaded.audio, join ? `join-${join.invite.performanceId}` : loaded.track.trackId);
      player.setGain(audio.backingGain);
      player.setTempo(join ? 1 : audio.tempo);
      player.setKeyShift(join ? 0 : audio.keyShift);
      await layers?.ready();
      await keepAwake(true);
      // WebKit (16 Dec, the owner's iPhone): the microphone anchored anew before the take's clock is read — a fresh
      // source node, its ring empty (15:48: always, since the ring's fill cannot be seen from here; a 1.3 s pause of
      // the context, the first cure, filled the ring instead) — so the voice in the ears and in the recording is at the
      // device's real delay, not half a second late.
      await engine.resyncInput(true);

      debugLog.log('latency', engine.latencyReport());
      // The count-in (10 Dec): three clicks in the ears, 1.2 s apart, the singer counting with them — the round trip
      // measured before the music (engine.ts countInClicks) and the recording's hold on the track set from it.
      const lead = app.countIn ? COUNT_IN_LEAD_S : 0.6;
      const t0 = engine.ctx.currentTime + lead + 0.15;
      // Recorder runs from before the song starts; its first-frame clock gives the exact offset. The take is written to
      // disk as it is sung (audio/takeStore.ts, 15 Dec): a page closed mid-song leaves a take the Studio offers back.
      startedEpoch.current = Date.now() + Math.round((t0 - engine.ctx.currentTime) * 1000);
      const recStart = engine.recorder
        ? engine.recorder.start(
            takeStoreSupported()
              ? {
                  store: takeStore(),
                  meta: {
                    schema: 'singersvoice.take.v1',
                    id: newId('take-'),
                    startedAtEpochMs: startedEpoch.current,
                    sampleRate: engine.ctx.sampleRate,
                    originCtxTime: t0,
                    roundTripMs: engine.roundTripMs,
                    chainLatencyMs: engine.chainLatencyMs,
                    track: { trackId: loaded.track.trackId, title: loaded.track.title, artist: loaded.track.artist, durationMs: loaded.track.durationMs },
                    playback: { tempo: join ? 1 : audio.tempo, keyShift: join ? 0 : audio.keyShift, backingGain: audio.backingGain },
                    fx: audio.params,
                    singer: { name: profile.value?.name || 'You', slot: stageSlot },
                    mode: 'offline',
                    latency: engine.latencyReport(),
                  },
                }
              : undefined,
          )
        : Promise.resolve(engine.ctx.currentTime);
      player.play(t0, 0);
      takeOrigin.current = player.originCtxTime();
      trimAtStart.current = engine.inputTrimDb.peek(); // the leveller's trim the take began with (the review's re-make of the voice wants it)
      engine.recorder?.annotate({ originCtxTime: takeOrigin.current });
      void recStart;

      // The picture is late by itself — the camera, the cut-out's model (feed.behindMs, measured; 16 Dec 19:23: the owner's
      // lips the better part of a second behind the voice in the saved show): the show holds my picture back that much
      // less than my voice, and the lag grows to the lateness where it is more, so the lips land on the voice.
      const behindMs = app.cameraOn ? feed.behindMs : 0;
      show.setLag(behindMs ? behindMs + LAG_HEADROOM_MS : 0); // room for the lateness to grow through the take (16 Dec 22:46)
      show.setPictureBehind(behindMs);
      debugLog.log('show', { lagMs: show.lagMs, pictureBehindMs: show.pictureBehindMs, pictureHoldMs: show.pictureHoldMs, mimeType: show.mimeType, cam: feed.report() });
      // The show (my cut-out on the stage, with the mix) records from a second before the kickstart: nothing of the first beat is lost
      // to the recorder starting, and the count-in is not in the file — my voice enters its mix at the kickstart (armVocalAt).
      show.start(engine, t0);
      show.armVocalAt(t0);
      if (app.countIn)
        void engine.countInClicks(t0).then((r) => {
          if (r?.roundTripMs !== null && r?.roundTripMs !== undefined && show.refreshRoundTrip()) toast(`Your earphones' delay: ${r.roundTripMs} ms — the recording allows for it`, 'ok', 3500);
        });
      player.onEnded = () => void finishRef.current(); // the latest finish, whatever render set it
      setPhase(app.countIn ? 'countdown' : 'playing');
      const tick = () => {
        const ctxNow = engine.ctx.currentTime;
        if (ctxNow < t0) {
          setCountdown(Math.max(1, Math.ceil((t0 - ctxNow) / COUNT_ALONG.spacingS))); // 3 · 2 · 1 on the clicks
          layers?.sync(0, 0, false); // the earlier singers wait at their first frame
        } else {
          setCountdown(null);
          setPhase((p) => (p === 'countdown' ? 'playing' : p));
          const heardMs = Math.max(0, player.positionMs() - engine.outputLatencyMs);
          tMs.value = join ? songTimeMs(heardMs, join.invite) : heardMs;
          // The earlier singers' pictures keep step with their voices in the mix, which holds the show back by the lag and my round trip.
          layers?.sync(player.positionMs(), show.lagMs + engine.roundTripMs, player.playing);
        }
        raf.current = requestAnimationFrame(tick);
      };
      raf.current = requestAnimationFrame(tick);
    } catch (e) {
      setPhase('ready');
      toast(isPermissionDenied(e) ? `The microphone is blocked in this browser. ${permissionHelp('microphone')}` : errorText(e), 'error', isPermissionDenied(e) ? 14000 : 8000);
    }
  };

  /** While paused: the track position the vocal recording's end corresponds to (a seek while paused moves the take on resume). */
  const recPos = useRef(0);
  /**
   * The take's timeline origin: the context time of track position 0 at the first start. Pauses
   * (frames dropped) and jumps (silence inserted / re-sung parts replaced) keep the take on that one
   * timeline, so this never moves — unlike the player's own origin, which shifts with every cue.
   */
  const takeOrigin = useRef(0);
  const trimAtStart = useRef<number | null>(null);
  /**
   * Move back or forth in the song. Playing: a cued jump a few frames ahead (seamless), the take
   * following on the track timeline; paused: the paused position moves, the take catches up on resume.
   */
  const seek = (ms: number) => {
    const engine = engineRef.current;
    const player = engine?.player;
    if (!engine || !player?.buffer || !(phase === 'playing' || phase === 'paused')) return;
    const to = Math.max(0, Math.min(player.durationMs, ms));
    if (player.playing) {
      const at = engine.ctx.currentTime + 0.08;
      const delta = to - player.positionAt(at);
      player.cue(at, to);
      if (Math.abs(delta) > 30) engine.recorder?.seek(at, delta / audio.tempo);
    } else player.seek(to);
    tMs.value = to;
  };

  /** Pause the song, the vocal recorder and the show recorder together: the take stays on the track timeline. */
  const pause = () => {
    const engine = engineRef.current;
    const player = engine?.player;
    if (!engine || !player?.playing) return;
    const at = engine.ctx.currentTime;
    recPos.current = player.positionAt(at);
    player.pause();
    engine.recorder?.pause(at);
    show.pause();
    setPhase('paused');
  };

  const resume = () => {
    const engine = engineRef.current;
    const player = engine?.player;
    if (!engine || !player || player.playing) return;
    const t0 = engine.ctx.currentTime + 0.12;
    const from = player.positionMs();
    player.play(t0, from);
    engine.recorder?.resume(t0);
    const delta = from - recPos.current; // a seek made while paused
    if (Math.abs(delta) > 30) engine.recorder?.seek(t0, delta / audio.tempo);
    show.resume();
    player.onEnded = () => void finishRef.current();
    setPhase('playing');
  };

  /**
   * Stop everything and throw the take away — nothing is saved — and leave the stage (16 Dec: the owner's "a chance to
   * cancel at any point and exit that screen"): to the track list (a join: the performances), or Home from the Home
   * button. During the count-in, the song and a pause alike. The camera and the microphone are let go with the stage.
   */
  const cancelTake = async (leaveTo: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!confirm('Stop and throw this take away? Nothing of it is saved.')) return;
    cancelAnimationFrame(raf.current);
    setPhase('finishing');
    setCountdown(null);
    try {
      const player = engine.player;
      if (player) {
        player.onEnded = null;
        player.stop();
      }
      if (engine.recorder?.recording) await engine.recorder.stop().then((t) => forgetStoredTake(t.stored?.id), () => undefined);
      await show.stop().catch(() => undefined);
      layers?.sync(0, 0, false);
      releaseMicAfterSong(engine);
      await keepAwake(false);
    } finally {
      tMs.value = 0;
      setPhase('ready');
      toast('Take cancelled — nothing was saved', 'ok', 4000);
      debugLog.log('take', { cancelled: true, leaveTo });
      void debugLog.save('take cancelled');
      go(leaveTo);
    }
  };

  /** Throw the current take away and start the song again from the top. */
  const restart = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    cancelAnimationFrame(raf.current);
    engine.player?.stop();
    if (engine.recorder?.recording) await engine.recorder.stop().then((t) => forgetStoredTake(t.stored?.id), () => undefined);
    await show.stop();
    tMs.value = 0;
    setPhase('ready');
    await start();
  };

  const finishRef = useRef<() => Promise<void>>(async () => undefined);
  const finish = async () => {
    const engine = engineRef.current;
    if (!engine || !loaded) return;
    cancelAnimationFrame(raf.current);
    setPhase('finishing');
    setCountdown(null);
    try {
      const player = engine.player!;
      const origin = takeOrigin.current || player.originCtxTime();
      const durationMs = Math.round(player.positionMs());
      player.onEnded = null;
      player.stop();
      let vocal: Blob;
      let vocalOffsetMs = 0;
      let sampleRate = engine.ctx.sampleRate;
      let pcm: Float32Array | null = null;
      let dry: Blob | null = null;
      let captured: PerformanceAudio | undefined;
      let storedTakeId: string | null = null;
      let silentUntilMs = 0;
      // What the take was recorded with, for making it again on the review (audio/remix.ts; 16 Dec 22:46).
      const recorded = { trimDb: trimAtStart.current ?? engine.inputTrimDb.peek(), narrowband: engine.inputBand.peek() === 'phone', silentUntilMs: 0, trackDb: appSettings.peek().trackDb, vocalDb: appSettings.peek().vocalDb, lagMs: show.lagMs, trackHoldMs: show.trackHoldMs };
      if (engine.recorder?.recording) {
        const rec = await engine.recorder.stop();
        sampleRate = rec.sampleRate;
        vocalOffsetMs = (rec.startCtxTime - origin) * 1000;
        pcm = rec.pcm;
        dry = rec.dryWav;
        storedTakeId = rec.stored?.id ?? null;
        // The take's capture record (15 Dec): the encodings, the latency figures of the day (read while the microphone is
        // still open), what went wrong on the way — figures the file carries, never a claim.
        const report = engine.latencyReport();
        captured = {
          encoding: { vocal: { bits: 16, sampleRate, channels: 1 }, dry: dry ? { bits: 24, sampleRate, channels: 1 } : null },
          latency: { roundTripMs: report.roundTripMs, roundTripHow: report.roundTripHow, measuredHow: report.measuredHow, baseLatencyMs: report.baseLatencyMs, outputLatencyMs: report.outputLatencyMs, inputLatencyMs: report.inputLatencyMs, chainLatencyMs: report.chainLatencyMs },
          capture: { quantumFrames: report.quantumFrames, chunkFrames: report.chunkFrames, input: report.input, persistent: rec.persistent, overruns: rec.capture.overruns, xruns: rec.capture.xruns, stalls: rec.capture.stalls, discontinuities: rec.discontinuities },
        };
        if (rec.discontinuities.length) {
          const lostMs = Math.round(rec.discontinuities.reduce((ms, d) => ms + (d.kind === 'stall' ? (d.ms ?? 0) : (d.frames / sampleRate) * 1000), 0));
          toast(`The recording had ${rec.discontinuities.length} dropout${rec.discontinuities.length > 1 ? 's' : ''} (about ${lostMs} ms) — the device fell behind. Close other apps before the next take.`, 'error', 9000);
        }
        // The count-in is not the performance: the vocal before the song's first beat (the singer counting with the clicks,
        // the microphone's noises as it opened) is silence in the saved vocal — a join, a re-mix never hear it (10 Dec).
        // The beat reaches the microphone a round trip after the kickstart; the voice is in from VOCAL_ARM_BEFORE_S
        // before it, as in the show's mix (showRecorder.ts armVocalAt).
        const preFrames = Math.round((origin + engine.roundTripMs / 1000 - VOCAL_ARM_BEFORE_S - rec.startCtxTime) * sampleRate);
        if (preFrames > 0) {
          pcm.fill(0, 0, Math.min(pcm.length, preFrames));
          vocal = encodeWav([pcm], sampleRate);
        } else vocal = rec.wav;
        silentUntilMs = Math.max(0, (preFrames / sampleRate) * 1000);
      } else {
        vocal = new Blob([], { type: 'audio/wav' });
      }
      // The show's first frame shows the stage as it was a lag earlier (its sources are held back): frame 0 ↔ that track position.
      const rec = await show.stop();
      const video = rec?.video ?? null;
      const videoOffsetMs = rec ? (rec.startCtxTime - origin) * 1000 - rec.lagMs : null;
      // My cut-out beside the show: its frames are live (not held back like the show's own picture), so its offset carries no lag —
      // only the picture's own lateness (frame 0 shows the moment that much before the recorder's first frame).
      const cutout = rec?.cutout?.video ?? null;
      const cutoutOffsetMs = rec?.cutout ? Math.round((rec.cutout.startCtxTime - origin) * 1000 - rec.pictureBehindMs) : null;
      layers?.sync(0, 0, false);
      releaseMicAfterSong(engine); // iOS: parked for the next song (no second prompt); elsewhere closed
      await keepAwake(false);
      let latencyCompMs = Math.round(engine.roundTripMs);
      // What the microphone heard of the track (speakers), and the singer's own phrasing, laid against the track: a clear
      // lag beyond the figures corrects this take and is remembered for this device and microphone (audio/sync.ts).
      let heard: number | null = null;
      if (pcm && player.buffer && !join && audio.tempo === 1 && audio.keyShift === 0) {
        const found = bleedOffset(pcm, sampleRate, monoOf(player.buffer, 50), player.buffer.sampleRate, vocalOffsetMs - latencyCompMs);
        if (found) {
          heard = found.shiftMs;
          latencyCompMs += found.shiftMs;
          if (lagIsStrong(found.result)) engine.rememberDeviceLatency(Math.max(0, latencyCompMs - engine.chainLatencyMs), 'take');
        }
      }
      setHeardShift(heard);
      recorded.silentUntilMs = Math.round(silentUntilMs);
      setTake({ vocal, video, cutout, dry, ...(captured ? { audio: captured } : {}), storedTakeId, durationMs, vocalOffsetMs: Math.round(vocalOffsetMs), videoOffsetMs: videoOffsetMs === null ? null : Math.round(videoOffsetMs), cutoutOffsetMs, latencyCompMs, sampleRate, startedAtEpochMs: startedEpoch.current, recorded });
      setPhase('review');
      debugLog.log('take', { finished: true, durationMs, vocalOffsetMs: Math.round(vocalOffsetMs), latencyCompMs, heardShiftMs: heard, capture: captured ?? null });
      void debugLog.save('take finished');
    } catch (e) {
      toast(errorText(e), 'error', 8000);
      setPhase('ready');
      debugLog.log('take', { failed: errorText(e) });
      void debugLog.save('take failed');
    }
  };
  finishRef.current = finish;

  if (props.joinId && !joinGo)
    return (
      <Page title="Join a performance">
        {!preview ? (
          <div class="row">
            <Spinner /> Reading the invitation…
          </div>
        ) : (
          <div class="stack" data-join-landing={preview.performanceId}>
            <section class="card stack">
              <h2 style="margin:0">
                {preview.trackTitle}
                {preview.trackArtist ? <span class="muted"> · {preview.trackArtist}</span> : null}
              </h2>
              <div class="muted small">
                Sung by {singersLine(preview.layers)} · {formatMs(preview.durationMs)} · opened for joining by {preview.ownerName} on {new Date(preview.createdAt).toLocaleDateString()}
                {preview.joins ? ` · ${preview.joins} joined already` : ''}
              </div>
              <div class="row wrap" style="gap:8px">
                {preview.layers.map((l) => (
                  <span class="chip" key={l.slot} style={{ borderColor: SLOT_COLORS[Math.min(10, l.slot) as SingerSlot] }}>
                    <span class="dot" style={{ background: SLOT_COLORS[Math.min(10, l.slot) as SingerSlot] }} /> {l.displayName} · singer {l.slot}
                    {l.cutout ? '' : ' · voice only'}
                  </span>
                ))}
              </div>
              {previewUrl ? <video src={previewUrl.url} controls playsInline style="width:100%;border-radius:12px;background:#000;max-height:50dvh" data-join-watch /> : null}
              <div class="row wrap" style="gap:8px">
                {!previewUrl && (
                  <button class="btn" disabled={previewBusy} onClick={() => void watch()} data-join-watch-open>
                    {previewBusy ? <Spinner /> : <IcPlay />} Watch it first
                  </button>
                )}
                <button class="btn primary lg" disabled={nextSlot(preview.layers) === 0} onClick={() => setJoinGo(true)} data-join-go>
                  <IcCamera /> Join — sing your part
                </button>
              </div>
              {nextSlot(preview.layers) === 0 ? (
                <div class="callout warn">This stage is full — ten singers are on it already.</div>
              ) : (
                <div class="small faint">
                  You will be singer {nextSlot(preview.layers)}: the performance so far plays as your backing track, the singers stand on your stage, and your voice and picture go in beside them — the camera is every Studio singer's here. The result is a performance of your own, in your Drive, that others can join in turn.
                </div>
              )}
            </section>
          </div>
        )}
      </Page>
    );

  if (phase === 'loading' || !track)
    return (
      <Page title={props.joinId ? 'Join a performance' : 'Sing'}>
        <div class="stack" data-join-loading={props.joinId ? '1' : undefined}>
          <div class="row">
            <Spinner /> {props.joinId ? (loading?.label ?? 'Reading the invitation…') : 'Loading track…'}
          </div>
          {props.joinId && loading && <Progress fraction={loading.fraction} label={loading.label} />}
        </div>
      </Page>
    );

  if (phase === 'review' && take && loaded)
    return (
      <Review
        take={take}
        loaded={loaded}
        slot={stageSlot}
        join={join?.invite ?? null}
        heardShift={heardShift}
        onAgain={() => {
          setTake(null);
          tMs.value = 0;
          setPhase('ready');
        }}
      />
    );

  const busy = phase === 'starting' || phase === 'finishing';
  const live = phase === 'playing' || phase === 'countdown' || phase === 'paused';
  const engine = engineRef.current;
  const pitch = engine?.pitch.value ?? null;

  return (
    <Page title={join ? `${track.title} · with ${singersLine(join.invite.layers)}` : track.title} nav={false} full>
      <div class="sing" data-layout="strip" data-join={join ? join.invite.performanceId : undefined} data-stage-slot={stageSlot}>
        <StageBackground id={app.backgroundId} />
        <VirtualStage compositor={compositor} />
        <section class="stagebar" data-blend={blend} data-mask={feed.segmenter.maskMode} data-performers={compositor.tiles.length}>
          {join && (
            <span class="chip ok" data-join-with>
              joining {singersLine(join.invite.layers)} · you are singer {stageSlot}
            </span>
          )}
          {phase === 'countdown' && app.countIn && (
            <span class="chip ok" data-count-along>
              Say 3 · 2 · 1 with the clicks — that times your earphones for the recording
            </span>
          )}
          {/* The cautions, folded behind one orange triangle (16 Dec 19:23): a tap reads them, they close by themselves. */}
          <Cautions>
            <PhoneMicNotice
              engine={engine}
              onPicked={() => {
                if (engine?.micOpen.value) void openMicWithCamera(engine, camera).catch((e) => toast(errorText(e), 'error'));
              }}
              onOpenSound={() => setFxOpen(true)}
            />
            <NoisyMicNotice engine={engine} />
            <SilentMicNotice engine={engine} />
            <QuietMicNotice engine={engine} />
            {camOn && camNote && (
              <span class="chip warn" data-cam-note={camNote}>
                {camNote === 'top' ? 'Tilt your camera up a little — the top of your head is out of its picture' : camNote === 'close' ? 'Sit back a little — the stage shows what your camera sees' : 'Come a little closer to the camera'}
              </span>
            )}
            {camOn && blend === 'oval' && app.cutout && <span class="chip warn">soft-focus mode (cut-out model unavailable)</span>}
          </Cautions>
          {camOn && blend === 'loading' && <span class="chip">blending you into the stage…</span>}
          {camOn && camHealth !== 'ok' && (
            <button class="btn sm accent" data-cam-health={camHealth} onClick={() => void restartCam()}>
              {camHealth === 'frozen' ? 'Your camera froze — restart it' : camHealth === 'muted' ? 'Your camera was muted — restart it' : 'Your camera stopped — restart it'}
            </button>
          )}
          {!camOn && <span class="chip">{videoAllowed ? (camBlocked && app.cameraOn ? 'camera blocked by the browser' : 'camera off') : 'audio only · no camera'}</span>}
          {!camOn && camBlocked && app.cameraOn && videoAllowed && (
            <span class="small muted" data-cam-blocked title={permissionHelp('camera')}>
              {permissionHelp('camera')}
            </span>
          )}
        </section>
        {track.video ? (
          <KaraokeVideo track={track} tMs={tMs} playing={phase === 'playing'} rate={audio.tempo} countdown={phase === 'countdown' ? countdown : null} />
        ) : (
          <LyricsPanel lines={track.lyrics} tMs={tMs} mySlot={mySlot} plan={planParts(track.singerCount, [])} countdown={phase === 'countdown' ? countdown : null} showWho={track.singerCount > 1} title={track.title} />
        )}
        {app.showCueDeck && track.singerCount > 1 && phase === 'playing' && <CueDeck lines={track.lyrics} tMs={tMs} mySlot={mySlot} plan={planParts(track.singerCount, [])} />}
        <section class="controls compact">
          <SeekBar tMs={tMs} durationMs={track.durationMs} onSeek={!join && (phase === 'playing' || phase === 'paused') ? seek : undefined} />
          <div class="main">
            {live ? (
              <button class="btn icon" aria-label="Home — stop and throw this take away" title="Home: stop and throw this take away (nothing is saved), then leave the stage" data-cancel-home onClick={() => void cancelTake('/')}>
                <IcHome />
              </button>
            ) : (
              <a class="btn icon" aria-label="Home" title="Home — leave the stage (nothing has been recorded)" href={href('/')} data-home>
                <IcHome />
              </a>
            )}
            <button class={`btn icon ${app.cameraOn && videoAllowed ? 'on' : ''}`} aria-label="Camera" title={videoAllowed ? 'Camera' : 'Your account is audio only — no camera'} onClick={() => updateApp({ cameraOn: !app.cameraOn })} disabled={busy || !videoAllowed}>
              {app.cameraOn && videoAllowed ? <IcCamera /> : <IcCameraOff />}
            </button>
            <button class={`btn icon ${monitorOn.value ? 'on' : ''}`} aria-label="Hear myself" title={speakers ? 'Hear myself is for headphones — on speakers it would feed back (tap the speakers chip if you are on headphones)' : 'Hear myself (headphones)'} disabled={speakers} data-hear-myself={monitorOn.value ? 'on' : 'off'} onClick={() => updateAudio({ monitor: !audio.monitor })}>
              <IcHeadphones />
            </button>
            <button class="btn icon" aria-label="Sound" title="Sound: the voice preset and its tweaks, the microphone, the track and vocal volumes" onClick={() => setFxOpen(true)}>
              <IcSliders />
            </button>
            <button class={`btn icon ${setupOpen ? 'on' : ''}`} aria-label="Camera & zoom" title="Camera & zoom: my picture, Auto zoom on or off, flip the camera — and my part and the count-in before the song" aria-pressed={setupOpen} data-camera-zoom onClick={() => setSetupOpen(true)}>
              <IcZoom />
            </button>
            <button class="btn icon" aria-label="Stage background" title="Stage background" onClick={() => setBgOpen(true)}>
              <IcImage />
            </button>
            <button class={`btn icon ${tvLink.state.value === 'on' ? 'on' : ''}`} aria-label="TV" title="TV: your stage on the TV in the room — type the code the TV shows" data-tv-button onClick={() => setTvOpen(true)}>
              <IcTv />
            </button>
            {live ? (
              <>
                {phase === 'paused' ? (
                  <button class="btn big primary" aria-label="Resume" onClick={resume}>
                    <IcPlay /> Resume
                  </button>
                ) : (
                  <button class="btn big" aria-label="Pause" disabled={phase !== 'playing'} onClick={pause}>
                    <IcPause /> Pause
                  </button>
                )}
                <button class="btn icon" aria-label="Restart from the top" title="Restart from the top" onClick={() => void restart()} disabled={phase === 'countdown'}>
                  <IcSkipBack />
                </button>
                <button class="btn big accent" onClick={() => void finish()}>
                  <IcStop /> Finish
                </button>
                <button class="btn ghost" title="Cancel: stop, throw this take away (nothing is saved) and leave the stage" data-cancel-take onClick={() => void cancelTake(join ? '/studio/performances' : '/studio/sing')}>
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button class="btn big primary" onClick={() => void start()} disabled={busy}>
                  {busy ? <Spinner /> : <IcPlay />} {busy ? (phase === 'finishing' ? 'Wrapping up…' : 'Starting…') : 'Start singing'}
                </button>
                <a class="btn ghost" href={href(join ? '/studio/performances' : '/studio/sing')} title={join ? 'Back to the performances — nothing is recorded' : 'Back to the track list — nothing is recorded'} data-cancel-stage>
                  Cancel
                </a>
              </>
            )}
          </div>
          <div class="row between small">
            <div class="row" style="gap:8px">
              {engine?.micOpen.value && (
                <span class="pitch-pill">
                  <LevelDot engine={engine} />
                  {pitch && pitch.clarity > 0.7 ? `${noteName(pitch.midi)} ${pitch.cents >= 0 ? '+' : ''}${pitch.cents}¢` : 'mic on'}
                </span>
              )}
              <ListeningChip />
            </div>
            <span class="chip" style={{ borderColor: SLOT_COLORS[mySlot] }}>
              <span class="dot" style={{ background: SLOT_COLORS[mySlot] }} /> Singer {mySlot}
            </span>
          </div>
        </section>
      </div>

      <Sheet open={fxOpen} onClose={() => setFxOpen(false)} title="Sound">
        <div class="stack">
          <ListeningChoice />
          <div class="grid-2" data-what-you-hear>
            <Field label={speakers ? 'The track from the speakers' : 'The track in your ears'} hint="What you hear while singing. The recording gets the track at the mix's own level — its balance is set on the review, where you hear it.">
              <EarsTrack compact />
            </Field>
            <Field label="Your voice in your ears" hint={speakers ? 'Hear myself is off on speakers: you hear yourself in the room.' : 'Performer mode: only what you hear of yourself, with Hear myself on.'}>
              <EarsLevel compact />
              {monitorOn.value && <EarsDelayNote engine={engineRef.current} />}
            </Field>
          </div>
          <PresetChips value={audio} onChange={updateAudio} />
          <MicStatus
            engine={engineRef.current}
            onChange={() => {
              const engine = engineRef.current;
              if (!engine?.micOpen.value) return;
              void openMicWithCamera(engine, camera).catch((e) => toast(errorText(e), 'error'));
            }}
          />
          <div class="grid-2">
            <Field label={join ? 'Tempo 1.00× (a join sings the show as it was sung)' : `Tempo ${audio.tempo.toFixed(2)}× (key kept)`}>
              <input type="range" min={0.5} max={1.5} step={0.01} value={join ? 1 : audio.tempo} disabled={join !== null} data-tempo onInput={(e) => updateAudio({ tempo: Number((e.currentTarget as HTMLInputElement).value) })} />
            </Field>
            <Field label={join ? 'Key shift 0 st (as it was sung)' : `Key shift ${audio.keyShift > 0 ? '+' : ''}${audio.keyShift} st`}>
              <input type="range" min={-6} max={6} step={1} value={join ? 0 : audio.keyShift} disabled={join !== null} data-key-shift onInput={(e) => updateAudio({ keyShift: Number((e.currentTarget as HTMLInputElement).value) })} />
            </Field>
            <Switch checked={audio.monitor && !speakers} onChange={(v) => updateAudio({ monitor: v })} label="Hear myself" hint={speakers ? 'Off on speakers (they would feed back) — say Headphones above to have it.' : 'Your own voice in your headphones, through the sound you chose.'} />
          </div>
          {!live && <VoicePreview engine={engineRef.current} compact />}
          <FxPanel value={audio} onChange={updateAudio} />
          <SoundSettingsPanel compact />
        </div>
      </Sheet>

      <Sheet open={tvOpen} onClose={() => setTvOpen(false)} title="TV — your stage on the big screen">
        <TvPanel />
      </Sheet>

      <Sheet open={setupOpen} onClose={() => setSetupOpen(false)} title="Camera & zoom">
        <div class="stack" data-camera-zoom-sheet>
          <PictureChoices compact />
          <Field label="Camera" hint="You are framed the same way as every singer on every stage — head the same size, at the same place — however near or far you sit; the zoom works on top of that.">
            <div class="row">
              <button class="btn sm" disabled={!camOn} onClick={() => void camera.flip().then(() => updateApp({ cameraFacing: camera.facing.value })).catch(() => toast('Only one camera here', 'warn'))}>
                <IcFlip size={18} /> Flip
              </button>
              {!camOn && <span class="small muted">{videoAllowed ? 'The camera is off (the camera button turns it on).' : 'Your account is audio only.'}</span>}
            </div>
          </Field>
          <Field label="I'm singing as" hint={live ? 'The part is chosen before the song starts.' : undefined}>
            <div class="row" style="gap:6px">
              {Array.from({ length: track.singerCount }, (_, i) => (i + 1) as SingerSlot).map((s) => (
                <button key={s} class={`btn sm ${mySlot === s ? 'accent' : ''}`} disabled={live} onClick={() => (join ? setJoinPart(s) : updateApp({ singerSlot: s }))}>
                  <span class="dot" style={{ background: SLOT_COLORS[s] }} /> Singer {s}
                </button>
              ))}
            </div>
          </Field>
          <Switch checked={app.countIn} onChange={(v) => updateApp({ countIn: v })} label="3-2-1 count-in" disabled={live} />
          <Switch checked={app.showCueDeck} onChange={(v) => updateApp({ showCueDeck: v })} label="Cue deck (my next lines)" />
          <Field label="Stage background">
            <button class="btn" onClick={() => (setSetupOpen(false), setBgOpen(true))}>
              <IcImage /> Choose background
            </button>
          </Field>
          {isIOS && <div class="callout">On iOS, keep SingersVoice in the foreground while singing — Safari pauses the microphone in the background.</div>}
        </div>
      </Sheet>

      <Sheet open={bgOpen} onClose={() => setBgOpen(false)} title="Stage background">
        <BackgroundPicker value={app.backgroundId} onChange={pickBackground} />
      </Sheet>
    </Page>
  );
}

// ---------------- Review / keep ----------------

/** A video file's length (s) as the browser reads it, or null when it says nothing sure (a MediaRecorder file before its first play). */
async function videoDurationS(blob: Blob): Promise<number | null> {
  const el = document.createElement('video');
  el.preload = 'metadata';
  el.muted = true;
  const url = URL.createObjectURL(blob);
  try {
    el.src = url;
    const d = await new Promise<number>((resolve) => {
      el.onloadedmetadata = () => resolve(el.duration);
      el.onerror = () => resolve(NaN);
      setTimeout(() => resolve(NaN), 8000);
    });
    return Number.isFinite(d) && d > 0 ? d : null;
  } finally {
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  }
}

export function Review(props: {
  take: TakeResult;
  loaded: LoadedTrack;
  /** The slot sung: the part, or — for a join — the place taken on the stage. */
  slot: number;
  onAgain: () => void;
  /** 'live' takes are filed under Performances/Live (a live stage saves its takes by itself; this review is the Studio's). */
  mode?: 'offline' | 'live';
  meetId?: string | null;
  /** The performance this take was sung over (lib/joins.ts): the take is saved with everyone on it. */
  join?: JoinInvite | null;
  onSaved?: (summary: { performanceId: string; link?: string; videoLink?: string; state: 'temp' | 'kept' }) => void;
  againLabel?: string;
  /** What the microphone heard of the track: the lag found beyond the device's figures (ms), when it was (audio/sync.ts). */
  heardShift?: number | null;
}) {
  // The take as reviewed: the voice may be re-made from the dry original and the video re-mixed here (audio/remix.ts).
  const [take, setTakeLocal] = useState<TakeResult>(props.take);
  const { loaded } = props;
  const heardShift = props.heardShift ?? null;
  const [nudge, setNudge] = useState(0);
  /** The Sound sheet on the review (16 Dec 22:46): the chain's settings, applied to the take's dry original on Apply. */
  const [soundOpen, setSoundOpen] = useState(false);
  const [remaking, setRemaking] = useState<{ label: string; fraction: number } | null>(null);
  const audio = audioSettings.value;
  const [playing, setPlaying] = useState(false);
  /** Where the review is on the take's timeline (ms), written every frame while it plays: the seek bar and the clock read it. */
  const tMs = useSignal(0);
  const clockRaf = useRef(0);
  const [saving, setSaving] = useState<{ label: string; fraction: number } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [savedState, setSavedState] = useState<'temp' | 'kept' | null>(null);
  const [inviting, setInviting] = useState<{ label: string; fraction: number } | null>(null);
  const [joinLink, setJoinLink] = useState<string | null>(null);
  /** Post a clip (components/ClipSheet.tsx): opened by the button, or by itself once the take is kept when Settings → Social says so. */
  const [clipping, setClipping] = useState(false);
  const [savedLink, setSavedLink] = useState<string | null>(null);
  /** The take through the mix bus, as the saved show mixes it (audio/takePlayback.ts): the review sounds like the file. */
  const player = useRef<TakePlayback | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const videoUrl = useMemo(() => (take.video && take.video.size > 0 ? URL.createObjectURL(take.video) : ''), [take.video]);
  useEffect(() => () => videoUrl && URL.revokeObjectURL(videoUrl), [videoUrl]);

  const alignMs = take.vocalOffsetMs - take.latencyCompMs + nudge; // vocal sample 0 sits here on the track timeline

  // Auto-save to Temp as soon as the take exists (nothing is lost if the tab closes).
  useEffect(() => {
    void saveTake('temp');
    return () => {
      stop();
      cancelAnimationFrame(clockRaf.current);
      clearTimeout(videoStart.current);
      player.current?.close();
      player.current = null;
    };
  }, []);
  // The Track / Vocal volume moved while the review plays: heard on the spot.
  const balance = appSettings.value;
  useEffect(() => player.current?.setBalance(balance.trackDb, balance.vocalDb), [balance.trackDb, balance.vocalDb]);
  // The Vocal alignment moved while the review plays (15 Dec): the vocal starts again at its new place, on the spot.
  useEffect(() => player.current?.setVocalAt(alignMs), [alignMs]);

  /** The show video put on the take's timeline at `ms`: its frame 0 sits at `videoOffsetMs` (before the track, when negative). */
  const videoStart = useRef<ReturnType<typeof setTimeout>>();
  const syncVideo = (ms: number, play: boolean) => {
    const v = videoRef.current;
    clearTimeout(videoStart.current);
    if (!v || take.videoOffsetMs === null) return;
    const vt = (ms - take.videoOffsetMs) / 1000; // the video's own time for the take's `ms`
    if (vt >= 0) {
      v.currentTime = vt;
      if (play) void v.play().catch(() => undefined);
      else v.pause();
    } else {
      v.pause();
      v.currentTime = 0;
      if (play) videoStart.current = setTimeout(() => void videoRef.current?.play().catch(() => undefined), -vt * 1000);
    }
  };

  const stop = () => {
    player.current?.stop();
    cancelAnimationFrame(clockRaf.current);
    clearTimeout(videoStart.current);
    setPlaying(false);
    videoRef.current?.pause();
  };

  /** The clock while the review plays: the seek bar follows the audio. */
  const runClock = () => {
    cancelAnimationFrame(clockRaf.current);
    const tick = () => {
      const p = player.current;
      if (!p) return;
      tMs.value = p.positionMs();
      if (p.playing) clockRaf.current = requestAnimationFrame(tick);
    };
    clockRaf.current = requestAnimationFrame(tick);
  };

  const play = async (fromMs = tMs.peek() >= take.durationMs ? 0 : tMs.peek()) => {
    stop();
    const p = player.current ?? new TakePlayback();
    player.current = p;
    const a = appSettings.peek();
    await p.play({ backing: loaded.audio, trackId: props.join ? undefined : loaded.track.trackId, vocal: take.vocal, vocalAtMs: alignMs, trackDb: a.trackDb, vocalDb: a.vocalDb, onEnded: () => (setPlaying(false), videoRef.current?.pause(), (tMs.value = p.durationMs || take.durationMs)) }, fromMs);
    syncVideo(fromMs, true);
    setPlaying(true);
    runClock();
  };

  /** Move to `ms` on the take's timeline: playing, it plays on from there; stopped, the next Play starts there. */
  const seekTo = (ms: number) => {
    const to = Math.max(0, Math.min(take.durationMs, ms));
    tMs.value = to;
    if (playing) void play(to);
    else {
      void player.current?.seek(to);
      syncVideo(to, false);
    }
  };
  const skip = (deltaMs: number) => seekTo(tMs.peek() + deltaMs);
  // The keys (16 Dec 13:33): ← / → five seconds, with Shift thirty, Space plays and pauses — anywhere on the review but in a
  // field or on a button (those have their own keys: the seek bar's range steps by itself, a button fires on Space).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, button, a, [contenteditable]') || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        skip((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 30_000 : 5_000));
      } else if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        if (playing) stop();
        else void play();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [playing]);

  async function saveTake(state: 'temp' | 'kept'): Promise<void> {
    if (!take.vocal.size && !take.video) return;
    setSaving({ label: state === 'temp' ? 'Securing take in Temp' : 'Saving performance', fraction: 0.02 });
    try {
      // Changed since the Temp copy went up (the voice re-made, the balance or the alignment moved): saved afresh, the
      // video's own soundtrack made again first (16 Dec 22:46); otherwise the Temp copy is simply kept.
      const changed = Boolean(take.remade) || videoStale();
      if (savedId && state === 'kept' && !changed) {
        await withProvider((p) => p.keepPerformance(savedId));
      } else {
        let toSave = take;
        if (state === 'kept' && videoStale()) {
          const video = await remixVideo();
          if (video) {
            toSave = { ...take, video, recorded: take.recorded ? { ...take.recorded, trackDb: appSettings.peek().trackDb, vocalDb: appSettings.peek().vocalDb } : take.recorded, remade: false };
            setTakeLocal(toSave);
          }
        }
        const j = props.join;
        const me = { slot: props.slot, displayName: profile.value?.name || 'You', ...(accountUserId.value ? { userId: accountUserId.value } : {}) };
        const manifest = await buildManifest(toSave, loaded.track, {
          state,
          mode: props.mode ?? 'offline',
          slot: props.slot,
          meetId: props.meetId ?? null,
          performanceId: savedId ?? undefined,
          nudgeMs: nudge,
          // A join: the take has everyone on it — the singers it inherited and me — and remembers what it sang over.
          ...(j ? { kind: 'show' as const, singers: [...j.layers.map((l) => ({ slot: l.slot, displayName: l.displayName, ...(l.userId ? { userId: l.userId } : {}) })), me], join: joinOfTake(j, toSave) } : {}),
        });
        // The Temp copy carries the old voice and video: it goes before the new files take its place (the same id).
        if (savedId && changed) await withProvider((p) => p.deletePerformance(savedId)).catch((e) => console.warn('temp copy not removed', e));
        const remixed = state === 'kept' && toSave !== take;
        const s = await persistTake(manifest, toSave, (pr) => setSaving({ label: pr.label, fraction: remixed ? 0.9 + pr.fraction * 0.1 : pr.fraction }));
        setSavedId(s.performanceId);
        setSavedLink(s.videoLink ?? s.link ?? null);
        forgetStoredTake(take.storedTakeId); // saved: the copy written while it was sung is no longer needed
        // A nudge the singer kept is a correction of the device's figures (15 Dec): the next take on this device starts from it.
        if (Math.abs(nudge) >= 20 && !props.join && props.mode !== 'live') {
          const engine = getEngine();
          engine.rememberDeviceLatency(Math.max(0, take.latencyCompMs - nudge - engine.chainLatencyMs), 'review');
          toast(`Vocal alignment ${nudge > 0 ? '+' : ''}${nudge} ms kept for the next take on this device`, 'ok', 5000);
        }
        props.onSaved?.({ performanceId: s.performanceId, link: s.link, videoLink: s.videoLink, state });
      }
      setSavedState(state);
      if (state === 'kept') {
        toast(`Saved in ${isDrive.value ? `Drive › SingersVoice › Performances › ${props.mode === 'live' ? 'Live' : 'Offline'}` : 'Performances'}`, 'ok', 5000);
        if (appSettings.peek().socialOffer && take.video && take.video.size > 0) {
          stop();
          setClipping(true);
        }
      }
    } catch (e) {
      toast(`Could not save the take: ${errorText(e)}`, 'error', 10000, { label: 'Retry', onClick: () => void saveTake(state) });
    } finally {
      setSaving(null);
    }
  }

  /**
   * The voice made again from the dry original with the Sound settings as they stand (audio/remix.ts renderVocal): Play
   * mix plays it from then on; Save keeps it as the take's vocal and re-mixes the video with it.
   */
  const remakeVoice = async () => {
    if (!take.dry || !take.dry.size || remaking) return;
    stop();
    setRemaking({ label: 'Re-making the voice', fraction: 0.02 });
    try {
      const r = take.recorded;
      const vocal = await renderVocal(take.dry, {
        params: audioSettings.peek().params,
        trimDb: r?.trimDb ?? 0,
        narrowband: r?.narrowband ?? false,
        silentUntilS: (r?.silentUntilMs ?? 0) / 1000,
        onProgress: (fraction, label) => setRemaking({ label, fraction }),
      });
      setTakeLocal((t) => ({ ...t, vocal, remade: true }));
      if (savedState === 'kept') setSavedState('temp'); // what is saved is the old voice: Save again keeps the new one
      toast('The voice is re-made with these settings — Play mix plays it; Save keeps it and re-mixes the video', 'ok', 7000);
    } catch (e) {
      toast(`Could not re-make the voice: ${errorText(e)}`, 'error', 9000);
    } finally {
      setRemaking(null);
    }
  };

  /** Whether the show video's own soundtrack is stale: the voice re-made, the balance or the alignment moved since it was recorded. */
  const videoStale = (): boolean => {
    if (!take.video || !take.video.size) return false;
    const r = take.recorded;
    const a = appSettings.peek();
    return Boolean(take.remade) || nudge !== 0 || (r ? a.trackDb !== r.trackDb || a.vocalDb !== r.vocalDb : false);
  };

  /**
   * The show video with its soundtrack made again (audio/remix.ts): the track and the voice through the mix bus at the
   * Track / Vocal balance and the alignment as they stand, on the video's own timeline, then the picture recorded again
   * with it — in real time. Only when something changed, and only for a plain take (a tempo or a key shift is left as sung).
   */
  const remixVideo = async (): Promise<Blob | null> => {
    if (!videoStale() || !take.video || take.videoOffsetMs === null) return null;
    const a = audioSettings.peek();
    if (a.tempo !== 1 || a.keyShift !== 0) {
      toast('The video keeps its own sound: a take sung at another tempo or key is not re-mixed (the voice and the balance are saved with the take)', 'warn', 8000);
      return null;
    }
    const progress = (fraction: number, label: string) => setSaving({ label, fraction: Math.min(0.5, fraction * 0.5) });
    progress(0.02, 'Reading the take');
    const [backing, vocal] = await Promise.all([loaded.audio ? decodeAt(loaded.audio) : Promise.resolve(null), take.vocal.size ? decodeAt(take.vocal) : Promise.resolve(null)]);
    const durationS = Math.max(1, (await videoDurationS(take.video)) ?? (take.durationMs - take.videoOffsetMs) / 1000 + 1);
    const r = take.recorded;
    const { trackAtS, vocalAtS } = showTimeline({ videoOffsetMs: take.videoOffsetMs, roundTripMs: r ? r.trackHoldMs - r.lagMs : take.latencyCompMs, alignMs });
    const app = appSettings.peek();
    const mix = await renderShowMix({ backing, trackId: props.join ? undefined : loaded.track.trackId, vocal, durationS, trackAtS, vocalAtS, trackDb: app.trackDb, vocalDb: app.vocalDb, onProgress: progress });
    let picture: RerecordReport | null = null;
    const video = await rerecordShow(take.video, { mix, onProgress: (fraction, label) => setSaving({ label, fraction: 0.5 + fraction * 0.4 }), report: (r) => (picture = r) });
    debugLog.log('remix', { durationS, trackAtS, vocalAtS, trackDb: app.trackDb, vocalDb: app.vocalDb, nudge, remade: Boolean(take.remade), bytes: video.size, mimeType: video.type, picture });
    return video;
  };

  /** The file to keep on this device: the show video (the mix as its sound), else the vocal alone (WAV). */
  const downloadTake = () => {
    const base = `${loaded.track.title} ${new Date(take.startedAtEpochMs || Date.now()).toISOString().slice(0, 16).replace(/[:T]/g, '-')}`;
    if (take.video && take.video.size > 0) downloadBlob(take.video, `${base} show.${take.video.type.includes('mp4') ? 'mp4' : 'webm'}`);
    else if (take.vocal.size) downloadBlob(take.vocal, `${base} vocal.wav`);
  };

  /** Open this take for others to sing over (kept, shared, on record) and hand out the link. */
  const invite = async () => {
    if (!savedId) return;
    setInviting({ label: 'Opening for joining', fraction: 0.05 });
    try {
      const { url } = await invitePerformance(savedId, setInviting);
      setSavedState('kept');
      setJoinLink(url);
      const r = await shareOrCopy(`Join me on "${loaded.track.title}"`, 'Sing this with me on SingersVoice', url);
      toast(r === 'copied' ? 'Join link copied — send it to whoever sings next' : r === 'shared' ? 'Join link shared' : 'Open for joining — the link is below', r === 'failed' ? 'warn' : 'ok', 7000);
    } catch (e) {
      toast(errorText(e), 'error', 9000);
    } finally {
      setInviting(null);
    }
  };

  /** Throw this take away: its Temp copy goes (only that one — a saved performance is never touched here), and back to the stage. */
  const discard = async () => {
    if (savedState === 'kept') return; // (the button is gone once saved; Performances deletes a saved one, with its own confirmation)
    if (!confirm('Discard this take? It is removed for good; your saved performances are not affected.')) return;
    stop();
    try {
      if (savedId) await withProvider((p) => p.deletePerformance(savedId));
    } catch (e) {
      toast(errorText(e), 'warn');
    }
    toast('Take discarded', 'ok', 3000);
    props.onAgain();
  };

  return (
    <Page title="Your take">
      <div class="stack" data-review data-saved-id={savedId ?? undefined} data-saved-state={savedState ?? undefined}>
        <div class="review-hero">
          <h2>
            {loaded.track.title}
            {props.join ? <span class="muted"> · with {singersLine(props.join.layers)}</span> : null}
          </h2>
          <div class="muted small">
            {formatMs(take.durationMs)} · vocal {take.vocal.size ? `${(take.vocal.size / 1048576).toFixed(1)} MB WAV` : 'not captured'}
            {take.video && take.video.size ? ` · show video ${(take.video.size / 1048576).toFixed(1)} MB` : ''}
            {take.cutout && take.cutout.size ? ` · your cut-out ${(take.cutout.size / 1048576).toFixed(1)} MB` : ''}
          </div>
          {savedState === 'temp' && <span class="chip warn">In Temp — auto-deletes in 7 days unless saved</span>}
          {savedState === 'kept' && <span class="chip ok">Saved</span>}
          {saving && <Progress fraction={saving.fraction} label={saving.label} />}
        </div>
        <div class="perf-player">
          {videoUrl && <video ref={videoRef} src={videoUrl} muted playsInline />}
          {videoUrl && <div class="small faint">The video is the show itself — your cut-out on the stage, with the mix as its sound. Play mix plays the take through the same mix (the track, your voice at the Track / Vocal volume), so what you hear here is what is saved.</div>}
          <div data-review-timeline>
            <SeekBar tMs={tMs} durationMs={take.durationMs} onSeek={seekTo} />
          </div>
          <div class="row">
            <button class="btn icon" aria-label="Back 10 seconds" title="Back 10 seconds" data-review-back onClick={() => skip(-10_000)}>
              <IcSkipBack />
            </button>
            <button class="btn primary" data-review-play onClick={() => (playing ? stop() : void play())}>
              {playing ? <IcPause /> : <IcPlay />} {playing ? 'Pause' : 'Play mix'}
            </button>
            <button class="btn icon" aria-label="Forward 10 seconds" title="Forward 10 seconds" data-review-forward onClick={() => skip(10_000)}>
              <IcSkipBack style="transform:scaleX(-1)" />
            </button>
            <MixBalance compact what="in the recording" />
            <div style="flex:1 1 14em;min-width:12em">
              <div class="label" style="white-space:nowrap">Vocal alignment {nudge >= 0 ? '+' : ''}{nudge} ms</div>
              <input type="range" min={-600} max={600} step={10} value={nudge} onInput={(e) => setNudge(Number((e.currentTarget as HTMLInputElement).value))} data-review-align />
            </div>
          </div>
          <div class="small faint">
            {heardShift !== null ? `Aligned by what the microphone heard of the track (${heardShift >= 0 ? '+' : ''}${heardShift} ms beyond the device's figures; remembered for this device). ` : 'Auto-aligned by the audio clock. '}
            (offset {take.vocalOffsetMs} ms, latency comp {take.latencyCompMs} ms). Nudge if your voice still lands early or late — heard at once while it plays; a nudge you keep is remembered for the next take.
          </div>
        </div>
        <div class="grid-2">
          <button class="btn accent lg" disabled={saving !== null || remaking !== null || savedState === 'kept'} onClick={() => void saveTake('kept')} data-save-take title={videoStale() ? 'The video is re-mixed with the voice, balance and alignment as they stand (as long as the song)' : undefined}>
            {savedState === 'kept' ? 'Saved' : videoStale() ? 'Save (re-mix the video)' : 'Save'}
          </button>
          {savedState !== 'kept' && (
            <button class="btn danger lg" disabled={saving !== null} onClick={() => void discard()} data-discard-take>
              Discard
            </button>
          )}
        </div>
        <div class="row wrap" style="gap:8px">
          {take.video && take.video.size > 0 && (
            <button class="btn" disabled={saving !== null} onClick={() => (stop(), setClipping(true))} data-post-clip>
              <IcShare /> Post a clip
            </button>
          )}
          {/* The file to keep on this device (16 Dec 22:46): the show video, or the vocal alone when there is no picture. */}
          {(take.video?.size || take.vocal.size) > 0 && (
            <button class="btn" onClick={downloadTake} data-download-take title={take.video?.size ? 'The show video, as saved' : 'The vocal as recorded (WAV)'}>
              <IcDownload /> Download {take.video?.size ? 'video' : 'vocal'}
            </button>
          )}
          {/* The Sound settings applied to the take after the fact (16 Dec 22:46): the voice made again from the dry original. */}
          {take.dry && take.dry.size > 0 && (
            <button class="btn" disabled={saving !== null || remaking !== null} onClick={() => (stop(), setSoundOpen(true))} data-review-sound title="Change the sound of your voice on this take and apply it">
              <IcSliders /> Sound
            </button>
          )}
          {take.remade && <span class="chip ok" data-voice-remade>voice re-made — Save keeps it</span>}
        </div>
        {remaking && <Progress fraction={remaking.fraction} label={remaking.label} />}
        <Sheet open={soundOpen} onClose={() => setSoundOpen(false)} title="Sound — this take">
          <div class="stack">
            <div class="small muted">
              Your voice can be made again from the dry recording with these settings — the same chain as on the stage, the whole take at once. Apply, then Play mix to hear it. Save keeps the re-made voice and re-mixes the video with it (that takes as long as the song; keep this page in view).
            </div>
            <PresetChips value={audio} onChange={updateAudio} />
            <FxPanel value={audio} onChange={updateAudio} />
            {remaking && <Progress fraction={remaking.fraction} label={remaking.label} />}
            <button class="btn accent" disabled={remaking !== null} onClick={() => void remakeVoice()} data-remake-voice>
              {remaking ? 'Re-making the voice…' : 'Apply to this take'}
            </button>
          </div>
        </Sheet>
        <Sheet open={clipping} onClose={() => setClipping(false)} title={`Post a clip — ${loaded.track.title}`}>
          {clipping && take.video && <ClipSheet source={{ video: take.video, durationMs: take.durationMs, title: loaded.track.title, performanceId: savedId, singers: props.join ? [...props.join.layers.map((l) => l.displayName), profile.value?.name || 'You'] : [profile.value?.name || 'You'], link: savedLink }} onClose={() => setClipping(false)} />}
        </Sheet>
        {take.video && take.video.size > 0 && isDrive.value && (props.mode ?? 'offline') === 'offline' && (
          <section class="card stack pad-sm" data-invite>
            <h3 style="margin:0">Sing it with others</h3>
            <div class="small muted">Open this take for others to join: whoever has the link sings their part over it — their voice and picture go on the stage beside {props.join ? 'everyone' : 'you'}, and the result is a performance of its own. The take is kept and shared for that; the camera is every singer's here.</div>
            {!joinLink ? (
              <button class="btn primary" disabled={saving !== null || inviting !== null || !savedId} onClick={() => void invite()} data-invite-open>
                {inviting ? <Spinner /> : <IcShare />} {inviting ? inviting.label : 'Invite others to join'}
              </button>
            ) : (
              <div class="row wrap" style="gap:8px">
                <input class="input mono" readOnly value={joinLink} style="flex:1;min-width:16em" data-join-link onFocus={(e) => (e.currentTarget as HTMLInputElement).select()} />
                <button class="btn" onClick={() => void shareOrCopy(`Join me on "${loaded.track.title}"`, 'Sing this with me on SingersVoice', joinLink).then((r) => toast(r === 'copied' ? 'Join link copied' : r === 'shared' ? 'Shared' : joinLink, r === 'failed' ? 'warn' : 'ok'))} data-join-copy>
                  <IcShare /> Copy link
                </button>
              </div>
            )}
            {inviting && <Progress fraction={inviting.fraction} label={inviting.label} />}
          </section>
        )}
        <div class="row">
          <button class="btn" onClick={() => (stop(), props.onAgain())}>
            {props.againLabel ?? (props.join ? 'Sing it again' : 'Sing again')}
          </button>
          <a class="btn ghost" href={href('/studio/performances')}>
            All performances
          </a>
        </div>
      </div>
    </Page>
  );
}
