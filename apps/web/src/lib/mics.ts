/**
 * The microphones this browser lists, and the one to offer in place of a phone-call line (10 Dec): a Bluetooth
 * headset in hands-free mode gives a 7 kHz microphone 300–500 ms behind (the owner's recording of 9 Dec); the
 * device's own microphone — the phone's, the tablet's, the laptop's — is studio quality beside it, and the
 * earphones can stay on the ears for listening (the device then plays to them in full quality too: the hands-free
 * line is only up while the headset's microphone is in use).
 */

/** A microphone that is a Bluetooth headset's (by its name). */
export const isHeadsetMic = (label: string): boolean => /bluetooth|hands-free|handsfree|headset|airpod|earbud|buds|\bbt\b|wireless|hfp|sco/i.test(label);
/** A microphone that is the device's own (by its name): preferred when a phone-call line is in use. */
export const isDeviceMic = (label: string): boolean => /built-?in|internal|iphone|ipad|macbook|imac|mac\b|microphone array|array|realtek|intel|conexant|cirrus|front|rear/i.test(label);

export interface MicChoice {
  deviceId: string;
  label: string;
}

/** The microphones listed, with their names (empty until the microphone has been allowed once). */
export async function listMics(): Promise<MicChoice[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d) => ({ deviceId: d.deviceId, label: d.label || '' }));
  } catch {
    return [];
  }
}

/**
 * The device's own microphone to offer instead of `current` (the phone-call line in use): one named as the device's
 * own first, else any that is not a headset's and not the one in use; null when nothing else is listed (the singer
 * then picks by hand in the Sound sheet, where every microphone is listed).
 */
export function deviceMicInstead(mics: MicChoice[], current: string): MicChoice | null {
  const others = mics.filter((m) => m.deviceId !== 'default' && m.deviceId !== 'communications' && m.label !== current && !isHeadsetMic(m.label));
  return others.find((m) => isDeviceMic(m.label)) ?? others[0] ?? null;
}
