import type { StrudelHap } from '@strudel/core';
import { findClosestMatches } from './diagnostics';
import type { LayerState } from './layerManager';

export interface UnresolvedSoundWarning {
  sound: string;
  suggestions: string[];
}

export interface PitchRange {
  minNote: string;
  maxNote: string;
  minMidi: number;
  maxMidi: number;
}

export interface LayerTelemetry {
  name: string;
  state: LayerState;
  eventsPerCycle: number;
  sounds: string[];
  unresolvedSounds: UnresolvedSoundWarning[];
  pitchRange: PitchRange | null;
  maxGain: number;
}

export interface MusicalTelemetry {
  bpm: number | null;
  cpm: number;
  totalEventsPerCycle: number;
  activeLayerCount: number;
  mutedLayerCount: number;
  isSilent: boolean;
  layers: LayerTelemetry[];
  warnings: string[];
}

const CHROMAS: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

const NOTE_NAMES = ['c', 'c#', 'd', 'eb', 'e', 'f', 'f#', 'g', 'ab', 'a', 'bb', 'b'];
const REST_TOKENS = new Set(['~', '-', '_']);

export function noteToMidiSafe(note: unknown, defaultOctave = 3): number | null {
  if (typeof note === 'number') {
    return Number.isFinite(note) ? Math.round(note) : null;
  }
  if (typeof note !== 'string') return null;

  const match = note.trim().match(/^([a-gA-G])([#bsf]*)(-?\d*)$/);
  if (!match) return null;

  const pc = match[1].toLowerCase();
  const acc = match[2] ?? '';
  const octStr = match[3];
  const oct = octStr !== '' ? Number(octStr) : defaultOctave;
  if (!Number.isFinite(oct)) return null;

  let offset = 0;
  for (const ch of acc) {
    if (ch === '#' || ch === 's') offset += 1;
    else if (ch === 'b' || ch === 'f') offset -= 1;
  }

  return (oct + 1) * 12 + CHROMAS[pc] + offset;
}

export function midiToNoteName(midi: number): string {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const oct = Math.floor(rounded / 12) - 1;
  return `${NOTE_NAMES[pc]}${oct}`;
}

export interface LayerAnalysisInput {
  name: string;
  state: LayerState;
  haps: StrudelHap[];
}

export function extractTelemetryFromLayers(options: {
  layers: LayerAnalysisInput[];
  totalEventsPerCycle: number;
  bpm: number | null;
  cpm: number;
  knownSounds?: Iterable<string>;
}): MusicalTelemetry {
  const knownSoundSet = new Set<string>();
  const knownSoundList: string[] = [];
  if (options.knownSounds) {
    for (const s of options.knownSounds) {
      const lower = s.toLowerCase();
      if (!knownSoundSet.has(lower)) {
        knownSoundSet.add(lower);
        knownSoundList.push(lower);
      }
    }
  }
  const checkSoundNames = knownSoundList.length > 0;

  const warnings: string[] = [];
  const layerTelemetry: LayerTelemetry[] = [];
  let activeLayerCount = 0;
  let mutedLayerCount = 0;

  for (const layer of options.layers) {
    if (layer.state === 'muted') {
      mutedLayerCount++;
    } else {
      activeLayerCount++;
    }

    const onsetHaps = layer.haps.filter((h) => h.hasOnset());
    const soundsSet = new Set<string>();
    const unresolvedMap = new Map<string, UnresolvedSoundWarning>();
    let minMidi = Infinity;
    let maxMidi = -Infinity;
    let maxGain = 0;

    for (const hap of onsetHaps) {
      const val = typeof hap.value === 'object' && hap.value !== null ? hap.value : { note: hap.value };
      const rawS = typeof val.s === 'string' ? val.s.trim() : undefined;
      const rawBank = typeof val.bank === 'string' ? val.bank.trim() : undefined;

      if (rawS && !REST_TOKENS.has(rawS)) {
        const resolvedName = rawBank ? `${rawBank}_${rawS}` : rawS;
        soundsSet.add(resolvedName);

        if (checkSoundNames && !knownSoundSet.has(resolvedName.toLowerCase())) {
          const key = resolvedName.toLowerCase();
          if (!unresolvedMap.has(key)) {
            const suggestions = findClosestMatches(key, knownSoundList, 3, 3);
            unresolvedMap.set(key, { sound: resolvedName, suggestions });
          }
        }
      } else if (val.note !== undefined && !rawS) {
        // Strudel defaults to triangle when note() is used without .s()
        soundsSet.add('triangle');
      }

      const midi = noteToMidiSafe(val.note);
      if (midi !== null) {
        if (midi < minMidi) minMidi = midi;
        if (midi > maxMidi) maxMidi = midi;
      }

      const gain = typeof val.gain === 'number' ? val.gain : 0.8;
      if (Number.isFinite(gain) && gain > maxGain) {
        maxGain = gain;
      }
    }

    const unresolvedSounds = Array.from(unresolvedMap.values());
    for (const item of unresolvedSounds) {
      const hint =
        item.suggestions.length > 0
          ? ` Did you mean: ${item.suggestions.join(', ')}?`
          : '';
      warnings.push(`Layer "${layer.name}" uses unknown sound "${item.sound}".${hint}`);
    }

    const pitchRange: PitchRange | null =
      Number.isFinite(minMidi) && Number.isFinite(maxMidi)
        ? {
            minNote: midiToNoteName(minMidi),
            maxNote: midiToNoteName(maxMidi),
            minMidi,
            maxMidi,
          }
        : null;

    if (layer.state !== 'muted' && onsetHaps.length === 0) {
      warnings.push(`Active layer "${layer.name}" produced 0 events in cycle 0..1.`);
    }

    layerTelemetry.push({
      name: layer.name,
      state: layer.state,
      eventsPerCycle: onsetHaps.length,
      sounds: Array.from(soundsSet),
      unresolvedSounds,
      pitchRange,
      maxGain: Math.round(maxGain * 100) / 100,
    });
  }

  const isSilent = options.totalEventsPerCycle === 0;
  if (isSilent && options.layers.length > 0) {
    warnings.push('Combined pattern produced 0 audible events in cycle 0..1.');
  }

  return {
    bpm: options.bpm,
    cpm: options.cpm,
    totalEventsPerCycle: options.totalEventsPerCycle,
    activeLayerCount,
    mutedLayerCount,
    isSilent,
    layers: layerTelemetry,
    warnings,
  };
}

export function formatTelemetrySummary(telemetry: MusicalTelemetry): string {
  const bpmText = telemetry.bpm ? `${telemetry.bpm} BPM` : `${(telemetry.cpm * 4).toFixed(1)} BPM (default)`;
  const lines = [
    `Tempo: ${bpmText} | Active layers: ${telemetry.activeLayerCount} | Muted: ${telemetry.mutedLayerCount} | Events/cycle: ${telemetry.totalEventsPerCycle}`,
  ];

  for (const layer of telemetry.layers) {
    const sounds = layer.sounds.length > 0 ? layer.sounds.join(', ') : 'none';
    const pitch = layer.pitchRange ? ` | range ${layer.pitchRange.minNote}..${layer.pitchRange.maxNote}` : '';
    lines.push(
      `- ${layer.name} [${layer.state}]: ${layer.eventsPerCycle} ev/cyc | sounds: ${sounds}${pitch}`,
    );
  }

  if (telemetry.warnings.length > 0) {
    lines.push(`Warnings: ${telemetry.warnings.join(' | ')}`);
  }

  return lines.join('\n');
}
