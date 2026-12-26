import { describe, expect, it } from 'vitest';
import { parseGunInfo, parseSwLatwSvg } from '../src/counters';
import { parseVehicleInfo } from '../src/vehicles';

describe('Canister on the counter (ASLRB C8.4)', () => {
  it('reads "C#" as Canister, and "A" as August in a date (U.S. Multi-Applicable Vehicle Note C: "A2+" is August 1942 on)', () => {
    expect(parseGunInfo('QSU,C7^A2+').specialAmmo).toEqual([{ kind: 'CANISTER', steps: [{ n: 7, from: { year: 1942, month: 8 } }] }]);
    expect(parseVehicleInfo('CS 4,sP5,C7,REVx4').specialAmmo).toEqual([{ kind: 'CANISTER', steps: [{ n: 7 }] }]);
    // A PTO-only entry keeps its theater.
    expect(parseGunInfo('s7,WP8,H6,C7^4+P').specialAmmo.at(-1)).toEqual({ kind: 'CANISTER', steps: [{ n: 7, from: { year: 1944 } }], theater: 'PTO' });
  });
});

describe('A LATW\'s Special Ammo (ASLRB C13.46)', () => {
  const svg = (...texts: string[]) => `<svg>${texts.map((t) => `<text>${t}</text>`).join('')}</svg>`;
  const back = svg('Range', 'TH#', '0', '1', '2', '3', '4', '5', '11', '10', '9', '8', '6', '4');
  it('reads the BAZ 45\'s "WP6" as WP with Depletion Number 6; a BAZ without it has none', () => {
    expect(parseSwLatwSvg(svg('BAZ45', '8-5', '1PP', '16TK', 'WP6', 'X11'), back)?.latw).toEqual({ th: [11, 10, 9, 8, 6, 4], tk: 16, specialAmmo: [{ kind: 'WP', steps: [{ n: 6 }] }] });
    expect(parseSwLatwSvg(svg('BAZ44', '8-4', '1PP', '13TK', 'X11'), back)?.latw).toEqual({ th: [11, 10, 9, 8, 6, 4], tk: 13 });
  });
});
