import { describe, expect, it } from 'vitest';
import { concatFloat32, decodeWav, encodeWav, encodeWav24, wavInfo } from '../src/lib/wav.ts';

describe('wav', () => {
  it('writes a valid 16-bit PCM header and clamps samples', async () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 1.5, -1.5]);
    const blob = encodeWav([pcm], 48000);
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44 + pcm.length * 2);
    const buf = await blob.arrayBuffer();
    const info = wavInfo(buf);
    expect(info).toEqual({ sampleRate: 48000, channels: 1, frames: 5, bits: 16 });
    const v = new DataView(buf);
    expect(v.getInt16(44, true)).toBe(0);
    expect(v.getInt16(46, true)).toBe(Math.trunc(0.5 * 0x7fff));
    expect(v.getInt16(50, true)).toBe(0x7fff); // clamped
    expect(v.getInt16(52, true)).toBe(-0x8000); // clamped
  });

  it('writes a 24-bit PCM master (15 Dec): a 3-byte block, two’s complement, the sample back within one 24-bit step', async () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 1, -1, 1.5, -1.5, 1 / 0x7fffff, -1 / 0x7fffff, 0.123456789]);
    const blob = encodeWav24([pcm], 48000);
    expect(blob.size).toBe(44 + pcm.length * 3);
    const buf = await blob.arrayBuffer();
    const v = new DataView(buf);
    expect(String.fromCharCode(...new Uint8Array(buf, 0, 4))).toBe('RIFF');
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint32(28, true)).toBe(48000 * 3); // byte rate
    expect(v.getUint16(32, true)).toBe(3); // block align
    expect(v.getUint16(34, true)).toBe(24);
    expect(v.getUint32(40, true)).toBe(pcm.length * 3);
    expect(wavInfo(buf)).toEqual({ sampleRate: 48000, channels: 1, frames: pcm.length, bits: 24 });
    const bytes = new Uint8Array(buf, 44);
    expect([bytes[3], bytes[4], bytes[5]]).toEqual([0x00, 0x00, 0x40]); // 0.5 → 0x400000 (rounded), little-endian
    expect([bytes[9], bytes[10], bytes[11]]).toEqual([0xff, 0xff, 0x7f]); // full scale
    expect([bytes[12], bytes[13], bytes[14]]).toEqual([0x01, 0x00, 0x80]); // −1 → −0x7fffff
    expect([bytes[15], bytes[16], bytes[17]]).toEqual([0xff, 0xff, 0x7f]); // clamped
    expect([bytes[18], bytes[19], bytes[20]]).toEqual([0x01, 0x00, 0x80]); // clamped
    const back = decodeWav(buf)!;
    expect(back.sampleRate).toBe(48000);
    const step = 1 / 0x7fffff;
    for (let i = 0; i < pcm.length; i++) expect(Math.abs(back.channels[0]![i]! - Math.max(-1, Math.min(1, pcm[i]!)))).toBeLessThanOrEqual(step / 2 + 1e-9);
    // The 16-bit file reads back too, within its own step.
    const back16 = decodeWav(await encodeWav([pcm], 44100).arrayBuffer())!;
    expect(back16.sampleRate).toBe(44100);
    expect(Math.abs(back16.channels[0]![1]! - 0.5)).toBeLessThan(1 / 0x7fff);
  });

  it('a 24-bit master keeps what 16 bits lose: a −100 dBFS signal survives', async () => {
    const pcm = new Float32Array(100);
    for (let i = 0; i < pcm.length; i++) pcm[i] = 1e-5 * Math.sin(i / 3); // −100 dBFS: under one 16-bit step (−90.3)
    const b24 = decodeWav(await encodeWav24([pcm], 48000).arrayBuffer())!.channels[0]!;
    const b16 = decodeWav(await encodeWav([pcm], 48000).arrayBuffer())!.channels[0]!;
    const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
    expect(rms(b24)).toBeGreaterThan(rms(pcm) * 0.9);
    expect(rms(b16)).toBe(0); // rounded to nothing at 16 bits
  });

  it('concatenates chunks', () => {
    const out = concatFloat32([new Float32Array([1, 2]), new Float32Array([3])]);
    expect(Array.from(out)).toEqual([1, 2, 3]);
  });
});
