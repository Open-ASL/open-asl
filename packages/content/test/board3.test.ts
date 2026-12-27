import { describe, expect, it } from 'vitest';
import { availableBoards, boardHexes, buildMap } from '../src';

/*
 * ASL board 3 as imported: the terrain of its hexes and the walls, hedges and cliff along its hexsides (ASLRB B2, B9,
 * B10, B11, B23), each checked against the board art. What a wall, hedge, cliff or shellhole does in play is the
 * rules' business, not this data's.
 */

const map = () => buildMap([{ board: '3', x: 0, y: 0 }]);
const kinds = (a: string, b: string) => (map().hexside(a, b) ?? []).map((s) => s.kind);

describe('board 3', () => {
  it('is a board, with every hex of a geomorphic board', () => {
    expect(availableBoards()).toContain('3');
    expect(Object.keys(boardHexes('3'))).toHaveLength(346);
    expect(map().hex('3GG10')?.terrain).toBe('open');
  });

  it('has 27 wall, 25 hedge and one cliff hexside, each named once and the same from either hex', () => {
    const m = map();
    const seen: Record<string, number> = {};
    for (const h of m.hexes()) for (const n of m.neighbors(h.id)) if (h.id < n) for (const s of m.hexside(h.id, n) ?? []) seen[s.kind] = (seen[s.kind] ?? 0) + 1;
    expect(seen).toEqual({ wall: 27, hedge: 25, cliff: 1 });
    expect(kinds('3N3', '3N4')).toEqual(['wall']);
    expect(kinds('3N4', '3N3')).toEqual(['wall']);
  });

  it('the wall from L2 to O4 runs along seven hexsides and turns at each corner (B9)', () => {
    for (const [a, b] of [['3K3', '3L2'], ['3L2', '3L3'], ['3L2', '3M3'], ['3M3', '3M4'], ['3M4', '3N3'], ['3N3', '3N4'], ['3N3', '3O4']] as const) expect(kinds(a, b), `${a}|${b}`).toEqual(['wall']);
    // The hexsides on past either end of it are bare.
    expect(kinds('3O4', '3O5')).toEqual([]);
    expect(kinds('3J2', '3K2')).toEqual([]);
  });

  it('hedges close Q4 on five of its six hexsides, the sixth (toward R3) being open (B9)', () => {
    for (const n of ['3Q3', '3P3', '3P4', '3Q5', '3R4']) expect(kinds('3Q4', n), n).toEqual(['hedge']);
    expect(kinds('3Q4', '3R3')).toEqual([]);
  });

  it('the hedge of U2 stops at the T2 corner: its tail along T1-T2 is no hedge hexside', () => {
    expect(kinds('3T2', '3U2')).toEqual(['hedge']);
    expect(kinds('3T1', '3T2')).toEqual([]);
  });

  it('the one cliff is between C4 at ground level and D3 on the level 2 hill, the only two-level hexside (B10.5, B11)', () => {
    const m = map();
    expect(kinds('3C4', '3D3')).toEqual(['cliff']);
    expect([m.hex('3C4')!.elevation ?? 0, m.hex('3D3')!.elevation]).toEqual([0, 2]);
    const steep = [...m.hexes()].flatMap((h) => m.neighbors(h.id).filter((n) => h.id < n && Math.abs((h.elevation ?? 0) - (m.hex(n)!.elevation ?? 0)) >= 2).map((n) => `${h.id}|${n}`));
    expect(steep).toEqual(['3C4|3D3']);
  });

  it('its hills reach level 2: 64 hexes at level 1 and 17 at level 2 (B10)', () => {
    const levels = [0, 0, 0];
    for (const h of map().hexes()) levels[h.elevation ?? 0]!++;
    expect(levels).toEqual([265, 64, 17]);
  });

  it('eight hexes are shellholes, whether or not a crater is on the centre dot; the road through four of them stays (B2)', () => {
    const m = map();
    const holes = [...m.hexes()].filter((h) => h.terrain === 'shellholes').map((h) => h.id).sort();
    expect(holes).toEqual(['3EE1', '3F6', '3G6', '3H5', '3I5', '3Q3', '3X2', '3Y3']);
    // F6: the road runs between its craters, over the centre dot.
    expect(m.hex('3F6')!.features).toContain('road:dirt');
    expect(m.roadHexside('3F6', '3G6')).toBe(true);
  });

  it('a hexside in play only: a wall along the edge of a cut-down map has no hex beyond it', () => {
    const cut = buildMap([{ board: '3', x: 0, y: 0, columns: ['A', 'N'] }]);
    expect(cut.hex('3O4')).toBeUndefined();
    expect((cut.hexside('3M4', '3N3') ?? []).map((s) => s.kind)).toEqual(['wall']);
    expect(cut.hexside('3N3', '3O4')).toBeUndefined();
  });

  it('the Multi-Story Building blocks a same-level LOS across it (B23.23): L2 does not see O1 over M2 and N1', () => {
    const m = map();
    expect(m.los('3L2', '3O1').clear).toBe(false);
    // Along the road south of it the view is open.
    expect(m.los('3N4', '3Q3').clear).toBe(true);
  });
});
