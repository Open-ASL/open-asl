/** The hex changes for both the board renderer and the rules map. Coordinates
 * are local to a board, before rotation and seam aliases. */
export interface Overlay {
  woods?: string;
  clear?: string;
  pond?: string;
  orchard?: string;
  stream?: string;
  stone?: string;
  road?: string;
  runway?: boolean;
  level2?: boolean;
  dry?: boolean;
  olive?: boolean;
  pave?: boolean;
  noGrain?: boolean;
  woodedBrush?: boolean;
  masonry?: boolean;
}

export const pavedRoute = new Set(
  '2GG5 2GG6 2FF5 2EE5 2DD4 2DD3 2CC3 2BB2 2AA2 2Z2 2Y2 2X1 2W1 2V1 2U2 2U3 2V3 2V4 2V5 2U6 2U7 2V7 2W8 2X8 2Y9 2Y10 43I10 43J9 43K10 43L9 43L8 43L7 43L6 43M6 43N5 43O5 43P4 43Q4 43R3 43S3 43T2 43U3 43V3 43W4 43X4 43Y5 43Z5 43AA5 43BB4 43CC4 43DD3 43EE4 43FF4 43GG5 43GG6'.split(
    ' ',
  ),
);

export const provenceBoards: Record<string, Record<string, Overlay>> = {
  pp1: {
    17: {
      woods: 'M5 M2 N1 L7 L8 M8 N6 N7 O6 O7 M3 M4 N2 N3 N4',
      clear: 'Q6 Q7 R1 R2 S2',
      noGrain: true,
      masonry: true,
    },
    19: { noGrain: true, masonry: true },
  },
  pp2: {
    12: { pond: 'N8 N9 O9 O10 P9', road: 'I2 H2 G3 F3 E4 D4 C5 B5', olive: true, pave: true },
    13: { stream: 'A3 B3 C3 D3 E4 F4 G5 H5 I6', olive: true, pave: true },
    3: { stone: 'CC2', olive: true, pave: true },
    15: { olive: true, pave: true },
  },
  pp3: {
    15: { woods: 'C10 B9 C9', orchard: 'M10', woodedBrush: true },
    35: {
      orchard: 'M1',
      stream: 'C4 D4 E4 F4 G4 H4 I5 J5 K6 L5 M5 M4 N3 O3 P2',
      pond: 'A4 B3 B4',
      woodedBrush: true,
    },
  },
  pp5: {
    18: { woods: 'DD6 CC2 CC1 Y2 Z1 Z2 AA2 DD8 DD9 EE9 EE10 FF9', pave: true, masonry: true },
  },
  pp6: { 2: { clear: 'E1' }, 41: { woods: 'BB10 CC10', dry: true } },
  pp7: { 2: { level2: true, olive: true }, 43: { clear: 'H8 H9 I9', level2: true, olive: true } },
  pp9: { 21: { runway: true, masonry: true } },
  pp10: { 41: { clear: 'FF2 FF3', dry: true, masonry: true } },
};

// Black bars at the shared sides of the rowhouses. Keep the building
// connected for Control, including the 52 single-building draws on PP9.
export const rowhouses: Record<string, string[]> = {
  12: ['O4 P3 Q4', 'O6 O7'],
  20: ['D4 E5 F5 G6 H6 I7', 'M3 M4 N3 O3 P2 Q2', 'U8 V7 W7 X6', 'BB8 CC9 DD9'],
  21: ['P8 O8 P7 Q7', 'R2 R3 R4 R5 R6', 'R3 S3', 'X5 X6 X7 Y8 Z8', 'Z5 Z6 Z7'],
  41: ['V6 V7', 'V8 W9', 'X1 X2'],
};
