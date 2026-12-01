import { describe, expect, it, vi } from 'vitest';

vi.mock('@strudel/webaudio', () => ({
  getAudioContext: vi.fn(),
  getSuperdoughAudioController: vi.fn(),
  initAudio: vi.fn(async () => {}),
}));

import { AudioSafetyChain } from './safetyChain';

function createMockAudioEnv(sampleData?: number[]) {
  const connections: Array<[unknown, unknown]> = [];
  const destination = { id: 'audio-destination' } as unknown as AudioDestinationNode;

  const makeNode = (extra: Record<string, unknown> = {}) => {
    const node: Record<string, unknown> = {
      connect: vi.fn((target: unknown) => {
        connections.push([node, target]);
        return target;
      }),
      disconnect: vi.fn(),
      ...extra,
    };
    return node;
  };

  const makeAudioParam = (initial = 1) => ({
    value: initial,
    setValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    setTargetAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    cancelScheduledValues: vi.fn(),
  });

  // Helper to satisfy circular ref in mock
  const param = makeAudioParam(1);

  const destinationGain = makeNode({ gain: makeAudioParam(1) }) as unknown as GainNode;
  const masterGainRef = makeNode({
    gain: {
      value: 0.8,
      setValueAtTime: vi.fn(function (this: { value: number }, val: number) {
        this.value = val;
      }),
      setTargetAtTime: vi.fn(function (this: { value: number }, val: number) {
        this.value = val;
      }),
      cancelScheduledValues: vi.fn(),
    },
  });

  const limiterRef = makeNode({
    threshold: { value: 0 },
    knee: { value: 0 },
    ratio: { value: 1 },
    attack: { value: 0 },
    release: { value: 0 },
    reduction: -2.4,
  });

  const samples = sampleData ?? new Array(2048).fill(0).map((_, i) => (i % 2 === 0 ? 0.5 : -0.25));
  const analyserRef = makeNode({
    fftSize: 2048,
    smoothingTimeConstant: 0.8,
    getFloatTimeDomainData: vi.fn((arr: Float32Array) => {
      for (let i = 0; i < arr.length; i++) {
        arr[i] = samples[i % samples.length];
      }
    }),
  });

  let contextState: AudioContextState = 'suspended';
  const ac = {
    get state() {
      return contextState;
    },
    currentTime: 12.5,
    destination,
    resume: vi.fn(async () => {
      contextState = 'running';
    }),
    createGain: vi.fn(() => masterGainRef),
    createDynamicsCompressor: vi.fn(() => limiterRef),
    createAnalyser: vi.fn(() => analyserRef),
  } as unknown as AudioContext;

  const output = {
    destinationGain,
    initializeAudio: vi.fn(),
  };

  return {
    ac,
    output,
    connections,
    destination,
    destinationGain,
    masterGainRef,
    limiterRef,
    analyserRef,
  };
}

describe('AudioSafetyChain', () => {
  it('wires destinationGain -> masterGain -> limiter -> analyser -> destination idempotently', () => {
    const env = createMockAudioEnv();
    const chain = new AudioSafetyChain({
      getAudioContext: () => env.ac,
      getController: () => ({ output: env.output }),
      initAudio: vi.fn(async () => {}),
    });

    chain.install();
    chain.install();

    expect(env.ac.createGain).toHaveBeenCalledTimes(1);
    expect(env.ac.createDynamicsCompressor).toHaveBeenCalledTimes(1);
    expect(env.ac.createAnalyser).toHaveBeenCalledTimes(1);

    expect(env.destinationGain.disconnect).toHaveBeenCalledTimes(1);
    expect(env.connections).toEqual([
      [env.masterGainRef, env.limiterRef],
      [env.limiterRef, env.analyserRef],
      [env.analyserRef, env.destination],
      [env.destinationGain, env.masterGainRef],
    ]);
  });

  it('clamps master volume to [0, 1] and restores pre-mute volume on unmute', () => {
    const env = createMockAudioEnv();
    const chain = new AudioSafetyChain({
      getAudioContext: () => env.ac,
      getController: () => ({ output: env.output }),
      initAudio: vi.fn(async () => {}),
    });

    chain.install();

    expect(chain.setMasterVolume(1.75)).toBe(1);
    expect(chain.setMasterVolume(-0.4)).toBe(0);
    expect(chain.setMasterVolume(0.65)).toBe(0.65);

    chain.setMuted(true);
    expect(chain.isMuted()).toBe(true);
    expect((env.masterGainRef.gain as { value: number }).value).toBe(0);

    chain.setMuted(false);
    expect(chain.isMuted()).toBe(false);
    expect(chain.getMasterVolume()).toBe(0.65);
    expect((env.masterGainRef.gain as { value: number }).value).toBe(0.65);
  });

  it('zeros master gain and invokes stop callback on panicMute', () => {
    const env = createMockAudioEnv();
    const chain = new AudioSafetyChain({
      getAudioContext: () => env.ac,
      getController: () => ({ output: env.output }),
      initAudio: vi.fn(async () => {}),
    });
    chain.install();

    const stopSpy = vi.fn();
    chain.panicMute(stopSpy);

    expect(chain.isMuted()).toBe(true);
    expect((env.masterGainRef.gain as { value: number }).value).toBe(0);
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });

  it('computes rms, peak, and limiter activity in getMetrics()', async () => {
    const env = createMockAudioEnv([0.5, -0.25]);
    const chain = new AudioSafetyChain({
      getAudioContext: () => env.ac,
      getController: () => ({ output: env.output }),
      initAudio: vi.fn(async () => {}),
    });

    await chain.armAudio();
    const metrics = chain.getMetrics();

    expect(metrics.contextState).toBe('running');
    expect(metrics.peak).toBeCloseTo(0.5, 4);
    expect(metrics.rms).toBeGreaterThan(0.35);
    expect(metrics.limiterReductionDb).toBe(-2.4);
    expect(metrics.isLimiting).toBe(true);
  });
});
