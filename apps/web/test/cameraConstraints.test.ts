/**
 * What the camera is asked for (16 Dec 19:23): 30 frames a second, and a rate of at least 24 before the size — a USB
 * camera on a computer offers 1080p at 5–7.5 a second (uncompressed over USB 2) beside smaller sizes at 30, and asked
 * for the size first the browser took the slow one: the owner's picture stood 130 ms a frame and came late. The
 * `advanced` set is met where it can be and dropped where it cannot, so no camera is refused for it.
 */
import { describe, expect, it } from 'vitest';
import { fakeDom } from './helpers/fakeDom.ts';

fakeDom();
const { cameraConstraints, cameraGiven } = await import('../src/video/camera.ts');

describe('the camera is asked for 30 a second, at least 24 before the size', () => {
  it('by device', () => {
    const c = cameraConstraints({ deviceId: 'cam-1' });
    expect(c.deviceId).toEqual({ exact: 'cam-1' });
    expect(c.frameRate).toEqual({ ideal: 30, max: 30 });
    expect(c.advanced).toEqual([{ frameRate: { min: 24 } }]);
    expect((c.width as { ideal: number }).ideal).toBeGreaterThanOrEqual(1280);
    expect((c.height as { ideal: number }).ideal).toBeGreaterThanOrEqual(720);
  });
  it('by facing', () => {
    const c = cameraConstraints({ facing: 'user' });
    expect(c.facingMode).toBe('user');
    expect(c.deviceId).toBeUndefined();
    expect(c.advanced).toEqual([{ frameRate: { min: 24 } }]);
  });
  it('what the camera gave is read off the track (the session log), or null without one', () => {
    expect(cameraGiven(null)).toBeNull();
    const track = { getSettings: () => ({ width: 1920, height: 1080, frameRate: 7.4999 }) };
    const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;
    expect(cameraGiven(stream)).toEqual({ width: 1920, height: 1080, frameRate: 7.5 });
  });
});
