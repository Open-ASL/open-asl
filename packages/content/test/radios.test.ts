import { describe, expect, it } from 'vitest';
import type { SwDef } from '@asl/rules';
import { ASSETS, COUNTERS } from '../src';

const sw = (id: string) => COUNTERS[id] as SwDef;
const ARMIES = ['ge', 'ru', 'am', 'br', 'it', 'fr', 'fi', 'ax', 'al', 'ja'];

describe('radio and Field Phone counters (ASLRB C1.2, C1.23)', () => {
  it('every army has a radio and a Field Phone, front and back art', () => {
    for (const n of ARMIES)
      for (const t of ['Radio', 'Phone'] as const) {
        const d = sw(`${n}.${t}`);
        expect(d, `${n}.${t}`).toMatchObject({ kind: 'sw', type: t, nationality: n, fp: 0, range: 0 });
        expect(ASSETS.counters[`${n}.${t}`]?.front).toBeTruthy();
        expect(ASSETS.counters[`${n}.${t}`]?.back).toBeTruthy();
      }
  });

  it('a radio is a 1PP SW with the printed Contact value, repaired on R1 and removed on X6', () => {
    expect(sw('ge.Radio')).toMatchObject({ pp: 1, repair: 1, removeOnRepair6: true, contact: { steps: [{ n: 8 }] } });
    expect(sw('am.Radio').contact).toEqual({ steps: [{ n: 8 }] });
    expect(sw('fr.Radio').contact).toEqual({ steps: [{ n: 7 }] });
    expect(sw('al.Radio').contact).toEqual({ steps: [{ n: 7 }] });
    expect(sw('ge.Radio').x).toBeUndefined();
  });

  it('the Russian 6/7/8 reads 6 through June 1942, 7 from July 1942, 8 from July 1943 (C1.2 EX)', () => {
    expect(sw('ru.Radio').contact).toEqual({
      steps: [{ n: 6 }, { n: 7, from: { year: 1942, month: 7 } }, { n: 8, from: { year: 1943, month: 7 } }],
    });
  });

  it('a Field Phone contacts on 11, prints X12 and no PP (it cannot be moved), and has no repair (C1.23)', () => {
    for (const n of ARMIES) {
      const d = sw(`${n}.Phone`);
      expect(d).toMatchObject({ pp: 0, x: 12, contact: { steps: [{ n: 11 }] } });
      expect(d.repair).toBeUndefined();
    }
  });
});

describe('Offboard Artillery markers (ASLRB C1)', () => {
  it('the AR, SR, FFE, Contact, Access and Observer counters are in the manifest', () => {
    const keys = ['ObaWar', 'ObaWsr', 'ObaWffe1', 'ObaWffe2', 'ObaWffeC', 'ObaTar', 'ObaTsr', 'ObaTffe1', 'ObaTffe2', 'ObaTffeC',
      'OBAcon', 'OBAconN', 'OBAacc', 'OBAaccN', 'ObsOff', 'ObsReg', 'ObsBar', 'ObsAir', 'ObsNav', 'ObsAim', 'BarMrk', 'FFEB', 'FFEBhar', 'PassTrail', 'Portee', 'Limbered'];
    for (const k of keys) expect(ASSETS.markers[k], k).toBe(`markers/${k}.webp`);
  });
});
