// SingersVoice — AudioWorklet 'sv-ducker': the music follows the voice. Two inputs: the signal to move (the backing
// track, input 0) and the key (the voices, input 1); one output: the signal, `depth` dB down while the key is heard
// and `lift` dB up while it is not — the music steps back under a phrase and comes forward between phrases (15 Dec:
// the owner's "vocal-aware track gain": −20 % with vocals, +20 % without; before, a 4 dB step back under the voice
// and nothing between). The gain moves with one-pole time constants (`attack` s toward the voice's level, `release`
// s back), after `hold` s of the key gone quiet — a phrase's first word pulls the music back within a few dozen
// milliseconds, a breath between words does not bring it up, and nothing pumps: a mix trick as old as radio.
//
// The key is heard (15 Dec) when its level over the last 20 ms stands over `gate` dB AND `keyMargin` dB over the key's
// own floor — the quietest it has been in the last `floorSeconds` (two buckets' minimum, as the leveler's floor) — so
// a voice bus that carries a microphone's hiss between phrases does not hold the music down through the breaks:
// the hiss is the floor; the voice stands over it.
//
// Parameters (k-rate): depth dB (0: off), lift dB, gate dB, keyMargin dB, hold s, attack s, release s. Posts
// { type: 'duck', gainDb, keyDb, keyFloorDb } four times a second. The output is the signal alone (the key is only
// listened to).

const FLOOR_SECONDS = 8;

class SvDuckerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'depth', defaultValue: 2.5, minValue: 0, maxValue: 24, automationRate: 'k-rate' },
      { name: 'lift', defaultValue: 0, minValue: 0, maxValue: 12, automationRate: 'k-rate' },
      { name: 'gate', defaultValue: -40, minValue: -100, maxValue: 0, automationRate: 'k-rate' },
      { name: 'keyMargin', defaultValue: 8, minValue: 0, maxValue: 40, automationRate: 'k-rate' },
      { name: 'hold', defaultValue: 0.1, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 0.04, minValue: 0.001, maxValue: 2, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 0.35, minValue: 0.01, maxValue: 5, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.keyMs = 0; // the key's mean square, smoothed over 20 ms
    this.alphaKey = 1 - Math.exp(-128 / (0.02 * sampleRate));
    this.gainDb = 0;
    this.heardUntil = 0; // the clock (blocks) the hold runs to
    this.blockNo = 0;
    this.reportEvery = Math.max(1, Math.round(sampleRate / 128 / 4));
    this.blocks = 0;
    // The key's floor: the quietest 20 ms level over the last FLOOR_SECONDS (two buckets).
    this.bucketBlocks = Math.max(1, Math.round((FLOOR_SECONDS / 2) * (sampleRate / 128)));
    this.bucketLeft = this.bucketBlocks;
    this.bucketMin = Infinity;
    this.prevMin = Infinity;
    this.keyFloorDb = -Infinity;
    this.warm = Math.round((0.2 * sampleRate) / 128); // the 20 ms view filling up is not a floor
  }

  process(inputs, outputs, parameters) {
    const signal = inputs[0];
    const key = inputs[1];
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const frames = output[0].length;
    const channels = Math.min(signal ? signal.length : 0, output.length);
    if (channels === 0) {
      for (let ch = 0; ch < output.length; ch++) output[ch].fill(0);
      return true;
    }
    // The key's level over this block.
    let sum = 0;
    const keyChannels = key ? key.length : 0;
    for (let ch = 0; ch < keyChannels; ch++) {
      const d = key[ch];
      for (let i = 0; i < frames; i++) sum += d[i] * d[i];
    }
    const blockMs = keyChannels ? sum / (keyChannels * frames) : 0;
    this.keyMs += (blockMs - this.keyMs) * this.alphaKey;
    const keyDb = 10 * Math.log10(this.keyMs + 1e-12);
    // The key's floor.
    if (this.warm > 0) {
      this.warm--;
      this.bucketMin = keyDb;
    } else if (keyDb < this.bucketMin) this.bucketMin = keyDb;
    if (--this.bucketLeft <= 0) {
      this.prevMin = this.bucketMin;
      this.bucketMin = keyDb;
      this.bucketLeft = this.bucketBlocks;
    }
    this.keyFloorDb = Math.min(this.prevMin, this.bucketMin);
    const depth = parameters.depth[0];
    const lift = parameters.lift[0];
    this.blockNo++;
    const heardNow = this.warm === 0 && keyDb > parameters.gate[0] && keyDb > this.keyFloorDb + parameters.keyMargin[0];
    if (heardNow) this.heardUntil = this.blockNo + Math.round((parameters.hold[0] * sampleRate) / 128);
    const heard = heardNow || this.blockNo < this.heardUntil;
    const wanted = depth > 0 || lift > 0 ? (heard ? -depth : lift) : 0;
    const tc = wanted < this.gainDb ? parameters.attack[0] : parameters.release[0];
    const from = this.gainDb;
    this.gainDb += (wanted - this.gainDb) * (1 - Math.exp(-frames / (tc * sampleRate)));
    const g0 = Math.pow(10, from / 20);
    const g1 = Math.pow(10, this.gainDb / 20);
    const dg = (g1 - g0) / frames;
    for (let ch = 0; ch < channels; ch++) {
      const d = signal[ch];
      const o = output[ch];
      let g = g0;
      for (let i = 0; i < frames; i++) {
        o[i] = d[i] * g;
        g += dg;
      }
    }
    if (++this.blocks >= this.reportEvery) {
      this.blocks = 0;
      this.port.postMessage({ type: 'duck', gainDb: this.gainDb, keyDb, keyFloorDb: this.keyFloorDb });
    }
    return true;
  }
}

registerProcessor('sv-ducker', SvDuckerProcessor);
