import {
  evalScope,
  evaluate as coreEvaluate,
  isPattern,
  Pattern,
  silence,
  stack,
  strudelScope,
  type StrudelPattern,
} from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { buildDiagnosticFromError, type EvaluationDiagnostic } from './diagnostics';
import { parseDocument, type LayerState, type ParsedDocument } from './layerManager';
import { checkStaticSafety } from './safetyGuard';
import { extractTelemetryFromLayers, type LayerAnalysisInput, type MusicalTelemetry } from './telemetry';

export const DEFAULT_MAX_EVENTS_PER_CYCLE = 256;

export interface DryRunOptions {
  maxEventsPerCycle?: number;
  knownSounds?: Iterable<string>;
}

export type DryRunResult =
  | {
      ok: true;
      telemetry: MusicalTelemetry;
      parsedDocument: ParsedDocument;
    }
  | {
      ok: false;
      diagnostic: EvaluationDiagnostic;
      parsedDocument: ParsedDocument;
    };

let dryRunScopeReady: Promise<void> | null = null;

export async function ensureDryRunScope(): Promise<void> {
  if (typeof (globalThis as Record<string, unknown>).s === 'function' &&
      typeof (globalThis as Record<string, unknown>).note === 'function') {
    return;
  }
  if (!dryRunScopeReady) {
    dryRunScopeReady = evalScope(
      import('@strudel/core'),
      import('@strudel/mini'),
      import('@strudel/tonal'),
    ).catch((err) => {
      dryRunScopeReady = null;
      throw err;
    });
  }
  await dryRunScopeReady;
}

function getKnownScopeSymbols(): string[] {
  return Object.keys(strudelScope);
}

function getKnownPatternMethods(): string[] {
  return Object.getOwnPropertyNames(Pattern.prototype).filter((k) => {
    if (k === 'constructor') return false;
    const desc = Object.getOwnPropertyDescriptor(Pattern.prototype, k);
    return typeof desc?.value === 'function';
  });
}

interface CapturedLayerPattern {
  id: string;
  state: LayerState;
  pattern: StrudelPattern;
}

export async function dryRunEvaluate(
  code: string,
  options: DryRunOptions = {},
): Promise<DryRunResult> {
  const maxEventsPerCycle = options.maxEventsPerCycle ?? DEFAULT_MAX_EVENTS_PER_CYCLE;
  const parsedDocument = parseDocument(code);

  // 1. Static AST syntax + safety check before any transpilation or execution
  const safety = checkStaticSafety(code);
  if (!safety.safe) {
    return {
      ok: false,
      parsedDocument,
      diagnostic: buildDiagnosticFromError(new Error(safety.violation.message), code, {
        kind: safety.violation.kind,
        line: safety.violation.line,
        column: safety.violation.column,
      }),
    };
  }

  await ensureDryRunScope();

  // 2. Snapshot globals + Pattern.prototype.p so live repl state is untouched
  const globals = globalThis as Record<string, unknown>;
  const savedP = Pattern.prototype.p;
  const savedSetCpm = globals.setcpm;
  const savedSetCpmCamel = globals.setCpm;
  const savedSetCps = globals.setcps;
  const savedSetCpsCamel = globals.setCps;
  const savedAll = globals.all;
  const savedEach = globals.each;
  const savedHush = globals.hush;

  const capturedPatterns: CapturedLayerPattern[] = [];
  const allTransforms: Array<(pat: StrudelPattern) => StrudelPattern> = [];
  let eachTransform: ((pat: StrudelPattern) => StrudelPattern) | undefined;
  let capturedCps = 0.5;

  const setCpsMock = (val: unknown) => {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      capturedCps = num;
    }
    return silence;
  };
  const setCpmMock = (val: unknown) => {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) {
      capturedCps = num / 60;
    }
    return silence;
  };

  Pattern.prototype.p = function (this: StrudelPattern, id: string | number) {
    const key = String(id);
    const isMuted = key.startsWith('_') || key.endsWith('_');
    const isSolo = !isMuted && key.length > 1 && key.startsWith('S');
    const state: LayerState = isMuted ? 'muted' : isSolo ? 'solo' : 'active';
    capturedPatterns.push({ id: key, state, pattern: this });
    return isMuted ? silence : this;
  };

  globals.setcpm = setCpmMock;
  globals.setCpm = setCpmMock;
  globals.setcps = setCpsMock;
  globals.setCps = setCpsMock;
  globals.all = (fn: (pat: StrudelPattern) => StrudelPattern) => {
    if (typeof fn === 'function') allTransforms.push(fn);
    return silence;
  };
  globals.each = (fn: (pat: StrudelPattern) => StrudelPattern) => {
    if (typeof fn === 'function') eachTransform = fn;
    return silence;
  };
  globals.hush = () => {
    capturedPatterns.length = 0;
    allTransforms.length = 0;
    eachTransform = undefined;
    return silence;
  };

  try {
    // 3. Transpile & evaluate in isolation
    let evalResult: { pattern: unknown };
    try {
      evalResult = await coreEvaluate(code, transpiler, {
        emitMiniLocations: false,
        emitWidgets: false,
      });
    } catch (err) {
      return {
        ok: false,
        parsedDocument,
        diagnostic: buildDiagnosticFromError(err, code, {
          knownSymbols: getKnownScopeSymbols(),
          knownMethods: getKnownPatternMethods(),
        }),
      };
    }

    // 4. Reconstruct combined pattern + per-layer patterns (mirroring repl.mjs solo/mute semantics)
    let combinedPattern: StrudelPattern;
    const layerInputs: LayerAnalysisInput[] = [];

    if (capturedPatterns.length > 0) {
      const hasSolo = capturedPatterns.some((entry) => entry.state === 'solo');
      const activePatterns: StrudelPattern[] = [];

      for (let idx = 0; idx < capturedPatterns.length; idx++) {
        const entry = capturedPatterns[idx];
        const parsedLayer = parsedDocument.layers[idx];
        const layerName = parsedLayer?.name ?? `layer_${idx + 1}`;

        const effectiveState: LayerState =
          entry.state === 'muted' ? 'muted' : hasSolo && entry.state !== 'solo' ? 'muted' : entry.state;

        let pat = entry.pattern;
        if (eachTransform) {
          pat = eachTransform(pat);
        }

        const layerHaps = pat.queryArc(0, 1);
        layerInputs.push({
          name: layerName,
          state: effectiveState,
          haps: layerHaps,
        });

        if (effectiveState !== 'muted') {
          activePatterns.push(pat);
        }
      }

      combinedPattern = activePatterns.length > 0 ? stack(...activePatterns) : silence;
    } else {
      let pat = isPattern(evalResult.pattern) ? evalResult.pattern : silence;
      if (eachTransform) {
        pat = eachTransform(pat);
      }
      combinedPattern = pat;
      if (isPattern(evalResult.pattern)) {
        const haps = pat.queryArc(0, 1);
        layerInputs.push({
          name: 'main',
          state: 'active',
          haps,
        });
      }
    }

    for (const transform of allTransforms) {
      combinedPattern = transform(combinedPattern);
    }

    const combinedHaps = combinedPattern.queryArc(0, 1);
    const onsetCount = combinedHaps.filter((h) => h.hasOnset()).length;

    if (onsetCount > maxEventsPerCycle || combinedHaps.length > maxEventsPerCycle * 2) {
      return {
        ok: false,
        parsedDocument,
        diagnostic: {
          kind: 'event-limit',
          message: `Pattern generated ${onsetCount} events in a single cycle (limit is ${maxEventsPerCycle}). Reduce subdivisions (*, fast, seg) to prevent audio dropouts.`,
          hints: [
            `Lower high multipliers (e.g., *16 instead of *256) or split dense textures across layers.`,
          ],
        },
      };
    }

    const cpm = Math.round(capturedCps * 60 * 100) / 100;
    const bpm = parsedDocument.bpm ?? Math.round(cpm * 4 * 100) / 100;

    const telemetry = extractTelemetryFromLayers({
      layers: layerInputs,
      totalEventsPerCycle: onsetCount,
      bpm,
      cpm,
      knownSounds: options.knownSounds,
    });

    return {
      ok: true,
      telemetry,
      parsedDocument,
    };
  } catch (err) {
    return {
      ok: false,
      parsedDocument,
      diagnostic: buildDiagnosticFromError(err, code, {
        knownSymbols: getKnownScopeSymbols(),
        knownMethods: getKnownPatternMethods(),
      }),
    };
  } finally {
    Pattern.prototype.p = savedP;
    globals.setcpm = savedSetCpm;
    globals.setCpm = savedSetCpmCamel;
    globals.setcps = savedSetCps;
    globals.setCps = savedSetCpsCamel;
    globals.all = savedAll;
    globals.each = savedEach;
    globals.hush = savedHush;
  }
}
