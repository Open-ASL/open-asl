import { describe, expect, it } from 'vitest';
import { climbFace, climberSeenFrom, hexName, humanize, isClimbing, moveState, statics } from '@asl/rules';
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
    // Eight 7-4-7 squads in the village, two of them with a DC (the picket below the cliff is a group of its own).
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
    // And the picket below the cliff: the 7-4-7 with a MMG in C6 and the one with the third DC in D4, the crew with its Gun in B6.
    expect([9, 10].map((n) => (f.state.pieces[f.unit('am', 'am.747', n)]!.loc as { hex: string }).hex)).toEqual(['3C6', '3D4']);
    expect(f.state.pieces[f.unit('am', 'am.228c')]!.loc).toMatchObject({ hex: '3B6' });
    // The German party at the cliff (two 4-6-7s at its foot in C4, a 2-4-7 at its top in D3, a DC with one of the squads and with the half-squad) and the picket's second Gun in A5,
    // which sees the foot and the top.
    expect([4, 5].map((n) => (f.state.pieces[f.unit('ge', 'ge.467', n)]!.loc as { hex: string }).hex)).toEqual(['3C4', '3C4']);
    expect(f.state.pieces[f.unit('ge', 'ge.247h')]!.loc).toMatchObject({ hex: '3D3' });
    // One 4-6-7 at the foot and the 2-4-7 at the top hold a DC each; the third German DC is the 8-3-8's.
    const geDc = Object.values(f.state.pieces).filter((p) => p.defId === 'ge.DC').map((p) => (p.loc.kind === 'held' ? p.loc.by : ''));
    expect(geDc.sort()).toEqual([f.unit('ge', 'ge.838'), f.unit('ge', 'ge.467', 4), f.unit('ge', 'ge.247h')].sort());
    const crew2 = f.unit('am', 'am.228c', 2);
    expect(f.state.pieces[crew2]!.loc).toMatchObject({ hex: '3A5' });
    expect(Object.values(f.state.pieces).some((p) => p.defId === 'am.AR75' && p.loc.kind === 'held' && p.loc.by === crew2)).toBe(true);
    expect(Object.values(f.state.pieces).filter((p) => p.defId === 'am.DC').map((p) => (p.loc.kind === 'held' ? p.loc.by : '')).sort()).toEqual([f.unit('am', 'am.747', 4), f.unit('am', 'am.747', 5), f.unit('am', 'am.747', 10)].sort());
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
  it('board3-cliff-fire: in the American Turn 1 PFPh a German 4-4-7 is on the face of C4, the two 4-6-7s of the cliff party stand below it, and the picket may fire at the corner: the Gun, the MMG (alone or spraying) and the DC', () => {
    const { engine, s, f, at } = built('board3-cliff-fire');
    expect(s).toMatchObject({ phase: 'PFPh', turn: 1, attacker: 'am' });
    const env = engine.env(s);
    const climber = s.pieces[f.unit('ge', 'ge.447', 1)]!;
    // A Falling DR of 12 would have taken it off the cliff: this fixture's dice leave it on the face.
    expect(climber.loc).toMatchObject({ kind: 'hex', hex: '3C4' });
    expect(isClimbing(climber)).toBe(true);
    const corner = climbFace(climber)!.corner;
    for (const n of [4, 5]) {
      expect(at('ge', 'ge.467', n)).toMatchObject({ hex: '3C4' });
      expect(isClimbing(s.pieces[f.unit('ge', 'ge.467', n)])).toBe(false);
    }
    // The picket: a crew with the 75mm Gun in B6, a 7-4-7 with a MMG in C6, a 7-4-7 with a DC in D4, each seeing the corner.
    const held = (def: string) => Object.values(s.pieces).find((p) => p.defId === def && p.loc.kind === 'held' && ['3B6', '3C6', '3D4'].includes((s.pieces[(p.loc as { by: string }).by]!.loc as { hex: string }).hex))!;
    const gun = held('am.AR75');
    const mmg = held('am.MMG');
    const dc = held('am.DC');
    const holder = (p: { loc: unknown }) => (p.loc as { by: string }).by;
    expect([gun, mmg, dc].map((p) => (s.pieces[holder(p)]!.loc as { hex: string }).hex)).toEqual(['3B6', '3C6', '3D4']);
    for (const p of [gun, mmg, dc]) expect(climberSeenFrom(env, (s.pieces[holder(p)]!.loc as { hex: string }).hex, climber)).toBe(true);
    const d = engine.currentDecision(s)!;
    const ok = (a: Record<string, unknown>) => engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
    const shots = engine.legalActions(s, 'am').filter((a) => a.type === 'fire.ordnance').map((a) => (a as unknown as { shot: { weapon: string; target: string; face?: number; targetType: string } }).shot);
    expect(shots.some((x) => x.weapon === gun.id && x.target === '3C4' && x.face === corner && x.targetType === 'ITT')).toBe(true);
    expect(shots.some((x) => x.weapon === gun.id && x.target === '3C4' && x.face === undefined && x.targetType === 'ITT')).toBe(true);
    expect(ok({ type: 'fire', decl: { units: [], sw: [mmg.id], target: '3C4', face: corner } })).toBeNull();
    expect(ok({ type: 'fire', decl: { units: [], sw: [mmg.id], target: '3C5', spray: '3C4', sprayFace: corner } })).toBeNull();
    // The DC from D4, a level above the foot: at the unit on the face wherever the Falling DR left it.
    expect(ok({ type: 'fire', decl: { units: [], sw: [dc.id], target: '3C4', dcThrow: holder(dc), face: corner } })).toBeNull();
  });
});
