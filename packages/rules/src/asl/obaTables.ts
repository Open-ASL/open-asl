/*
 * Offboard Artillery data from the charts (ASLRB A25 National Capabilities Chart, "OBA ACCESS" column; the Offboard
 * Artillery Firepower Chart).
 *
 * The OBA ACCESS column gives each nationality's Draw Pile as "#B/#R" and its Final Accuracy dr (C1.211, C1.3): German
 * 8B/3R ≤ 2; Italian 7B/3R ≤ 1; Finnish 6B/3R (1939-40), 7B/3R (1941-42), 8B* / 3R (1943 to September 1944), 7B/3R (October
 * 1944 on), ≤ 1; Axis Minor 6B/3R ≤ 1; Allied Minor 6B/3R ≤ 1; Russian 5B/2R ≤ 1; American 10B* / 3R ≤ 2; British 8B/2R ≤ 2;
 * French 6B/2R ≤ 1. "*: Plentiful ammo included (A25.33, A25.78): deduct one Black for Normal ammo". Japanese, Chinese
 * and Partisan OBA wait for Chapter G.
 */

export interface ObaAccessRow {
  black: number;
  red: number;
  /** The Final Accuracy dr a SR needs to land on target (C1.3): ≤ 2 British, German and U.S., ≤ 1 all others. */
  accuracy: number;
  /** The column's black chits include the Plentiful Ammunition chit ("*", A25.33, A25.78). */
  plentifulIncluded?: true;
}

type Dated = { from?: { year: number; month?: number }; row: ObaAccessRow }[];

const ROWS: Record<string, Dated> = {
  ge: [{ row: { black: 8, red: 3, accuracy: 2 } }],
  it: [{ row: { black: 7, red: 3, accuracy: 1 } }],
  fi: [
    { row: { black: 6, red: 3, accuracy: 1 } },
    { from: { year: 1941 }, row: { black: 7, red: 3, accuracy: 1 } },
    { from: { year: 1943 }, row: { black: 8, red: 3, accuracy: 1, plentifulIncluded: true } },
    { from: { year: 1944, month: 10 }, row: { black: 7, red: 3, accuracy: 1 } },
  ],
  ax: [{ row: { black: 6, red: 3, accuracy: 1 } }],
  al: [{ row: { black: 6, red: 3, accuracy: 1 } }],
  ru: [{ row: { black: 5, red: 2, accuracy: 1 } }],
  am: [{ row: { black: 10, red: 3, accuracy: 2, plentifulIncluded: true } }],
  br: [{ row: { black: 8, red: 2, accuracy: 2 } }],
  fr: [{ row: { black: 6, red: 2, accuracy: 1 } }],
};

/** The nationality's OBA ACCESS row at a date (year, month 1-12); null where the chart has none (yet). */
export function obaAccessRow(nationality: string, date: { year?: number; month: number }): ObaAccessRow | null {
  const rows = ROWS[nationality];
  if (!rows) return null;
  const year = date.year;
  if (year === undefined) return rows[0]!.row;
  let out: ObaAccessRow | null = null;
  for (const r of rows) if (!r.from || year > r.from.year || (year === r.from.year && date.month >= (r.from.month ?? 1))) out = r.row;
  return out;
}

export type ObaAmmo = 'plentiful' | 'normal' | 'scarce';

/**
 * A battery's Draw Pile (C1.211): the column's chits, one extra black chit if it has a Pre-Registered hex (C1.73), one
 * extra black chit for Plentiful Ammunition, one extra red chit for Scarce Ammunition. Where the column already includes the
 * Plentiful chit, a battery with Normal or Scarce Ammunition deducts it.
 */
export function drawPileOf(row: ObaAccessRow, ammo: ObaAmmo, preRegistered: boolean): { black: number; red: number } {
  let black = row.black;
  let red = row.red;
  if (row.plentifulIncluded && ammo !== 'plentiful') black--;
  if (!row.plentifulIncluded && ammo === 'plentiful') black++;
  if (ammo === 'scarce') red++;
  if (preRegistered) black++;
  return { black, red };
}

/**
 * The Offboard Artillery Firepower Chart's HE Concentration FP for a caliber (mm): 60mm+ (U.S. only) 8, 70mm+ 12,
 * 80mm+ 16, 100mm+ 20, 120mm+ 24, 150mm+ 30, 200mm+ 36, then 36 with a -1 DRM per size beyond (250, 300, 350, 400mm+).
 */
export function obaFp(caliber: number): { fp: number; drm: number } {
  const steps: [number, number, number][] = [
    [400, 36, -4],
    [350, 36, -3],
    [300, 36, -2],
    [250, 36, -1],
    [200, 36, 0],
    [150, 30, 0],
    [120, 24, 0],
    [100, 20, 0],
    [80, 16, 0],
    [70, 12, 0],
    [60, 8, 0],
  ];
  for (const [min, fp, drm] of steps) if (caliber >= min) return { fp, drm };
  return { fp: 8, drm: 0 };
}

/**
 * The Offboard Artillery Firepower Chart's Harassing Fire column (33%, C1.72): 70mm+ 4, 80mm+ 4, 100mm+ 6, 120mm+ 8, 150mm+
 * 8, 200mm+ 12; NA (null) for U.S. 60mm mortars and 250mm+ ("Harassing Fire and Barrage NA for NOBA and U.S. 60mm mortars").
 */
export function harassFp(caliber: number): number | null {
  if (caliber >= 250 || caliber < 70) return null;
  const steps: [number, number][] = [
    [200, 12],
    [150, 8],
    [120, 8],
    [100, 6],
    [80, 4],
    [70, 4],
  ];
  for (const [min, fp] of steps) if (caliber >= min) return fp;
  return null;
}

/**
 * The Offboard Artillery Firepower Chart's Barrage column ("one column to the left", E12.5): 70mm+ 8, 80mm+ 12, 100mm+ 16,
 * 120mm+ 20, 150mm+ 24, 200mm+ 30; NA (null) for U.S. 60mm mortars and 250mm+ ("Harassing Fire and Barrage NA for NOBA and
 * U.S. 60mm mortars"). The only 60mm OBA is the U.S. mortars', so below 70mm is NA, as for Harassing Fire.
 */
export function barrageFp(caliber: number): number | null {
  if (caliber >= 250 || caliber < 70) return null;
  const steps: [number, number][] = [
    [200, 30],
    [150, 24],
    [120, 20],
    [100, 16],
    [80, 12],
    [70, 8],
  ];
  for (const [min, fp] of steps) if (caliber >= min) return fp;
  return null;
}
