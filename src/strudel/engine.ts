import { StrudelMirror, type StrudelReplState } from '@strudel/codemirror';
import { evalScope } from '@strudel/core';
import { registerSoundfonts } from '@strudel/soundfonts';
import { transpiler } from '@strudel/transpiler';
import {
  aliasBank,
  getAudioContext,
  registerSynthSounds,
  samples,
  soundMap,
  webaudioOutput,
} from '@strudel/webaudio';
import { audioSafetyChain } from '../audio/safetyChain';
import { formatDiagnosticText, type EvaluationDiagnostic } from './diagnostics';
import { dryRunEvaluate, type DryRunResult } from './evaluator';
import { CodeHistoryStack } from './history';
import {
  formatNumberedCode,
  parseDocument,
  patchCode as patchCodeText,
  setLayerState as mutateLayerState,
  setTempoInCode,
  upsertLayer as mutateUpsertLayer,
  type LayerBlock,
  type LayerState,
} from './layerManager';
import type { MusicalTelemetry } from './telemetry';

export type LogLevel = 'info' | 'success' | 'warning' | 'error';

export interface StudioLogEntry {
  id: number;
  timestamp: string;
  level: LogLevel;
  source: string;
  message: string;
}

export interface EngineStateSnapshot {
  started: boolean;
  pending: boolean;
  isDirty: boolean;
  code: string;
  activeCode: string;
  error: Error | undefined;
}

export interface SamplePackStatus {
  synths: boolean;
  soundfonts: 'loading' | 'ready' | 'failed';
  dirtSamples: 'loading' | 'ready' | 'failed';
  drumMachines: 'loading' | 'ready' | 'failed';
  loadedSoundCount: number;
}

export interface HistoryStateSnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

export interface StudioSnapshot {
  code: string;
  numberedCode: string;
  isPlaying: boolean;
  bpm: number | null;
  layers: LayerBlock[];
  telemetry: MusicalTelemetry | null;
  diagnostic: EvaluationDiagnostic | null;
  history: HistoryStateSnapshot;
}

export interface StrudelEngineCallbacks {
  onStateChange?: (state: EngineStateSnapshot) => void;
  onLog?: (level: LogLevel, source: string, message: string) => void;
  onSamplePackStatusChange?: (status: SamplePackStatus) => void;
  onTelemetryChange?: (telemetry: MusicalTelemetry | null) => void;
  onDiagnosticChange?: (diagnostic: EvaluationDiagnostic | null) => void;
  onLayersChange?: (layers: LayerBlock[]) => void;
  onHistoryChange?: (history: HistoryStateSnapshot) => void;
}

export class StrudelStudioEngine {
  private mirror: StrudelMirror | null = null;
  private rootContainer: HTMLElement | null = null;
  private callbacks: StrudelEngineCallbacks = {};
  private samplePackStatus: SamplePackStatus = {
    synths: false,
    soundfonts: 'loading',
    dirtSamples: 'loading',
    drumMachines: 'loading',
    loadedSoundCount: 0,
  };

  private history = new CodeHistoryStack();
  private latestTelemetry: MusicalTelemetry | null = null;
  private activeDiagnostic: EvaluationDiagnostic | null = null;
  private latestLayers: LayerBlock[] = [];
  private currentCode = '';
  private pendingHistoryLabel: string | null = null;
  private skipNextHistoryPush = false;
  private isPlaying = false;
  private isDestroyed = false;

  mount(container: HTMLElement, initialCode: string, callbacks: StrudelEngineCallbacks = {}): void {
    this.destroy();
    this.isDestroyed = false;
    this.rootContainer = container;
    this.callbacks = callbacks;
    this.currentCode = initialCode;
    this.history.reset(initialCode, 'Initial sketch');
    this.latestLayers = parseDocument(initialCode).layers;
    this.latestTelemetry = null;
    this.activeDiagnostic = null;

    container.innerHTML = '';
    this.emitHistory();
    this.callbacks.onLayersChange?.(this.latestLayers);

    const updateSoundCount = () => {
      try {
        const dict = soundMap.get();
        this.samplePackStatus.loadedSoundCount = dict ? Object.keys(dict).length : 0;
      } catch {
        // Ignore if soundMap is unavailable
      }
      this.callbacks.onSamplePackStatusChange?.({ ...this.samplePackStatus });
    };

    const prebake = async () => {
      this.callbacks.onLog?.('info', 'strudel', 'Loading evaluation scope and synthesis modules...');

      await evalScope(
        import('@strudel/core'),
        import('@strudel/mini'),
        import('@strudel/webaudio'),
        import('@strudel/tonal'),
        import('@strudel/soundfonts'),
        import('@strudel/draw'),
      );

      registerSynthSounds();
      this.samplePackStatus.synths = true;
      updateSoundCount();
      this.callbacks.onLog?.('success', 'audio', 'Built-in Web Audio synths registered.');

      const tasks: Array<Promise<void>> = [
        Promise.resolve()
          .then(() => registerSoundfonts())
          .then(() => {
            this.samplePackStatus.soundfonts = 'ready';
            updateSoundCount();
            this.callbacks.onLog?.('success', 'samples', 'General MIDI soundfonts registered.');
          })
          .catch((err) => {
            this.samplePackStatus.soundfonts = 'failed';
            updateSoundCount();
            this.callbacks.onLog?.('warning', 'samples', `Soundfonts failed to load: ${formatError(err)}`);
          }),
        samples('github:tidalcycles/dirt-samples')
          .then(() => {
            this.samplePackStatus.dirtSamples = 'ready';
            updateSoundCount();
            this.callbacks.onLog?.('success', 'samples', 'Dirt-Samples map loaded.');
          })
          .catch((err) => {
            this.samplePackStatus.dirtSamples = 'failed';
            updateSoundCount();
            this.callbacks.onLog?.('warning', 'samples', `Dirt-Samples map unavailable: ${formatError(err)}`);
          }),
        samples('https://raw.githubusercontent.com/felixroos/dough-samples/main/tidal-drum-machines.json')
          .then(() =>
            aliasBank('https://strudel.cc/tidal-drum-machines-alias.json').catch(() => {}),
          )
          .then(() => {
            this.samplePackStatus.drumMachines = 'ready';
            updateSoundCount();
            this.callbacks.onLog?.('success', 'samples', 'Tidal Drum Machines map & aliases loaded.');
          })
          .catch((err) => {
            this.samplePackStatus.drumMachines = 'failed';
            updateSoundCount();
            this.callbacks.onLog?.('warning', 'samples', `Drum Machines map unavailable: ${formatError(err)}`);
          }),
        samples('https://raw.githubusercontent.com/felixroos/dough-samples/main/piano.json')
          .then(() => updateSoundCount())
          .catch(() => {}),
        samples('https://raw.githubusercontent.com/felixroos/dough-samples/main/vcsl.json')
          .then(() => updateSoundCount())
          .catch(() => {}),
      ];

      await Promise.allSettled(tasks);
    };

    this.mirror = new StrudelMirror({
      root: container,
      id: 'neuro-strudel-main',
      initialCode,
      prebake,
      transpiler,
      defaultOutput: webaudioOutput,
      getTime: () => getAudioContext().currentTime,
      bgFill: false,
      solo: true,
      beforeEval: async (ctx) => {
        if (audioSafetyChain.getContextState() !== 'running') {
          await audioSafetyChain.armAudio();
        } else {
          audioSafetyChain.install();
        }

        const candidateCode = ctx?.code ?? this.getCode();
        const dryRun = await dryRunEvaluate(candidateCode, {
          knownSounds: this.getKnownSoundKeys(),
        });

        this.latestLayers = dryRun.parsedDocument.layers;
        this.callbacks.onLayersChange?.(this.latestLayers);

        if (!dryRun.ok) {
          this.activeDiagnostic = dryRun.diagnostic;
          this.callbacks.onDiagnosticChange?.(dryRun.diagnostic);
          this.callbacks.onLog?.('error', 'guard', formatDiagnosticText(dryRun.diagnostic));
          throw new Error(dryRun.diagnostic.message);
        }

        this.activeDiagnostic = null;
        this.latestTelemetry = dryRun.telemetry;
        this.callbacks.onDiagnosticChange?.(null);
        this.callbacks.onTelemetryChange?.(dryRun.telemetry);

        if (this.skipNextHistoryPush) {
          this.skipNextHistoryPush = false;
        } else {
          const label = this.pendingHistoryLabel ?? 'Live eval';
          this.pendingHistoryLabel = null;
          if (this.history.push(candidateCode, label)) {
            this.emitHistory();
          }
        }
      },
      onUpdateState: (state: StrudelReplState) => {
        if (this.isDestroyed) return;
        this.isPlaying = state.started;
        this.currentCode = state.code;
        const parsed = parseDocument(state.code);
        this.latestLayers = parsed.layers;
        this.callbacks.onLayersChange?.(this.latestLayers);
        this.callbacks.onStateChange?.({
          started: state.started,
          pending: state.pending,
          isDirty: Boolean(state.isDirty),
          code: state.code,
          activeCode: state.activeCode,
          error: state.error,
        });
      },
      onEvalError: (err: Error) => {
        if (this.isDestroyed) return;
        if (!this.activeDiagnostic) {
          this.callbacks.onLog?.('error', 'eval', err.message || String(err));
        }
      },
    });

    try {
      this.mirror.setTheme('vscodeDark');
      this.mirror.setFontSize(14);
      this.mirror.setFontFamily("'JetBrains Mono', 'Fira Code', 'Cascadia Code', monospace");
    } catch (err) {
      this.callbacks.onLog?.('warning', 'editor', `Could not apply CodeMirror theme settings: ${formatError(err)}`);
    }

    this.callbacks.onLog?.('info', 'editor', 'StrudelMirror mounted with transactional evaluator.');
  }

  private getKnownSoundKeys(): string[] {
    try {
      const dict = soundMap.get();
      return dict ? Object.keys(dict) : [];
    } catch {
      return [];
    }
  }

  private emitHistory(): void {
    const state = this.history.getState();
    this.callbacks.onHistoryChange?.({
      canUndo: state.canUndo,
      canRedo: state.canRedo,
      undoLabel: state.undoLabel,
      redoLabel: state.redoLabel,
    });
  }

  async evaluate(): Promise<void> {
    if (!this.mirror) return;
    if (audioSafetyChain.getContextState() !== 'running') {
      await audioSafetyChain.armAudio();
    } else {
      audioSafetyChain.install();
    }
    this.callbacks.onLog?.('info', 'eval', 'Evaluating pattern...');
    await this.mirror.evaluate(true);
  }

  async stop(): Promise<void> {
    if (!this.mirror) return;
    await this.mirror.stop();
    this.isPlaying = false;
    this.callbacks.onLog?.('info', 'transport', 'Playback stopped.');
  }

  /**
   * Transactionally validates candidate code via dryRunEvaluate before mutating the editor or live audio.
   * If validation fails, the editor and active audio remain untouched and a structured diagnostic is returned.
   */
  async applyCodeTransaction(
    nextCode: string,
    label = 'Edit code',
    autostart = true,
  ): Promise<DryRunResult> {
    const dryRun = await dryRunEvaluate(nextCode, {
      knownSounds: this.getKnownSoundKeys(),
    });

    if (!dryRun.ok) {
      this.activeDiagnostic = dryRun.diagnostic;
      this.callbacks.onDiagnosticChange?.(dryRun.diagnostic);
      this.callbacks.onLog?.('error', 'transaction', formatDiagnosticText(dryRun.diagnostic));
      return dryRun;
    }

    this.activeDiagnostic = null;
    this.latestTelemetry = dryRun.telemetry;
    this.latestLayers = dryRun.parsedDocument.layers;
    this.callbacks.onDiagnosticChange?.(null);
    this.callbacks.onTelemetryChange?.(dryRun.telemetry);
    this.callbacks.onLayersChange?.(this.latestLayers);

    this.currentCode = nextCode;
    if (this.mirror) {
      this.mirror.setCode(nextCode);
      if (autostart) {
        this.pendingHistoryLabel = label;
        await this.mirror.evaluate(true);
      } else {
        if (this.history.push(nextCode, label)) {
          this.emitHistory();
        }
      }
    } else if (this.history.push(nextCode, label)) {
      this.emitHistory();
    }

    return dryRun;
  }

  async upsertLayer(
    name: string,
    expression: string,
    options: { comment?: string; state?: LayerState; autostart?: boolean } = {},
  ): Promise<DryRunResult> {
    const current = this.getCode();
    const mutation = mutateUpsertLayer(current, name, expression, {
      comment: options.comment,
      state: options.state,
    });

    if (!mutation.ok) {
      const parsed = parseDocument(current);
      const diagnostic: EvaluationDiagnostic = {
        kind: 'syntax',
        message: mutation.message,
        hints: ['Provide a valid Strudel pattern expression, e.g. s("bd sd").'],
      };
      this.activeDiagnostic = diagnostic;
      this.callbacks.onDiagnosticChange?.(diagnostic);
      return { ok: false, diagnostic, parsedDocument: parsed };
    }

    const result = await this.applyCodeTransaction(
      mutation.code,
      `Upsert layer "${name}"`,
      options.autostart ?? true,
    );
    if (result.ok) {
      this.callbacks.onLog?.('success', 'layer', mutation.message);
    }
    return result;
  }

  async setLayerState(
    name: string,
    action: 'active' | 'muted' | 'solo' | 'remove',
    autostart?: boolean,
  ): Promise<DryRunResult> {
    const current = this.getCode();
    const mutation = mutateLayerState(current, name, action);

    if (!mutation.ok) {
      const parsed = parseDocument(current);
      const diagnostic: EvaluationDiagnostic = {
        kind: 'runtime',
        message: mutation.message,
        hints: ['Check layer names via get_studio_state or the Layers sidebar.'],
      };
      return { ok: false, diagnostic, parsedDocument: parsed };
    }

    const shouldPlay = autostart ?? this.isPlaying;
    const result = await this.applyCodeTransaction(
      mutation.code,
      `Layer "${name}" -> ${action}`,
      shouldPlay,
    );
    if (result.ok) {
      this.callbacks.onLog?.('info', 'layer', mutation.message);
    }
    return result;
  }

  async setTempo(bpm: number, autostart?: boolean): Promise<DryRunResult> {
    const current = this.getCode();
    const mutation = setTempoInCode(current, bpm);
    if (!mutation.ok) {
      const parsed = parseDocument(current);
      return {
        ok: false,
        parsedDocument: parsed,
        diagnostic: {
          kind: 'runtime',
          message: mutation.message,
          hints: ['Supply a numeric BPM between 40 and 240.'],
        },
      };
    }

    const shouldPlay = autostart ?? this.isPlaying;
    const result = await this.applyCodeTransaction(
      mutation.code,
      `Tempo -> ${mutation.bpm} BPM`,
      shouldPlay,
    );
    if (result.ok) {
      this.callbacks.onLog?.('info', 'tempo', mutation.message);
    }
    return result;
  }

  async patchCode(search: string, replace: string, autostart = true): Promise<DryRunResult> {
    const current = this.getCode();
    const patched = patchCodeText(current, search, replace);
    if (!patched.ok) {
      const parsed = parseDocument(current);
      return {
        ok: false,
        parsedDocument: parsed,
        diagnostic: {
          kind: 'runtime',
          message: patched.message,
          hints: ['Read the current numbered code buffer and pass an exact, unique snippet for search.'],
        },
      };
    }

    return this.applyCodeTransaction(patched.code, 'Patch code', autostart);
  }

  async undo(): Promise<boolean> {
    const prev = this.history.undo();
    if (!prev) return false;
    this.emitHistory();
    await this.applyHistoryEntry(prev.code, `Undo (${prev.label})`);
    return true;
  }

  async redo(): Promise<boolean> {
    const next = this.history.redo();
    if (!next) return false;
    this.emitHistory();
    await this.applyHistoryEntry(next.code, `Redo (${next.label})`);
    return true;
  }

  private async applyHistoryEntry(code: string, logMessage: string): Promise<void> {
    this.currentCode = code;
    if (this.mirror) {
      this.mirror.setCode(code);
      if (this.isPlaying) {
        this.skipNextHistoryPush = true;
        await this.mirror.evaluate(true);
      } else {
        const dryRun = await dryRunEvaluate(code, { knownSounds: this.getKnownSoundKeys() });
        this.latestLayers = dryRun.parsedDocument.layers;
        this.callbacks.onLayersChange?.(this.latestLayers);
        if (dryRun.ok) {
          this.latestTelemetry = dryRun.telemetry;
          this.activeDiagnostic = null;
          this.callbacks.onTelemetryChange?.(dryRun.telemetry);
          this.callbacks.onDiagnosticChange?.(null);
        }
      }
    }
    this.callbacks.onLog?.('info', 'history', logMessage);
  }

  /**
   * Loads a starter sketch into the editor and resets undo history cleanly.
   */
  loadSketch(code: string, title: string): void {
    this.currentCode = code;
    this.activeDiagnostic = null;
    this.history.reset(code, `Sketch: ${title}`);
    this.latestLayers = parseDocument(code).layers;
    this.emitHistory();
    this.callbacks.onDiagnosticChange?.(null);
    this.callbacks.onLayersChange?.(this.latestLayers);
    this.mirror?.setCode(code);

    void dryRunEvaluate(code, { knownSounds: this.getKnownSoundKeys() }).then((dryRun) => {
      if (this.isDestroyed) return;
      if (dryRun.ok) {
        this.latestTelemetry = dryRun.telemetry;
        this.callbacks.onTelemetryChange?.(dryRun.telemetry);
      }
    });
  }

  setCode(code: string): void {
    this.currentCode = code;
    if (!this.mirror) return;
    this.mirror.setCode(code);
  }

  getCode(): string {
    if (!this.mirror) return this.currentCode;
    return this.mirror.editor?.state?.doc?.toString() ?? this.mirror.code ?? this.currentCode;
  }

  focusEditor(): void {
    this.mirror?.editor?.focus();
  }

  getSamplePackStatus(): SamplePackStatus {
    return { ...this.samplePackStatus };
  }

  getStudioSnapshot(): StudioSnapshot {
    const code = this.getCode();
    const parsed = parseDocument(code);
    const historyState = this.history.getState();
    return {
      code,
      numberedCode: formatNumberedCode(code),
      isPlaying: this.isPlaying,
      bpm: this.latestTelemetry?.bpm ?? parsed.bpm,
      layers: parsed.layers,
      telemetry: this.latestTelemetry,
      diagnostic: this.activeDiagnostic,
      history: {
        canUndo: historyState.canUndo,
        canRedo: historyState.canRedo,
        undoLabel: historyState.undoLabel,
        redoLabel: historyState.redoLabel,
      },
    };
  }

  destroy(): void {
    this.isDestroyed = true;
    if (this.mirror) {
      try {
        this.mirror.repl?.scheduler?.stop();
      } catch {
        // Ignore stop errors during teardown
      }
      try {
        this.mirror.drawer?.stop();
      } catch {
        // Ignore drawer teardown errors
      }
      try {
        this.mirror.clear();
      } catch {
        // Ignore listener cleanup errors
      }
      try {
        this.mirror.editor?.destroy();
      } catch {
        // Ignore CodeMirror destroy errors
      }
      this.mirror = null;
    }
    if (this.rootContainer) {
      this.rootContainer.innerHTML = '';
      this.rootContainer = null;
    }
  }
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
