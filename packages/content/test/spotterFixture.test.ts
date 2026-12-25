import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState } from '@asl/engine';
import { hasLos, type SpottersState } from '@asl/rules';
import { ASL_TESTBED_ORDNANCE_SCENARIO, fixtureActions, newGame } from '../src';

/*
 * Mortar Spotters on the ordnance test bed (ASLRB C9.3, C9.31): the 50mm light mortar in O6 cannot see the M5A1 in S4 on board
 * u; the 8-1 and the 4-6-7 beside it in P6 can. Played from the designation through the shot into the next Player Turn.
 */

function load() {
  const g = newGame(ASL_TESTBED_ORDNANCE_SCENARIO, 'fixture-test');
  let state = g.state;
  for (const a of fixtureActions(g.engine, state, 'ord-spotter')) state = g.engine.submit(state, a).state;
  return { engine: g.engine, state };
}
const submit = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.submit(s, { ...a, side: d.owner, decisionId: d.id } as Action);
};
const id = (s: GameState, defId: string) => Object.values(s.pieces).find((p) => p.defId === defId)!.id;

describe('ord-spotter fixture (ASLRB C9.3, C9.31)', () => {
  it('the mortar sees nothing in S4; a Spotter in P6 does, and its Spotted shot is offered and fired from its LOS', () => {
    const { engine, state } = load();
    const env = engine.env(state);
    expect(state.phase).toBe('PFPh');
    expect(state.attacker).toBe('ge');
    expect(Object.values(state.pieces).find((p) => p.defId === 'am.M5A1')!.loc).toMatchObject({ hex: 'uS4' });
    expect(hasLos(env, 'uO6', 'uS4')).toBe(false);
    expect(hasLos(env, 'uP6', 'uS4')).toBe(true);
    const mtr = id(state, 'ge.MTR');
    const offered = engine.legalActions(state, 'ge').filter((a) => a.type === 'spotter.designate' && a['mortar'] === mtr);
    const leader = id(state, 'ge.L81');
    expect(offered.map((a) => a['spotter'])).toContain(leader);
    const s1 = submit(engine, state, { type: 'spotter.designate', mortar: mtr, spotter: leader }).state;
    const shot = engine.legalActions(s1, 'ge').find((a) => a.type === 'fire.ordnance' && (a['shot'] as { weapon: string; spotter?: string; target: string }).weapon === mtr && (a['shot'] as { spotter?: string }).spotter === leader && (a['shot'] as { target: string }).target === 'uS4');
    expect(shot).toBeDefined();
    const r = submit(engine, s1, { type: 'fire.ordnance', shot: shot!['shot'] });
    expect(r.events.some((e) => e.type === 'sk2.ordnance.shot')).toBe(true);
    expect(r.events.some((e) => e.type === 'sk2.ordnance.noLos')).toBe(false);
    // The leader used a SW: he directs nothing else this phase (A7.531), and the designation lasts.
    expect(r.state.pieces[leader]!.tags['firedSw']).toBe(true);
    expect((r.state.ext['asl.spotters'] as SpottersState).records).toEqual([{ mortar: mtr, spotter: leader, side: 'ge', acq: true }]);
  });
});
