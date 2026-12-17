/** The show's timeline for a re-mix (audio/remix.ts), on its own: a pure figure, tested without the audio graph. */
/**
 * The show's timeline against the take's. The show's frame 0 was taken at context time S, the track kicked off at
 * `origin`, and the picture was held back the lag: `videoOffsetMs = (S − origin) − lag`. In the live mix the track was
 * held `lag + roundTrip` (showRecorder.ts: the round trip of the count-in), so its position 0 came out at context time
 * `origin + lag + roundTrip` — on the video's timeline `−videoOffsetMs + roundTrip`. The voice is wanted where the
 * review hears it: `alignMs` on the track (`vocalOffsetMs − latencyCompMs + nudge`, Sing.tsx) — the live mix had it at
 * `vocalOffsetMs − roundTrip`, the same but for what the microphone's own hearing of the track corrected and the nudge.
 */
export function showTimeline(o: { videoOffsetMs: number; roundTripMs: number; alignMs: number }): { trackAtS: number; vocalAtS: number } {
  const trackAtS = (-o.videoOffsetMs + o.roundTripMs) / 1000;
  return { trackAtS, vocalAtS: trackAtS + o.alignMs / 1000 };
}
