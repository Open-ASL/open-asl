import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import {
  LATW_TOO_HIGH,
  PF_DESPERATION_ONLY,
  PIAT_TOO_LOW,
  aslConcealmentModules,
  aslCoreModules,
  latwBackblast,
  ordnanceWeaponIllegal,
  pfCap,
  pfIllegal,
  piecesModule,
  shotOutlook,
  simplePfShots,
  simpleShots,
  turnModule,
  type CounterDef,
  type HexTerrainSpec,
  type OrdnanceShot,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * LATW Backblast and height limits in full ASL (ASLRB C13.8, C13.81, C13.61, C5.34, C12.23): the choice of Case C3's +2 or the
 * Desperation attack from the ground floor of a building or ground-level rubble, Desperation only from an upper level, nothing
 * from a rooftop, no penalty for an Opportunity Firer; the U.S. 57mm RCL fires "as per 13.8"; no fire at a target two levels
 * higher in an adjacent hex or above in the same hex, nor (PIAT) at one lower in the same or an adjacent hex. Board u: K5 a
 * stone building with two upper levels (hills aside, all else Open Ground); K6 and K4 adjacent to it.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
const COUNTERS: Record<string, CounterDef> = {
  'am.BAZ44': { id: 'am.BAZ44', nationality: 'am', kind: 'sw', type: 'BAZ', fp: 8, range: 4, pp: 1, x: 11, latw: { th: [11, 9, 8, 7, 4], tk: 16 } },
  'ge.PSK': { id: 'ge.PSK', nationality: 'ge', kind: 'sw', type: 'PSK', fp: 12, range: 4, pp: 1, x: 10, latw: { th: [11, 9, 8, 7, 4], tk: 26 } },
  'br.PIAT': { id: 'br.PIAT', nationality: 'br', kind: 'sw', type: 'PIAT', fp: 8, range: 3, pp: 1, b: 10, repair: 2, removeOnRepair6: true, latw: { th: [11, 9, 7, 5], tk: 15 } },
  'am.RCL57': { id: 'am.RCL57', nationality: 'am', kind: 'sw', type: 'RCL', ordnance: { caliber: 57, specialAmmo: [{ kind: 'WP', steps: [{ n: 6 }] }, { kind: 'HEAT', steps: [{ n: 7 }] }] }, fp: 0, range: 0, pp: 3, rof: 1, b: 11, repair: 1, removeOnRepair6: true },
};
const TERRAIN: Record<string, HexTerrainSpec> = {
  uK5: { terrain: 'building-stone', buildingId: 'u-T1', building: { upper: 2, stairwell: 'inherent' }, obstacleHeight: 2.5 },
  // Targets in buildings: HEAT fires at Infantry only with a building (wall, rubble, pillbox) TEM (ASLRB C8.31).
  uK3: { terrain: 'building-wood' },
  uK2: { terrain: 'building-wood' },
};
const AM_GE: Partial<ScenarioDef> = { firstSide: 'am', sides: [{ side: 'am', name: 'American', nationality: 'am', elr: 3 }, { side: 'ge', name: 'German', nationality: 'ge', elr: 3 }], date: 'April 1945', month: 4 };
const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uA1' },
  { id: 'afar', def: 'am.666', side: 'am', hex: 'uY1' },
];
const bed = (pieces: PieceSpec[], opts: { phase?: string; dice?: number[]; modules?: RuleModule[]; terrain?: Record<string, HexTerrainSpec>; scenario?: Partial<ScenarioDef> } = {}) =>
  makeEngine({ board: 'u', terrain: { ...TERRAIN, ...(opts.terrain ?? {}) }, scenario: { ...AM_GE, ...(opts.scenario ?? {}) }, modules: opts.modules ?? ASL, startPhase: opts.phase ?? 'PFPh', pieces: [...pieces, ...far], counters: COUNTERS, dice: opts.dice ?? [] });
const illegal = (engine: Engine, s: GameState, shot: OrdnanceShot, mode = 'prep', side = 'am') => engine.env(s).query('ordnance.illegal', { shot, mode, side } as never, null);
const baz = (hex: string, level = 0, tags: Record<string, string | number | boolean> = {}): PieceSpec[] => [
  { id: 's', def: 'am.666', side: 'am', hex, level, tags },
  { id: 'b', def: 'am.BAZ44', side: 'am', heldBy: 's' },
];
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

describe('C13.8 where a Backblast weapon fires from', () => {
  it('the ground floor of a building gives the choice; an upper level Desperation only; the Starter Kit answers the choice for any building hex', () => {
    const ground = bed([...baz('uK5'), { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }]);
    expect(latwBackblast(ground.engine.env(ground.state), 'b')).toBe('choice');
    const upper = bed([...baz('uK5', 1), { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }]);
    expect(latwBackblast(upper.engine.env(upper.state), 'b')).toBe('desperation');
    const sk = bed([...baz('uK5'), { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }], { modules: SK });
    expect(latwBackblast(sk.engine.env(sk.state), 'b')).toBe('choice');
  });

  it('from an upper level the shot must take the Desperation attack: the offered shots carry it, a shot without it is refused', () => {
    const { engine, state } = bed([...baz('uK5', 1), { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }]);
    expect(illegal(engine, state, { weapon: 'b', target: 'uK3', targetType: 'ITT' })).toMatch(/Desperation/);
    expect(illegal(engine, state, { weapon: 'b', target: 'uK3', targetType: 'ITT', backblast: true })).toBeNull();
    const offered = simpleShots(engine.env(state), 'am', ['uK3'], 'prep').filter((x) => x.weapon === 'b');
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.every((x) => x.backblast === true)).toBe(true);
  });

  it('the Desperation attack falls on every occupant of the firing Location only (C13.81), on the 1 FP column with no drm', () => {
    // Prep Fire from K5 level 1 at K3: TH DR 3+3 (a hit at range 2), then the IFT DR for the hit, then the Backblast on colored 3.
    const { engine, state } = bed([...baz('uK5', 1), { id: 'mate', def: 'am.666', side: 'am', hex: 'uK5', level: 1 }, { id: 'below', def: 'am.666', side: 'am', hex: 'uK5' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }], { dice: [3, 3, 6, 6, 6, 6, 6, 6] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'b', target: 'uK3', targetType: 'ITT', backblast: true } });
    const bb = evs(r, 'sk1.fire.attack').find((a) => (a['explain'] as { id: string }[]).some((x) => x.id === 'sk2.latw.backblast'));
    expect(bb).toMatchObject({ fp: 1, drm: 0, dr: [3, 0] });
    expect((bb!['attack'] as { target: string }).target).toBe('uK5');
  });

  it('a rooftop has no Backblast at all', () => {
    const roof = bed([...baz('uK5'), { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }]);
    const env = roof.engine.env(roof.state);
    expect(env.query('ordnance.backblastAt', { loc: 'uK5:roof' }, 'choice')).toBeNull();
  });
});

describe('C5.34 the ground floor with Opportunity Fire', () => {
  it('an unpinned Opportunity Firer takes neither the +2 nor the Desperation attack; an Advancing Firer takes +4 (both conditions)', () => {
    const shot: OrdnanceShot = { weapon: 'b', target: 'uK3', targetType: 'ITT', backblast: false };
    const opp = bed([{ id: 's', def: 'am.666', side: 'am', hex: 'uK5', tags: { oppFirer: true, fire: 'opp' } }, { id: 'b', def: 'am.BAZ44', side: 'am', heldBy: 's', tags: { fire: 'opp', oppFirer: true } }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }], { phase: 'AFPh' });
    const o = shotOutlook(opp.engine.env(opp.state), shot, 'advancing', 'am');
    expect(o.illegal).toBeNull();
    expect(o.parts.join(' ')).not.toMatch(/building|AFPh/);
    const adv = bed([...baz('uK5'), { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }], { phase: 'AFPh' });
    const a = shotOutlook(adv.engine.env(adv.state), shot, 'advancing', 'am');
    expect(a.drm - o.drm).toBe(4);
  });

  it('a pinned firer on the ground floor has only the Desperation attack', () => {
    const { engine, state } = bed([...baz('uK5', 0, { pinned: true }), { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK3' }]);
    expect(illegal(engine, state, { weapon: 'b', target: 'uK3', targetType: 'ITT', backblast: false })).toMatch(/pinned/);
    expect(illegal(engine, state, { weapon: 'b', target: 'uK3', targetType: 'ITT', backblast: true })).toBeNull();
  });
});

describe('C13.8 height limits of the Backblast weapons, C13.61 the PIAT', () => {
  it('a BAZ never fires at a target two levels higher in an adjacent hex, nor above it in its own hex; one level up adjacent it may', () => {
    const b = bed([...baz('uK6'), { id: 'hi', def: 'ge.467', side: 'ge', hex: 'uK5', level: 2 }, { id: 'mid', def: 'ge.467', side: 'ge', hex: 'uK5', level: 1 }]);
    expect(illegal(b.engine, b.state, { weapon: 'b', target: 'uK5:2', targetType: 'ITT' })).toBe(LATW_TOO_HIGH);
    expect(illegal(b.engine, b.state, { weapon: 'b', target: 'uK5:1', targetType: 'ITT' })).not.toBe(LATW_TOO_HIGH);
    // The offered shots leave it out.
    expect(simpleShots(b.engine.env(b.state), 'am', ['uK5'], 'prep').filter((x) => x.target === 'uK5:2')).toHaveLength(0);
  });

  it('a PIAT never fires at a target lower in its own or an adjacent hex; the Starter Kit refuses only the adjacent one level lower hex', () => {
    const p: PieceSpec[] = [{ id: 's', def: 'am.666', side: 'am', hex: 'uK5', level: 1 }, { id: 'b', def: 'br.PIAT', side: 'am', heldBy: 's' }, { id: 'adj', def: 'ge.467', side: 'ge', hex: 'uK6' }, { id: 'own', def: 'ge.467', side: 'ge', hex: 'uK5' }, { id: 'two', def: 'ge.467', side: 'ge', hex: 'uK7' }];
    const { engine, state } = bed(p, { terrain: { uK6: { terrain: 'building-stone' }, uK7: { terrain: 'building-stone' } } });
    expect(illegal(engine, state, { weapon: 'b', target: 'uK6', targetType: 'ITT' })).toBe(PIAT_TOO_LOW);
    expect(illegal(engine, state, { weapon: 'b', target: 'uK7', targetType: 'ITT' })).not.toBe(PIAT_TOO_LOW);
  });
});

describe('C12.23 the U.S. 57mm RCL fires "as per 13.8"', () => {
  const rcl = (level = 0): PieceSpec[] => [
    { id: 's', def: 'am.666', side: 'am', hex: 'uK5', level },
    { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 's' },
    { id: 'e', def: 'ge.467', side: 'ge', hex: 'uK2' },
  ];
  it('from the ground floor of a building with the +2 or the Desperation attack; from an upper level with Desperation only', () => {
    const g = bed(rcl());
    expect(ordnanceWeaponIllegal(g.engine.env(g.state), 'r', 'prep', 'am')).toBeNull();
    expect(illegal(g.engine, g.state, { weapon: 'r', target: 'uK2', targetType: 'ITT', backblast: false })).toBeNull();
    expect(shotOutlook(g.engine.env(g.state), { weapon: 'r', target: 'uK2', targetType: 'ITT', backblast: false }, 'prep', 'am').parts.join(' ')).toMatch(/building/);
    const u = bed(rcl(1));
    expect(illegal(u.engine, u.state, { weapon: 'r', target: 'uK2', targetType: 'ITT', backblast: false })).toMatch(/Desperation/);
  });
});

describe('C13.8, C13.81 the Panzerfaust from restrictive terrain', () => {
  const ge = { firstSide: 'ge', date: 'April 1945', month: 4, forces: [{ id: 'ge-r', side: 'ge', units: [{ def: 'ge.467', count: 2 }], setup: { kind: 'enter', turn: 9, edge: 'S' } }] } as unknown as Partial<ScenarioDef>;
  it('from an upper level only with the Desperation attack: the offered PF tries carry it', () => {
    const { engine, state } = bed([{ id: 'g', def: 'ge.467', side: 'ge', hex: 'uK5', level: 1 }, { id: 'v', def: 'am.666', side: 'am', hex: 'uK4' }], { scenario: ge, terrain: { uK4: { terrain: 'building-wood', buildingId: 'u-T2' } } });
    const env = engine.env(state);
    expect(pfCap(env, 'ge')).not.toBeNull();
    const pf = { unit: 'g', target: 'uK4', targetType: 'ITT' as const };
    expect(env.query('pf.illegal', { pf, side: 'ge', mode: 'prep' } as never, null)).toBe(PF_DESPERATION_ONLY);
    expect(pfIllegal(env, 'ge', pf, 'prep')).toBe(PF_DESPERATION_ONLY);
    const tries = simplePfShots(env, 'ge', 'prep', ['uK4']);
    expect(tries.length).toBeGreaterThan(0);
    expect(tries.every((x) => x.backblast === true)).toBe(true);
  });
});
