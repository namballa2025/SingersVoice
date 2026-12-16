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
 */
import { computed, signal } from '@preact/signals';
import { appSettings, audioSettings, updateApp } from '../state/settings.ts';
import { headphonesLikely } from './platform.ts';

/** The browser's guess: true headphones, false speakers, null when it cannot tell (no device names yet). */
export const outputGuess = signal<boolean | null>(null);

export async function refreshOutputGuess(): Promise<boolean | null> {
  const g = await headphonesLikely();
  outputGuess.value = g;
  return g;
}

/** On speakers: the singer said so, or said nothing and the browser sees no headphones. */
export const onSpeakers = computed(() => {
  const o = appSettings.value.output;
  return o === 'speakers' || (o === 'auto' && outputGuess.value === false);
});

/** Hear myself as it stands: the singer's switch, and never on speakers. */
export const monitorOn = computed(() => audioSettings.value.monitor && !onSpeakers.value);

/** The singer's word. */
export function setOutput(output: 'speakers' | 'headphones'): void {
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
