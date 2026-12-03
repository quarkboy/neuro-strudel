import { describe, expect, it, vi } from 'vitest';
import type { VisualAccentColor, VisualPreset } from '../neuro/actions';
import { VisualizerEngine, type VisualizerRenderState } from './visualizerEngine';

function createMockCanvasContext(): CanvasRenderingContext2D {
  const gradientMock = { addColorStop: vi.fn() };
  return {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    globalAlpha: 1,
    font: '12px sans-serif',
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    fillText: vi.fn(),
    createLinearGradient: vi.fn(() => gradientMock),
    createRadialGradient: vi.fn(() => gradientMock),
  } as unknown as CanvasRenderingContext2D;
}

function createMockAnalyser(): AnalyserNode {
  return {
    fftSize: 2048,
    frequencyBinCount: 1024,
    context: { sampleRate: 44100 },
    getByteFrequencyData: (arr: Uint8Array) => {
      for (let i = 0; i < arr.length; i++) {
        arr[i] = i < 20 ? 210 : i < 120 ? 120 : 45;
      }
    },
    getFloatTimeDomainData: (arr: Float32Array) => {
      for (let i = 0; i < arr.length; i++) {
        arr[i] = Math.sin(i * 0.08) * 0.45;
      }
    },
  } as unknown as AnalyserNode;
}

describe('VisualizerEngine', () => {
  it('renders every preset and accent combination cleanly in idle and active audio modes', () => {
    const engine = new VisualizerEngine();
    const ctx = createMockCanvasContext();
    const analyser = createMockAnalyser();

    const presets: VisualPreset[] = ['cyber', 'orbital', 'ribbon', 'minimal'];
    const accents: VisualAccentColor[] = ['magenta', 'cyan', 'gold', 'violet'];

    const baseState: Omit<VisualizerRenderState, 'preset' | 'accentColor'> = {
      isPlaying: true,
      bpm: 124,
      layers: [
        { name: 'drums', state: 'active', expression: 's("bd*4")', startLine: 1, endLine: 1, annotated: true },
        { name: 'vocal_hook', state: 'active', expression: 's("vocal_hook")', startLine: 2, endLine: 2, annotated: true },
        { name: 'bass', state: 'muted', expression: 'note("c2")', startLine: 3, endLine: 3, annotated: true },
        { name: 'lead', state: 'solo', expression: 'note("g4")', startLine: 4, endLine: 4, annotated: true },
      ],
      telemetry: {
        bpm: 124,
        cpm: 31,
        totalEventsPerCycle: 16,
        activeLayerCount: 3,
        mutedLayerCount: 1,
        isSilent: false,
        warnings: [],
        layers: [
          { name: 'drums', state: 'active', eventsPerCycle: 8, sounds: ['bd'], unresolvedSounds: [], pitchRange: null, maxGain: 0.8 },
          { name: 'vocal_hook', state: 'active', eventsPerCycle: 1, sounds: ['vocal_hook'], unresolvedSounds: [], pitchRange: null, maxGain: 0.95 },
        ],
      },
    };

    engine.triggerImpulse(1.0);

    let tick = 1000;
    for (const preset of presets) {
      for (const accentColor of accents) {
        // Active render at stage resolution
        expect(() =>
          engine.render(ctx, 1280, 720, analyser, { ...baseState, preset, accentColor }, tick),
        ).not.toThrow();
        tick += 16;

        // Idle render at compact studio deck resolution
        expect(() =>
          engine.render(
            ctx,
            800,
            172,
            null,
            { ...baseState, isPlaying: false, preset, accentColor },
            tick,
          ),
        ).not.toThrow();
        tick += 16;
      }
    }

    // Guards against zero-sized layout
    expect(() =>
      engine.render(ctx, 0, 0, null, { ...baseState, preset: 'cyber', accentColor: 'magenta' }, tick),
    ).not.toThrow();
  });
});
