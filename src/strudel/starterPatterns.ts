export interface StarterPattern {
  id: string;
  filename: string;
  title: string;
  bpm: number;
  genre: string;
  description: string;
  code: string;
}

export const STARTER_PATTERNS: StarterPattern[] = [
  {
    id: 'cyber-funk-groove',
    filename: 'cyber_funk.strudel',
    title: 'Cyber Funk Groove',
    bpm: 112,
    genre: 'Electro-Funk',
    description: 'Syncopated slap-synth bass, crisp drums, and warm Rhodes chords at 112 BPM.',
    code: `// Cyber Funk Groove — 112 BPM
setcpm(112 / 4)

// @layer drums
$: s("bd(3,8), [~ sd]*2, hh*8, [~ cp]/2")
  .bank("RolandTR909")
  .gain("0.9 0.75 0.55 0.7")
  .room(0.15)

// @layer bass
$: note("e1 ~ e1 g1 [a1 ~] b1 d2 [b1 a1]")
  .s("sawtooth")
  .lpf(sine.range(380, 1800).slow(4))
  .lpq(6)
  .decay(0.18)
  .sustain(0.2)
  .gain(0.72)

// @layer chords
$: note("<[e3,g3,b3,d4] [a3,c4,e4,g4] [d3,f#3,a3,c4] [b2,d3,f#3,a3]>")
  .s("gm_epiano1")
  .struct("~ [1 ~] 1 ~")
  .room(0.45)
  .delay(0.2)
  .gain(0.5)

// @layer lead
$: note("~ [e4 g4] b4 ~ [d5 b4] a4 [g4 e4] ~")
  .s("square")
  .lpf(1600)
  .decay(0.22)
  .sustain(0.1)
  .delay(0.35)
  .gain(0.28)
`,
  },
  {
    id: 'midnight-acid-house',
    filename: 'midnight_acid.strudel',
    title: 'Midnight Acid House',
    bpm: 126,
    genre: 'Acid House',
    description: 'Four-on-the-floor kick, resonant 303-style acid line, and shimmering hats at 126 BPM.',
    code: `// Midnight Acid House — 126 BPM
setcpm(126 / 4)

// @layer kick
$: s("bd*4")
  .bank("RolandTR909")
  .gain(0.95)

// @layer percussion
$: s("[~ hh]*4, [~ cp]*2, [~ oh]/2")
  .bank("RolandTR909")
  .gain("0.55 0.7")
  .hpf(400)

// @layer acid
$: note("c2 c2 c3 [eb2 g2] c2 bb1 c2 [g2 f2]")
  .s("sawtooth")
  .lpf(perlin.range(250, 2600).fast(2))
  .lpq(11)
  .distort(0.25)
  .decay(0.16)
  .sustain(0.15)
  .gain(0.62)

// @layer pad
$: note("<[c4,eb4,g4,bb4] [ab3,c4,eb4,g4]>")
  .s("triangle")
  .attack(0.3)
  .release(0.8)
  .room(0.6)
  .gain(0.32)
`,
  },
  {
    id: 'lofi-chill-study',
    filename: 'lofi_chill.strudel',
    title: 'Lo-Fi Chill Study',
    bpm: 82,
    genre: 'Lo-Fi Beats',
    description: 'Laid-back swung drums with lush minor 9th chords and gentle tape delay at 82 BPM.',
    code: `// Lo-Fi Chill Study — 82 BPM
setcpm(82 / 4)

// @layer drums
$: s("bd ~ [~ bd] ~, ~ sd ~ [sd:2 ~], hh*8")
  .gain("0.8 0.7 0.4")
  .lpf(3800)
  .room(0.25)

// @layer chords
$: note("<[f3,ab3,c4,eb4,g4] [eb3,g3,bb3,d4,f4] [db3,f3,ab3,c4,eb4] [c3,eb3,g3,bb3,d4]>")
  .s("gm_epiano1")
  .lpf(1900)
  .room(0.55)
  .delay(0.3)
  .gain(0.52)

// @layer bass
$: note("<f2 eb2 db2 c2>")
  .s("sine")
  .decay(0.6)
  .sustain(0.4)
  .gain(0.68)

// @layer sparkle
$: note("~ [ab4 c5] ~ [eb5 c5] ~ [g4 bb4] ~ ~")
  .s("triangle")
  .delay(0.45)
  .room(0.6)
  .gain(0.25)
`,
  },
];
