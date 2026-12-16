/** lib/update.ts (16 Dec): the running build against the server's — a 7-character prefix is a match, 'dev' never asks. */
import { describe, expect, it } from 'vitest';
import { sameBuild } from '../src/lib/update.ts';

describe('update', () => {
  it('a build matches its own prefix, whatever the length either side was cut to', () => {
    expect(sameBuild('0198582abcdef', '0198582')).toBe(true);
    expect(sameBuild('0198582', '0198582abcdef0123456789')).toBe(true);
    expect(sameBuild('0198582abcde', '0198582abcde')).toBe(true);
    expect(sameBuild('0198582abcde', 'bc6b56419412')).toBe(false);
    expect(sameBuild('019858', '0198582')).toBe(false); // too short to say
    expect(sameBuild('', '0198582')).toBe(false);
  });
});
