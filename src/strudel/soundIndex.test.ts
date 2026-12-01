import { describe, expect, it } from 'vitest';
import { classifySoundMap, formatSoundsForLLM, searchSounds } from './soundIndex';

const MOCK_SOUND_MAP: Record<string, unknown> = {
  sawtooth: { data: { type: 'synth', prebake: true } },
  triangle: { data: { type: 'synth', prebake: true } },
  square: { data: { type: 'synth', prebake: true } },
  gm_piano: { data: { type: 'soundfont', fonts: ['a', 'b'] } },
  gm_epiano1: { data: { type: 'soundfont', fonts: ['a'] } },
  rolandtr909_bd: { data: { type: 'sample', samples: ['bd1.wav', 'bd2.wav'] } },
  rolandtr909_sd: { data: { type: 'sample', samples: ['sd1.wav'] } },
  rolandtr909_hh: { data: { type: 'sample', samples: ['hh1.wav'] } },
  bd: { data: { type: 'sample', samples: ['bd0.wav', 'bd1.wav', 'bd2.wav'] } },
  sd: { data: { type: 'sample', samples: ['sd0.wav'] } },
  arpy: { data: { type: 'sample', samples: ['arpy0.wav', 'arpy1.wav'] } },
  casio: { data: { type: 'sample', samples: ['c0.wav'] } },
};

describe('soundIndex', () => {
  it('classifies synths, GM instruments, grouped drum banks, drums, and samples', () => {
    const classified = classifySoundMap(MOCK_SOUND_MAP);

    expect(classified.totalLoaded).toBe(12);
    expect(classified.counts).toEqual({
      synths: 3,
      banks: 1,
      drums: 2,
      instruments: 2,
      samples: 2,
    });

    const bank = classified.items.find((i) => i.name === 'rolandtr909');
    expect(bank).toMatchObject({
      category: 'banks',
      variantCount: 3,
      pieces: ['bd', 'hh', 'sd'],
    });
    expect(bank?.usageHint).toContain('.bank("rolandtr909")');
  });

  it('searches across readable queries, bank pieces, categories, and typos', () => {
    const piano = searchSounds({ query: 'piano', category: 'instruments' }, MOCK_SOUND_MAP);
    expect(piano.items.map((i) => i.name)).toEqual(['gm_piano', 'gm_epiano1']);

    const bankBy909 = searchSounds({ query: '909' }, MOCK_SOUND_MAP);
    expect(bankBy909.items[0]?.name).toBe('rolandtr909');

    const typo = searchSounds({ query: 'sawtooh' }, MOCK_SOUND_MAP);
    expect(typo.items[0]?.name).toBe('sawtooth');

    const multiKeyword = searchSounds({ query: 'perc arpy synth' }, MOCK_SOUND_MAP);
    expect(multiKeyword.items.some((i) => i.name === 'arpy')).toBe(true);
    expect(multiKeyword.items.some((i) => i.name === 'sawtooth')).toBe(true);
  });

  it('formats compact sound catalog output strictly within maxChars', () => {
    const res = searchSounds({ category: 'all' }, MOCK_SOUND_MAP);
    const text = formatSoundsForLLM(res, 380);
    expect(text.length).toBeLessThanOrEqual(380);
    expect(text).toContain('Loaded Sounds (12 raw keys');
  });
});
