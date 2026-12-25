import { describe, expect, it } from 'vitest';
import type { Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import { aslConcealmentModules, aslCoreModules, ammoKinds, ammoOut, ammoStatus, ordnanceOf, piecesModule, shotOutlook, turnModule, type CounterDef, type OrdnanceShot, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * The BAZ 45's WP (ASLRB C13.46): "The BAZ 45 has the option of firing WP. Normal Ammunition Depletion Number rules (8.9)
 * apply." An Area Target Type shot on the BAZ's own To Hit Table (C13.42): the target's TEM modifies only the WP NMC, not the
 * To Hit DR (Q&A to C13.42). The Starter Kit's BAZ fires HEAT only (SK4 4.4). Board u: K3 a wooden building, the rest open.
 */
const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
const COUNTERS: Record<string, CounterDef> = {
  'am.BAZ45': { id: 'am.BAZ45', nationality: 'am', kind: 'sw', type: 'BAZ', fp: 8, range: 5, pp: 1, x: 11, latw: { th: [11, 10, 9, 8, 6, 4], tk: 16, specialAmmo: [{ kind: 'WP', steps: [{ n: 6 }] }] } } as CounterDef,
};
const AM_GE: Partial<ScenarioDef> = { firstSide: 'am', sides: [{ side: 'am', name: 'American', nationality: 'am', elr: 3 }, { side: 'ge', name: 'German', nationality: 'ge', elr: 3 }], date: 'April 1945', month: 4 };
const pieces: PieceSpec[] = [
  { id: 's', def: 'am.666', side: 'am', hex: 'uK5' },
  { id: 'b', def: 'am.BAZ45', side: 'am', heldBy: 's' },
  { id: 'g', def: 'ge.467', side: 'ge', hex: 'uK3' },
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uA1' },
];
const bed = (modules: RuleModule[]) =>
  makeEngine({ board: 'u', terrain: { uK3: { terrain: 'building-wood' } }, scenario: AM_GE, modules, startPhase: 'PFPh', pieces, counters: COUNTERS }) as { engine: Engine; state: GameState };
const WP: OrdnanceShot = { weapon: 'b', target: 'uK3', targetType: 'ATT', ammo: 'WP' };
const events = (t: { events: unknown[] }, type: string) => (t.events as LoggedEvent[]).filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

describe('C13.46: the BAZ 45 fires WP', () => {
  it('its counter lists WP with Depletion Number 6; the Starter Kit refuses it (HEAT only)', () => {
    const full = bed(ASL);
    const env = full.engine.env(full.state);
    const def = ordnanceOf(env, full.state.pieces['b']!)!;
    expect(ammoKinds(def)).toEqual(['HEAT', 'WP']);
    expect(ammoStatus(env, full.state.pieces['b']!, def, 'WP')).toEqual({ kind: 'WP', available: true, depletion: 6 });
    expect(shotOutlook(env, WP, 'prep', 'am').illegal).toBeNull();
    const sk = bed(SK);
    const skEnv = sk.engine.env(sk.state);
    expect(ammoStatus(skEnv, sk.state.pieces['b']!, ordnanceOf(skEnv, sk.state.pieces['b']!)!, 'WP').why).toMatch(/HEAT only/);
    expect(shotOutlook(skEnv, WP, 'prep', 'am').illegal).toMatch(/HEAT only/);
  });

  it('on its own To Hit Table (9 at two hexes), with no TEM on the To Hit DR; never on the Infantry Target Type', () => {
    const { engine, state } = bed(ASL);
    const o = shotOutlook(engine.env(state), WP, 'prep', 'am');
    expect(o.th).toBe(9);
    expect(o.parts.some((p) => /TEM|building/i.test(p))).toBe(false);
    expect(shotOutlook(engine.env(state), { ...WP, targetType: 'ITT' }, 'prep', 'am').illegal).toMatch(/Area Target Type/);
  });

  it('a hit places WP and the German squad takes the WP NMC with the building\'s TEM; an Original DR 6 depletes it (C8.9)', () => {
    const { engine, state } = bed(ASL);
    engine.forceDice(3, 3, 4, 4);
    const t = act(engine, state, { type: 'fire.ordnance', shot: WP } as never);
    expect(events(t, 'asl.wp.nmc')[0]).toMatchObject({ loc: 'uK3', units: ['g'] });
    const nmc = events(t, 'sk1.check').find((c) => c['unit'] === 'g')!;
    expect((nmc['explain'] as { label: string }[]).map((n) => n.label).join(' ')).toMatch(/TEM/);
    expect(t.state.hexMarkers['uK3']).toMatchObject({ smoke58: 'wp@am' });
    expect(ammoOut(t.state.pieces['b']!)).toEqual(['WP']);
  });

  it('the next Player Turn the WP is gone from the BAZ, which fires HEAT as before', () => {
    const { engine, state } = bed(ASL);
    engine.forceDice(3, 3, 4, 4);
    let s = act(engine, state, { type: 'fire.ordnance', shot: WP } as never).state;
    for (let i = 0; i < 400 && !(s.turn === 2 && s.phase === 'PFPh' && s.attacker === 'am' && engine.currentDecision(s)?.kind === 'phase'); i++) {
      const d = engine.currentDecision(s)!;
      const l = engine.legalActions(s, d.owner);
      s = act(engine, s, l.find((x) => x.type === 'defPass') ?? l.find((x) => x.type === 'move.end') ?? l.find((x) => x.type === 'endPhase') ?? l[0]!).state;
    }
    expect([s.turn, s.phase, s.attacker]).toEqual([2, 'PFPh', 'am']);
    expect(shotOutlook(engine.env(s), WP, 'prep', 'am').illegal).toMatch(/Out of WP/);
    expect(shotOutlook(engine.env(s), { weapon: 'b', target: 'uK3', targetType: 'ITT' }, 'prep', 'am').illegal).toBeNull();
  });
});
