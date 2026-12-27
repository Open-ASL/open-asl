import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import type { HexTerrainSpec } from '../src';
import { shotContext } from '../src';
import { buildAttack } from '../src/sk1/fire';
import { sk2CoreModules } from '../src/sk2';
import { sk3CoreModules } from '../src/sk3';
import { RU_VS_GE, act, makeEngine, type PieceSpec } from './fixtures';

/*
 * The shellhole TEM is for Infantry only (S35 SSR 1: "provide a +1 TEM for infantry units"; ASLRB B2.3): a vehicle in a
 * shellhole hex has no TEM on the To Hit DR against it (case 17), and its Crew Exposed crew takes the CE DRM, not the
 * shellhole's +1, against fire on the IFT. Infantry in the same hex keep the +1.
 */

const extra = [...sk2CoreModules, ...sk3CoreModules];
const TERRAIN: Record<string, HexTerrainSpec> = { yK6: { terrain: 'shellholes' }, yL5: { terrain: 'woods' } };
const pz = (hex: string, tags: Record<string, unknown> = {}): PieceSpec => ({ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex, tags: { vca: 0, ca: 0, ...tags } });
const squad = (hex: string): PieceSpec => ({ id: 'g', def: 'ge.467', side: 'ge', hex });
/** A Russian squad with a LMG in yK5, next to the shellholes of yK6 and the woods of yL5. */
const game = (pieces: PieceSpec[], dice: number[] = []) =>
  makeEngine({
    scenario: { ...RU_VS_GE, firstSide: 'ru' },
    extra,
    terrain: TERRAIN,
    startPhase: 'PFPh',
    dice,
    pieces: [{ id: 'q', def: 'ru.447', side: 'ru', hex: 'yK5' }, { id: 'm', def: 'ru.LMG', side: 'ru', heldBy: 'q' }, ...pieces],
  });
const toHit = (engine: Engine, state: GameState, hex: string, targetType: string) => {
  const env = engine.env(state);
  return env.explain('ordnance.thDrm', shotContext(env, { weapon: 'm', target: hex, targetType } as never, 'prep', 'ru'), 0);
};
const applied = (ex: { trace: { id: string; suppressedBy?: string }[] }, id: string) => ex.trace.some((t) => t.id === id && !t.suppressedBy);
const ev = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

describe('the shellhole TEM is for Infantry only (S35 SSR 1; ASLRB B2.3)', () => {
  it('no TEM on the To Hit DR against a vehicle in a shellhole hex; the woods TEM still counts; Infantry there keep the +1', () => {
    const inHoles = game([pz('yK6'), squad('yK6')]);
    expect(applied(toHit(inHoles.engine, inHoles.state, 'yK6', 'VTT'), 'sk2.th.tem')).toBe(false);
    expect(applied(toHit(inHoles.engine, inHoles.state, 'yK6', 'ITT'), 'sk2.th.tem')).toBe(true);
    const inWoods = game([pz('yL5')]);
    expect(applied(toHit(inWoods.engine, inWoods.state, 'yL5', 'VTT'), 'sk2.th.tem')).toBe(true);
  });

  it('fire on the IFT: the squad takes the +1, the CE crew beside it takes its +2 CE DRM and none of the +1', () => {
    // 4-4-7 at Point Blank: 8 FP, DR 3+3 cowers to the 6 column. Squad: 6 +1 TEM = 7, NMC (passed with 3+3). Crew: 6 +2 CE = 8, PTC.
    const { engine, state } = game([pz('yK6', { ce: true }), squad('yK6')], [3, 3, 3, 3, 3, 3]);
    const env = engine.env(state);
    const attack = buildAttack(env, { units: ['q'], sw: [], target: 'yK6' }, 'prep', 'ru');
    expect(env.explain('fire.drm', { attack }, 0)).toMatchObject({ value: 1, trace: [{ id: 'sk1.drm.tem', label: '+1 TEM (Shellholes)' }] });
    expect(env.query('fire.unitDrm', { attack, unit: 'g' }, 0)).toBe(0);
    const crew = env.explain('fire.unitDrm', { attack, unit: 'pz' }, 0);
    expect(crew.value).toBe(1);
    expect(crew.trace.map((t) => t.label)).toEqual(['+2 Crew Exposed', 'no Shellholes TEM: not Infantry']);

    const r = act(engine, state, { type: 'fire', decl: { units: ['q'], sw: [], target: 'yK6' } });
    const results = Object.fromEntries(ev(r, 'sk1.fire.result').map((e) => [e['unit'], [e['finalDr'], (e['result'] as { kind: string }).kind]]));
    expect(results).toEqual({ g: [7, 'NMC'], pz: [8, 'PTC'] });
    expect(ev(r, 'sk3.vehicle.check')[0]).toMatchObject({ vehicle: 'pz', kind: 'PTC', passed: true });
    // The phase goes on: the Russian player is asked for his next Prep Fire.
    expect(engine.currentDecision(r.state)).toMatchObject({ kind: 'phase', owner: 'ru', data: { phase: 'PFPh' } });
  });

  it('in woods the crew has the woods TEM: its CE DRM is in place of that TEM, not on top of it (SK4 7.7), as before', () => {
    const { engine, state } = game([pz('yL5', { ce: true })]);
    const env = engine.env(state);
    const attack = buildAttack(env, { units: ['q'], sw: [], target: 'yL5' }, 'prep', 'ru');
    expect(env.query('fire.drm', { attack }, 0)).toBe(1);
    // The better of the two: +2 in all, the +1 the attack took for the woods and one more for the crew.
    const crew = env.explain('fire.unitDrm', { attack, unit: 'pz' }, 0);
    expect(crew.value).toBe(1);
    expect(crew.trace.map((t) => t.id)).toEqual(['sk3.drm.ce']);
  });
});
