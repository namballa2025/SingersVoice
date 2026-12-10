import { describe, expect, it } from 'vitest';
import { deviceMicInstead, isDeviceMic, isHeadsetMic } from '../src/lib/mics.ts';

describe("the device's microphone instead of a phone-call line", () => {
  it('names a headset and a device microphone', () => {
    expect(isHeadsetMic('AirPods Pro')).toBe(true);
    expect(isHeadsetMic('Hands-Free AG Audio (WH-1000XM4)')).toBe(true);
    expect(isHeadsetMic('iPad Microphone')).toBe(false);
    expect(isDeviceMic('iPad Microphone')).toBe(true);
    expect(isDeviceMic('MacBook Pro Microphone (Built-in)')).toBe(true);
    expect(isDeviceMic('Microphone Array (Realtek Audio)')).toBe(true);
    expect(isDeviceMic('AirPods Pro')).toBe(false);
  });

  it("offers the device's own microphone first, else any other that is not a headset, else nothing", () => {
    const mics = [
      { deviceId: 'default', label: 'Default - AirPods Pro' },
      { deviceId: 'bt1', label: 'AirPods Pro' },
      { deviceId: 'usb1', label: 'USB Audio Device' },
      { deviceId: 'in1', label: 'iPad Microphone' },
    ];
    expect(deviceMicInstead(mics, 'AirPods Pro')?.deviceId).toBe('in1');
    expect(deviceMicInstead(mics.filter((m) => m.deviceId !== 'in1'), 'AirPods Pro')?.deviceId).toBe('usb1');
    expect(deviceMicInstead(mics.filter((m) => m.deviceId === 'bt1' || m.deviceId === 'default'), 'AirPods Pro')).toBeNull();
  });
});
