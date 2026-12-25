import { describe, expect, it } from 'vitest';
import type { GunDef } from '@asl/rules';
import { ASSETS, COUNTERS } from '../src';

const g = (id: string) => COUNTERS[id] as GunDef;

describe('Gun movement data (ASLRB C10.11, C10.24-C10.26, C10.5; the Ordnance Listing key and Notes)', () => {
  it('a circled M# raises the (un)hooking cost to two-thirds (C10.11); an uncircled one does not', () => {
    for (const id of ['ge.AR105', 'ge.AT88LL', 'am.AR155_', 'ru.AR122L']) expect(g(id).mCircled, id).toBe(true);
    for (const id of ['ge.AT75L', 'ge.INF75', 'ge.AA37L8', 'ge.AT37L']) expect(g(id).mCircled, id).toBeUndefined();
  });
  it('NM, horse-drawn and Limbered Fire Guns are marked; LF Guns carry their limbered side', () => {
    expect(g('am.AA76L').nm).toBe(true);
    expect(g('ru.AR76s').hd).toBe(true);
    expect(g('ge.AA20L4').lf).toEqual({ rof: 2, b: 10, mount: 'NT' });
    expect(g('ge.AT88LL').lf).toEqual({ barrel: 'L', rof: 1, b: 11, mount: '360' });
    // British Ordnance Note C: the Basic TK# still comes from the unlimbered side.
    expect(g('br.AT40L').lf).toMatchObject({ rof: 2, b: 11, tkUnlimbered: true });
    // Every non-QSU, non-NM Gun has a limbered side to show.
    for (const [id, d] of Object.entries(COUNTERS)) if (d.kind === 'gun' && !(d as GunDef).qsu && !(d as GunDef).nm && !(d as GunDef).light && !(d as GunDef).vehicle) expect(ASSETS.counters[id]?.limbered, id).toBeTruthy();
  });
  it('the 3.7cm PaK 35/36 may be porteed by an Opel truck, 1941 to 8/43, with Portee Fire (German Ordnance Note P)', () => {
    expect(g('ge.AT37L').portee).toEqual({ vehicles: ['ge.opel'], from: { year: 1941 }, to: { year: 1943, month: 8 }, fire: true });
    expect(g('ge.AT75L').portee).toBeUndefined();
  });
});
