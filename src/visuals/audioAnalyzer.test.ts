import { describe, expect, it } from 'vitest';
import {
  AudioFrameAnalyzer,
  computeFrequencyBands,
  mapLogSpectrumBars,
} from './audioAnalyzer';

function createMockAnalyser(options: {
  freqFill: (arr: Uint8Array) => void;
  timeFill: (arr: Float32Array) => void;
  sampleRate?: number;
  fftSize?: number;
}): AnalyserNode {
  const fftSize = options.fftSize ?? 2048;
  return {
    fftSize,
    frequencyBinCount: fftSize / 2,
    context: { sampleRate: options.sampleRate ?? 44100 },
    getByteFrequencyData: (arr: Uint8Array) => options.freqFill(arr),
    getFloatTimeDomainData: (arr: Float32Array) => options.timeFill(arr),
  } as unknown as AnalyserNode;
}

describe('audioAnalyzer', () => {
  it('separates low, mid, and high frequency energy cleanly', () => {
    const bins = new Uint8Array(1024);
    // Boost sub-bass / bass bins (~43-172 Hz at 44100/2048 ~= 21.5 Hz/bin -> bins 1..8)
    for (let i = 1; i <= 8; i++) bins[i] = 220;
    // Keep mids quiet, moderate highs around bin 200 (~4.3 kHz)
    for (let i = 190; i <= 210; i++) bins[i] = 100;

    const bands = computeFrequencyBands(bins, 44100, 2048);
    expect(bands.subBass).toBeGreaterThan(0.7);
    expect(bands.bass).toBeGreaterThan(0.5);
    expect(bands.mid).toBe(0);
    expect(bands.high).toBeGreaterThan(0);
    expect(bands.spectralCentroid).toBeGreaterThanOrEqual(0);
    expect(bands.spectralCentroid).toBeLessThanOrEqual(1);
  });

  it('projects spectrum bins onto 64 bounded log-spaced bars', () => {
    const bins = new Uint8Array(1024);
    bins.fill(180);
    const out = new Float32Array(64);
    mapLogSpectrumBars(bins, out, 0);

    for (let i = 0; i < out.length; i++) {
      expect(Number.isFinite(out[i])).toBe(true);
      expect(out[i]).toBeGreaterThan(0.65);
      expect(out[i]).toBeLessThanOrEqual(1);
    }
  });

  it('detects beat onsets, enforces cooldown, and decays peaks on drop/silence', () => {
    const analyzer = new AudioFrameAnalyzer(2048);
    let bassByte = 30;
    let timeAmp = 0.05;

    const mockAnalyser = createMockAnalyser({
      freqFill: (arr) => {
        arr.fill(0);
        for (let i = 1; i <= 10; i++) arr[i] = bassByte;
      },
      timeFill: (arr) => {
        for (let i = 0; i < arr.length; i++) {
          arr[i] = i % 2 === 0 ? timeAmp : -timeAmp;
        }
      },
    });

    // Warm up baseline with gentle level
    analyzer.sample(mockAnalyser, 1000, true);

    // Sudden kick transient triggers beatPulse
    bassByte = 245;
    timeAmp = 0.8;
    const hit = analyzer.sample(mockAnalyser, 1150, true);
    expect(hit.beatPulse).toBe(true);
    expect(hit.beatEnergy).toBe(1);
    expect(hit.isActive).toBe(true);
    const barPeakAfterHit = hit.peaks[4];
    expect(barPeakAfterHit).toBeGreaterThan(0.5);

    // Another spike 50 ms later must NOT double-trigger due to 115 ms cooldown
    const tooSoon = analyzer.sample(mockAnalyser, 1200, true);
    expect(tooSoon.beatPulse).toBe(false);
    const barPeakBeforeDrop = tooSoon.peaks[4];

    // Drop signal to silence; peaks should remain >= bars and decay gracefully
    bassByte = 0;
    timeAmp = 0;
    const quiet = analyzer.sample(mockAnalyser, 1300, false);
    expect(quiet.isActive).toBe(false);
    expect(quiet.peaks[4]).toBeGreaterThanOrEqual(quiet.bars[4]);
    expect(quiet.peaks[4]).toBeLessThan(barPeakBeforeDrop);

    // Null analyser handles safely
    const noAnalyser = analyzer.sample(null, 1400, false);
    expect(noAnalyser.isActive).toBe(false);
    expect(noAnalyser.rms).toBe(0);
  });
});
