import { describe, expect, it } from 'vitest';
import { STARTER_PATTERNS } from './starterPatterns';

describe('STARTER_PATTERNS', () => {
  it('provides at least 3 unique starter sketches with $: layers', () => {
    expect(STARTER_PATTERNS.length).toBeGreaterThanOrEqual(3);

    const ids = new Set(STARTER_PATTERNS.map((p) => p.id));
    const filenames = new Set(STARTER_PATTERNS.map((p) => p.filename));
    expect(ids.size).toBe(STARTER_PATTERNS.length);
    expect(filenames.size).toBe(STARTER_PATTERNS.length);

    for (const pattern of STARTER_PATTERNS) {
      expect(pattern.title.trim().length).toBeGreaterThan(0);
      expect(pattern.bpm).toBeGreaterThanOrEqual(40);
      expect(pattern.bpm).toBeLessThanOrEqual(240);
      expect(pattern.code).toContain('$:');
      expect(pattern.code).toContain('setcpm(');
    }
  });
});
