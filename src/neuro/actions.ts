import { formatDiagnosticText } from '../strudel/diagnostics';
import { searchDocs, type DocCategory } from '../strudel/docsIndex';
import { formatDocsForLLM } from '../strudel/docsIndex';
import type { DryRunResult } from '../strudel/evaluator';
import type { LayerState } from '../strudel/layerManager';
import type { StudioSnapshot } from '../strudel/engine';
import { formatSoundsForLLM, searchSounds, type SoundCategory } from '../strudel/soundIndex';
import { formatTelemetrySummary } from '../strudel/telemetry';
import type { VocalRenderRequest, VocalRenderResult } from '../strudel/neuroSynthClient';
import type { RegisteredActionEntry } from './client';
import type { StudioPresetStore } from './presets';

export type VisualPreset = 'cyber' | 'orbital' | 'ribbon' | 'minimal';
export type VisualAccentColor = 'magenta' | 'cyan' | 'gold' | 'violet';

export interface VisualConfig {
  title: string;
  preset: VisualPreset;
  accentColor: VisualAccentColor;
}

export interface StudioActionEnginePort {
  upsertLayer: (
    name: string,
    expression: string,
    options?: { comment?: string; state?: LayerState; autostart?: boolean },
  ) => Promise<DryRunResult>;
  setLayerState: (
    name: string,
    action: 'active' | 'muted' | 'solo' | 'remove',
    autostart?: boolean,
  ) => Promise<DryRunResult>;
  patchCode: (search: string, replace: string, autostart?: boolean) => Promise<DryRunResult>;
  applyCodeTransaction: (nextCode: string, label?: string, autostart?: boolean) => Promise<DryRunResult>;
  undo: () => Promise<boolean>;
  setTempo: (bpm: number, autostart?: boolean) => Promise<DryRunResult>;
  evaluate: () => Promise<void>;
  stop: () => Promise<void>;
  getStudioSnapshot: () => StudioSnapshot;
}

export interface StudioActionDependencies {
  engine: StudioActionEnginePort;
  presets: StudioPresetStore;
  getVisuals: () => VisualConfig;
  setVisuals: (update: Partial<VisualConfig>) => VisualConfig;
  getAudioState: () => AudioContextState;
  getKnownSounds?: () => Record<string, unknown> | undefined;
  renderVocalPhrase?: (req: VocalRenderRequest) => Promise<VocalRenderResult>;
}

function audioArmHint(getAudioState: () => AudioContextState): string {
  return getAudioState() === 'running'
    ? ''
    : '\n(Note: Browser audio is still suspended until the streamer clicks "Arm Studio Audio".)';
}

function formatMutationOutcome(
  headline: string,
  result: DryRunResult,
  getAudioState: () => AudioContextState,
): { success: boolean; message: string } {
  if (!result.ok) {
    return {
      success: false,
      message: `${formatDiagnosticText(result.diagnostic)}\n(Previous music remains playing untouched.)`,
    };
  }
  return {
    success: true,
    message: `${headline}\n${formatTelemetrySummary(result.telemetry)}${audioArmHint(getAudioState)}`,
  };
}

export function buildInitialNeuroContext(
  snapshot: StudioSnapshot,
  visuals: VisualConfig,
): string {
  const layerNames = snapshot.layers.map((l) => `${l.name}(${l.state})`).join(', ') || 'none';
  return [
    'You are connected to Neuro Strudel Studio, a live-coding music workbench powered by Strudel (JavaScript TidalCycles).',
    'How to compose cleanly:',
    '- Use `upsert_layer` to add or edit named $: layers (e.g. drums, bass, chords, lead) without breaking other tracks.',
    '- Use `sing_phrase` to synthesize Neuro-sama singing English or Japanese vocal phrases locked to the track BPM.',
    '- Use `set_layer_state` to mute, solo, activate, or remove a layer, and `set_tempo` to adjust BPM (40-240).',
    '- Use `list_sounds` before picking samples/drum banks and `lookup_docs` for Strudel functions, effects, scales, or recipes.',
    '- Syntax or safety errors are rejected transactionally so existing music keeps playing while you fix them.',
    `Current track "${visuals.title}" | ${snapshot.isPlaying ? 'PLAYING' : 'STOPPED'} | BPM: ${snapshot.bpm ?? 120} | Layers: ${layerNames}.`,
  ].join('\n');
}

export function buildStudioStateText(
  snapshot: StudioSnapshot,
  visuals: VisualConfig,
  audioState: AudioContextState,
): string {
  const parts: string[] = [
    `Track: "${visuals.title}" | Visuals: ${visuals.preset} (${visuals.accentColor}) | Transport: ${snapshot.isPlaying ? 'PLAYING' : 'STOPPED'} | Audio: ${audioState}`,
  ];

  if (snapshot.telemetry) {
    parts.push(formatTelemetrySummary(snapshot.telemetry));
  } else {
    parts.push(
      `BPM: ${snapshot.bpm ?? 120} | Layers (${snapshot.layers.length}): ${snapshot.layers.map((l) => `${l.name}[${l.state}]`).join(', ') || 'none'}`,
    );
  }

  if (snapshot.diagnostic) {
    parts.push(`Active Problem:\n${formatDiagnosticText(snapshot.diagnostic)}`);
  }

  parts.push(`Code:\n${snapshot.numberedCode}`);
  return parts.join('\n\n');
}

export function createStudioActions(deps: StudioActionDependencies): RegisteredActionEntry[] {
  const { engine, presets, getVisuals, setVisuals, getAudioState, getKnownSounds, renderVocalPhrase } = deps;

  return [
    {
      definition: {
        name: 'upsert_layer',
        description:
          'Create or update a named Strudel $: music layer (such as drums, bass, chords, or lead) and play it. Preserves other layers and keeps prior audio playing if there is a syntax error.',
        schema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'Short layer name, e.g. drums, bass, chords, lead.',
            },
            code: {
              type: 'string',
              description:
                'Strudel pattern expression without leading $: prefix, e.g. note("e1 g1 a1 b1").s("sawtooth").lpf(900)',
            },
            comment: {
              type: 'string',
              description: 'Optional short description comment for this layer.',
            },
          },
          required: ['name', 'code'],
          additionalProperties: false,
        },
      },
      handler: async (params) => {
        const name = String(params.name);
        const code = String(params.code);
        const comment = typeof params.comment === 'string' ? params.comment : undefined;
        const result = await engine.upsertLayer(name, code, { comment, autostart: true });
        return formatMutationOutcome(`Layer "${name}" updated and live.`, result, getAudioState);
      },
    },

    {
      definition: {
        name: 'set_layer_state',
        description: 'Activate ($:), mute ($_:), solo (S$:), or remove an existing named layer.',
        schema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'Name of the existing layer to modify.',
            },
            state: {
              type: 'string',
              enum: ['active', 'muted', 'solo', 'remove'],
              description: 'Target layer state.',
            },
          },
          required: ['name', 'state'],
          additionalProperties: false,
        },
      },
      handler: async (params) => {
        const name = String(params.name);
        const state = params.state as 'active' | 'muted' | 'solo' | 'remove';
        const result = await engine.setLayerState(name, state);
        return formatMutationOutcome(`Layer "${name}" set to ${state}.`, result, getAudioState);
      },
    },

    {
      definition: {
        name: 'edit_code',
        description:
          'Directly patch a unique code snippet or replace the entire Strudel code buffer. Use mode="patch" with search+replace for surgical edits, or mode="replace" with code for a full rewrite.',
        schema: {
          type: 'object',
          properties: {
            mode: {
              type: 'string',
              enum: ['patch', 'replace'],
              description: 'Whether to surgically patch a unique snippet or replace the entire buffer.',
            },
            search: {
              type: 'string',
              description: 'Exact existing snippet to replace (required when mode="patch").',
            },
            replace: {
              type: 'string',
              description: 'Replacement snippet (required when mode="patch").',
            },
            code: {
              type: 'string',
              description: 'Complete new Strudel code buffer (required when mode="replace").',
            },
          },
          required: ['mode'],
          additionalProperties: false,
        },
      },
      handler: async (params) => {
        const mode = params.mode as 'patch' | 'replace';
        if (mode === 'patch') {
          if (typeof params.search !== 'string' || typeof params.replace !== 'string') {
            return {
              success: false,
              message: 'mode="patch" requires both "search" and "replace" string parameters.',
            };
          }
          const result = await engine.patchCode(params.search, params.replace, true);
          return formatMutationOutcome('Patched code and evaluated.', result, getAudioState);
        }

        if (typeof params.code !== 'string' || !params.code.trim()) {
          return {
            success: false,
            message: 'mode="replace" requires a non-empty "code" string parameter.',
          };
        }
        const result = await engine.applyCodeTransaction(params.code, 'Neuro full rewrite', true);
        return formatMutationOutcome('Replaced code buffer and evaluated.', result, getAudioState);
      },
    },

    {
      definition: {
        name: 'undo',
        description: 'Revert the last code edit in the studio undo history.',
      },
      handler: async () => {
        const undone = await engine.undo();
        if (!undone) {
          return { success: false, message: 'Nothing to undo (already at initial state).' };
        }
        const snap = engine.getStudioSnapshot();
        return {
          success: true,
          message: `Reverted to previous edit.\n${snap.telemetry ? formatTelemetrySummary(snap.telemetry) : `BPM: ${snap.bpm ?? 120}`}`,
        };
      },
    },

    {
      definition: {
        name: 'set_tempo',
        description: 'Set the song tempo in BPM (automatically clamped between 40 and 240 BPM).',
        schema: {
          type: 'object',
          properties: {
            bpm: {
              type: 'number',
              minimum: 40,
              maximum: 240,
              description: 'Target tempo in beats per minute (40-240).',
            },
          },
          required: ['bpm'],
          additionalProperties: false,
        },
      },
      handler: async (params) => {
        const bpm = Number(params.bpm);
        const result = await engine.setTempo(bpm);
        return formatMutationOutcome(`Tempo updated to ${result.ok ? result.telemetry.bpm : bpm} BPM.`, result, getAudioState);
      },
    },

    {
      definition: {
        name: 'transport',
        description: 'Start/re-evaluate playback ("play") or silence all sound ("stop").',
        schema: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['play', 'stop'],
              description: 'Playback transport command.',
            },
          },
          required: ['action'],
          additionalProperties: false,
        },
      },
      handler: async (params) => {
        const action = params.action as 'play' | 'stop';
        if (action === 'stop') {
          await engine.stop();
          return { success: true, message: 'Playback stopped (hush).' };
        }

        try {
          await engine.evaluate();
        } catch (err) {
          const snap = engine.getStudioSnapshot();
          if (snap.diagnostic) {
            return { success: false, message: formatDiagnosticText(snap.diagnostic) };
          }
          return {
            success: false,
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const snap = engine.getStudioSnapshot();
        if (snap.diagnostic) {
          return { success: false, message: formatDiagnosticText(snap.diagnostic) };
        }
        return {
          success: true,
          message: `Playback live.\n${snap.telemetry ? formatTelemetrySummary(snap.telemetry) : ''}${audioArmHint(getAudioState)}`,
        };
      },
    },

    {
      definition: {
        name: 'get_studio_state',
        description:
          'Inspect the current numbered Strudel code, active/muted layers, BPM, musical telemetry, track title, and any errors.',
      },
      handler: () => {
        const snap = engine.getStudioSnapshot();
        return {
          success: true,
          message: buildStudioStateText(snap, getVisuals(), getAudioState()),
        };
      },
    },

    {
      definition: {
        name: 'lookup_docs',
        description:
          'Look up Strudel functions, audio effects, mini-notation syntax, scales/chords, or working jam examples.',
        schema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Search keyword(s), e.g. "lpf", "reverb", "sidechain", "euclid", "scale", "acid".',
            },
            category: {
              type: 'string',
              enum: ['all', 'mini-notation', 'functions', 'effects', 'theory', 'examples'],
              description: 'Optional documentation category filter.',
            },
          },
          required: ['query'],
          additionalProperties: false,
        },
      },
      handler: (params) => {
        const query = String(params.query);
        const category = (params.category as DocCategory | 'all' | undefined) ?? 'all';
        const res = searchDocs({ query, category, limit: 6 });
        return {
          success: true,
          message: formatDocsForLLM(res, 1800),
        };
      },
    },

    {
      definition: {
        name: 'list_sounds',
        description:
          'Search actually loaded synths, drum machine banks, drum samples, and GM instruments so you only use valid sound names.',
        schema: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Optional keyword filter, e.g. "909", "piano", "sawtooth", "bd", "bass".',
            },
            category: {
              type: 'string',
              enum: ['all', 'synths', 'banks', 'drums', 'instruments', 'samples'],
              description: 'Optional sound category filter.',
            },
          },
          additionalProperties: false,
        },
      },
      handler: (params) => {
        const query = typeof params.query === 'string' ? params.query : '';
        const category = (params.category as SoundCategory | 'all' | undefined) ?? 'all';
        const res = searchSounds({ query, category, limit: 20 }, getKnownSounds?.());
        return {
          success: true,
          message: formatSoundsForLLM(res, 1600),
        };
      },
    },

    {
      definition: {
        name: 'set_visuals',
        description:
          'Name your current track on the stream overlay and choose the background visualizer preset and accent color.',
        schema: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'Track title shown to stream viewers.',
            },
            preset: {
              type: 'string',
              enum: ['cyber', 'orbital', 'ribbon', 'minimal'],
              description: 'Stream visualizer theme preset.',
            },
            accent_color: {
              type: 'string',
              enum: ['magenta', 'cyan', 'gold', 'violet'],
              description: 'Primary stream accent color.',
            },
          },
          additionalProperties: false,
        },
      },
      handler: (params) => {
        const update: Partial<VisualConfig> = {};
        if (typeof params.title === 'string' && params.title.trim()) {
          update.title = params.title.trim().slice(0, 60);
        }
        if (typeof params.preset === 'string') {
          update.preset = params.preset as VisualPreset;
        }
        if (typeof params.accent_color === 'string') {
          update.accentColor = params.accent_color as VisualAccentColor;
        }
        const next = setVisuals(update);
        return {
          success: true,
          message: `Visuals updated: title="${next.title}", preset=${next.preset}, accent=${next.accentColor}.`,
        };
      },
    },

    {
      definition: {
        name: 'manage_preset',
        description: 'Save the current sketch, load a saved/built-in sketch, or list available presets.',
        schema: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['save', 'load', 'list'],
              description: 'Preset operation to perform.',
            },
            name: {
              type: 'string',
              description: 'Preset name (required for save and load).',
            },
          },
          required: ['action'],
          additionalProperties: false,
        },
      },
      handler: async (params) => {
        const action = params.action as 'save' | 'load' | 'list';
        if (action === 'list') {
          const all = presets.list();
          const summary = all
            .map((p) => `- ${p.name}${p.builtin ? ' [built-in]' : ' [saved]'}`)
            .join('\n');
          return {
            success: true,
            message: `Available presets (${all.length}):\n${summary}`,
          };
        }

        const name = typeof params.name === 'string' ? params.name.trim() : '';
        if (!name) {
          return { success: false, message: `Parameter "name" is required for action="${action}".` };
        }

        if (action === 'save') {
          const snap = engine.getStudioSnapshot();
          const saved = presets.save(name, snap.code);
          return {
            success: true,
            message: `Saved current sketch as preset "${saved.name}".`,
          };
        }

        const preset = presets.get(name);
        if (!preset) {
          const available = presets.list().map((p) => p.name).join(', ');
          return {
            success: false,
            message: `Preset "${name}" not found. Available: ${available}.`,
          };
        }

        const res = await engine.applyCodeTransaction(preset.code, `Load preset "${preset.name}"`, true);
        if (res.ok) {
          setVisuals({ title: preset.name });
        }
        return formatMutationOutcome(`Loaded preset "${preset.name}".`, res, getAudioState);
      },
    },

    {
      definition: {
        name: 'sing_phrase',
        description:
          'Synthesize Neuro-sama singing a vocal phrase synced to the track BPM using NeuroSynth DiffSinger and register it as a Strudel sample (e.g. s("vocal_hook").loopAt(2)).',
        schema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'Short sample/layer name (e.g. "hook", "chorus", "adlib"). Registers as sample vocal_<name>.',
            },
            lyrics: {
              type: 'string',
              description:
                'Space-separated words/syllables to sing. Use hyphens or + for multi-note words so pronunciation stays natural (e.g. "hel-lo chat ~ let\'s make some funk" or "hello + chat"). Use ~ for rests and - for melismas.',
            },
            notes: {
              type: 'string',
              description:
                'Space-separated pitches matching the lyrics (e.g. "e4 g4 b4 ~ a4 g4 e4 e5"). Range B2-G6; use ~ for rests.',
            },
            durations: {
              type: 'string',
              description:
                'Space-separated note lengths in beats matching the lyrics (e.g. "0.5 0.5 1 0.5 0.5 0.5 0.5 1"). Defaults to 1 beat each.',
            },
            lang: {
              type: 'string',
              enum: ['en', 'ja'],
              description: 'Singing language: "en" (English, default) or "ja" (Japanese romaji/kana).',
            },
            cycles: {
              type: 'integer',
              description: 'Optional exact length in 4-beat Strudel cycles (1-16). Defaults to auto-fitting phrase length.',
            },
            expressiveness: {
              type: 'number',
              description: 'Pitch vibrato/expressiveness multiplier from 0.0 to 1.5 (default 1.0).',
            },
            auto_layer: {
              type: 'boolean',
              description: 'If true (default), automatically creates/updates the $: layer s("vocal_<name>").loopAt(<cycles>).',
            },
          },
          required: ['name', 'lyrics', 'notes'],
          additionalProperties: false,
        },
      },
      handler: async (params) => {
        if (!renderVocalPhrase) {
          return {
            success: false,
            message: 'NeuroSynth vocal engine is not connected. Start it with "npm run vocals".',
          };
        }

        const name = typeof params.name === 'string' ? params.name.trim() : '';
        const lyrics = typeof params.lyrics === 'string' ? params.lyrics.trim() : '';
        const notes = typeof params.notes === 'string' ? params.notes.trim() : '';
        if (!name || !lyrics || !notes) {
          return {
            success: false,
            message: 'Parameters "name", "lyrics", and "notes" are required and must be non-empty.',
          };
        }

        const durations =
          typeof params.durations === 'string' && params.durations.trim() ? params.durations.trim() : '1';
        const lang = params.lang === 'ja' ? 'ja' : 'en';
        const cycles = typeof params.cycles === 'number' && Number.isFinite(params.cycles) ? Math.round(params.cycles) : undefined;
        const expressiveness =
          typeof params.expressiveness === 'number' && Number.isFinite(params.expressiveness)
            ? params.expressiveness
            : undefined;
        const autoLayer = typeof params.auto_layer === 'boolean' ? params.auto_layer : true;

        const snap = engine.getStudioSnapshot();
        const bpm = snap.bpm ?? 120;

        let rendered: VocalRenderResult;
        try {
          rendered = await renderVocalPhrase({
            name,
            lyrics,
            notes,
            durations,
            bpm,
            lang,
            cycles,
            expressiveness,
          });
        } catch (err) {
          return {
            success: false,
            message: err instanceof Error ? err.message : String(err),
          };
        }

        const expr = `s("${rendered.sampleName}").loopAt(${rendered.cycles}).room(0.3).gain(0.95)`;
        const renderStats = `${rendered.cycles} cycles (${rendered.durationSec}s @ ${rendered.bpm} BPM, ${rendered.renderMs}ms${rendered.cached ? ', cached' : ''})`;

        if (!autoLayer) {
          return {
            success: true,
            message: `Synthesized vocal sample "${rendered.sampleName}" [${renderStats}]. Play it with: ${expr}${audioArmHint(getAudioState)}`,
          };
        }

        const comment = `Vocals (${lang}): "${lyrics.slice(0, 64)}"`;
        const layerRes = await engine.upsertLayer(rendered.layerName, expr, {
          comment,
          state: 'active',
          autostart: true,
        });
        return formatMutationOutcome(
          `Synthesized vocal sample "${rendered.sampleName}" [${renderStats}] and updated layer "${rendered.layerName}".`,
          layerRes,
          getAudioState,
        );
      },
    },
  ];
}
