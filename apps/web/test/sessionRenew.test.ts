/**
 * The Google session renewed ahead, from a tap (16 Dec 17:26): a token with fifteen minutes or less to live is re-issued
 * quietly at the singer's next tap, never twice within two minutes, never without a token at all (that is a sign-in).
 */
import { describe, expect, it } from 'vitest';

const store = new Map<string, string>();
const fakeStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
(globalThis as { localStorage?: unknown }).localStorage = fakeStorage;
(globalThis as { sessionStorage?: unknown }).sessionStorage = fakeStorage;
const { shouldRenew, RENEW_AHEAD_MS, RENEW_RETRY_MS } = await import('../src/state/session.ts');

describe('the session renewed ahead', () => {
  const now = 1_000_000_000;
  it('a token with more than fifteen minutes left is left alone', () => {
    expect(shouldRenew(RENEW_AHEAD_MS + 1000, 0, now)).toBe(false);
    expect(shouldRenew(60 * 60_000, 0, now)).toBe(false);
  });
  it('fifteen minutes or less: renewed from the next tap', () => {
    expect(shouldRenew(RENEW_AHEAD_MS, 0, now)).toBe(true);
    expect(shouldRenew(5 * 60_000, 0, now)).toBe(true);
    expect(shouldRenew(0, 0, now)).toBe(true);
    expect(shouldRenew(-30_000, 0, now)).toBe(true); // already dead: still worth the quiet try before the button
  });
  it('not twice within two minutes (a popup refused is not asked again at every tap)', () => {
    expect(shouldRenew(5 * 60_000, now - RENEW_RETRY_MS + 1, now)).toBe(false);
    expect(shouldRenew(5 * 60_000, now - RENEW_RETRY_MS, now)).toBe(true);
  });
  it('no token at all is the Reconnect button, not a quiet renewal', () => {
    expect(shouldRenew(null, 0, now)).toBe(false);
  });
});
