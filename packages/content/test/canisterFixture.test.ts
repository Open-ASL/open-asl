import { describe, expect, it } from 'vitest';
import { canisterAims, shotWeaponOf, statics } from '@asl/rules';
import { ASL_TESTBED_ORDNANCE_SCENARIO, fixtureActions, newGame } from '../src';

describe('ord-canister fixture (ASLRB C8.4)', () => {
  it('the M5A1 stands two hexes from the German squads in its PFPh with Canister to fire', () => {
    const g = newGame(ASL_TESTBED_ORDNANCE_SCENARIO, 'fixture-test');
    const engine = g.engine;
    let state = g.state;
    for (const a of fixtureActions(engine, state, 'ord-canister')) state = engine.submit(state, a).state;
    const env = engine.env(state);
    expect(state.phase).toBe('PFPh');
    const m5 = Object.values(state.pieces).find((p) => p.defId === 'am.M5A1')!;
    expect(m5.loc).toMatchObject({ hex: 'uR5' });
    expect(shotWeaponOf(env, m5)!.specialAmmo?.some((a) => a.kind === 'CANISTER')).toBe(true);
    const aims = canisterAims(env, m5.id, 'prep', 'am');
    const map = statics(env).map;
    expect(aims.some((a) => !a.why && a.hexes.includes('uP5'))).toBe(true);
    expect(aims.every((a) => Math.min(...a.hexes.map((h) => map.distance('uR5', h))) === 2)).toBe(true);
  });
});
