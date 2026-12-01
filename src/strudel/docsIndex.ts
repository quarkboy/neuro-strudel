import { levenshtein } from './diagnostics';

export type DocCategory = 'mini-notation' | 'functions' | 'effects' | 'theory' | 'examples';

export interface DocEntry {
  id: string;
  name: string;
  aliases?: string[];
  category: DocCategory;
  signature?: string;
  summary: string;
  tags: string[];
  examples: string[];
}

export interface DocSearchOptions {
  query?: string;
  category?: DocCategory | 'all';
  limit?: number;
}

export interface DocSearchResult {
  entries: DocEntry[];
  totalMatches: number;
  query: string;
  category: DocCategory | 'all';
}

export const STRUDEL_DOCS: DocEntry[] = [
  // --- MINI-NOTATION ---
  {
    id: 'mini-sequence',
    name: 'Mini-Notation Sequence & Rests (~)',
    aliases: ['~', '-', 'rest', 'sequence'],
    category: 'mini-notation',
    signature: '"a b ~ c"',
    summary: 'Space-separated items divide one cycle evenly. Use ~ or - for a rest (silence).',
    tags: ['mini', 'rhythm', 'rest', 'silence', 'timing'],
    examples: ['s("bd sd ~ cp")', 'note("c3 ~ e3 g3")'],
  },
  {
    id: 'mini-subdivide',
    name: 'Subdivision Brackets [ ]',
    aliases: ['[]', 'brackets', 'subdivide'],
    category: 'mini-notation',
    signature: '"a [b c] d"',
    summary: 'Square brackets group multiple events into a single beat step, subdividing time evenly.',
    tags: ['mini', 'subdivision', 'fast', 'group'],
    examples: ['s("bd [hh hh] sd [hh hh hh]")', 'note("c3 [e3 g3] b3")'],
  },
  {
    id: 'mini-alternate',
    name: 'Alternation Angle Brackets < >',
    aliases: ['<>', 'alternate', 'cycle'],
    category: 'mini-notation',
    signature: '"<a b c>"',
    summary: 'Plays one item per cycle in sequence (cycle 0 plays a, cycle 1 plays b, cycle 2 plays c). Great for chord progressions.',
    tags: ['mini', 'progression', 'chords', 'cycles', 'alternate'],
    examples: ['note("<c2 f2 g2 c2>").s("sawtooth")', 's("bd <sd cp> hh <oh hh>")'],
  },
  {
    id: 'mini-polyphony',
    name: 'Polyphony / Chords [a,b,c]',
    aliases: ['comma', 'polyphony', 'stacking'],
    category: 'mini-notation',
    signature: '"[c3,e3,g3]" or "bd*4, ~ sd"',
    summary: 'Commas inside mini-notation stack patterns or notes simultaneously at the same time.',
    tags: ['mini', 'chords', 'stack', 'harmony', 'polyphony'],
    examples: ['note("<[c3,e3,g3] [a2,c3,e3]>").s("gm_epiano1")', 's("bd*4, [~ sd]*2, hh*8")'],
  },
  {
    id: 'mini-multiply-divide',
    name: 'Multiply (*) & Divide (/)',
    aliases: ['*', '/', 'speed', 'repeat'],
    category: 'mini-notation',
    signature: '"hh*8" / "[bd sd]/2"',
    summary: '*N repeats an element N times per step; /N slows it across N cycles.',
    tags: ['mini', 'hihat', 'repeat', 'tempo', 'subdivision'],
    examples: ['s("bd*4, hh*8")', 's("[~ cp]/2")'],
  },
  {
    id: 'mini-euclid',
    name: 'Euclidean Rhythms (k,n,o)',
    aliases: ['(k,n)', 'euclidean', 'poly'],
    category: 'mini-notation',
    signature: '"bd(3,8)" or "sd(5,16,2)"',
    summary: 'Distributes k hits as evenly as possible across n steps, with optional rotation offset o.',
    tags: ['mini', 'euclidean', 'groove', 'funk', 'rhythm'],
    examples: ['s("bd(3,8), hh(7,16)")', 'note("c2(3,8)").s("sawtooth")'],
  },
  {
    id: 'mini-probability',
    name: 'Random Chance (?) & Choice (|)',
    aliases: ['?', '|', 'chance', 'random'],
    category: 'mini-notation',
    signature: '"hh?0.5" / "[c3 | e3 | g3]"',
    summary: '? drops an event randomly (default 50%, or ?0.25 to keep 25%). | picks one option at random per step.',
    tags: ['mini', 'probability', 'variation', 'generative'],
    examples: ['s("hh*8?0.7")', 'note("[c3|e3|g3|b3]*4")'],
  },
  {
    id: 'mini-elongate-replicate',
    name: 'Elongate (@) & Replicate (!)',
    aliases: ['@', '!', 'weight', 'stretch'],
    category: 'mini-notation',
    signature: '"c3@2 e3" / "bd!3 sd"',
    summary: '@N gives an event N units of rhythmic weight; !N repeats it as N equal steps without subdividing.',
    tags: ['mini', 'rhythm', 'syncopation', 'weight'],
    examples: ['note("c3@3 e3@2 g3@3")', 's("bd!3 sd")'],
  },
  {
    id: 'mini-sample-index',
    name: 'Sample Index (:n)',
    aliases: [':n', 'variant', 'sample'],
    category: 'mini-notation',
    signature: '"bd:2" or "hh:0 hh:3"',
    summary: 'Appending :N picks the Nth sample variant inside a sound folder or drum kit.',
    tags: ['mini', 'sample', 'drums', 'variation'],
    examples: ['s("bd:0 bd:3, sd:2*2")'],
  },

  // --- FUNCTIONS ---
  {
    id: 'fn-s',
    name: 's',
    aliases: ['sound'],
    category: 'functions',
    signature: 's(pattern)',
    summary: 'Selects a drum sample, bank instrument, or synth waveform by name (supports mini-notation).',
    tags: ['sound', 'sample', 'synth', 'drums'],
    examples: ['s("bd sd hh*4")', 'note("c3 e3 g3").s("sawtooth")'],
  },
  {
    id: 'fn-note',
    name: 'note',
    aliases: ['pitch'],
    category: 'functions',
    signature: 'note(pattern)',
    summary: 'Plays pitched notes by name+octave (e.g. c3, f#4, bb2) or MIDI numbers. Defaults to triangle synth if .s() is omitted.',
    tags: ['melody', 'bass', 'chords', 'pitch'],
    examples: ['note("e1 ~ e1 g1 a1 b1").s("sawtooth")', 'note("[c3,eb3,g3]").s("gm_epiano1")'],
  },
  {
    id: 'fn-n',
    name: 'n',
    category: 'functions',
    signature: 'n(pattern)',
    summary: 'Selects scale degrees (when paired with .scale()) or sample variant indices (when paired with .s()).',
    tags: ['scale', 'degree', 'melody', 'sample'],
    examples: ['n("0 2 4 6").scale("C4:minor").s("piano")', 's("bd").n("<0 1 2 3>")'],
  },
  {
    id: 'fn-stack',
    name: 'stack',
    aliases: ['layer'],
    category: 'functions',
    signature: 'stack(...patterns)',
    summary: 'Plays multiple patterns simultaneously inside a single $: layer.',
    tags: ['polyphony', 'layer', 'combine'],
    examples: ['stack(s("bd*4"), note("c2*4").s("sawtooth"))'],
  },
  {
    id: 'fn-cat',
    name: 'cat',
    aliases: ['slowcat', 'seq'],
    category: 'functions',
    signature: 'cat(...patterns)',
    summary: 'Concatenates patterns across consecutive cycles (one pattern per cycle). Useful for A/B sections.',
    tags: ['arrangement', 'sequence', 'section', 'form'],
    examples: ['cat(s("bd sd"), s("bd*2 [sd cp]"))'],
  },
  {
    id: 'fn-fast-slow',
    name: 'fast / slow',
    aliases: ['fast', 'slow'],
    category: 'functions',
    signature: '.fast(factor) / .slow(factor)',
    summary: 'Multiplies or divides pattern speed relative to the cycle clock.',
    tags: ['time', 'speed', 'rhythm', 'double-time'],
    examples: ['s("bd sd").fast(2)', 'note("c3 e3 g3 b3").slow(2)'],
  },
  {
    id: 'fn-rev',
    name: 'rev',
    category: 'functions',
    signature: '.rev()',
    summary: 'Reverses the order of events within each cycle.',
    tags: ['transform', 'reverse', 'variation'],
    examples: ['note("c3 e3 g3 b3").every(4, rev)'],
  },
  {
    id: 'fn-jux',
    name: 'jux',
    category: 'functions',
    signature: '.jux(transformFn)',
    summary: 'Applies a transformation only to the right stereo channel while keeping the original on the left—instant stereo width.',
    tags: ['stereo', 'pan', 'width', 'transform'],
    examples: ['note("c3 e3 g3 b3").jux(rev).s("sawtooth")'],
  },
  {
    id: 'fn-every',
    name: 'every',
    category: 'functions',
    signature: '.every(n, transformFn)',
    summary: 'Applies a transform every Nth cycle (great for turnarounds and fills on bar 4).',
    tags: ['fill', 'variation', 'cycle', 'conditional'],
    examples: ['s("bd sd hh*4").every(4, x => x.fast(2))'],
  },
  {
    id: 'fn-sometimes',
    name: 'sometimes / often / rarely',
    aliases: ['sometimes', 'often', 'rarely'],
    category: 'functions',
    signature: '.sometimes(fn) / .often(fn) / .rarely(fn)',
    summary: 'Randomly applies a transformation per event: rarely (25%), sometimes (50%), often (75%).',
    tags: ['probability', 'generative', 'humanize'],
    examples: ['s("hh*8").sometimes(x => x.speed(1.5))'],
  },
  {
    id: 'fn-euclid',
    name: 'euclid / euclidRot',
    aliases: ['euclid', 'euclidRot'],
    category: 'functions',
    signature: '.euclid(pulses, steps)',
    summary: 'Structures a pattern using Euclidean rhythm pulses over steps.',
    tags: ['euclidean', 'rhythm', 'polyrhythm'],
    examples: ['s("cp").euclid(3, 8)', 'note("c2").euclidRot(5, 16, 2).s("sawtooth")'],
  },
  {
    id: 'fn-struct-mask',
    name: 'struct / mask',
    aliases: ['struct', 'mask'],
    category: 'functions',
    signature: '.struct(boolPattern) / .mask(boolPattern)',
    summary: 'struct imposes a rhythmic gate pattern (1/0 or ~); mask silences events where the mask is 0/~.',
    tags: ['gate', 'rhythm', 'chords', 'chop'],
    examples: ['note("[c3,e3,g3]").struct("1 ~ 1 [~ 1]")', 's("hh*16").mask("<1 1 0 1>")'],
  },
  {
    id: 'fn-off',
    name: 'off / superimpose',
    aliases: ['off', 'superimpose'],
    category: 'functions',
    signature: '.off(timeOffset, fn) / .superimpose(fn)',
    summary: 'Layers a transformed copy on top of the original pattern (off shifts it in time, e.g. 1/8 cycle for echoes/harmonies).',
    tags: ['harmony', 'canon', 'echo', 'layer'],
    examples: ['note("c3 e3 g3").off(1/8, x => x.add(7)).s("triangle")'],
  },
  {
    id: 'fn-ply',
    name: 'ply',
    category: 'functions',
    signature: '.ply(n)',
    summary: 'Repeats each event N times within its own duration—great for snare rolls and hi-hat ratchets.',
    tags: ['roll', 'ratchet', 'trap', 'fill'],
    examples: ['s("hh*4").sometimes(x => x.ply(3))'],
  },
  {
    id: 'fn-arp',
    name: 'arp',
    category: 'functions',
    signature: '.arp(indexPattern)',
    summary: 'Arpeggiates stacked chord notes using an index pattern.',
    tags: ['arpeggio', 'chords', 'synth', 'melody'],
    examples: ['note("[c3,e3,g3,b3]").arp("0 1 2 3 2 1").s("sawtooth")'],
  },
  {
    id: 'fn-swing',
    name: 'swing / swingBy',
    aliases: ['swing', 'swingBy'],
    category: 'functions',
    signature: '.swing(subdivision) / .swingBy(amount, subdivision)',
    summary: 'Adds human swing groove by delaying off-beat subdivisions.',
    tags: ['groove', 'funk', 'lofi', 'humanize'],
    examples: ['s("hh*8").swing(4)', 's("bd sd hh*8").swingBy(0.18, 4)'],
  },
  {
    id: 'fn-setcpm',
    name: 'setcpm / setcps',
    aliases: ['setcpm', 'setcps', 'bpm', 'tempo'],
    category: 'functions',
    signature: 'setcpm(bpm / 4)',
    summary: 'Sets global tempo in cycles per minute. In 4/4 time, divide target BPM by 4 (e.g. 120 BPM = setcpm(120 / 4)).',
    tags: ['tempo', 'bpm', 'clock'],
    examples: ['setcpm(124 / 4)'],
  },
  {
    id: 'fn-all-each',
    name: 'all / each',
    aliases: ['all', 'each'],
    category: 'functions',
    signature: 'all(fn) / each(fn)',
    summary: 'Applies a transform globally across all active $: layers (combined or individually).',
    tags: ['global', 'master', 'fx', 'transition'],
    examples: ['all(x => x.lpf(1200))'],
  },
  {
    id: 'fn-signals',
    name: 'Continuous Signals (sine, saw, tri, rand, perlin, irand)',
    aliases: ['sine', 'saw', 'tri', 'rand', 'perlin', 'irand', 'range'],
    category: 'functions',
    signature: 'sine.range(min, max).slow(4)',
    summary: 'Continuous LFO and random signals for smooth filter sweeps or generative melodies. Always pipe through .range(min, max) or .segment(n).',
    tags: ['lfo', 'modulation', 'sweep', 'random', 'generative'],
    examples: ['note("c2*8").s("sawtooth").lpf(sine.range(300, 2400).slow(4))', 'n(irand(7).seg(8)).scale("C4:minor")'],
  },

  // --- EFFECTS & SYNTHESIS ---
  {
    id: 'fx-bank',
    name: 'bank',
    category: 'effects',
    signature: '.bank("RolandTR909")',
    summary: 'Selects a drum machine sample bank prefix for s() patterns (e.g., RolandTR808, RolandTR909, LinnDrum).',
    tags: ['drums', 'kit', '808', '909', 'sample'],
    examples: ['s("bd*4, [~ sd]*2, hh*8").bank("RolandTR808")'],
  },
  {
    id: 'fx-gain',
    name: 'gain / velocity / postgain',
    aliases: ['gain', 'velocity', 'postgain', 'volume'],
    category: 'effects',
    signature: '.gain(0.8)',
    summary: 'Controls amplitude/loudness (typically 0.1 to 1.0). Supports patterns for dynamic accents.',
    tags: ['volume', 'mix', 'dynamics', 'accent'],
    examples: ['s("hh*8").gain("0.8 0.35 0.6 0.35")'],
  },
  {
    id: 'fx-pan',
    name: 'pan',
    category: 'effects',
    signature: '.pan(0..1)',
    summary: 'Stereo panning where 0 is hard left, 0.5 is center, and 1 is hard right.',
    tags: ['stereo', 'mix', 'width'],
    examples: ['s("hh*8").pan(sine.range(0.2, 0.8))'],
  },
  {
    id: 'fx-lpf',
    name: 'lpf / lpq (Lowpass Filter)',
    aliases: ['lpf', 'cutoff', 'lpq', 'resonance'],
    category: 'effects',
    signature: '.lpf(hz).lpq(resonance)',
    summary: 'Lowpass filter cutting frequencies above hz; lpq adds resonant peak (0–15) for warm or squelchy acid synth tones.',
    tags: ['filter', 'lowpass', 'cutoff', 'resonance', 'acid', 'warm'],
    examples: ['note("c2*8").s("sawtooth").lpf(800).lpq(6)'],
  },
  {
    id: 'fx-lpenv',
    name: 'lpenv / lpdecay',
    aliases: ['lpenv', 'lpattack', 'lpdecay'],
    category: 'effects',
    signature: '.lpf(300).lpenv(4).lpdecay(0.15)',
    summary: 'Modulates the lowpass filter with a per-note envelope—essential for punchy funk bass and 303 plucks.',
    tags: ['filter', 'envelope', 'pluck', 'bass', '303'],
    examples: ['note("e1 ~ e1 g1").s("sawtooth").lpf(280).lpenv(5).lpdecay(0.18)'],
  },
  {
    id: 'fx-hpf-bpf',
    name: 'hpf / bpf (Highpass & Bandpass)',
    aliases: ['hpf', 'bpf', 'hcutoff', 'bandf'],
    category: 'effects',
    signature: '.hpf(hz) / .bpf(hz)',
    summary: 'Highpass removes muddy bass below hz; bandpass isolates a frequency band.',
    tags: ['filter', 'highpass', 'bandpass', 'eq', 'mix'],
    examples: ['s("hh*8").hpf(1200)', 's("pad").bpf(900).bpq(3)'],
  },
  {
    id: 'fx-vowel',
    name: 'vowel',
    category: 'effects',
    signature: '.vowel("a e i o u")',
    summary: 'Applies a formant vowel filter for talking/vocal synth textures.',
    tags: ['filter', 'formant', 'talkbox', 'funk'],
    examples: ['note("e2*4").s("sawtooth").vowel("<a o u e>")'],
  },
  {
    id: 'fx-room',
    name: 'room / roomsize (Reverb)',
    aliases: ['room', 'roomsize', 'reverb'],
    category: 'effects',
    signature: '.room(0..1).roomsize(1..10)',
    summary: 'Adds algorithmic reverb wetness (room) and decay tail size (roomsize). Keep drums subtle (0.1–0.25) and pads lush (0.5–0.8).',
    tags: ['reverb', 'space', 'ambience', 'tail'],
    examples: ['note("[c3,e3,g3]").s("gm_epiano1").room(0.55).roomsize(4)'],
  },
  {
    id: 'fx-delay',
    name: 'delay / delaytime / delayfeedback',
    aliases: ['delay', 'delaytime', 'delayfeedback', 'echo'],
    category: 'effects',
    signature: '.delay(wet).delaytime(sec).delayfeedback(0..0.9)',
    summary: 'Echo effect. Defaults to tempo-synced 3/16 cycle; customize delaytime or feedback (keep feedback < 0.85).',
    tags: ['echo', 'delay', 'dub', 'space'],
    examples: ['note("e4 ~ g4 b4").s("triangle").delay(0.4).delayfeedback(0.5)'],
  },
  {
    id: 'fx-distort-crush',
    name: 'distort / crush / coarse / shape',
    aliases: ['distort', 'crush', 'coarse', 'shape', 'bitcrush'],
    category: 'effects',
    signature: '.distort(amt) / .crush(bits) / .coarse(factor)',
    summary: 'Saturation and lo-fi crunch. distort adds overdrive; crush reduces bit depth (4–8 for retro grit); coarse lowers sample rate.',
    tags: ['distortion', 'saturation', 'lofi', 'bitcrusher', 'grit'],
    examples: ['note("c2*4").s("sawtooth").distort(0.35).lpf(1400)', 's("bd sd").crush(6)'],
  },
  {
    id: 'fx-mod',
    name: 'phaser / tremolo',
    aliases: ['phaser', 'tremolo', 'vibrato'],
    category: 'effects',
    signature: '.phaser(rate) / .tremolo(rate)',
    summary: 'Modulation effects: phaser sweeps comb notches (classic Rhodes funk); tremolo modulates amplitude.',
    tags: ['modulation', 'rhodes', 'funk', 'sweep'],
    examples: ['note("<[e3,g3,b3,d4]>").s("gm_epiano1").phaser(2)'],
  },
  {
    id: 'fx-adsr',
    name: 'attack / decay / sustain / release (ADSR)',
    aliases: ['attack', 'decay', 'sustain', 'release', 'adsr'],
    category: 'effects',
    signature: '.attack(s).decay(s).sustain(0..1).release(s)',
    summary: 'Shapes volume envelope in seconds: short attack/decay for plucks/percussion, slow attack/release for ambient pads.',
    tags: ['envelope', 'adsr', 'pad', 'pluck', 'synth'],
    examples: ['note("[c3,eb3,g3]").s("sawtooth").attack(0.35).release(0.9).lpf(1100)'],
  },
  {
    id: 'fx-slicing',
    name: 'speed / begin / end / cut / clip',
    aliases: ['speed', 'begin', 'end', 'cut', 'clip', 'legato'],
    category: 'effects',
    signature: '.speed(1).begin(0).end(1).cut(1)',
    summary: 'Sample manipulation: speed changes pitch/rate (negative = reverse), begin/end slice 0..1, cut(group) chokes overlapping hits (e.g. hi-hats).',
    tags: ['sampler', 'choke', 'reverse', 'breakbeat', 'slice'],
    examples: ['s("hh*8, oh").cut(1)', 's("breaks165").slice(8, "0 1 2 3 4 5 6 7")'],
  },
  {
    id: 'fx-duck',
    name: 'orbit / duckorbit (Sidechain Ducking)',
    aliases: ['orbit', 'duckorbit', 'duckattack', 'duckdepth', 'sidechain'],
    category: 'effects',
    signature: '.orbit(2) / .duckorbit(2).duckdepth(0.8)',
    summary: 'Routes layers to separate audio orbits so a kick on orbit 1 can sidechain-duck bass/pads on orbit 2.',
    tags: ['sidechain', 'ducking', 'pump', 'house', 'edm', 'mix'],
    examples: [
      's("bd*4").duckorbit(2).duckdepth(0.8).duckattack(0.15)',
      'note("[c3,eb3,g3]").s("sawtooth").orbit(2)',
    ],
  },
  {
    id: 'fx-fm',
    name: 'fm / fmh (FM Synthesis)',
    aliases: ['fm', 'fmh', 'fmdecay', 'fmenv'],
    category: 'effects',
    signature: '.fm(index).fmh(ratio)',
    summary: 'Applies FM synthesis modulation to oscillators—great for metallic bells, Rhodes tines, and growling basses.',
    tags: ['fm', 'synthesis', 'metallic', 'bell', 'bass'],
    examples: ['note("c3 e3 g3 b3").s("sine").fm(2).fmh(2.5)'],
  },

  // --- THEORY ---
  {
    id: 'th-scale',
    name: 'scale',
    category: 'theory',
    signature: 'n("0 2 4 5").scale("C3:minor")',
    summary: 'Maps numeric scale degrees in n() to pitches in a named key and scale (e.g., "C3:minor", "E2:dorian", "F3:minor pentatonic").',
    tags: ['theory', 'scale', 'melody', 'key', 'harmony'],
    examples: ['n("0 2 4 [6 5] 4").scale("E3:dorian").s("sawtooth")'],
  },
  {
    id: 'th-scales-ref',
    name: 'Common Scale Names Reference',
    aliases: ['scales', 'modes', 'dorian', 'pentatonic', 'minor', 'major'],
    category: 'theory',
    signature: '"<Root><Octave>:<scaleName>"',
    summary: 'Reliable scale names: major, minor, dorian, phrygian, lydian, mixolydian, minor pentatonic, major pentatonic, blues, harmonic minor, melodic minor.',
    tags: ['theory', 'scales', 'modes', 'reference'],
    examples: ['n("0 1 2 3 4").scale("A2:minor pentatonic")', 'n("0 2 4 6").scale("D3:dorian")'],
  },
  {
    id: 'th-chord',
    name: 'chord & voicing',
    aliases: ['chord', 'voicing', 'chords'],
    category: 'theory',
    signature: 'chord("<Cm7 F7 Bbmaj7>").voicing()',
    summary: 'Expands chord symbols (Cm7, F9, Am7b5, Dm, G7) into voiced note stacks via @strudel/tonal.',
    tags: ['theory', 'chords', 'jazz', 'lofi', 'harmony'],
    examples: ['chord("<Em9 A13 Dm9 G13>").voicing().s("gm_epiano1")'],
  },
  {
    id: 'th-transpose',
    name: 'add / scaleTranspose / transpose',
    aliases: ['add', 'scaleTranspose', 'transpose'],
    category: 'theory',
    signature: '.add(note(12)) / .scaleTranspose(2)',
    summary: 'Shifts pitch up/down by semitones (note pattern + .add(12)) or scale steps (n pattern + .scaleTranspose(2)).',
    tags: ['theory', 'octave', 'transpose', 'harmony'],
    examples: ['note("c2 e2 g2").add("<0 12>")', 'n("0 2 4").scaleTranspose("<0 3>").scale("C3:minor")'],
  },

  // --- EXAMPLES ---
  {
    id: 'ex-electro-funk',
    name: 'Recipe: Electro-Funk Groove',
    category: 'examples',
    signature: 'setcpm(112 / 4)',
    summary: 'Punchy Euclidean kick/clap with a resonant envelope-filtered slap synth bass and Rhodes stabs.',
    tags: ['example', 'funk', 'bass', 'groove'],
    examples: [
      `setcpm(112 / 4)\n$: s("bd(3,8), [~ sd]*2, hh*8").bank("RolandTR909")\n$: note("e1 ~ e1 g1 [a1 ~] b1").s("sawtooth").lpf(350).lpenv(4).lpdecay(0.16)`,
    ],
  },
  {
    id: 'ex-house-duck',
    name: 'Recipe: French House with Sidechain',
    category: 'examples',
    signature: 'setcpm(124 / 4)',
    summary: 'Four-on-the-floor kick ducking filtered disco chords on orbit 2.',
    tags: ['example', 'house', 'sidechain', 'disco', 'dance'],
    examples: [
      `setcpm(124 / 4)\n$: s("bd*4").bank("RolandTR909").duckorbit(2).duckdepth(0.85)\n$: chord("<Am7 Dm7 G7 Cmaj7>").voicing().s("sawtooth").lpf(1400).orbit(2)`,
    ],
  },
  {
    id: 'ex-acid-303',
    name: 'Recipe: Acid 303 Squelch',
    category: 'examples',
    signature: 'setcpm(130 / 4)',
    summary: 'Resonant lowpass filter swept with perlin noise and light overdrive.',
    tags: ['example', 'acid', '303', 'techno', 'bass'],
    examples: [
      `$: note("c2 c2 c3 [eb2 g2] c2 bb1").s("sawtooth").lpf(perlin.range(250, 2500).fast(2)).lpq(11).distort(0.25)`,
    ],
  },
  {
    id: 'ex-dnb',
    name: 'Recipe: Drum & Bass Two-Step',
    category: 'examples',
    signature: 'setcpm(172 / 4)',
    summary: 'Fast two-step breakbeat rhythm with deep sub bass at 172 BPM.',
    tags: ['example', 'dnb', 'drum and bass', 'fast', 'sub'],
    examples: [
      `setcpm(172 / 4)\n$: s("bd ~ ~ [~ bd] ~ ~ sd ~, hh*8").gain("0.9 0.5")\n$: note("<f1 ~ eb1 ~>").s("sine").gain(0.85)`,
    ],
  },
  {
    id: 'ex-lofi',
    name: 'Recipe: Lo-Fi Jazz Chords',
    category: 'examples',
    signature: 'setcpm(84 / 4)',
    summary: 'Swung drums with warm lowpassed electric piano chords and subtle reverb/delay.',
    tags: ['example', 'lofi', 'chill', 'chords', 'jazz'],
    examples: [
      `setcpm(84 / 4)\n$: chord("<Fm9 Bb13 Ebmaj9 Cm7>").voicing().s("gm_epiano1").lpf(1800).room(0.5)`,
    ],
  },
  {
    id: 'ex-vocals',
    name: 'NeuroSynth Vocals (sing_phrase & loopAt)',
    aliases: ['vocals', 'sing', 'sing_phrase', 'voice', 'neurosynth', 'lyrics'],
    category: 'examples',
    signature: 's("vocal_<name>").loopAt(cycles)',
    summary:
      'Use the sing_phrase tool to synthesize Neuro-sama singing English or Japanese lyrics synced to the current BPM, then sequence or chop the registered sample with loopAt() or chop().',
    tags: ['example', 'vocals', 'singing', 'neuro', 'lyrics', 'loopAt', 'sample'],
    examples: [
      `$: s("vocal_hook").loopAt(2).room(0.3).gain(0.95)`,
      `$: s("vocal_hook").loopAt(2).chop(8).pan(sine.range(0.3, 0.7)).delay(0.25)`,
    ],
  },
];

function scoreEntry(entry: DocEntry, tokens: string[]): number {
  const nameLower = entry.name.toLowerCase();
  const aliasesLower = (entry.aliases ?? []).map((a) => a.toLowerCase());
  const tagsLower = entry.tags.map((t) => t.toLowerCase());
  const summaryLower = entry.summary.toLowerCase();
  const examplesLower = entry.examples.join('\n').toLowerCase();

  let totalScore = 0;

  for (const token of tokens) {
    let tokenScore = 0;

    if (nameLower === token || aliasesLower.includes(token)) {
      tokenScore = 100;
    } else if (nameLower.startsWith(token) || aliasesLower.some((a) => a.startsWith(token))) {
      tokenScore = 70;
    } else if (tagsLower.includes(token)) {
      tokenScore = 55;
    } else if (nameLower.includes(token) || aliasesLower.some((a) => a.includes(token))) {
      tokenScore = 40;
    } else if (tagsLower.some((t) => t.includes(token))) {
      tokenScore = 30;
    } else if (summaryLower.includes(token)) {
      tokenScore = 18;
    } else if (examplesLower.includes(token)) {
      tokenScore = 10;
    } else {
      return 0; // Require all query tokens to match somewhere for multi-word queries
    }

    totalScore += tokenScore;
  }

  return totalScore;
}

export function searchDocs(options: DocSearchOptions = {}): DocSearchResult {
  const query = (options.query ?? '').trim();
  const category = options.category ?? 'all';
  const limit = Math.max(1, Math.min(30, options.limit ?? 6));

  const pool =
    category === 'all'
      ? STRUDEL_DOCS
      : STRUDEL_DOCS.filter((entry) => entry.category === category);

  if (!query) {
    return {
      entries: pool.slice(0, limit),
      totalMatches: pool.length,
      query,
      category,
    };
  }

  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const directMatches: Array<{ entry: DocEntry; score: number }> = [];

  for (const entry of pool) {
    const score = scoreEntry(entry, tokens);
    if (score > 0) {
      directMatches.push({ entry, score });
    }
  }

  if (directMatches.length > 0) {
    directMatches.sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name));
    return {
      entries: directMatches.slice(0, limit).map((m) => m.entry),
      totalMatches: directMatches.length,
      query,
      category,
    };
  }

  // Fuzzy fallback on name, aliases, and tags when no direct substring match exists
  const normalizedQuery = query.toLowerCase();
  const fuzzyMatches: Array<{ entry: DocEntry; dist: number }> = [];

  for (const entry of pool) {
    const candidates = [entry.name, ...(entry.aliases ?? []), ...entry.tags];
    let bestDist = Infinity;
    for (const candidate of candidates) {
      const dist = levenshtein(normalizedQuery, candidate.toLowerCase());
      if (dist < bestDist) bestDist = dist;
    }
    if (bestDist <= 3) {
      fuzzyMatches.push({ entry, dist: bestDist });
    }
  }

  fuzzyMatches.sort((a, b) => a.dist - b.dist || a.entry.name.localeCompare(b.entry.name));
  return {
    entries: fuzzyMatches.slice(0, limit).map((m) => m.entry),
    totalMatches: fuzzyMatches.length,
    query,
    category,
  };
}

export function formatDocsForLLM(result: DocSearchResult, maxChars = 1800): string {
  if (result.entries.length === 0) {
    return `No Strudel docs matched "${result.query}" (category: ${result.category}). Try broader keywords like "filter", "reverb", "scale", "mini", or "chords".`;
  }

  const header = `Strudel Docs (${result.entries.length}/${result.totalMatches} matches for "${result.query || 'all'}", category: ${result.category}):`;
  const lines: string[] = [header];
  let currentLength = header.length;

  for (const entry of result.entries) {
    const sig = entry.signature ? ` \`${entry.signature}\`` : '';
    const ex = entry.examples[0] ? `\n  ex: ${entry.examples[0].replace(/\n/g, ' ; ')}` : '';
    const block = `\n- [${entry.category}] ${entry.name}${sig}: ${entry.summary}${ex}`;

    if (currentLength + block.length > maxChars) {
      if (lines.length === 1) {
        // Guarantee at least one truncated entry fits
        lines.push(block.slice(0, Math.max(40, maxChars - currentLength - 3)) + '...');
      }
      break;
    }

    lines.push(block);
    currentLength += block.length;
  }

  return lines.join('');
}
