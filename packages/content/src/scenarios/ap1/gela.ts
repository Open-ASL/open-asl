/** AP6 SSR 2. Distinct building footprints, shared by the map builder and the board drawing. */
export const GELA_BUILDINGS = {
  X8: ['Y5'],
  X14: ['Q4', 'Q3'],
  'X14-west': ['P3'],
  X17: ['T4', 'T5', 'S4', 'S5', 'R4'],
  X18: ['O6', 'P5'],
  'X18-east': ['P6', 'P7'],
  'X18-south': ['O7'],
};
// Keep these buildings together for control. B23.71 splits them for rout and Mopping Up.
// AP1 SSR 1 removes the bars on the base board. Only AP6 uses these.
export const GELA_ROWHOUSES: [string, string][] = [
  ['U5', 'U6'],
  ['V7', 'W8'],
  ['W3', 'X2'],
  ['W4', 'W5'],
  ['W8', 'X8'],
  ['AA4', 'AA5'],
  ['AA5', 'BB5'],
  ['DD3', 'DD4'],
  ['DD4', 'DD5'],
  ['DD5', 'EE5'],
  ['Q3', 'Q4'],
  ['O6', 'P5'],
  ['P6', 'P7'],
];
// Be4 401 is 33GG3. OC1 1001 covers 402 (33GG2). Be5/6 and OC2/3
// carry that same shoreline west. All water on board 33 is within three
// hexes of land, hence shallow on a slight slope (G13.21, G13.4).
export const gelaShore = (hex: string) => Number(hex.match(/\d+$/)?.[0]) <= 3;

// OC1–OC3 are continuous. Their first two rows and the half-hex seam
// coincide with 33. The outermost dots are half hexes along the south.
export const oceanShape = { columns: 33, rows: 11.5 };
