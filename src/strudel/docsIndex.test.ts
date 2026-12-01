import { describe, expect, it } from 'vitest';
import { formatDocsForLLM, searchDocs } from './docsIndex';

describe('docsIndex', () => {
  it('finds exact functions and effects by name or alias', () => {
    const lpf = searchDocs({ query: 'lpf' });
    expect(lpf.entries[0]?.id).toBe('fx-lpf');

    const reverb = searchDocs({ query: 'reverb' });
    expect(reverb.entries[0]?.id).toBe('fx-room');

    const sidechain = searchDocs({ query: 'sidechain' });
    expect(sidechain.entries[0]?.id).toBe('fx-duck');

    const scale = searchDocs({ query: 'scale', category: 'theory' });
    expect(scale.entries.some((e) => e.id === 'th-scale')).toBe(true);
  });

  it('filters by category and handles multi-word queries', () => {
    const mini = searchDocs({ category: 'mini-notation', limit: 15 });
    expect(mini.entries.length).toBeGreaterThanOrEqual(5);
    expect(mini.entries.every((e) => e.category === 'mini-notation')).toBe(true);

    const lowpassFilter = searchDocs({ query: 'lowpass filter' });
    expect(lowpassFilter.entries[0]?.id).toBe('fx-lpf');
  });

  it('falls back to fuzzy Levenshtein matching on typos', () => {
    const typo = searchDocs({ query: 'lowpas' });
    expect(typo.entries.some((e) => e.id === 'fx-lpf')).toBe(true);

    const distortTypo = searchDocs({ query: 'distrot' });
    expect(distortTypo.entries.some((e) => e.id === 'fx-distort-crush')).toBe(true);
  });

  it('formats concise LLM documentation strictly within maxChars budget', () => {
    const result = searchDocs({ category: 'all', limit: 15 });
    const text = formatDocsForLLM(result, 450);
    expect(text.length).toBeLessThanOrEqual(450);
    expect(text).toContain('Strudel Docs');
  });
});
