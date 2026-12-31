// 窗雨手记 · Modern Piano. The columns are tempo, touch, LH, RH, optional
// inner voice, and any mid-bar pedal changes (eighth-note position).
// Each cell is an eighth. Dots let the previous key ring; '-' releases it.
// '/' divides a cell, '+' rolls a chord from the bottom. ! and ? shape accents.
// The two sides are through-written; a returning melody never loops the audio.
export const late = `
65 48 | - . | A4 B4
70 58 | G2 . D3 . B3 . . . | F#5! . . E5 D5 . A4 . | - . . . . . . D4?
73 53 | F#2 . A3 . . D4 . . | . . . F#4 E4 . D4 . | - . . . . . . A3?
72 54 | E2 . B2 . F#3 . B3 . | - . F#4 A4 B4 . . A4 | - . . . G3 . . .
64 50 | A2 . E3 . G3 . . . | E4 . . . - . A4 B4 | - . D4 . C#4 . - . | 4
75 61 | G2 D3 . A3 B3 . D4 . | F#5! . . E5 D5 . F#5 E5
76 57 | A2 E3 . B3 C#4 . . E3 | . . C#5 . A4 . . F#4 | - . . . . E4? . .
74 57 | B2 F#3 . A3 D4 . . . | A4 . B4 C#5 D5 . . C#5
67 54 | F#2 . C#3 . A3 . C#4 . | A4 . . . - F#4 A4 B4 | - . E4 . . . - .
76 62 | G2 D3 A3 B3 D4 . B3 A3 | F#5 . . E5 D5 A4 . .
77 60 | F#2 A2 D3 A3 . C#4 D4 . | . . F#4 A4 D5 . . C#5
77 62 | E2 B2 E3 F#3 G3 B3 E4 . | B4 . A4 . F#4 . . A4 | - . . . . . G4? .
72 58 | A2 E3 G3 . C#4 E4 . A3 | B4 . C#5/D5 E5 . D5 . C#5 | - . . . A4 . . . | 4
76 62 | B2 F#3 B3 . D4 . A3 . | D5! . . A4 . . F#4 E4
75 57 | F#2 C#3 A3 . D4 . . . | F#4 . . . E4 A4 C#5 D5
69 56 | G2 D3 . B3 A2 E3 G3 . | B4 . . A4 E5 . D5 C#5? | - . . . . . . . | 4
59 49 | D3 . A3 . F#3 . . . | D5 . . A4 F#4 . . - | - . . . . . A3? .
74 49 | B2 F#3 B3 C#4 D4 . F#3 . | - . . F#4 A4 . B4 .
77 54 | A2 E3 A3 C#4 A3 . E3 . | C#5 . . A4 E4 . . F#4
78 56 | G2 D3 A3 B3 . D4 B3 A3 | G4 . B4 . D5 . . C#5
75 57 | F#2 C#3 A3 . E4 . A3 C#4 | E5 . . . . D5/C#5 A4 .
79 63 | E2 B2 E3 G3 B3 D4 G3 B3 | F#4 . A4 B4 . . G4 .
80 63 | F#2 A2 E3 A3 C#4 E4 A3 C#4 | A4 . C#5 . . . F#4 A4
81 64 | G2 D3 G3 A3 B3 D4 G3 B3 | B4 . D5 . . . A4 B4
74 64 | A2 E3 G3 A3 C#4 E4 . E3 | C#5 . E5 . . E5/F#5 G5 .
82 67 | B2 F#3 A3 D4 F#3 A3 D4 E4 | F#5! . . E5 D5 . A4 . | - . . . . . . F#4
84 68 | A2 E3 A3 C#4 E4 . C#4 E3 | . B4 C#5 E5 A5 . . G5
83 69 | G2 D3 G3 B3 D4 F#4 D4 B3 | F#5 . D5 . A4 . F#5 E5
79 65 | F#2 C#3 F#3 A3 C#4 A3 E3 . | . . . . - A4 C#5 D5
82 66 | E2 B2 E3 B3 D4 B3 G3 E3 | E5 . F#5 G5 . . F#5 E5 | - . . . B4 . . .
84 69 | F#2 C#3 E3 A3 C#4 A3 E3 C#3 | C#5 . . A4 . F#4 A4 C#5
84 71 | G2 D3 A3 B3 D4 G4 B3 D4 | D5 . . E5/F#5 A5 . G5 F#5
74 65 | A2 E3 A3 D4 E4 . C#4 . | E5 . . . - . A4 B4 | - . A4 . . . - . | 5
80 71 | G2 D3 A3 B3 D4 . A3 D4 | D5+F#5! . . E5 A4+D5 . F#5 A5
81 74 | F#2 A2 D3 A3 D4 F#4 D4 A3 | B5 . A5 . F#5 . E5 F#5 | - . . . A4 . . .
82 76 | E2 B2 E3 B3 D4 G4 B3 D4 | G5 . . A5 B5 . A5 B5
68 76 | A2 E3 G3 D4 A3 . C#4 E4 | D5+D6 . . . C#6/B5 A5 . . | - . . . E5 . . . | 4
79 70 | B2 F#3 A3 D4 A3 D4 . . | F#5 . . E5 D5 B4 . C#5
77 65 | F#2 C#3 A3 . D4 . C#4 . | E5 . . C#5 A4 . F#4 .
70 60 | G2 . D3 B3 D4 . Bb3 . | B4 . . A4 D5 . C5 Bb4 | - . . . G4 . . . | 4
55 52 | D3 . A3 . F#3 . . . | A4 . . F#4 D4 . . -
64 46 | G2 . . D3 . . . . | - . A3 B3 F#4 . . E4
69 50 | F#2 . A2 D3 A3 . . . | D4 . A3 . . . F#4 .
70 52 | E2 . B2 . D3 . G3 . | E4 . F#4 A4 B4 . . A4
59 49 | A2 . E3 . . . . . | E4 . . - . . A4 B4 | - . D4 . C#4 . - . | 4
65 53 | G2 . D3 . A3 B3 . . | F#5 . . E5 D5 . A4 .
61 45 | G2 . . D3 Bb3 . . . | . . G4? . E4 . . D4
58 44 | D2 . A2 . F#3 . A3 . | . . . . - . A4? B4?
43 40 | D3 . A3 . . . . . | E5 . D5 . . . . . | - . . F#4? . . . .
`;

// Side B. Three beats, a descending bass and the other end of the same evening.
// The last pickup remembers the first side. No metronomic oom-pah-pah.
export const after = `
75 44 | B2 . F#3 . . . | D4 . C#4 D4 F#4 .
79 50 | A2 . E3 A3 . . | E4 . . . F#4 A4
82 53 | G2 D3 . B3 . . | B4 . A4 . F#4 .
70 47 | D3 . A3 . . . | E4 . D4 . - .
81 52 | B2 F#3 . A3 D4 . | D5 . C#5 D5 F#5 .
84 58 | A2 E3 A3 . C#4 . | E5 . . . D5 C#5
83 54 | G2 D3 . A3 B3 . | D5 . B4 . A4 . | - . F#4 . D4 .
69 51 | F#2 . C#3 . A#3 . | C#5 . . A#4 F#4 .
83 56 | B2 F#3 D4 . C#4 D4 | - . F#4 . B4 .
86 58 | A2 E3 C#4 . B3 C#4 | . . A4 . E5 .
87 61 | G2 D3 B3 . A3 B3 | . . D5 . F#5 .
80 55 | F#2 A2 D3 A3 . . | . . E5 D5 A4 .
84 60 | E2 B2 E3 G3 B3 . | B4 . F#5 . E5 D5
86 63 | A2 E3 G3 A3 C#4 . | C#5 . E5 . A5 .
81 61 | D3 A3 . E4 . . | . . F#5 . E5 F#5
69 52 | C#3 . A3 . . . | E5 . . . - .
80 57 | B2 F#3 A3 D4 . A3 | D5 . C#5 D5 F#5 .
84 63 | A2 E3 C#4 . A3 E3 | E5 . . F#5 A5 .
86 67 | G2 D3 A3 B3 D4 . | B5 . A5 . F#5 .
82 60 | F#2 A2 D3 A3 D4 . | E5 . D5 . . A4
84 59 | E2 B2 F#3 G3 B3 . | B4 . . C#5 D5 .
80 56 | A2 E3 G3 . C#4 . | E5 . A4 . . G4
76 52 | D3 A3 . D4 . . | F#4 . E4 . D4 .
61 45 | G2 . D3 . . . | . . . . - .
73 46 | B2 . F#3 . . . | D4 . C#4 D4 F#4 .
75 45 | A2 . E3 . . . | E4 . . . - .
67 43 | G2 . D3 . B3 . | - . . . A4? B4?
57 45 | D3 . A3 . . . | F#5 . . E5 D5 .
54 39 | A2 . E3 . A3 . | . . C#5 . A4 .
42 39 | D2 . A2 . . . | D4 . . . . . | - . F#3 . A3 .
`;
