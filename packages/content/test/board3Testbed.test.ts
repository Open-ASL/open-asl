import { describe, expect, it } from 'vitest';
import { hexName, humanize, moveState, statics } from '@asl/rules';
import { ASL_SCENARIOS, ASL_TESTBED_BOARD3_SCENARIO, FixtureBuilder, TESTBED_BOARD3_VC_BUILDINGS, fixtureActions, newGame } from '../src';

/*
 * T25, the test bed on ASL board 3 (a numbered board: hex ids 3A1 ... 3GG10): Americans in the village, Germans on the
 * western hill. Its walls, hedges and shellholes play by their rules (`rules/test/asl/walls.test.ts`,
 * `rules/test/asl/shellholes.test.ts`); the cliff (ASLRB B11) is data so far.
 */

function start() {
  const g = newGame(ASL_TESTBED_BOARD3_SCENARIO, 'board3-testbed');
  let s = g.state;
  for (const a of fixtureActions(g.engine, s, 'board3-start')) s = g.engine.submit(s, a).state;
  return new FixtureBuilder(g.engine, s);
}

describe('T25 Full ASL Test Bed: Board 3', () => {
  it('is offered with the full ASL test beds, on board 3 alone, Americans against Germans, with the three multi-hex stone buildings of the village as its objective', () => {
    expect(ASL_SCENARIOS).toContain(ASL_TESTBED_BOARD3_SCENARIO);
    expect(ASL_TESTBED_BOARD3_SCENARIO.boards.map((b) => b.board)).toEqual(['3']);
    expect(ASL_TESTBED_BOARD3_SCENARIO.sides.map((x) => x.nationality)).toEqual(['am', 'ge']);
    // Eight 7-4-7 squads, two of them with a DC.
    const ob = ASL_TESTBED_BOARD3_SCENARIO.forces.find((f) => f.side === 'am')!;
    expect(ob.units.filter((u) => u.def === 'am.747').reduce((n, u) => n + u.count, 0)).toBe(8);
    expect(ob.units.filter((u) => u.withSw?.includes('am.DC')).reduce((n, u) => n + u.count, 0)).toBe(2);
    const g = newGame(ASL_TESTBED_BOARD3_SCENARIO, 'board3-vc');
    const map = statics(g.engine.env(g.state)).map;
    const hexesOf = (b: string) => [...map.hexes()].filter((h) => h.buildingId === b).map((h) => h.id).sort();
    expect(TESTBED_BOARD3_VC_BUILDINGS.map(hexesOf)).toEqual([['3M2', '3N1', '3N2'], ['3R3', '3S3'], ['3R5', '3R6']]);
    const [am, ge] = ASL_TESTBED_BOARD3_SCENARIO.forces.map((f) => (f.setup.kind === 'area' ? f.setup.hexes : []));
    expect(am).toContain('3K1');
    expect(am).toContain('3V10');
    expect(am).not.toContain('3W1');
    expect(ge).toContain('3A1');
    expect(ge).toContain('3H10');
    expect(ge).not.toContain('3I1');
  });

  it('board3-start: both sides set up and the Germans move; hexes are named without the board number', () => {
    const f = start();
    const env = () => f.engine.env(f.state);
    expect(f.state).toMatchObject({ phase: 'MPh', turn: 1, attacker: 'ge' });
    expect(f.state.pieces[f.unit('am', 'am.L91')]!.loc).toMatchObject({ hex: '3M2' });
    // The two 7-4-7s with a DC: one inside the hedges of Q4, one in O5.
    expect([4, 5].map((n) => (f.state.pieces[f.unit('am', 'am.747', n)]!.loc as { hex: string }).hex)).toEqual(['3Q4', '3O5']);
    expect(Object.values(f.state.pieces).filter((p) => p.defId === 'am.DC').map((p) => (p.loc.kind === 'held' ? p.loc.by : '')).sort()).toEqual([f.unit('am', 'am.747', 4), f.unit('am', 'am.747', 5)].sort());
    expect(hexName(env(), '3M2')).toBe('M2');
    expect(hexName(env(), '3M2:2')).toBe('M2 level 2');
    // The Multi-Story Building (B23.23): levels 1 and 2 in each of its hexes.
    expect(env().query('hex.locations', { hex: '3M2' }, ['3M2'])).toEqual(['3M2', '3M2:1', '3M2:2']);
    expect(env().query('hex.locations', { hex: '3N1' }, ['3N1'])).toEqual(['3N1', '3N1:1', '3N1:2']);
    // A refusal reads as on any other board.
    const sq = f.unit('ge', 'ge.467', 3);
    f.act({ type: 'move.start', units: [sq] });
    const why = f.engine.validate(f.state, { type: 'move.step', to: '3M2', side: 'ge', decisionId: f.decision.id });
    expect(typeof why).toBe('string');
    expect(humanize(env(), `${why as string} (3M2)`)).not.toMatch(/\b3[A-Z]/);
    // Down off the hill by the I4 road: one MF a hex in Open Ground, downhill.
    f.act({ type: 'move.step', to: '3I4' });
    f.settle('ge');
    expect(moveState(env())!.spent[sq]).toBe(1);
    f.act({ type: 'move.end' });
    f.settle('ge');
    expect(f.state.pieces[sq]!.loc).toMatchObject({ hex: '3I4' });
    // Play goes on: the turn reaches the American Player Turn.
    f.until('RPh', { turn: 1, attacker: 'am' });
    expect(f.state).toMatchObject({ turn: 1, attacker: 'am' });
  });

  const built = (fixture: string) => {
    const g = newGame(ASL_TESTBED_BOARD3_SCENARIO, 'board3-fixtures');
    let s = g.state;
    for (const a of fixtureActions(g.engine, s, fixture)) s = g.engine.submit(s, a).state;
    const f = new FixtureBuilder(g.engine, s);
    const at = (side: 'am' | 'ge', def: string, n = 1) => f.state.pieces[f.unit(side, def, n)]!.loc as { hex: string; level?: number };
    return { engine: g.engine, s, f, at };
  };

  it('board3-wall: the German 4-6-7 has come down the road to L3, across the L2-L3 wall from the 7-4-7 with a DC; the German MPh goes on', () => {
    const { engine, s, at } = built('board3-wall');
    expect(s).toMatchObject({ phase: 'MPh', turn: 1, attacker: 'ge' });
    expect(at('am', 'am.747', 4)).toMatchObject({ hex: '3L2' });
    expect(at('ge', 'ge.467', 3)).toMatchObject({ hex: '3L3' });
    expect(engine.currentDecision(s)).toMatchObject({ owner: 'ge' });
    expect(engine.legalActions(s, 'ge').some((a) => a.type === 'move.start')).toBe(true);
  });

  it('board3-wall-dc: in the American Turn 2 PFPh the DC may be Thrown across the wall into L3', () => {
    const { engine, s, f, at } = built('board3-wall-dc');
    expect(s).toMatchObject({ phase: 'PFPh', turn: 2, attacker: 'am' });
    expect(at('ge', 'ge.467', 3)).toMatchObject({ hex: '3L3' });
    const thrower = f.unit('am', 'am.747', 4);
    const dc = Object.values(s.pieces).find((p) => p.defId === 'am.DC' && p.loc.kind === 'held' && p.loc.by === thrower)!;
    const d = engine.currentDecision(s)!;
    expect(engine.validate(s, { type: 'fire', side: d.owner, decisionId: d.id, decl: { units: [], sw: [dc.id], target: '3L3', dcThrow: thrower } } as never)).toBeNull();
  });

  it('board3-level2: the 9-1, a 7-4-7 and the MMG on level 2 of M2, the HMG on level 1 of N2, in the American PFPh', () => {
    const { s, at } = built('board3-level2');
    expect(s).toMatchObject({ phase: 'PFPh', turn: 1, attacker: 'am' });
    expect(at('am', 'am.L91')).toMatchObject({ hex: '3M2', level: 2 });
    expect(at('am', 'am.747', 1)).toMatchObject({ hex: '3M2', level: 2 });
    expect(at('am', 'am.747', 2)).toMatchObject({ hex: '3N2', level: 1 });
  });

  it('board3-cliff: a 4-4-7 at the foot in C4 and one at the top in D3 may each declare a climb, and may not step across', () => {
    const { engine, s, f, at } = built('board3-cliff');
    expect(s).toMatchObject({ phase: 'MPh', turn: 1, attacker: 'ge' });
    expect(at('ge', 'ge.447', 1)).toMatchObject({ hex: '3C4' });
    expect(at('ge', 'ge.447', 2)).toMatchObject({ hex: '3D3' });
    for (const [n, across] of [[1, '3D3'], [2, '3C4']] as const) {
      const t = engine.submit(s, { type: 'move.start', units: [f.unit('ge', 'ge.447', n)], side: 'ge', decisionId: engine.currentDecision(s)!.id } as never).state;
      const legal = engine.legalActions(t, 'ge');
      expect(legal.some((a) => a.type === 'move.climb' && (a as unknown as { across: string }).across === across)).toBe(true);
      expect(legal.some((a) => a.type === 'move.step' && (a as unknown as { to: string }).to === across)).toBe(false);
      // The stack is under a "?": its units Climb, the counter is no unit and goes with them.
      const climb = legal.find((a) => a.type === 'move.climb' && (a as unknown as { dir: string }).dir === (n === 1 ? 'up' : 'down'))!;
      const after = engine.submit(t, climb).state;
      const unit = after.pieces[f.unit('ge', 'ge.447', n)];
      if (unit && unit.loc.kind === 'hex') {
        expect(unit.loc.hex).toBe('3C4');
        expect(typeof unit.tags['climb']).toBe('number');
      }
      expect(Object.values(after.pieces).filter((p) => p.defId.startsWith('asl.cz') && typeof p.tags['climb'] === 'number')).toEqual([]);
    }
  });
});
