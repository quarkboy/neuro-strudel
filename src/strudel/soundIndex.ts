import { soundMap } from '@strudel/webaudio';
import { levenshtein } from './diagnostics';

export type SoundCategory = 'synths' | 'banks' | 'drums' | 'instruments' | 'samples';

export interface SoundItem {
  name: string;
  category: SoundCategory;
  variantCount?: number;
  pieces?: string[];
  usageHint: string;
}

export interface SoundSearchOptions {
  query?: string;
  category?: SoundCategory | 'all';
  limit?: number;
}

export interface SoundSearchResult {
  items: SoundItem[];
  counts: Record<SoundCategory, number>;
  totalLoaded: number;
  totalMatches: number;
  query: string;
  category: SoundCategory | 'all';
}

interface RawSoundEntry {
  data?: {
    type?: string;
    samples?: unknown;
    fonts?: unknown[];
  };
}

const KNOWN_SYNTH_KEYS = new Set([
  'sine',
  'sin',
  'triangle',
  'tri',
  'square',
  'sqr',
  'sawtooth',
  'saw',
  'supersaw',
  'sbd',
  'white',
  'pink',
  'brown',
  'pulse',
  'bytebeat',
  'zzfx',
  'user',
  'one',
]);

const DRUM_KEY_EXACT = new Set([
  'bd',
  'sd',
  'hh',
  'oh',
  'cp',
  'cr',
  'rd',
  'ht',
  'mt',
  'lt',
  'rim',
  'cb',
  'perc',
  'clubkick',
  'electro1',
  'linnhats',
  'realclaps',
  'hand',
  'shaker',
  'hardkick',
  'jazz',
  'drum',
  'dr',
  'dr2',
  'dr55',
  'dr_few',
  'east',
  'tabla',
  'tabla2',
  'tok',
  'tink',
  'chin',
  'clak',
  'can',
  'bottle',
  'popkick',
  'industrial',
  'house',
  'tech',
  'gabba',
  'gabbaloud',
  'gabbalouder',
  'rm',
]);

const DRUM_KEY_PREFIXES = ['808', '909', 'kick', 'snare', 'hat', 'clap', 'tom', 'break', 'cymbal', 'ride', 'crash'];

function isDrumKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (DRUM_KEY_EXACT.has(lower)) return true;
  return DRUM_KEY_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function getVariantCount(entry: RawSoundEntry): number | undefined {
  const samplesData = entry?.data?.samples;
  if (Array.isArray(samplesData)) {
    return samplesData.length;
  }
  if (samplesData && typeof samplesData === 'object') {
    return Object.keys(samplesData).length;
  }
  if (Array.isArray(entry?.data?.fonts)) {
    return entry.data.fonts.length;
  }
  return undefined;
}

function getLiveSoundMap(): Record<string, unknown> {
  try {
    return soundMap.get() ?? {};
  } catch {
    return {};
  }
}

export function classifySoundMap(rawSoundMap: Record<string, unknown> = getLiveSoundMap()): {
  items: SoundItem[];
  counts: Record<SoundCategory, number>;
  totalLoaded: number;
} {
  const items: SoundItem[] = [];
  const counts: Record<SoundCategory, number> = {
    synths: 0,
    banks: 0,
    drums: 0,
    instruments: 0,
    samples: 0,
  };

  const bankGroups = new Map<string, string[]>();
  const singleKeys: Array<{ key: string; entry: RawSoundEntry }> = [];
  const entries = Object.entries(rawSoundMap);

  for (const [key, rawVal] of entries) {
    const entry = (rawVal && typeof rawVal === 'object' ? rawVal : {}) as RawSoundEntry;
    const type = entry?.data?.type;

    if (type === 'synth' || type === 'zzfx' || KNOWN_SYNTH_KEYS.has(key.toLowerCase())) {
      counts.synths++;
      items.push({
        name: key,
        category: 'synths',
        usageHint: `note("c3 e3 g3").s("${key}")`,
      });
      continue;
    }

    if (type === 'soundfont' || key.toLowerCase().startsWith('gm_')) {
      counts.instruments++;
      items.push({
        name: key,
        category: 'instruments',
        variantCount: getVariantCount(entry),
        usageHint: `note("c3 e3 g3").s("${key}")`,
      });
      continue;
    }

    const underscoreIdx = key.indexOf('_');
    if (underscoreIdx > 0 && underscoreIdx < key.length - 1) {
      const prefix = key.slice(0, underscoreIdx);
      const piece = key.slice(underscoreIdx + 1);
      if (prefix !== 'wt' && prefix !== 'gm') {
        const list = bankGroups.get(prefix) ?? [];
        list.push(piece);
        bankGroups.set(prefix, list);
        singleKeys.push({ key, entry });
        continue;
      }
    }

    singleKeys.push({ key, entry });
  }

  // Promote prefixes with 2+ pieces into grouped drum/sample banks
  const groupedPrefixes = new Set<string>();
  for (const [bankName, pieces] of bankGroups.entries()) {
    if (pieces.length >= 2) {
      groupedPrefixes.add(bankName);
      counts.banks++;
      const sortedPieces = [...pieces].sort();
      const samplePieces = sortedPieces.slice(0, 3).join(' ');
      items.push({
        name: bankName,
        category: 'banks',
        variantCount: sortedPieces.length,
        pieces: sortedPieces,
        usageHint: `s("${samplePieces || 'bd sd hh'}").bank("${bankName}")`,
      });
    }
  }

  for (const { key, entry } of singleKeys) {
    const underscoreIdx = key.indexOf('_');
    if (underscoreIdx > 0) {
      const prefix = key.slice(0, underscoreIdx);
      if (groupedPrefixes.has(prefix)) {
        continue; // Already represented by its grouped bank entry
      }
    }

    const variantCount = getVariantCount(entry);
    if (isDrumKey(key)) {
      counts.drums++;
      items.push({
        name: key,
        category: 'drums',
        variantCount,
        usageHint: `s("${key}")`,
      });
    } else {
      counts.samples++;
      items.push({
        name: key,
        category: 'samples',
        variantCount,
        usageHint: `s("${key}")`,
      });
    }
  }

  items.sort((a, b) => a.name.localeCompare(b.name));

  return {
    items,
    counts,
    totalLoaded: entries.length,
  };
}

function scoreSoundItem(item: SoundItem, tokens: string[], requireAll = true): number {
  const nameLower = item.name.toLowerCase();
  const readableName = nameLower.replace(/^gm_/, '').replace(/_/g, ' ');
  const piecesLower = (item.pieces ?? []).map((p) => p.toLowerCase());
  const catLower = item.category.toLowerCase();

  let total = 0;
  for (const token of tokens) {
    if (nameLower === token || readableName === token) {
      total += 100;
    } else if (nameLower.startsWith(token) || readableName.startsWith(token)) {
      total += 70;
    } else if (nameLower.includes(token) || readableName.includes(token)) {
      total += 45;
    } else if (piecesLower.some((p) => p === token || p.includes(token))) {
      total += 25;
    } else if (catLower.startsWith(token) || catLower.includes(token)) {
      total += 20;
    } else if (requireAll) {
      return 0;
    }
  }
  return total;
}

export function searchSounds(
  options: SoundSearchOptions = {},
  rawSoundMap?: Record<string, unknown>,
): SoundSearchResult {
  const query = (options.query ?? '').trim();
  const category = options.category ?? 'all';
  const limit = Math.max(1, Math.min(60, options.limit ?? 24));

  const classified = classifySoundMap(rawSoundMap);
  const pool =
    category === 'all'
      ? classified.items
      : classified.items.filter((item) => item.category === category);

  if (!query) {
    return {
      items: pool.slice(0, limit),
      counts: classified.counts,
      totalLoaded: classified.totalLoaded,
      totalMatches: pool.length,
      query,
      category,
    };
  }

  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const direct: Array<{ item: SoundItem; score: number }> = [];

  for (const item of pool) {
    const score = scoreSoundItem(item, tokens, true);
    if (score > 0) {
      direct.push({ item, score });
    }
  }

  if (direct.length === 0 && tokens.length > 1) {
    for (const item of pool) {
      const score = scoreSoundItem(item, tokens, false);
      if (score > 0) {
        direct.push({ item, score });
      }
    }
  }

  if (direct.length > 0) {
    direct.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
    return {
      items: direct.slice(0, limit).map((d) => d.item),
      counts: classified.counts,
      totalLoaded: classified.totalLoaded,
      totalMatches: direct.length,
      query,
      category,
    };
  }

  // Fuzzy fallback
  const qLower = query.toLowerCase();
  const fuzzy: Array<{ item: SoundItem; dist: number }> = [];
  for (const item of pool) {
    const readable = item.name.toLowerCase().replace(/^gm_/, '').replace(/_/g, ' ');
    const dist = Math.min(levenshtein(qLower, item.name.toLowerCase()), levenshtein(qLower, readable));
    if (dist <= 3) {
      fuzzy.push({ item, dist });
    }
  }
  fuzzy.sort((a, b) => a.dist - b.dist || a.item.name.localeCompare(b.item.name));

  return {
    items: fuzzy.slice(0, limit).map((f) => f.item),
    counts: classified.counts,
    totalLoaded: classified.totalLoaded,
    totalMatches: fuzzy.length,
    query,
    category,
  };
}

export function formatSoundsForLLM(result: SoundSearchResult, maxChars = 1600): string {
  const { counts } = result;
  const header = `Loaded Sounds (${result.totalLoaded} raw keys | synths:${counts.synths}, banks:${counts.banks}, drums:${counts.drums}, instruments:${counts.instruments}, samples:${counts.samples})`;

  if (result.items.length === 0) {
    return `${header}\nNo sounds matched "${result.query}" in category "${result.category}".`;
  }

  const lines: string[] = [
    `${header}\nShowing ${result.items.length}/${result.totalMatches} matches for "${result.query || 'all'}" (${result.category}):`,
  ];
  let len = lines[0].length;

  for (const item of result.items) {
    const meta =
      item.category === 'banks' && item.pieces
        ? `pieces: ${item.pieces.slice(0, 8).join(', ')}${item.pieces.length > 8 ? '...' : ''}`
        : item.variantCount
          ? `${item.variantCount} variants`
          : '';
    const line = `\n- [${item.category}] ${item.name}${meta ? ` (${meta})` : ''} -> ${item.usageHint}`;

    if (len + line.length > maxChars) {
      if (lines.length === 1) {
        lines.push(line.slice(0, Math.max(40, maxChars - len - 3)) + '...');
      }
      break;
    }
    lines.push(line);
    len += line.length;
  }

  return lines.join('');
}
