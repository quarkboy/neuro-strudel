export interface AudioFrame {
  frequencyData: Uint8Array<ArrayBuffer>;
  timeDomainData: Float32Array<ArrayBuffer>;
  bars: Float32Array<ArrayBuffer>;
  peaks: Float32Array<ArrayBuffer>;
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  rms: number;
  peak: number;
  spectralCentroid: number;
  beatPulse: boolean;
  beatEnergy: number;
  isActive: boolean;
}

export interface FrequencyBands {
  subBass: number;
  bass: number;
  mid: number;
  high: number;
  spectralCentroid: number;
}

const DEFAULT_FFT_SIZE = 2048;
const DEFAULT_SAMPLE_RATE = 44100;
const BAR_COUNT = 64;
const BEAT_COOLDOWN_MS = 115;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Computes normalized energy across musical frequency bands and normalized spectral centroid.
 */
export function computeFrequencyBands(
  frequencyData: Uint8Array,
  sampleRate = DEFAULT_SAMPLE_RATE,
  fftSize = DEFAULT_FFT_SIZE,
): FrequencyBands {
  const binCount = frequencyData.length;
  if (binCount === 0 || sampleRate <= 0 || fftSize <= 0) {
    return { subBass: 0, bass: 0, mid: 0, high: 0, spectralCentroid: 0 };
  }

  const hzPerBin = sampleRate / fftSize;

  let subSum = 0;
  let subCount = 0;
  let bassSum = 0;
  let bassCount = 0;
  let midSum = 0;
  let midCount = 0;
  let highSum = 0;
  let highCount = 0;

  let weightedFreqSum = 0;
  let magSum = 0;

  for (let i = 0; i < binCount; i++) {
    const mag = frequencyData[i] / 255;
    const freq = i * hzPerBin;

    weightedFreqSum += mag * freq;
    magSum += mag;

    if (freq >= 20 && freq < 80) {
      subSum += mag;
      subCount++;
    } else if (freq >= 80 && freq < 250) {
      bassSum += mag;
      bassCount++;
    } else if (freq >= 250 && freq < 2000) {
      midSum += mag;
      midCount++;
    } else if (freq >= 2000 && freq <= 12000) {
      highSum += mag;
      highCount++;
    }
  }

  const subBass = clamp01(subCount > 0 ? subSum / subCount : 0);
  const bass = clamp01(bassCount > 0 ? bassSum / bassCount : 0);
  const mid = clamp01(midCount > 0 ? midSum / midCount : 0);
  const high = clamp01(highCount > 0 ? highSum / highCount : 0);

  const nyquist = sampleRate * 0.5;
  const centroidHz = magSum > 1e-6 ? weightedFreqSum / magSum : 0;
  const spectralCentroid = clamp01(nyquist > 0 ? centroidHz / nyquist : 0);

  return { subBass, bass, mid, high, spectralCentroid };
}

/**
 * Projects linear FFT bins onto logarithmically spaced visualizer bars in [0, 1].
 */
export function mapLogSpectrumBars(
  frequencyData: Uint8Array,
  outBars: Float32Array,
  smoothing = 0.38,
): void {
  const barCount = outBars.length;
  const binCount = frequencyData.length;
  if (barCount === 0) return;
  if (binCount === 0) {
    outBars.fill(0);
    return;
  }

  const alpha = clamp01(smoothing);
  const minBin = 1;
  const maxBin = Math.max(2, Math.floor(binCount * 0.72));
  const ratio = maxBin / minBin;

  for (let i = 0; i < barCount; i++) {
    const t0 = i / barCount;
    const t1 = (i + 1) / barCount;
    const startBin = Math.max(minBin, Math.floor(minBin * Math.pow(ratio, t0)));
    const endBin = Math.max(startBin + 1, Math.min(binCount, Math.ceil(minBin * Math.pow(ratio, t1))));

    let sum = 0;
    let peak = 0;
    for (let b = startBin; b < endBin; b++) {
      const val = frequencyData[b] / 255;
      sum += val;
      if (val > peak) peak = val;
    }
    const avg = sum / (endBin - startBin);
    const target = clamp01(avg * 0.55 + peak * 0.45);
    outBars[i] = clamp01(outBars[i] + (target - outBars[i]) * (1 - alpha));
  }
}

/**
 * Zero-allocation per-frame Web Audio analyser sampler with adaptive beat onset detection.
 */
export class AudioFrameAnalyzer {
  private readonly frequencyData: Uint8Array<ArrayBuffer>;
  private readonly timeDomainData: Float32Array<ArrayBuffer>;
  private readonly bars: Float32Array<ArrayBuffer>;
  private readonly peaks: Float32Array<ArrayBuffer>;

  private rollingLowEnergy = 0.08;
  private lastBeatMs = -Infinity;
  private beatEnergy = 0;
  private lastSampleMs = 0;

  constructor(fftSize = DEFAULT_FFT_SIZE) {
    this.frequencyData = new Uint8Array(Math.max(32, fftSize >> 1));
    this.timeDomainData = new Float32Array(Math.max(64, fftSize));
    this.bars = new Float32Array(BAR_COUNT);
    this.peaks = new Float32Array(BAR_COUNT);
  }

  sample(analyser: AnalyserNode | null, nowMs: number, isPlaying: boolean): AudioFrame {
    const dtMs = this.lastSampleMs > 0 ? Math.max(1, Math.min(100, nowMs - this.lastSampleMs)) : 16.67;
    this.lastSampleMs = nowMs;
    const decayFactor = Math.exp(-dtMs / 160);
    const peakFall = (dtMs / 1000) * 0.52;

    if (!analyser) {
      this.decayTowardIdle(decayFactor, peakFall);
      return {
        frequencyData: this.frequencyData,
        timeDomainData: this.timeDomainData,
        bars: this.bars,
        peaks: this.peaks,
        subBass: 0,
        bass: 0,
        mid: 0,
        high: 0,
        rms: 0,
        peak: 0,
        spectralCentroid: 0,
        beatPulse: false,
        beatEnergy: this.beatEnergy,
        isActive: false,
      };
    }

    const freqLen = Math.min(this.frequencyData.length, analyser.frequencyBinCount || this.frequencyData.length);
    const freqSlice =
      freqLen === this.frequencyData.length
        ? this.frequencyData
        : this.frequencyData.subarray(0, freqLen);

    analyser.getByteFrequencyData(freqSlice);
    analyser.getFloatTimeDomainData(this.timeDomainData);

    let sumSquares = 0;
    let peakSample = 0;
    for (let i = 0; i < this.timeDomainData.length; i++) {
      const sample = Math.abs(this.timeDomainData[i]);
      sumSquares += sample * sample;
      if (sample > peakSample) peakSample = sample;
    }

    const rms = clamp01(Math.sqrt(sumSquares / this.timeDomainData.length));
    const peak = clamp01(peakSample);
    const sampleRate = analyser.context?.sampleRate ?? DEFAULT_SAMPLE_RATE;
    const fftSize = analyser.fftSize || DEFAULT_FFT_SIZE;
    const bands = computeFrequencyBands(freqSlice, sampleRate, fftSize);

    const silent = rms < 0.002 && peak < 0.004 && bands.subBass + bands.bass + bands.mid < 0.015;
    if (silent && !isPlaying) {
      this.decayTowardIdle(decayFactor, peakFall);
      return {
        frequencyData: this.frequencyData,
        timeDomainData: this.timeDomainData,
        bars: this.bars,
        peaks: this.peaks,
        subBass: 0,
        bass: 0,
        mid: 0,
        high: 0,
        rms: 0,
        peak: 0,
        spectralCentroid: 0,
        beatPulse: false,
        beatEnergy: this.beatEnergy,
        isActive: false,
      };
    }

    mapLogSpectrumBars(freqSlice, this.bars, 0.35);

    for (let i = 0; i < this.bars.length; i++) {
      if (this.bars[i] >= this.peaks[i]) {
        this.peaks[i] = this.bars[i];
      } else {
        this.peaks[i] = Math.max(this.bars[i], this.peaks[i] - peakFall);
      }
    }

    const lowEnergy = bands.subBass * 0.65 + bands.bass * 0.35;
    let beatPulse = false;

    if (
      lowEnergy > this.rollingLowEnergy * 1.32 &&
      lowEnergy > 0.18 &&
      nowMs - this.lastBeatMs >= BEAT_COOLDOWN_MS
    ) {
      beatPulse = true;
      this.lastBeatMs = nowMs;
      this.beatEnergy = 1.0;
    } else {
      this.beatEnergy = clamp01(this.beatEnergy * decayFactor);
    }

    // Update adaptive baseline after check so transients stand out
    this.rollingLowEnergy = this.rollingLowEnergy * 0.92 + lowEnergy * 0.08;

    return {
      frequencyData: this.frequencyData,
      timeDomainData: this.timeDomainData,
      bars: this.bars,
      peaks: this.peaks,
      subBass: bands.subBass,
      bass: bands.bass,
      mid: bands.mid,
      high: bands.high,
      rms,
      peak,
      spectralCentroid: bands.spectralCentroid,
      beatPulse,
      beatEnergy: this.beatEnergy,
      isActive: !silent || isPlaying,
    };
  }

  private decayTowardIdle(decayFactor: number, peakFall: number): void {
    for (let i = 0; i < this.bars.length; i++) {
      this.bars[i] *= decayFactor;
      if (this.bars[i] < 0.001) this.bars[i] = 0;
      this.peaks[i] = Math.max(this.bars[i], this.peaks[i] - peakFall);
    }
    this.timeDomainData.fill(0);
    this.beatEnergy = clamp01(this.beatEnergy * decayFactor);
    this.rollingLowEnergy = this.rollingLowEnergy * 0.96 + 0.08 * 0.04;
  }
}
