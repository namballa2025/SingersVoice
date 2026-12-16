/** Encode mono/stereo Float32 PCM as a 16-bit PCM WAV Blob. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Blob {
  const numCh = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numCh * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      let s = channels[ch]![i] ?? 0;
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Encode mono/stereo Float32 PCM as a 24-bit PCM WAV Blob — the lossless master (15 Dec): 24 bits keep the dry voice's
 * every detail (the 16-bit `encodeWav` is for the processed vocal, where the chain's own noise floor is far above the
 * sixteenth bit). Float32 → 24-bit by rounding to the nearest step (no dither: the voice's own noise, and the room's,
 * stand well above one 24-bit step of −138 dBFS).
 */
export function encodeWav24(channels: Float32Array[], sampleRate: number): Blob {
  const numCh = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytesPerSample = 3;
  const blockAlign = numCh * bytesPerSample;
  const dataBytes = frames * blockAlign;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, 24, true);
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  let o = 44;
  const MAX = 0x7fffff;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      let s = channels[ch]![i] ?? 0;
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      let q = Math.round(s * MAX); // −8388607 … 8388607
      if (q < 0) q += 0x1000000; // two's complement in 24 bits
      bytes[o] = q & 0xff;
      bytes[o + 1] = (q >> 8) & 0xff;
      bytes[o + 2] = (q >> 16) & 0xff;
      o += 3;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/** Decode the samples of a 16- or 24-bit PCM WAV (one of ours) back to Float32 channels: tests, the recovery of a take. */
export function decodeWav(buf: ArrayBuffer): { sampleRate: number; channels: Float32Array[] } | null {
  if (buf.byteLength < 44) return null;
  const v = new DataView(buf);
  if (v.getUint32(0, false) !== 0x52494646) return null; // RIFF
  const numCh = v.getUint16(22, true);
  const sampleRate = v.getUint32(24, true);
  const bits = v.getUint16(34, true);
  const dataBytes = Math.min(v.getUint32(40, true), buf.byteLength - 44);
  if (bits !== 16 && bits !== 24) return null;
  const bytesPerSample = bits / 8;
  const frames = Math.floor(dataBytes / (numCh * bytesPerSample));
  const channels = Array.from({ length: numCh }, () => new Float32Array(frames));
  const bytes = new Uint8Array(buf);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      if (bits === 16) {
        channels[ch]![i] = v.getInt16(o, true) / 0x8000;
      } else {
        let q = bytes[o]! | (bytes[o + 1]! << 8) | (bytes[o + 2]! << 16);
        if (q & 0x800000) q -= 0x1000000;
        channels[ch]![i] = q / 0x7fffff;
      }
      o += bytesPerSample;
    }
  }
  return { sampleRate, channels };
}

/** Concatenate Float32 chunks into one array. */
export function concatFloat32(chunks: Float32Array[]): Float32Array {
  let n = 0;
  for (const c of chunks) n += c.length;
  const out = new Float32Array(n);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Parse the header of a 16- or 24-bit PCM WAV produced by encodeWav / encodeWav24 (for playback without decodeAudioData). */
export function wavInfo(buf: ArrayBuffer): { sampleRate: number; channels: number; frames: number; bits: number } | null {
  if (buf.byteLength < 44) return null;
  const v = new DataView(buf);
  if (v.getUint32(0, false) !== 0x52494646) return null; // RIFF
  const channels = v.getUint16(22, true);
  const sampleRate = v.getUint32(24, true);
  const bits = v.getUint16(34, true) || 16;
  const dataBytes = v.getUint32(40, true);
  return { sampleRate, channels, frames: dataBytes / (channels * (bits / 8)), bits };
}
