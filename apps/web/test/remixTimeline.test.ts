/**
 * The show's timeline for a re-mix (audio/remix.ts showTimeline; 16 Dec 22:46): where the track's and the voice's
 * sample 0 fall on the video's own timeline, from the figures a take carries — so a soundtrack made again lands where
 * the live one did, to the frame (the studio e2e cross-correlates the two files).
 */
import { describe, expect, it } from 'vitest';
import { showTimeline } from '../src/audio/remixTimeline.ts';

describe('the re-mix lands where the live mix did', () => {
  // The show's frame 0 one second before the kickstart (RECORD_LEAD_S), the picture held the 250 ms lag: videoOffsetMs −1250.
  // The vocal recorder started 3.75 s before the kickstart; the device's round trip 24 ms, nothing corrected, no nudge.
  const videoOffsetMs = -1250;
  const vocalOffsetMs = -3750;
  const roundTripMs = 24;
  it('the track: a round trip after the lag and the lead; the voice where the review hears it', () => {
    const t = showTimeline({ videoOffsetMs, roundTripMs, alignMs: vocalOffsetMs - roundTripMs });
    expect(t.trackAtS).toBeCloseTo(1.274, 6); // the music enters the video 1.274 s in: the lead, the lag, the round trip
    // The live mix had the voice at (vocalOffsetMs − videoOffsetMs): 2.5 s before the video's first frame.
    expect(t.vocalAtS).toBeCloseTo((vocalOffsetMs - videoOffsetMs) / 1000, 6);
  });
  it('a nudge moves the voice alone; a correction of the microphone\'s hearing too', () => {
    const plain = showTimeline({ videoOffsetMs, roundTripMs, alignMs: vocalOffsetMs - roundTripMs });
    const nudged = showTimeline({ videoOffsetMs, roundTripMs, alignMs: vocalOffsetMs - roundTripMs + 40 });
    expect(nudged.trackAtS).toBe(plain.trackAtS);
    expect(nudged.vocalAtS - plain.vocalAtS).toBeCloseTo(0.04, 6);
    const heard = showTimeline({ videoOffsetMs, roundTripMs, alignMs: vocalOffsetMs - (roundTripMs + 30) });
    expect(plain.vocalAtS - heard.vocalAtS).toBeCloseTo(0.03, 6);
  });
  it('the track that started after the video does (a long lead): a positive start; one that started before: an offset into it', () => {
    expect(showTimeline({ videoOffsetMs: -2000, roundTripMs: 0, alignMs: 0 }).trackAtS).toBe(2);
    expect(showTimeline({ videoOffsetMs: 500, roundTripMs: 0, alignMs: 0 }).trackAtS).toBe(-0.5);
  });
});
