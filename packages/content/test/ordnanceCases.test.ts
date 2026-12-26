import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { BORE_SIGHT_DECISION, BORE_SIGHT_EXT, boreSightIllegal, redactState, statics, shotOutlook, type OrdnanceShot } from '@asl/rules';
import { ASL_TESTBED_ORDNANCE_SCENARIO, FixtureBuilder, fixtureActions, newGame } from '../src';

/*
 * The lettered To Hit Cases on the ordnance test bed (ASLRB C5, C6), played across turns: Case G Deliberate Immobilization
 * (C5.7-C5.72) and Case M Bore Sighting (C6.4-C6.44), with the Scenario Defender's setup decision and its secrecy.
 */
const SC = ASL_TESTBED_ORDNANCE_SCENARIO;
const build = (id: string) => {
  const g = newGame(SC, 'ordnance-cases');
  let s = g.state;
  for (const a of fixtureActions(g.engine, s, id)) s = g.engine.submit(s, a).state;
  return { engine: g.engine, s };
};
const unit = (s: GameState, side: string, def: string) => Object.values(s.pieces).find((p) => p.side === side && p.defId === def)!.id;
const shotsAt = (engine: Engine, s: GameState, weapon: string, target: string) =>
  engine
    .legalActions(s, engine.currentDecision(s)!.owner)
    .filter((a) => a.type === 'fire.ordnance' && (a['shot'] as OrdnanceShot).weapon === weapon && (a['shot'] as OrdnanceShot).target === target)
    .map((a) => a['shot'] as OrdnanceShot);

describe('Bore Sighting on the ordnance test bed (ASLRB C6.4-C6.43)', () => {
  it('the Germans, the Scenario Defender, are asked after both setups; the Americans entering from offboard are not', () => {
    const g = newGame(SC, 'bore');
    const f = new FixtureBuilder(g.engine, g.state);
    f.setup('ge', {}, {}, { noCz: 'all' });
    for (let i = 0; i < 60 && f.engine.currentDecision(f.state)?.kind !== BORE_SIGHT_DECISION; i++) f.pass();
    const d = f.engine.currentDecision(f.state)!;
    expect(d.kind).toBe(BORE_SIGHT_DECISION);
    expect(d.owner).toBe('ge');
    const legal = f.engine.legalActions(f.state, 'ge').map((a) => a.type);
    expect(legal).toContain('boreSight.set');
    expect(legal).toContain('boreSight.done');
    f.act({ type: 'boreSight.done' });
    expect(f.engine.currentDecision(f.state)?.kind).toBe('offboardSetup');
    expect(f.engine.currentDecision(f.state)?.owner).toBe('am');
  });

  it('ord-bore-choice: the game waits on the Germans\' Bore Sighting, with a location offered for the 75L', () => {
    const b = build('ord-bore-choice');
    const d = b.engine.currentDecision(b.s)!;
    expect(d).toMatchObject({ kind: BORE_SIGHT_DECISION, owner: 'ge' });
    const gun = unit(b.s, 'ge', 'ge.AT75L');
    expect(b.engine.legalActions(b.s, 'ge').some((a) => a.type === 'boreSight.set' && a['weapon'] === gun)).toBe(true);
  });

  it('the shot at the Bore Sighted Location takes Case M; the record is the Germans\' secret until it is claimed', () => {
    const b = build('ord-bore-sight');
    const gun = unit(b.s, 'ge', 'ge.AT75L');
    const shot = shotsAt(b.engine, b.s, gun, 'uU8').find((x) => x.targetType === 'VTT' && !x.ammo && !x.intensive && !x.deliberateImmobilization)!;
    expect(shotOutlook(b.engine.env(b.s), shot, 'prep', 'ge').parts).toContain('Case M: -2 Bore Sighted Location');
    const seen = (s: GameState, viewer: string) => (redactState(b.engine, s, viewer).ext[BORE_SIGHT_EXT] as { records: unknown[] } | undefined)?.records.length ?? 0;
    expect(seen(b.s, 'ge')).toBe(1);
    expect(seen(b.s, 'am')).toBe(0);
    const d = b.engine.currentDecision(b.s)!;
    const after = b.engine.submit(b.s, { type: 'fire.ordnance', shot, side: d.owner, decisionId: d.id });
    expect(after.events.some((e) => e.type === 'asl.boreSight.revealed')).toBe(true);
    expect(seen(after.state, 'am')).toBe(1);
  });

  it('the Americans\' view is the same whichever Location the Germans Bore Sighted (C6.42: a secret record)', () => {
    const view = (pick: number) => {
      const g = newGame(SC, 'twins');
      const f = new FixtureBuilder(g.engine, g.state);
      f.setup('ge', {}, {}, { noCz: 'all' });
      for (let i = 0; i < 60 && f.engine.currentDecision(f.state)?.kind !== BORE_SIGHT_DECISION; i++) f.pass();
      const gun = unit(f.state, 'ge', 'ge.AT75L');
      const env = g.engine.env(f.state);
      const locs = [...statics(env).map.hexes()].map((h) => h.id).filter((h) => !boreSightIllegal(env, 'ge', gun, h));
      f.act({ type: 'boreSight.set', weapon: gun, loc: locs[pick]! });
      f.act({ type: 'boreSight.done' });
      f.until('MPh', { turn: 1, attacker: 'am' });
      return { am: JSON.stringify(redactState(g.engine, f.state, 'am')), legal: JSON.stringify(g.engine.legalActions(f.state, 'am').map(({ decisionId: _d, ...a }) => a)) };
    };
    const a = view(0);
    const b = view(5);
    expect(a.am).toBe(b.am);
    expect(a.legal).toBe(b.legal);
  });
});

describe('Deliberate Immobilization on the ordnance test bed, into the next Player Turn (ASLRB C5.7-C5.72)', () => {
  it('a hull hit Immobilizes the M4A3; next Player Turn it cannot move but fires, and the Gun fires again', () => {
    const b = build('ord-gun-ca');
    const gun = unit(b.s, 'ge', 'ge.AT75L');
    const tank = unit(b.s, 'am', 'am.M4A3');
    const shot = shotsAt(b.engine, b.s, gun, 'uU8').find((x) => x.targetType === 'VTT' && !x.ammo && !x.intensive && x.deliberateImmobilization);
    expect(shot).toBeDefined();
    const f = new FixtureBuilder(b.engine, b.s);
    // White 1, colored 2: a hull hit, no Critical Hit; whatever follows rolls as the seed gives.
    b.engine.forceDice(1, 2);
    f.act({ type: 'fire.ordnance', shot: shot! });
    expect(f.events.some((e) => e.type === 'asl.caseG.hit' && (e.payload as { immobilized: boolean }).immobilized)).toBe(true);
    expect(f.events.some((e) => e.type === 'sk3.toKill')).toBe(false);
    expect(f.state.pieces[tank]!.tags['immob']).toBe(true);
    f.until('PFPh', { turn: 3, attacker: 'am' });
    expect(f.state.pieces[tank]!.tags['immob']).toBe(true);
    const am = f.engine.legalActions(f.state, 'am');
    expect(am.some((a) => a.type === 'fire.ordnance' && (a['shot'] as OrdnanceShot).weapon === tank)).toBe(true);
    f.until('MPh', { turn: 3, attacker: 'am' });
    const moves = f.engine.legalActions(f.state, 'am').filter((a) => a.type === 'move.start' && ((a['units'] as string[]) ?? []).includes(tank));
    expect(moves).toEqual([]);
    f.until('PFPh', { turn: 3, attacker: 'ge' });
    // The Immobilized tank is no longer a Case G target; the Gun shoots at it normally.
    const next = shotsAt(f.engine, f.state, gun, 'uU8');
    expect(next.some((x) => x.targetType === 'VTT' && !x.deliberateImmobilization)).toBe(true);
    expect(next.some((x) => x.deliberateImmobilization)).toBe(false);
  });
});
