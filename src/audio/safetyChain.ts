import { getAudioContext, getSuperdoughAudioController, initAudio } from '@strudel/webaudio';

export interface AudioMetrics {
  rms: number;
  peak: number;
  limiterReductionDb: number;
  isLimiting: boolean;
  contextState: AudioContextState;
}

export interface AudioSafetyDependencies {
  getAudioContext: () => AudioContext;
  getController: () => {
    output: {
      destinationGain: GainNode | null;
      initializeAudio?: () => void;
    };
  };
  initAudio: () => Promise<void>;
}

const DEFAULT_VOLUME = 0.8;
const LIMITER_THRESHOLD_DB = -1.0;
const LIMITER_KNEE_DB = 0.0;
const LIMITER_RATIO = 20.0;
const LIMITER_ATTACK_S = 0.002;
const LIMITER_RELEASE_S = 0.08;
const ANALYSER_FFT_SIZE = 2048;

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export class AudioSafetyChain {
  private readonly deps: AudioSafetyDependencies;
  private audioContext: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private timeDomainBuffer: Float32Array<ArrayBuffer> | null = null;

  private connectedSources = new WeakSet<AudioNode>();
  private patchedOutputs = new WeakSet<object>();
  private chainInstalled = false;

  private volume = DEFAULT_VOLUME;
  private preMuteVolume = DEFAULT_VOLUME;
  private muted = false;

  constructor(deps?: Partial<AudioSafetyDependencies>) {
    this.deps = {
      getAudioContext: deps?.getAudioContext ?? getAudioContext,
      getController: deps?.getController ?? getSuperdoughAudioController,
      initAudio: deps?.initAudio ?? (() => initAudio()),
    };
  }

  /**
   * Ensures masterGain -> limiter -> analyser -> destination exists for the active AudioContext,
   * and routes superdough's destinationGain through it. Idempotent across StrictMode remounts.
   */
  install(): void {
    const ac = this.deps.getAudioContext();

    if (!this.chainInstalled || this.audioContext !== ac) {
      this.audioContext = ac;
      this.masterGain = ac.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      this.limiter = ac.createDynamicsCompressor();
      this.limiter.threshold.value = LIMITER_THRESHOLD_DB;
      this.limiter.knee.value = LIMITER_KNEE_DB;
      this.limiter.ratio.value = LIMITER_RATIO;
      this.limiter.attack.value = LIMITER_ATTACK_S;
      this.limiter.release.value = LIMITER_RELEASE_S;

      this.analyser = ac.createAnalyser();
      this.analyser.fftSize = ANALYSER_FFT_SIZE;
      this.analyser.smoothingTimeConstant = 0.8;
      this.timeDomainBuffer = new Float32Array(this.analyser.fftSize);

      this.masterGain.connect(this.limiter);
      this.limiter.connect(this.analyser);
      this.analyser.connect(ac.destination);

      this.connectedSources = new WeakSet<AudioNode>();
      this.chainInstalled = true;
    }

    this.attachSuperdoughOutput();
  }

  /**
   * Re-routes SuperdoughOutput.destinationGain into our masterGain instead of raw destination.
   * Also wraps initializeAudio() so any superdough reset() preserves the safety chain.
   */
  attachSuperdoughOutput(): void {
    const controller = this.deps.getController();
    const output = controller?.output;
    if (!output) return;

    if (typeof output.initializeAudio === 'function' && !this.patchedOutputs.has(output)) {
      const originalInit = output.initializeAudio.bind(output);
      output.initializeAudio = () => {
        originalInit();
        if (output.destinationGain) {
          this.connectSource(output.destinationGain, true);
        }
      };
      this.patchedOutputs.add(output);
    }

    if (output.destinationGain) {
      this.connectSource(output.destinationGain, true);
    }
  }

  /**
   * Connects an arbitrary AudioNode into the master safety chain.
   * When disconnectExisting is true, detaches direct destination connections first.
   */
  connectSource(node: AudioNode, disconnectExisting = false): void {
    if (!this.masterGain) {
      this.install();
    }
    if (!this.masterGain || this.connectedSources.has(node)) {
      return;
    }
    if (disconnectExisting) {
      try {
        node.disconnect();
      } catch {
        // Ignore if node had no active connections
      }
    }
    node.connect(this.masterGain);
    this.connectedSources.add(node);
  }

  async armAudio(): Promise<AudioContextState> {
    this.install();
    const ac = this.audioContext ?? this.deps.getAudioContext();
    await this.deps.initAudio();
    if (ac.state === 'suspended') {
      await ac.resume();
    }
    this.attachSuperdoughOutput();
    this.applyGainNow(this.muted ? 0 : this.volume);
    return ac.state;
  }

  setMasterVolume(value: number): number {
    const clamped = clampVolume(value);
    this.volume = clamped;
    if (clamped > 0) {
      this.preMuteVolume = clamped;
    }
    if (clamped > 0 && this.muted) {
      this.muted = false;
    }
    this.applyGainSmooth(this.muted ? 0 : this.volume);
    return this.volume;
  }

  getMasterVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): boolean {
    this.muted = muted;
    if (!muted && this.volume === 0) {
      this.volume = this.preMuteVolume > 0 ? this.preMuteVolume : DEFAULT_VOLUME;
    }
    this.applyGainSmooth(this.muted ? 0 : this.volume);
    return this.muted;
  }

  panicMute(onStopPlayback?: () => void): void {
    if (this.volume > 0) {
      this.preMuteVolume = this.volume;
    }
    this.muted = true;
    this.applyGainImmediateZero();
    onStopPlayback?.();
  }

  getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  getContextState(): AudioContextState {
    if (this.audioContext) {
      return this.audioContext.state;
    }
    try {
      return this.deps.getAudioContext().state;
    } catch {
      return 'suspended';
    }
  }

  getMetrics(): AudioMetrics {
    const contextState = this.getContextState();
    if (!this.analyser || !this.timeDomainBuffer || !this.limiter) {
      return {
        rms: 0,
        peak: 0,
        limiterReductionDb: 0,
        isLimiting: false,
        contextState,
      };
    }

    this.analyser.getFloatTimeDomainData(this.timeDomainBuffer);
    let sumSquares = 0;
    let peak = 0;
    for (let i = 0; i < this.timeDomainBuffer.length; i++) {
      const sample = Math.abs(this.timeDomainBuffer[i]);
      sumSquares += sample * sample;
      if (sample > peak) {
        peak = sample;
      }
    }

    const rms = Math.sqrt(sumSquares / this.timeDomainBuffer.length);
    const reduction = Number.isFinite(this.limiter.reduction) ? this.limiter.reduction : 0;

    return {
      rms: Math.min(1, rms),
      peak: Math.min(1, peak),
      limiterReductionDb: reduction,
      isLimiting: reduction < -0.5,
      contextState,
    };
  }

  private applyGainSmooth(target: number): void {
    if (!this.masterGain || !this.audioContext) return;
    const now = this.audioContext.currentTime;
    this.masterGain.gain.setTargetAtTime(target, now, 0.015);
  }

  private applyGainNow(target: number): void {
    if (!this.masterGain || !this.audioContext) return;
    const now = this.audioContext.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(target, now);
  }

  private applyGainImmediateZero(): void {
    if (!this.masterGain || !this.audioContext) return;
    const now = this.audioContext.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(0, now);
    this.masterGain.gain.value = 0;
  }
}

export const audioSafetyChain = new AudioSafetyChain();
