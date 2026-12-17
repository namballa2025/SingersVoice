/**
 * AUTOZOOM's push-in (video/framing.ts VoiceZoom, pushInRect): the singer heard (the meter past `on` for `onMs`)
 * brings the zoom in to `max` about the face, eased over `inMs`; quiet for `holdMs` lets it back out, eased over
 * `outMs`; a breath, a soft phrase, a cough change nothing. It is the SHOW's (showRecorder.ts), with more than one
 * singer on it — the singer's own frame never takes it (seat.test.ts; 16 Dec 19:23).
 */
import { describe, expect, it } from 'vitest';
import { pushInRect, VOICE_ZOOM, VoiceZoom } from '../src/video/framing.ts';

const held = { sx: 100, sy: 50, sw: 600, sh: 800, dx: 0, dy: 0, dw: 720, dh: 960 };

describe('the voice push-in', () => {
  it('heard after `onMs` of voice, the zoom eases in — never back — to the close-up; out again, slower, only after a real break', () => {
    const z = new VoiceZoom();
    z.armed = true;
    const t = 10_000;
    /** The meter speaking every 50 ms from `from` for `ms` at `level`; the zoom asked for on the way, as the show's frames do. */
    const meter = (from: number, ms: number, level: number) => {
      let v = z.zoom(from);
      for (let x = from; x <= from + ms; x += 50) {
        z.voice(level, x);
        v = z.zoom(x);
      }
      return v;
    };
    // One loud reading is not singing (a cough, a door): nothing moves until the voice has been there for `onMs`.
    z.voice(1, t);
    expect(z.zoom(t)).toBe(1);
    expect(z.heard).toBe(false);
    let v = meter(t, VOICE_ZOOM.onMs, 1);
    expect(z.heard).toBe(true);
    expect(z.moving(t + VOICE_ZOOM.onMs)).toBe(true);
    let last = v;
    for (let k = 1; k <= 12; k++) {
      v = z.zoom(t + VOICE_ZOOM.onMs + k * 50);
      expect(v).toBeGreaterThanOrEqual(last - 1e-9);
      last = v;
    }
    expect(meter(t + 1000, 2000, 1)).toBeCloseTo(VOICE_ZOOM.max, 6);
    expect(z.moving(t + 3000)).toBe(false);
    // A breath, the gap between two words (quiet for less than `holdMs`): the close-up holds.
    const breath = t + 3000;
    expect(meter(breath, VOICE_ZOOM.holdMs - 300, 0)).toBe(VOICE_ZOOM.max);
    expect(z.heard).toBe(true);
    // Singing on, softly (a level between the thresholds), straight after the breath: still heard, still the close-up.
    const soft = breath + VOICE_ZOOM.holdMs - 300 + 50;
    expect(meter(soft, 2000, (VOICE_ZOOM.on + VOICE_ZOOM.off) / 2)).toBe(VOICE_ZOOM.max);
    // A real break (quiet for `holdMs`): the zoom eases back out — slower than it went in — to 1.
    const t2 = soft + 2050;
    meter(t2, VOICE_ZOOM.holdMs, 0);
    expect(z.heard).toBe(false);
    const quarter = meter(t2 + VOICE_ZOOM.holdMs, VOICE_ZOOM.outMs / 4, 0);
    expect(quarter).toBeLessThan(VOICE_ZOOM.max);
    expect(quarter).toBeGreaterThan(1);
    expect(meter(t2 + VOICE_ZOOM.holdMs + VOICE_ZOOM.outMs / 4, VOICE_ZOOM.outMs * 2, 0)).toBe(1);
    // Room noise is not singing: no push-in from a meter sitting low.
    expect(meter(t + 20_000, 5000, 0.3)).toBe(1);
    expect(z.heard).toBe(false);
    // A meter that reads 0 once and does not move again (digital silence) is quiet from then on: the hold runs out on the frame clock.
    meter(t + 26_000, 1000, 1);
    expect(z.heard).toBe(true);
    z.voice(0, t + 27_050);
    expect(z.heardAt(t + 27_050 + VOICE_ZOOM.holdMs - 50)).toBe(true);
    expect(z.heardAt(t + 27_050 + VOICE_ZOOM.holdMs + 50)).toBe(false);
    // Disarmed mid-push (AUTOZOOM switched off, or the stage down to one singer): the zoom eases out and stays out.
    meter(t + 40_000, 1000, 1);
    expect(z.zoom(t + 41_000)).toBeGreaterThan(1);
    z.armed = false;
    expect(z.moving(t + 41_000)).toBe(true);
    let out = z.zoom(t + 41_000);
    for (let x = t + 41_050; x <= t + 43_000; x += 50) out = z.zoom(x);
    expect(out).toBe(1);
    // A meter that fell silent (the microphone closed mid-phrase) is a singer gone quiet: the close-up lets go by itself.
    z.armed = true;
    meter(t + 70_000, 1000, 1);
    expect(z.heard).toBe(true);
    let gone = z.zoom(t + 71_000);
    for (let x = t + 71_050; x <= t + 71_000 + VOICE_ZOOM.staleMs + VOICE_ZOOM.outMs * 2; x += 50) gone = z.zoom(x);
    expect(gone).toBe(1);
    expect(z.heard).toBe(false);
  });

  it('the crop pushed in: shrunk about the face (`about` of the way down), the proportions kept; 1 is the crop itself', () => {
    expect(pushInRect(held, 1)).toBe(held);
    expect(pushInRect(held, 0.5)).toBe(held);
    const tight = pushInRect(held, VOICE_ZOOM.max);
    expect(tight.sh).toBeCloseTo(held.sh / VOICE_ZOOM.max, 6);
    expect(tight.sw / tight.sh).toBeCloseTo(held.sw / held.sh, 6);
    expect(tight.sx - held.sx).toBeCloseTo((held.sw - tight.sw) / 2, 6);
    expect(tight.sy - held.sy).toBeCloseTo((held.sh - tight.sh) * VOICE_ZOOM.about, 6);
    expect(tight).toMatchObject({ dx: 0, dy: 0, dw: 720, dh: 960 }); // where it is drawn is untouched
    // The compositor's whole-frame source rect works the same way.
    const src = pushInRect({ sx: 0, sy: 0, sw: 720, sh: 960 }, 1.5);
    expect(src).toEqual({ sx: 120, sy: (960 - 640) * VOICE_ZOOM.about, sw: 480, sh: 640 });
  });
});
