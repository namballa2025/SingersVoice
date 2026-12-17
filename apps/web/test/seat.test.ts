/**
 * The seat: the stage frame is set once from measurements that agree, then held — never steered
 * after the head's every wobble — and re-set only when the singer has clearly moved and stayed
 * there, in one smooth glide. A model that loses and finds the figure is not a singer moving.
 */
import { describe, expect, it } from 'vitest';
import { SEAT, Seat, STAGE_FRAME, STILL, stageCrop, VOICE_ZOOM, type PersonBox } from '../src/video/framing.ts';

const W = 720;
const H = 960;
/** A head at `top` (fraction of the frame), `h` tall, centred at `cx`; the width in the frame's proportions. */
const head = (cx: number, top: number, h: number): PersonBox => ({ x: cx - (h * 0.75) / 2, y: top, w: h * 0.75, h });
const STANDARD = head(0.5, 0.3, 0.2);

/** Feed the seat `head` (or a function of time) every 150 ms for `ms`, from `from`; returns the end time. */
function feed(seat: Seat, from: number, ms: number, h: PersonBox | null | ((t: number) => PersonBox | null)): number {
  let t = from;
  for (; t < from + ms; t += 150) seat.sample(typeof h === 'function' ? h(t) : h, t);
  return t;
}
/** The crop as it stands at `to`, asked for every 50 ms from `from` on the way (as the pipeline asks it, frame by frame). */
function run(seat: Seat, from: number, to: number) {
  let c = seat.crop(from);
  for (let t = from + 50; t <= to; t += 50) c = seat.crop(t);
  return c;
}
/** A head jittering around `base`: ±3 % of the frame in place, ±10 % in size, deterministically. */
const jitter = (base: PersonBox) => (t: number): PersonBox => {
  const a = Math.sin(t / 37) * 0.03;
  const b = Math.cos(t / 53) * 0.03;
  const k = 1 + Math.sin(t / 71) * 0.1;
  return head(base.x + base.w / 2 + a, base.y + b, base.h * k);
};

describe('the seat', () => {
  it('draws the whole camera frame while settling, then glides once to the stage frame of the median head and holds it', () => {
    const seat = new Seat(W, H);
    expect(seat.state(0)).toBe('settling');
    expect(seat.crop(0)).toMatchObject({ sx: 0, sy: 0, sw: W, sh: H });
    let t = feed(seat, 0, SEAT.settleMs - 300, jitter(STANDARD));
    expect(seat.state(t)).toBe('settling'); // not yet a full window
    t = feed(seat, t, 600, jitter(STANDARD));
    expect(seat.state(t)).toBe('gliding');
    const target = seat.target!;
    // The median of the jitter is the standard head: the stage frame of it.
    const want = stageCrop(W, H, STANDARD);
    expect(Math.abs(target.sh - want.sh)).toBeLessThan(want.sh * 0.03);
    expect(Math.abs(target.sy - want.sy)).toBeLessThan(H * 0.03);
    expect(Math.abs(target.sx - want.sx)).toBeLessThan(W * 0.03);
    // The glide: from the whole frame, smoothly, to the target, which it reaches exactly at glideMs.
    const start = seat.crop(t);
    expect(start.sh).toBeGreaterThan(target.sh * 0.95); // still (almost) the whole frame at the start
    let last = start.sh;
    for (let k = 0.1; k < 1; k += 0.1) {
      const c = seat.crop(t + SEAT.glideMs * k);
      expect(c.sh).toBeLessThanOrEqual(last + 1e-9); // narrowing all the way, never back
      last = c.sh;
    }
    expect(seat.crop(t + SEAT.glideMs)).toEqual(target);
    expect(seat.state(t + SEAT.glideMs)).toBe('held');
  });

  it('holds under measurement noise — the head wobbling in place and size for a long time', () => {
    const seat = new Seat(W, H);
    let t = feed(seat, 0, SEAT.settleMs + 300, jitter(STANDARD));
    const target = seat.target!;
    t = feed(seat, t + SEAT.glideMs, 30_000, jitter(STANDARD));
    expect(seat.target).toBe(target); // never re-set
    expect(seat.crop(t)).toEqual(target);
  });

  it("'follow' — a gesture is not a move: a second of a different head leaves the seat; a singer who moved and stayed is re-seated in one glide", () => {
    const seat = new Seat(W, H);
    seat.framing = 'follow';
    let t = feed(seat, 0, SEAT.settleMs + 300, jitter(STANDARD));
    const target = seat.target!;
    t += SEAT.glideMs;
    const leaned = head(0.5, 0.2, 0.3); // leaned in: the head half again as big, higher
    t = feed(seat, t, 1000, jitter(leaned));
    t = feed(seat, t, 3000, jitter(STANDARD));
    expect(seat.target).toBe(target);
    // Moved and stayed: re-seated after reseatAfterMs, gliding from the held frame to the new one.
    const t0 = t;
    t = feed(seat, t, SEAT.reseatAfterMs - 300, jitter(leaned));
    expect(seat.target).toBe(target);
    t = feed(seat, t, 600, jitter(leaned));
    expect(seat.target).not.toBe(target);
    expect(t - t0).toBeLessThan(SEAT.reseatAfterMs + 1000);
    expect(seat.state(t)).toBe('gliding');
    const want = stageCrop(W, H, leaned);
    expect(Math.abs(seat.target!.sh - want.sh)).toBeLessThan(want.sh * 0.03);
    expect(seat.crop(t + SEAT.glideMs)).toEqual(seat.target);
    // The new frame has the head at the standard again: the same size as everyone's.
    const c = seat.target!;
    expect((leaned.h * H) / c.sh).toBeCloseTo(STAGE_FRAME.headHeight, 1);
  });

  it('a model losing and finding the figure is not a move: disagreeing measurements never re-seat; nobody found holds', () => {
    const seat = new Seat(W, H);
    seat.framing = 'follow';
    let t = feed(seat, 0, SEAT.settleMs + 300, jitter(STANDARD));
    const target = seat.target!;
    t += SEAT.glideMs;
    // Every other measurement is a fragment of the figure (a tiny head low in the picture), for a long time.
    t = feed(seat, t, 10_000, (tt) => (Math.floor(tt / 150) % 2 ? head(0.45, 0.5, 0.05) : head(0.5, 0.2, 0.3)));
    expect(seat.target).toBe(target);
    // Nobody found: the frame holds.
    t = feed(seat, t, 5000, null);
    expect(seat.target).toBe(target);
    expect(seat.crop(t)).toEqual(target);
    // Measurements that agree again, elsewhere: re-seated.
    t = feed(seat, t, SEAT.reseatAfterMs + 600, jitter(head(0.5, 0.2, 0.3)));
    expect(seat.target).not.toBe(target);
  });

  it("'follow' is the default (24 Nov evening: head to chest, kept so when the singer or the camera moves)", () => {
    expect(new Seat(W, H).framing).toBe('follow');
  });

  it("'still' (an older save's choice): a singer who leans in or shifts in the chair is never re-framed — only one who went somewhere else and stayed", () => {
    const seat = new Seat(W, H);
    seat.framing = 'still';
    let t = feed(seat, 0, SEAT.settleMs + 300, jitter(STANDARD));
    const target = seat.target!;
    t += SEAT.glideMs;
    // Leaned in (the head half again as big, higher) and stayed, far longer than 'follow' would wait: still the same frame.
    t = feed(seat, t, SEAT.reseatAfterMs * 4, jitter(head(0.5, 0.2, 0.3)));
    expect(seat.target).toBe(target);
    expect(seat.moving(t)).toBe(false);
    // Moved to the other side of the picture, a lot smaller (sat down somewhere else), and stayed: re-framed, once, after the long hold.
    const elsewhere = head(0.15, 0.55, 0.08);
    t = feed(seat, t, STILL.reseatAfterMs - 300, jitter(elsewhere));
    expect(seat.target).toBe(target);
    t = feed(seat, t, 900, jitter(elsewhere));
    expect(seat.target).not.toBe(target);
    expect(seat.state(t)).toBe('gliding');
  });

  it("'voice' (AUTOZOOM on): the seat's own frame stands still whatever the voice — the singer's stage holds them head to chest; the zoom AUTOZOOM would make is kept behind the scenes (16 Dec 19:23)", () => {
    const seat = new Seat(W, H);
    seat.framing = 'voice';
    let t = feed(seat, 0, SEAT.settleMs + 300, jitter(STANDARD));
    t += SEAT.glideMs + 100;
    const held = seat.target!;
    expect(seat.crop(t)).toEqual(held);
    const meter = (from: number, ms: number, level: number) => {
      let c = seat.crop(from);
      for (let x = from; x <= from + ms; x += 50) {
        seat.voice(level, x);
        c = seat.crop(x);
      }
      return c;
    };
    // Singing for seconds: heard, and the zoom asked for behind the scenes — the crop never moves.
    expect(meter(t, 3000, 1)).toEqual(held);
    expect(seat.heard).toBe(true);
    expect(seat.moving(t + 3000)).toBe(false);
    expect(seat.voiceState(t + 3000)).toMatchObject({ singing: true, zoomTo: VOICE_ZOOM.max, zoomNow: VOICE_ZOOM.max });
    expect(seat.target).toBe(held);
    // A real break: not heard, the zoom behind the scenes lets go — the crop still never moved.
    expect(meter(t + 3000, VOICE_ZOOM.holdMs + VOICE_ZOOM.outMs + 200, 0)).toEqual(held);
    expect(seat.heard).toBe(false);
    expect(seat.voiceState(t + 3000 + VOICE_ZOOM.holdMs + VOICE_ZOOM.outMs + 200)).toMatchObject({ singing: false, zoomTo: 1, zoomNow: 1 });
    // AUTOZOOM off: nothing asked for behind the scenes either.
    seat.framing = 'follow';
    meter(t + 20_000, 2000, 1);
    expect(seat.heard).toBe(true); // heard still: the camera note, support
    expect(seat.voiceState(t + 22_000).zoomTo).toBe(1);
    expect(seat.crop(t + 22_000)).toEqual(held);
  });

  it("'voice': readings read late keep their own time — a backlog of a phrase's levels, read in one go, is a phrase heard on time; a backlog older than `staleMs` is nothing", () => {
    // 10 Dec: the worker that frames the picture was starved for seconds on a weak device and read a whole phrase's
    // levels in one burst at the same instant — never `onMs` apart — so the singer was never "on" and no push-in came.
    // The levels carry the time they were read (feedWorker.ts), and the seat's clocks run on those.
    const seat = new Seat(W, H);
    seat.framing = 'voice';
    let t = feed(seat, 0, SEAT.settleMs + 300, jitter(STANDARD));
    t += SEAT.glideMs + 100;
    const held = seat.target!;
    expect(seat.crop(t)).toEqual(held);
    // The phrase sung from t to t+800 ms, its 17 readings read by the seat at t+900 all at once (their own times kept).
    for (let x = t; x <= t + 800; x += 50) seat.voice(1, x);
    expect(seat.heardAt(t + 900)).toBe(true);
    expect(seat.voiceState(t + 900 + VOICE_ZOOM.inMs + 100).zoomNow).toBeCloseTo(VOICE_ZOOM.max, 2);
    // The break's readings (quiet from t+1000), read late too: the singer is quiet `holdMs` after the quiet began, on the readings' clock.
    for (let x = t + 1000; x <= t + 1000 + VOICE_ZOOM.holdMs + 100; x += 50) seat.voice(0, x);
    expect(seat.heardAt(t + 1000 + VOICE_ZOOM.holdMs + 200)).toBe(false);
    // A backlog older than `staleMs` says nothing about now: a phrase read 5 s late is not a singer heard now.
    for (let x = t + 10_000; x <= t + 10_800; x += 50) seat.voice(1, x);
    expect(seat.heardAt(t + 10_800 + VOICE_ZOOM.staleMs + 100)).toBe(false);
    // Readings never run backwards: one stamped before the last keeps the last's time.
    seat.voice(1, t + 20_000);
    seat.voice(1, t + 19_000);
    expect(seat.heardAt(t + 20_000 + VOICE_ZOOM.onMs + 10)).toBe(true);
    expect(run(seat, t, t + 21_000)).toEqual(held); // and through all of it the crop stood still
  });

  it('never settles on measurements that disagree', () => {
    const seat = new Seat(W, H);
    const t = feed(seat, 0, 6000, (tt) => (Math.floor(tt / 150) % 2 ? head(0.3, 0.6, 0.1) : head(0.6, 0.1, 0.3)));
    expect(seat.state(t)).toBe('settling');
    expect(seat.target).toBeNull();
  });
});
