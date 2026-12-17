/**
 * The picture's delay in the saved show is counted in TIME, not in ticks of the show's timer (16 Dec 13:33): this
 * device's own cut-out waits the lag (250 ms) to meet its vocal, and on a straining computer the timer runs slow —
 * the owner's Mac drew the show at ten frames a second, and a ring of eight ticks held the picture 800 ms behind the
 * voice ("the video 1–2 seconds behind"). The frame shown is the newest one drawn a lag ago, whatever the rate.
 */
import { describe, expect, it } from 'vitest';
import { fakeDom } from './helpers/fakeDom.ts';

fakeDom();
const { pickDelayedFrame, delayedRingSize, pictureHoldMs, LAG_HEADROOM_MS, VOCAL_LAG_MS } = await import('../src/video/showRecorder.ts');

describe('the show holds its own cut-out back by the lag in time', () => {
  it('at the full rate: the frame drawn 250 ms ago — eight frames back at 30 a second, as the ring of ticks had it', () => {
    const stamps = Array.from({ length: 9 }, (_, i) => 1000 + i * 33.3); // drawn every 33 ms, oldest first; the last is "now"
    const now = stamps[8]!;
    const pick = pickDelayedFrame(stamps, now, 250);
    expect(pick).toBe(0); // now − 250 = 1016.4: the newest at or before it is the oldest held, 1000 (266 ms back)
    expect(now - stamps[pick]!).toBeCloseTo(266.4, 0);
  });

  it('…precisely: the newest frame at or before now − lag', () => {
    const stamps = [1000, 1100, 1200, 1300, 1400];
    expect(pickDelayedFrame(stamps, 1400, 250)).toBe(1); // 1150 wanted: 1100 is the newest at or before it
    expect(pickDelayedFrame(stamps, 1400, 100)).toBe(3); // 1300
    expect(pickDelayedFrame(stamps, 1400, 0)).toBe(4); // now itself
    expect(pickDelayedFrame(stamps, 1400, 1000)).toBe(0); // nothing that old yet: the oldest held
    expect(pickDelayedFrame([], 1400, 250)).toBe(-1);
  });

  it('at a third of the rate (a straining computer, frames every 100 ms): still the frame 250 ms back, not eight frames (800 ms) back', () => {
    const stamps = Array.from({ length: 9 }, (_, i) => 2000 + i * 100);
    const now = stamps[8]!; // 2800
    const pick = pickDelayedFrame(stamps, now, 250);
    expect(stamps[pick]).toBe(2500); // 300 ms back (the newest at or before 2550) — eight ticks back would have been 2000, 800 ms behind
    expect(now - stamps[pick]!).toBeLessThanOrEqual(350);
  });

  it('the ring is sized for the lag at the rate, one slot more (a frame is written before one is read)', () => {
    expect(delayedRingSize(250, 30)).toBe(9);
    expect(delayedRingSize(250, 24)).toBe(7);
    expect(delayedRingSize(1500, 30)).toBe(46);
    expect(delayedRingSize(0, 30)).toBe(2);
  });
});

/**
 * The picture is late by itself — the camera and the cut-out's model (localFeed.ts `behindMs`; 16 Dec 19:23: the owner's
 * lips the better part of a second behind the voice in the saved show, with the picture held the full lag on top of its
 * own lateness) — so the show holds it back the lag LESS that, never under nothing; a picture later than the lag wants
 * the lag grown to it (Sing.tsx / roomStage.ts set the lag to the lateness first; setLag floors it at VOCAL_LAG_MS).
 */
describe('the picture\'s own lateness comes off its hold', () => {
  it('a picture 180 ms late is held 70 ms behind a 250 ms lag; one 250 ms late not at all', () => {
    expect(pictureHoldMs(250, 180)).toBe(70);
    expect(pictureHoldMs(250, 250)).toBe(0);
    expect(pictureHoldMs(250, 0)).toBe(250);
  });
  it('never under nothing, and a nonsense lateness counts for nothing', () => {
    expect(pictureHoldMs(250, 400)).toBe(0);
    expect(pictureHoldMs(250, -50)).toBe(250);
    expect(pictureHoldMs(400, 400)).toBe(0); // the lag grown to the lateness: the picture goes out as it comes
  });
  it('the lag floors at VOCAL_LAG_MS, so a lag "grown" to a small lateness is the plain lag', () => {
    expect(Math.max(VOCAL_LAG_MS, 180)).toBe(250);
    expect(pictureHoldMs(Math.max(VOCAL_LAG_MS, 180), 180)).toBe(70);
    expect(pictureHoldMs(Math.max(VOCAL_LAG_MS, 420), 420)).toBe(0);
  });
});

/**
 * The lateness grows through a take as the device tires (16 Dec 22:46: 140 → 340 ms over four minutes on the owner's
 * Mac): the lag set at the count-in leaves it room (LAG_HEADROOM_MS), and the hold shrinks as the lateness grows — the
 * picture stays in step until the room is used up, then it is simply as late as it is.
 */
describe('the lag leaves the lateness room to grow', () => {
  it('a 140 ms lateness at the count-in: a 340 ms lag, a 200 ms hold; grown to 340, the hold is 0 and the picture still in step', () => {
    const lag = Math.max(VOCAL_LAG_MS, 140 + LAG_HEADROOM_MS);
    expect(lag).toBe(340);
    expect(pictureHoldMs(lag, 140)).toBe(200);
    expect(pictureHoldMs(lag, 240)).toBe(100);
    expect(pictureHoldMs(lag, 340)).toBe(0);
    expect(pictureHoldMs(lag, 400)).toBe(0); // past the room: 60 ms late, no worse
  });
  it('no camera: no lateness, the plain lag', () => {
    expect(Math.max(VOCAL_LAG_MS, 0)).toBe(VOCAL_LAG_MS);
    expect(pictureHoldMs(VOCAL_LAG_MS, 0)).toBe(VOCAL_LAG_MS);
  });
});
