import { describe, expect, it } from 'vitest';
import { dryRunEvaluate } from '../strudel/evaluator';
import { CodeHistoryStack } from '../strudel/history';
import {
  formatNumberedCode,
  parseDocument,
  patchCode as patchCodeText,
  setLayerState as mutateLayerState,
  setTempoInCode,
  upsertLayer as mutateUpsertLayer,
} from '../strudel/layerManager';
import { STARTER_PATTERNS } from '../strudel/starterPatterns';
import type { MusicalTelemetry } from '../strudel/telemetry';
import { createStudioActions, type StudioActionEnginePort, type VisualConfig } from './actions';
import { StudioPresetStore } from './presets';
import { validateActionSchema } from './protocol';

function createTestStudioHarness(initialCode = STARTER_PATTERNS[0].code) {
  let code = initialCode;
  let isPlaying = false;
  let telemetry: MusicalTelemetry | null = null;
  const history = new CodeHistoryStack(initialCode, 'Init');
  let visuals: VisualConfig = {
    title: 'Cyber Funk Groove',
    preset: 'cyber',
    accentColor: 'magenta',
  };

  const applyTx = async (nextCode: string, label = 'Edit', autostart = true) => {
    const res = await dryRunEvaluate(nextCode, {
      knownSounds: ['bd', 'sd', 'hh', 'cp', 'sawtooth', 'square', 'triangle', 'sine', 'gm_epiano1'],
    });
    if (!res.ok) return res;
    code = nextCode;
    telemetry = res.telemetry;
    history.push(nextCode, label);
    if (autostart) isPlaying = true;
    return res;
  };

  const engine: StudioActionEnginePort = {
    upsertLayer: async (name, expression, opts) => {
      const m = mutateUpsertLayer(code, name, expression, opts);
      if (!m.ok) {
        return {
          ok: false,
          parsedDocument: parseDocument(code),
          diagnostic: { kind: 'syntax', message: m.message, hints: [] },
        };
      }
      return applyTx(m.code, `Upsert ${name}`, opts?.autostart ?? true);
    },
    setLayerState: async (name, action) => {
      const m = mutateLayerState(code, name, action);
      if (!m.ok) {
        return {
          ok: false,
          parsedDocument: parseDocument(code),
          diagnostic: { kind: 'runtime', message: m.message, hints: [] },
        };
      }
      return applyTx(m.code, `Layer ${name} -> ${action}`, isPlaying);
    },
    patchCode: async (search, replace, autostart = true) => {
      const p = patchCodeText(code, search, replace);
      if (!p.ok) {
        return {
          ok: false,
          parsedDocument: parseDocument(code),
          diagnostic: { kind: 'runtime', message: p.message, hints: [] },
        };
      }
      return applyTx(p.code, 'Patch', autostart);
    },
    applyCodeTransaction: applyTx,
    undo: async () => {
      const prev = history.undo();
      if (!prev) return false;
      code = prev.code;
      const res = await dryRunEvaluate(code);
      if (res.ok) telemetry = res.telemetry;
      return true;
    },
    setTempo: async (bpm) => {
      const t = setTempoInCode(code, bpm);
      if (!t.ok) {
        return {
          ok: false,
          parsedDocument: parseDocument(code),
          diagnostic: { kind: 'runtime', message: t.message, hints: [] },
        };
      }
      return applyTx(t.code, `BPM ${t.bpm}`, isPlaying);
    },
    evaluate: async () => {
      const res = await dryRunEvaluate(code);
      if (!res.ok) throw new Error(res.diagnostic.message);
      telemetry = res.telemetry;
      isPlaying = true;
    },
    stop: async () => {
      isPlaying = false;
    },
    getStudioSnapshot: () => {
      const parsed = parseDocument(code);
      const hState = history.getState();
      return {
        code,
        numberedCode: formatNumberedCode(code),
        isPlaying,
        bpm: telemetry?.bpm ?? parsed.bpm,
        layers: parsed.layers,
        telemetry,
        diagnostic: null,
        history: {
          canUndo: hState.canUndo,
          canRedo: hState.canRedo,
          undoLabel: hState.undoLabel,
          redoLabel: hState.redoLabel,
        },
      };
    },
  };

  const presets = new StudioPresetStore();
  const actions = createStudioActions({
    engine,
    presets,
    getVisuals: () => visuals,
    setVisuals: (update) => {
      visuals = { ...visuals, ...update };
      return visuals;
    },
    getAudioState: () => 'running',
    getKnownSounds: () => ({
      sawtooth: { data: { type: 'synth' } },
      triangle: { data: { type: 'synth' } },
      rolandtr909_bd: { data: { type: 'sample', samples: ['bd.wav'] } },
      rolandtr909_sd: { data: { type: 'sample', samples: ['sd.wav'] } },
    }),
    renderVocalPhrase: async (req) => ({
      sampleName: `vocal_${req.name.toLowerCase()}`,
      layerName: `vocal_${req.name.toLowerCase()}`,
      fileId: 'deadbeef1234',
      audioUrl: '/api/neurosynth/audio/deadbeef1234.wav',
      bpm: req.bpm ?? 112,
      cycles: req.cycles ?? 2,
      durationSec: 4.2857,
      renderMs: 280,
      cached: false,
      provider: 'CUDAExecutionProvider',
      phonemeCount: 16,
    }),
  });

  const byName = new Map(actions.map((a) => [a.definition.name, a]));
  return { actions, byName, engine, getVisuals: () => visuals };
}

describe('Studio Neuro Actions', () => {
  it('passes strict Neuro SDK JSON Schema validation for every registered action', () => {
    const { actions } = createTestStudioHarness();
    expect(actions).toHaveLength(12);

    for (const action of actions) {
      if (action.definition.schema) {
        const errors = validateActionSchema(action.definition.schema as unknown as Record<string, unknown>);
        expect(errors, `Schema errors in ${action.definition.name}`).toEqual([]);
      }
    }
  });

  it('executes upsert_layer, preserves audio on syntax error, supports set_layer_state, undo, and set_tempo', async () => {
    const { byName, engine } = createTestStudioHarness();

    // Upsert new layer
    const addRes = await byName.get('upsert_layer')!.handler({
      name: 'perc',
      code: 's("cp(3,8)").room(0.2)',
      comment: 'claps',
    });
    expect(addRes.success).toBe(true);
    expect(addRes.message).toContain('Layer "perc" updated');
    expect(engine.getStudioSnapshot().layers.some((l) => l.name === 'perc')).toBe(true);

    // Bad syntax preserves previous working code
    const codeBeforeError = engine.getStudioSnapshot().code;
    const badRes = await byName.get('upsert_layer')!.handler({
      name: 'perc',
      code: 's("cp(3,8"',
    });
    expect(badRes.success).toBe(false);
    expect(badRes.message).toContain('Previous music remains playing untouched');
    expect(engine.getStudioSnapshot().code).toBe(codeBeforeError);

    // Mute and undo
    const muteRes = await byName.get('set_layer_state')!.handler({ name: 'perc', state: 'muted' });
    expect(muteRes.success).toBe(true);
    expect(engine.getStudioSnapshot().layers.find((l) => l.name === 'perc')?.state).toBe('muted');

    const tempoRes = await byName.get('set_tempo')!.handler({ bpm: 132 });
    expect(tempoRes.success).toBe(true);
    expect(engine.getStudioSnapshot().bpm).toBe(132);

    const undoRes = await byName.get('undo')!.handler({});
    expect(undoRes.success).toBe(true);
    expect(engine.getStudioSnapshot().bpm).toBe(112);
  });

  it('handles get_studio_state, lookup_docs, list_sounds, set_visuals, and manage_preset', async () => {
    const { byName, getVisuals } = createTestStudioHarness();

    const stateRes = await byName.get('get_studio_state')!.handler({});
    expect(stateRes.success).toBe(true);
    expect(stateRes.message).toContain('Cyber Funk Groove');

    const docsRes = await byName.get('lookup_docs')!.handler({ query: 'reverb' });
    expect(docsRes.success).toBe(true);
    expect(docsRes.message).toContain('room');

    const soundsRes = await byName.get('list_sounds')!.handler({ query: '909' });
    expect(soundsRes.success).toBe(true);
    expect(soundsRes.message).toContain('rolandtr909');

    const visRes = await byName.get('set_visuals')!.handler({
      title: 'Neuro Acid Party',
      preset: 'orbital',
      accent_color: 'cyan',
    });
    expect(visRes.success).toBe(true);
    expect(getVisuals()).toEqual({
      title: 'Neuro Acid Party',
      preset: 'orbital',
      accentColor: 'cyan',
    });

    const saveRes = await byName.get('manage_preset')!.handler({ action: 'save', name: 'my-jam' });
    expect(saveRes.success).toBe(true);

    const listRes = await byName.get('manage_preset')!.handler({ action: 'list' });
    expect(listRes.success).toBe(true);
    expect(listRes.message).toContain('my-jam');

    const loadRes = await byName.get('manage_preset')!.handler({ action: 'load', name: 'my-jam' });
    expect(loadRes.success).toBe(true);
  });

  it('handles sing_phrase with auto_layer and registers BPM-locked vocal loop', async () => {
    const { byName, engine } = createTestStudioHarness();

    const badRes = await byName.get('sing_phrase')!.handler({
      name: '',
      lyrics: 'hel lo',
      notes: 'c4 e4',
    });
    expect(badRes.success).toBe(false);

    const singRes = await byName.get('sing_phrase')!.handler({
      name: 'hook',
      lyrics: 'hel lo chat',
      notes: 'e4 g4 b4',
      durations: '0.5 0.5 1',
      lang: 'en',
    });
    expect(singRes.success).toBe(true);
    expect(singRes.message).toContain('vocal_hook');
    expect(singRes.message).toContain('112 BPM');

    const snap = engine.getStudioSnapshot();
    const vocalLayer = snap.layers.find((l) => l.name === 'vocal_hook');
    expect(vocalLayer).toBeDefined();
    expect(vocalLayer?.expression).toContain('s("vocal_hook").loopAt(2)');

    const noLayerRes = await byName.get('sing_phrase')!.handler({
      name: 'adlib',
      lyrics: 'yeah',
      notes: 'e5',
      auto_layer: false,
    });
    expect(noLayerRes.success).toBe(true);
    expect(noLayerRes.message).toContain('s("vocal_adlib").loopAt(2)');
    expect(engine.getStudioSnapshot().layers.find((l) => l.name === 'vocal_adlib')).toBeUndefined();
  });
});
