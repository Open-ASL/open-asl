import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { ammoStatus, inCoveredArc, nearestSpine, simpleShots, sk2CoreModules, sk3CoreModules, skHeatDateDenied, statics, type GunDef } from '../src';
import { COUNTERS, GE_VS_BR, act, makeEngine } from './fixtures';

/*
 * SK4 6.2: "HEAT is only available to the Germans beginning on 5/42, the Italians on 9/42, and all others on 1/43."
 * The sentence closes the Special Ammo rule, so it dates a Gun's or vehicle's listed 'H', never a LATW's HEAT (SK4 4.4
 * gives those their own dates: a BAZ from 11/42).
 */

const extra = [...sk2CoreModules, ...sk3CoreModules];
const inf150 = COUNTERS['ge.INF150s'] as GunDef;
const counters = {
  'it.INF150s': { ...inf150, id: 'it.INF150s', nationality: 'it' },
  'br.INF150s': { ...inf150, id: 'br.INF150s', nationality: 'br' },
  'br.BAZ43': { ...(COUNTERS['ge.BAZ43'] as object), id: 'br.BAZ43', nationality: 'br' },
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A Gun of `def` manned in yK5 (its side `side`), aimed at an enemy squad in a stone building in yN5, on `month`/`year`. */
function game(def: string, month: number, year: number, opts: { ruleset?: 'full-asl'; dice?: number[] } = {}): { engine: Engine; state: GameState } {
  const side = def.startsWith('br.') ? 'br' : 'ge';
  const enemy = side === 'ge' ? 'br' : 'ge';
  const crew = side === 'ge' ? 'ge.228c' : 'br.228c';
  const squad = side === 'ge' ? 'br.457' : 'ge.467';
  const scenario = {
    ...GE_VS_BR,
    firstSide: side,
    sides: [
      { side: 'ge', name: 'German', nationality: def.startsWith('it.') ? 'it' : 'ge', elr: 3 },
      { side: 'br', name: 'Allied', nationality: 'br', elr: 3 },
    ],
    date: `1 ${MONTHS[month - 1]} ${year}`,
    month,
    ...(opts.ruleset ? { ruleset: opts.ruleset } : {}),
  };
  const pieces = (ca: number) => [
    { id: 'c1', def: crew, side, hex: 'yK5' },
    { id: 'g', def, side, heldBy: 'c1', tags: { ca } },
    { id: 'e1', def: squad, side: enemy, hex: 'yN5' },
  ];
  const probe = makeEngine({ scenario: scenario as never, extra, counters: counters as never, pieces: pieces(0) });
  const map = statics(probe.engine.env(probe.state)).map;
  const ca = inCoveredArc(map.hex('yK5')!.cube, 0, map.hex('yN5')!.cube) ? 0 : nearestSpine(map.hex('yK5')!.cube, 0, map.hex('yN5')!.cube)!;
  return makeEngine({ scenario: scenario as never, extra, counters: counters as never, terrain: { yN5: { terrain: 'building-stone' } }, pieces: pieces(ca), ...(opts.dice ? { dice: opts.dice } : {}) });
}
const heatShot = { weapon: 'g', target: 'yN5', targetType: 'ITT', ammo: 'HEAT' };
const illegal = (g: { engine: Engine; state: GameState }, side: string, shot: Record<string, unknown> = heatShot) =>
  g.engine.env(g.state).query('ordnance.illegal', { shot: shot as never, mode: 'prep' as never, side }, null);

describe('HEAT availability dates (SK4 6.2)', () => {
  it('a German Gun has no HEAT before 5/42; HE still fires; from 5/42 HEAT fires', () => {
    const early = game('ge.INF150s', 4, 1942);
    expect(illegal(early, 'ge')).toMatch(/No HEAT before 5\/42.*SK4 6\.2/);
    expect(illegal(early, 'ge', { weapon: 'g', target: 'yN5', targetType: 'ITT' })).toBeNull();
    // The AI's and the wheel's shot list leaves HEAT out.
    expect(simpleShots(early.engine.env(early.state), 'ge', ['yN5'], 'prep').some((s) => s.weapon === 'g' && s.ammo === 'HEAT')).toBe(false);
    // The engine refuses the announced HEAT shot.
    expect(() => act(early.engine, early.state, { type: 'fire.ordnance', shot: heatShot })).toThrow(/SK4 6\.2/);

    const may = game('ge.INF150s', 5, 1942, { dice: [2, 1, 6, 6] });
    expect(illegal(may, 'ge')).toBeNull();
    expect(simpleShots(may.engine.env(may.state), 'ge', ['yN5'], 'prep').some((s) => s.weapon === 'g' && s.ammo === 'HEAT')).toBe(true);
    const t = act(may.engine, may.state, { type: 'fire.ordnance', shot: heatShot });
    expect(t.events.find((e) => e.type === 'sk2.ordnance.hit')!.payload).toMatchObject({ ammo: 'HEAT' });
  });

  it('an Italian Gun from 9/42, any other from 1/43', () => {
    expect(illegal(game('it.INF150s', 8, 1942), 'ge')).toMatch(/No HEAT before 9\/42/);
    expect(illegal(game('it.INF150s', 9, 1942), 'ge')).toBeNull();
    expect(illegal(game('br.INF150s', 12, 1942), 'br')).toMatch(/No HEAT before 1\/43/);
    expect(illegal(game('br.INF150s', 1, 1943), 'br')).toBeNull();
    const env = game('br.INF150s', 1, 1943).engine.env(game('br.INF150s', 1, 1943).state);
    expect(skHeatDateDenied(env, 'ru')).toBeNull();
    const early = game('br.INF150s', 6, 1942);
    const e = early.engine.env(early.state);
    for (const nat of ['ru', 'am', 'fr', 'ja', 'al']) expect(skHeatDateDenied(e, nat)).toMatch(/1\/43/);
    expect(skHeatDateDenied(e, 'ge')).toBeNull();
    expect(skHeatDateDenied(e, 'it')).toMatch(/9\/42/);
  });

  it('a LATW keeps its own dates: a BAZ fires HEAT in 11/42', () => {
    const g = game('br.INF150s', 11, 1942);
    const env = g.engine.env(g.state);
    const baz = counters['br.BAZ43'] as unknown as GunDef;
    expect(ammoStatus(env, g.state.pieces['g']!, baz, 'HEAT')).toMatchObject({ available: true });
  });

  it('full ASL is untouched by the Starter Kit dates (ASLRB C8.3 is its own)', () => {
    const g = game('ge.INF150s', 4, 1942, { ruleset: 'full-asl' });
    expect(skHeatDateDenied(g.engine.env(g.state), 'ge')).toBeNull();
  });
});
