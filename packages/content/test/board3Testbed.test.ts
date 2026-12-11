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
});
