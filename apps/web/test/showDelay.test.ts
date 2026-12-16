/**
 * The picture's delay in the saved show is counted in TIME, not in ticks of the show's timer (16 Dec 13:33): this
 * device's own cut-out waits the lag (250 ms) to meet its vocal, and on a straining computer the timer runs slow —
 * the owner's Mac drew the show at ten frames a second, and a ring of eight ticks held the picture 800 ms behind the
 * voice ("the video 1–2 seconds behind"). The frame shown is the newest one drawn a lag ago, whatever the rate.
 */
import { describe, expect, it } from 'vitest';
import { fakeDom } from './helpers/fakeDom.ts';

fakeDom();
const { pickDelayedFrame, delayedRingSize } = await import('../src/video/showRecorder.ts');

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
