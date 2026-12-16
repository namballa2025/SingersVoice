export const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
export const isIOS = /iP(hone|ad|od)/.test(ua) || (ua.includes('Mac') && typeof document !== 'undefined' && 'ontouchend' in document);
export const isAndroid = /Android/.test(ua);
export const isSafari = /Safari/.test(ua) && !/Chrome|CriOS|Android/.test(ua);
export const isStandalone =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
export const platformName = isIOS ? 'iOS' : isAndroid ? 'Android' : 'Web';
/** The app build (the deployed commit, from the build's VITE_APP_VERSION; 'dev' otherwise) — written into every manifest. */
export const appBuild: string = import.meta.env.VITE_APP_VERSION || 'dev';

export function hasAudioWorklet(): boolean {
  return typeof AudioWorkletNode !== 'undefined';
}

export function hasMediaRecorder(): boolean {
  return typeof MediaRecorder !== 'undefined';
}

/** Ask the browser not to evict our IndexedDB/cache under storage pressure. */
export async function persistStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e) return null;
    return { usage: e.usage ?? 0, quota: e.quota ?? 0 };
  } catch {
    return null;
  }
}

let wakeLock: { release(): Promise<void> } | null = null;
export async function keepAwake(on: boolean): Promise<void> {
  try {
    const nav = navigator as unknown as { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
    if (on && !wakeLock && nav.wakeLock) wakeLock = await nav.wakeLock.request('screen');
    if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    wakeLock = null;
  }
}

export function bytes(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/**
 * Best guess whether headphones are the output (lib/listening.ts decides what follows): the DEFAULT output device's
 * name when the browser gives one ("Default - Headphones (Realtek(R) Audio)", "AirPods", a headset), else the first
 * output's; null when it cannot tell — no output devices, or no names yet (names come once a microphone or camera
 * has been allowed). Unreliable on the web by nature: the singer's own word on the stage overrides it.
 */
/**
 * A microphone that is wired to the computer by its name (16 Dec): a USB device (the browser appends its "(vid:pid)" —
 * "HyperX QuadCast (03f0:0491)" — or says USB), or the computer's own ("Built-in", "Internal"). Such a microphone is
 * never a phone-call line, whatever the room makes its sound look like: the owner's USB microphone, with the speakers
 * roaring into it, was called one by the bandwidth measure and the chain fitted to a phone line.
 */
export function wiredMicByName(label: string): boolean {
  return /\([0-9a-f]{4}:[0-9a-f]{4}\)|\busb\b|built-in|internal/i.test(label);
}

export async function headphonesLikely(): Promise<boolean | null> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outs = devices.filter((d) => d.kind === 'audiooutput' && d.label);
    if (!outs.length) return null;
    const def = outs.find((d) => d.deviceId === 'default') ?? outs[0]!;
    if (/fake/i.test(def.label)) return null; // a browser's test devices (the labs, the e2es) say nothing about the room
    return /head|ear|bud|airpod|bluetooth|\bbt\b/i.test(def.label);
  } catch {
    return null;
  }
}
