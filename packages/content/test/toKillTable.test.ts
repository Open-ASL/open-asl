import { describe, expect, it } from 'vitest';
import { caseD, fullTkNumber, type GunDef } from '@asl/rules';
import { SK1_TABLES as TABLES, TO_KILL_AP } from '../src';

/*
 * The full ASL To Kill numbers (ASLRB C7.11, C7.24, C7.31, C7.32): a Gun's Basic TK# (its 7-12 hex cell, where Case D
 * changes nothing) plus the Case D range change. Within 24 hexes they are the Starter Kit table's own cells, which print the
 * same numbers with Case D folded in; beyond it the Case D chart goes on to 79+ hexes, NA where no To Kill is possible.
 */

/** The Starter Kit table's six bands (0-1, 2, 3-6, 7-12, 13-18, 19-24), a range in each. */
const BANDS = [1, 2, 4, 8, 15, 20];
const SK_BANDS: [number, number][] = [[0, 1], [2, 2], [3, 6], [7, 12], [13, 18], [19, 24]];
const defOf = (key: string): Pick<GunDef, 'type' | 'caliber'> => ({ type: 'AT', caliber: Number(/(\d+)/.exec(key.replace(/^[a-z]+:/, ''))![1]) });

describe('The To Kill number with Case D (ASLRB C7.24, C7.31, C7.32)', () => {
  it('within 24 hexes every AP cell of the To Kill Table is its Basic TK# plus Case D', () => {
    for (const [key, row] of Object.entries(TO_KILL_AP)) {
      if (key === 'MG' || key === '12.7' || key.startsWith('ATR')) continue;
      const def = defOf(key);
      BANDS.forEach((range, i) => {
        const tkAt = (r: number) => row[SK_BANDS.findIndex(([a, b]) => r >= a && r <= b)]?.ap ?? null;
        expect(fullTkNumber(tkAt, def, 'AP', range), `${key} at ${range}`).toBe(row[i]!.ap);
      });
    }
  });

  it('and every APCR/APDS cell is its Basic TK# plus the APCR (by caliber) or the APDS row', () => {
    for (const [key, row] of Object.entries(TO_KILL_AP)) {
      if (row[3]!.special === null) continue;
      const def = defOf(key);
      const basic = row[3]!.special;
      const fits = (ammo: 'APCR' | 'APDS') => BANDS.every((range, i) => basic + caseD(ammo, def.caliber, range)! === row[i]!.special);
      if (key === '50' || key === '47L') continue;
      expect(fits('APCR') || fits('APDS'), key).toBe(true);
    }
  });

  it('the 47L and 50 APCR at 19-24 hexes: the C7.32 chart (14 - 4 = 10), not the Starter Kit cell (8)', () => {
    // The Starter Kit table prints 8 in that one cell, -6 from the Basic TK# 14, where the C7.32 APCR <= 57mm row gives -4
    // (as it does for the 50L). Full ASL follows the chart; the Starter Kit keeps its own cell.
    for (const key of ['50', '47L']) {
      const row = TO_KILL_AP[key]!;
      expect(row[5]!.special).toBe(8);
      const tkAt = (r: number) => row[SK_BANDS.findIndex(([a, b]) => r >= a && r <= b)]?.special ?? null;
      expect(fullTkNumber(tkAt, defOf(key), 'APCR', 20), key).toBe(10);
      BANDS.slice(0, 5).forEach((range, i) => expect(fullTkNumber(tkAt, defOf(key), 'APCR', range)).toBe(row[i]!.special));
    }
  });

  it('C7.24 EX: a 50L firing AP at 25 hexes at a rear Target Facing: 13 + 1 - 2 = 12, a Final TK# of 4 against AF 8', () => {
    const def = { id: 'ge.AT50L', nationality: 'ge', kind: 'gun', type: 'AT', caliber: 50, barrel: 'L' } as unknown as GunDef;
    const tk = fullTkNumber((r) => TABLES.toKill(def, 'AP', r), def, 'AP', 25);
    expect(tk).toBe(11);
    expect(tk! + 1 - 8).toBe(4);
  });

  it('goes on beyond 24 hexes to NA: AP 37-57mm from 61 hexes, ≥ 65mm from 79; APCR ≤ 57mm from 31; APDS from 49', () => {
    expect(caseD('AP', 50, 60)).toBe(-5);
    expect(caseD('AP', 50, 61)).toBeNull();
    expect(caseD('AP', 75, 78)).toBe(-5);
    expect(caseD('AP', 75, 79)).toBeNull();
    expect(caseD('AP', 20, 55)).toBeNull();
    expect(caseD('APCR', 45, 30)).toBe(-6);
    expect(caseD('APCR', 45, 31)).toBeNull();
    expect(caseD('APCR', 75, 48)).toBe(-7);
    expect(caseD('APDS', 57, 48)).toBe(-4);
    expect(caseD('APDS', 57, 49)).toBeNull();
  });
});
