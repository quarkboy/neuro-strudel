import { STARTER_PATTERNS } from '../strudel/starterPatterns';

export interface StudioPreset {
  name: string;
  code: string;
  updatedAt: string;
  builtin?: boolean;
}

const PRESETS_STORAGE_KEY = 'neuro-strudel:presets';

export class StudioPresetStore {
  private memoryPresets = new Map<string, StudioPreset>();

  constructor() {
    this.loadFromStorage();
  }

  private loadFromStorage(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as StudioPreset).name === 'string' &&
          typeof (item as StudioPreset).code === 'string'
        ) {
          const preset = item as StudioPreset;
          this.memoryPresets.set(normalizePresetName(preset.name), preset);
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }

  private saveToStorage(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const custom = Array.from(this.memoryPresets.values());
      window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(custom));
    } catch {
      // Ignore storage quota/access errors
    }
  }

  list(): StudioPreset[] {
    const builtins: StudioPreset[] = STARTER_PATTERNS.map((p) => ({
      name: p.id,
      code: p.code,
      updatedAt: 'built-in',
      builtin: true,
    }));
    const custom = Array.from(this.memoryPresets.values());
    return [...builtins, ...custom];
  }

  save(name: string, code: string): StudioPreset {
    const key = normalizePresetName(name);
    const preset: StudioPreset = {
      name: key,
      code,
      updatedAt: new Date().toISOString(),
      builtin: false,
    };
    this.memoryPresets.set(key, preset);
    this.saveToStorage();
    return preset;
  }

  get(name: string): StudioPreset | undefined {
    const key = normalizePresetName(name);
    const custom = this.memoryPresets.get(key);
    if (custom) return custom;

    const builtin = STARTER_PATTERNS.find(
      (p) => p.id.toLowerCase() === key || p.title.toLowerCase() === name.trim().toLowerCase(),
    );
    if (builtin) {
      return {
        name: builtin.id,
        code: builtin.code,
        updatedAt: 'built-in',
        builtin: true,
      };
    }
    return undefined;
  }
}

function normalizePresetName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'untitled-jam';
}
