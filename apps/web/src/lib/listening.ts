/**
 * What the singer listens on — speakers or headphones (16 Dec) — and what follows from it. One answer for the whole app:
 *
 *   · SPEAKERS: the music comes out of the room and into the microphone. Echo cancellation (the browser's) takes the
 *     device's own output — the track, the count-in — back out of the microphone, so the recording holds the singer and
 *     not the song twice; Hear myself is OFF (the voice through the speakers into the microphone again is a loop that
 *     builds up — the owner's recording of 16 Dec was on speakers with it on: a flutter under everything and the
 *     mic's gate shut on quiet lines behind the music).
 *   · HEADPHONES: echo cancellation off (it chews at a singing voice over a backing track — the cleanest voice is
 *     without it), Hear myself the singer's to switch.
 *
 * The singer's own word (`appSettings.output`: 'speakers' / 'headphones') is kept; on 'auto' the browser's guess
 * decides — the default output device's name (platform.ts `headphonesLikely`: "Headphones (…)", earbuds, a headset;
 * a device it cannot name, such as a USB microphone's own headphone jack listed as "Speakers (HyperX QuadCast)", reads
 * as speakers, which is the safe side: nothing feeds back, and one tap on the stage's chip says "headphones"). The guess
 * is refreshed when the stage opens and whenever a device comes or goes.
 *
 * And the microphone's own word, which beats every name (16 Dec, the owner's recording of that night: on speakers with the
 * page sure of headphones — a roar): the SPEAKERS ARE HEARD when the count-in's clicks, played into the ears alone, come
 * back through the microphone within a reaction time no one has (sync.ts `clicksBack`), or when the track as it goes to the
 * speakers is found in the microphone at one steady lag (engine.ts `loopWatch`, worklets/loop-watch.js). Either latches
 * `speakersHeard` for the session: the speakers mode, Hear myself off, echo cancellation on, the chip and a toast saying
 * so. A singer who then says "headphones" is believed — the latch is dropped — and the loop watch asks for stronger
 * evidence before it says otherwise again; the clicks heard again say it whatever was tapped.
 */
import { computed, signal } from '@preact/signals';
import { appSettings, audioSettings, updateApp } from '../state/settings.ts';
import { headphonesLikely } from './platform.ts';
import { toast } from './toast.ts';

/** The browser's guess: true headphones, false speakers, null when it cannot tell (no device names yet). */
export const outputGuess = signal<boolean | null>(null);

export async function refreshOutputGuess(): Promise<boolean | null> {
  const g = await headphonesLikely();
  outputGuess.value = g;
  return g;
}

/** The microphone heard the speakers (the lag in ms, what said so, when); null until it has. */
export const speakersHeard = signal<{ lagMs: number; how: 'clicks' | 'loop' | 'roar'; at: number } | null>(null);
/** The singer said "headphones" after the speakers had been heard: the loop watch wants stronger evidence from then on. */
let dismissedAt = 0;
/**
 * What the loop watch has to show now (engine.ts): reports in a row at one lag with the top of the band confirming
 * them (`hits`), or without that confirmation (`unconfirmed`; 0: never), at a correlation of `corr` and more — more of
 * everything once the singer has dismissed a verdict, and no unconfirmed verdict at all then.
 */
export function loopEvidenceNeeded(): { hits: number; unconfirmed: number; corr: number } {
  return dismissedAt ? { hits: 6, unconfirmed: 0, corr: 0.25 } : { hits: 3, unconfirmed: 8, corr: 0.2 };
}

/**
 * The speakers were heard (`how`: the count-in's clicks, or the loop watch at `corr`). Latches the speakers mode and says
 * so once; returns whether it took (the loop watch's word is not taken when the singer has dismissed one and the evidence
 * is not the stronger kind; the clicks are always taken).
 */
export function reportSpeakersHeard(lagMs: number, corr: number, how: 'clicks' | 'loop' | 'roar'): boolean {
  if (how === 'loop' && dismissedAt && corr < loopEvidenceNeeded().corr) return false;
  const first = speakersHeard.peek() === null;
  speakersHeard.value = { lagMs, how, at: Date.now() };
  // The clicks back and a roar are hard evidence: the choice itself becomes speakers (16 Dec, Trial 12 — a chosen
  // "headphones" on a machine with speakers started every take in a loop), so the next visit starts safe; one tap undoes it.
  if ((how === 'clicks' || how === 'roar') && appSettings.peek().output !== 'speakers') updateApp({ output: 'speakers' });
  if (first || dismissedAt) {
    dismissedAt = 0;
    const why = how === 'clicks' ? `the count-in came back, ${lagMs} ms` : how === 'loop' ? `the music is in it, ${lagMs} ms` : `your voice came back out of them, ${lagMs} ms — a feedback loop, stopped`;
    toast(`Your speakers reach the microphone (${why}) — Hear myself is off${appSettings.peek().echoCancel ? ' and echo cancellation on' : ''}. On headphones after all? Tap the speakers chip.`, how === 'roar' ? 'warn' : 'info', 9000);
  }
  return true;
}

/** On speakers: the microphone heard them, the singer said so, or said nothing and the browser sees no headphones. */
export const onSpeakers = computed(() => {
  const o = appSettings.value.output;
  return speakersHeard.value !== null || o === 'speakers' || (o === 'auto' && outputGuess.value === false);
});

/** Hear myself as it stands: the singer's switch, and never on speakers. */
export const monitorOn = computed(() => audioSettings.value.monitor && !onSpeakers.value);

/**
 * The browser's echo cancellation on the microphone (16 Dec late): only on speakers, and only when the singer has
 * switched it on (`appSettings.echoCancel`, off by default). It keeps the room's music out of the recording — and takes
 * the singer for an echo while the music plays, thinning or muting them: the owner's "noise cancellation muting
 * vocals" in every session log of the night (the voice at −30…−55 dBFS in the mix with it on, −9 without). Off, the
 * music stays faintly in the recording and the voice is whole; Hear myself stays off on speakers either way (the loop).
 */
export const aecOn = computed(() => onSpeakers.value && appSettings.value.echoCancel);

/** The singer's switch for echo cancellation on speakers. */
export function setEchoCancel(on: boolean): void {
  updateApp({ echoCancel: on });
}

/** The singer's word — "headphones" after the speakers were heard drops that verdict (and the loop watch asks for more before it says so again). */
export function setOutput(output: 'speakers' | 'headphones'): void {
  if (output === 'headphones' && speakersHeard.peek() !== null) {
    speakersHeard.value = null;
    dismissedAt = Date.now();
  }
  updateApp({ output });
}

/** Follow the devices while a stage is open: the guess is refreshed as they come and go. Returns the stop. */
export function watchOutputs(): () => void {
  void refreshOutputGuess();
  const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  const on = () => void refreshOutputGuess();
  md?.addEventListener?.('devicechange', on);
  return () => md?.removeEventListener?.('devicechange', on);
}
