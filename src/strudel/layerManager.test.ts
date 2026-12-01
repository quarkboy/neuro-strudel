import { describe, expect, it } from 'vitest';
import {
  extractBpmFromCode,
  formatNumberedCode,
  parseDocument,
  patchCode,
  serializeDocument,
  setLayerState,
  setTempoInCode,
  upsertLayer,
} from './layerManager';

const SAMPLE_DOC = `// Funky jam header
setcpm(112 / 4)
const swingAmt = 0.05

// @layer drums — crisp 909 kit
$: s("bd(3,8), [~ sd]*2")
  .bank("RolandTR909")
  .gain(0.9)

// @layer bass
$_: note("e1 ~ e1 g1")
  .s("sawtooth")

all(x => x.room(0.1))
`;

describe('layerManager', () => {
  it('round-trips raw JS and annotated layers cleanly via parseDocument and serializeDocument', () => {
    const parsed = parseDocument(SAMPLE_DOC);

    expect(parsed.bpm).toBe(112);
    expect(parsed.layers).toHaveLength(2);
    expect(parsed.layers[0]).toMatchObject({
      name: 'drums',
      state: 'active',
      comment: 'crisp 909 kit',
      annotated: true,
    });
    expect(parsed.layers[1]).toMatchObject({
      name: 'bass',
      state: 'muted',
      annotated: true,
    });

    const reserialized = serializeDocument(parsed.segments);
    expect(reserialized).toContain('const swingAmt = 0.05');
    expect(reserialized).toContain('all(x => x.room(0.1))');
    expect(reserialized).toContain('// @layer drums — crisp 909 kit');
    expect(reserialized).toContain('$_: note("e1 ~ e1 g1")');
  });

  it('upserts existing layer preserving muted state and strips accidental $: prefixes', () => {
    const updated = upsertLayer(SAMPLE_DOC, 'bass', '$: note("a1 c2 e2 g2").s("sawtooth")');
    expect(updated.ok).toBe(true);
    expect(updated.layers.find((l) => l.name === 'bass')?.state).toBe('muted');
    expect(updated.code).toContain('$_: note("a1 c2 e2 g2").s("sawtooth")');
    expect(updated.code).not.toContain('$_: $:');

    const added = upsertLayer(updated.code, 'Lead Synth', 'note("e4 g4 b4").s("square")');
    expect(added.ok).toBe(true);
    const lead = added.layers.find((l) => l.name === 'lead_synth');
    expect(lead).toBeDefined();
    expect(lead?.state).toBe('active');
    expect(added.code).toContain('// @layer lead_synth');
  });

  it('handles setLayerState mute, solo (demoting prior solo), active, and remove', () => {
    const soloDrums = setLayerState(SAMPLE_DOC, 'drums', 'solo');
    expect(soloDrums.ok).toBe(true);
    expect(soloDrums.layers.find((l) => l.name === 'drums')?.state).toBe('solo');
    expect(soloDrums.code).toContain('S$: s("bd(3,8), [~ sd]*2")');

    const soloBass = setLayerState(soloDrums.code, 'bass', 'solo');
    expect(soloBass.ok).toBe(true);
    expect(soloBass.layers.find((l) => l.name === 'bass')?.state).toBe('solo');
    expect(soloBass.layers.find((l) => l.name === 'drums')?.state).toBe('active');

    const removed = setLayerState(soloBass.code, 'bass', 'remove');
    expect(removed.ok).toBe(true);
    expect(removed.layers.find((l) => l.name === 'bass')).toBeUndefined();
  });

  it('updates and clamps tempo and extracts BPM from setcpm/setcps', () => {
    expect(extractBpmFromCode('setcpm(120 / 4)')).toBe(120);
    expect(extractBpmFromCode('setcpm(32)')).toBe(128);
    expect(extractBpmFromCode('setcps(0.5)')).toBe(120);

    const updated = setTempoInCode(SAMPLE_DOC, 138);
    expect(updated.ok).toBe(true);
    expect(updated.bpm).toBe(138);
    expect(updated.code).toContain('setcpm(138 / 4)');

    const clampedHigh = setTempoInCode('s("bd")', 400);
    expect(clampedHigh.bpm).toBe(240);
    expect(clampedHigh.clamped).toBe(true);
    expect(clampedHigh.code).toContain('setcpm(240 / 4)');
  });

  it('patches unique matches and rejects missing or ambiguous snippets', () => {
    const ok = patchCode(SAMPLE_DOC, '.gain(0.9)', '.gain(0.75)');
    expect(ok.ok).toBe(true);
    expect(ok.code).toContain('.gain(0.75)');

    const missing = patchCode(SAMPLE_DOC, '.nonexistent()', '.gain(1)');
    expect(missing.ok).toBe(false);
    expect(missing.matchCount).toBe(0);

    const dup = patchCode('s("bd")\ns("bd")', 's("bd")', 's("sd")');
    expect(dup.ok).toBe(false);
    expect(dup.matchCount).toBe(2);

    expect(formatNumberedCode('a\nb')).toBe('1 | a\n2 | b');
  });
});
