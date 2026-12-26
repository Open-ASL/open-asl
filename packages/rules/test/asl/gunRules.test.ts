import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { AMMO_SHORTAGE_MODULE, aslConcealmentModules, dmConvertIllegal, type CounterDef, aslCoreModules, piecesModule, shotContext, statics, turnModule, type OrdnanceShot } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Gun rules of ASLRB C2 that full ASL reads otherwise than the Starter Kit: Conditional ROF (C2.5), IFE Long Range (C2.29),
 * Intensive Fire in the DFPh at any range (C2.241, C5.6), Depression/Elevation for vehicles (C2.6), reassembly only where a
 * Gun may stand (C2.7), and Low Ammo for Guns and the Ammunition Shortage's circled B# (D3.71, A19.131).
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
/** The German 37L AT Gun and 2cm FlaK 38 (IFE 6) as the counters give them. */
const AT37L = { id: 'ge.AT37L', nationality: 'ge', kind: 'gun', type: 'AT', caliber: 37, barrel: 'L', rof: 3, m: 12, targetSize: 'small', mount: 'NT', qsu: true, gunshield: true, ammo: { he: true, ap: true }, repair: 1, removeOnRepair6: true } as CounterDef;
const AA20L6 = { id: 'ge.AA20L6', nationality: 'ge', kind: 'gun', type: 'AA', caliber: 20, barrel: 'L', rof: 3, ife: 6, m: 12, targetSize: 'small', mount: '360', qsu: true, gunshield: false, ammo: { he: true, ap: true }, repair: 1, removeOnRepair6: true } as CounterDef;
const MTR81 = { id: 'ge.MTR81s', nationality: 'ge', kind: 'gun', type: 'MTR', caliber: 81, rof: 3, m: 10, targetSize: 'small', mount: 'NT', qsu: true, gunshield: false, ammo: { he: true, ap: false }, minRange: 2, maxRange: 47, repair: 1, removeOnRepair6: true } as CounterDef;
const SIDES = [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }];
const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' },
  { id: 'rfar', def: 'ru.447', side: 'ru', hex: 'uA10' },
];

function bed(pieces: PieceSpec[], opts: { asl?: boolean; dice?: number[]; startPhase?: string; shortage?: string; terrain?: Record<string, Terrain>; firstSide?: string } = {}) {
  const scenario = { firstSide: opts.firstSide ?? 'ge', sides: SIDES, forces: [], ...(opts.shortage ? { ssr: [{ module: AMMO_SHORTAGE_MODULE, params: { side: opts.shortage } }] } : {}) };
  return makeEngine({ board: 'u', scenario, modules: opts.asl === false ? SK : ASL, pieces: [...pieces, ...far], counters: { 'ge.AT37L': AT37L, 'ge.AA20L6': AA20L6, 'ge.MTR81s': MTR81 }, startPhase: opts.startPhase ?? 'PFPh', dice: opts.dice ?? [], ...(opts.terrain ? { terrain: opts.terrain } : {}) });
}
/** Plays on, passing every fire and ending every phase, until `attacker`'s `phase` of the next Game Turn is open. */
function advanceTo(engine: Engine, s0: GameState, phase: string, attacker: string, turn = s0.turn + 1): GameState {
  let s = s0;
  for (let i = 0; i < 800 && !(s.turn === turn && s.phase === phase && s.attacker === attacker && engine.currentDecision(s)?.kind === 'phase'); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const x = legal.find((y) => y.type === 'defPass') ?? legal.find((y) => y.type === 'move.end' || y.type === 'vmove.end') ?? legal.find((y) => y.type === 'endPhase') ?? legal.find((y) => y.type === 'wa.done') ?? legal[0]!;
    s = act(engine, s, x).state;
  }
  return s;
}
type Terrain = { terrain: string; elevation?: number };
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const rofOf = (engine: Engine, s: GameState, shot: OrdnanceShot) => {
  const env = engine.env(s);
  return env.query('ordnance.rof', shotContext(env, shot, 'prep', 'ge'), 0);
};

describe('C2.5 Conditional ROF', () => {
  const pieces: PieceSpec[] = [
    { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' },
    { id: 'g', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
    { id: 'st', def: 'ge.stug3g', side: 'ge', hex: 'uH9', tags: { vca: 0, ca: 0 } },
    { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN7' },
  ];
  it('as the C2.5 EX: a 75L AT Gun with ROF 2 turning fires at ROF 1, and at 2 with no turn; the same in the Starter Kit', () => {
    for (const asl of [true, false]) {
      const { engine, state } = bed(pieces, { asl });
      expect(rofOf(engine, state, { weapon: 'g', target: 'uN7', targetType: 'ITT', ca: 3 })).toBe(1);
      expect(rofOf(engine, state, { weapon: 'g', target: 'uN7', targetType: 'ITT' })).toBe(2);
    }
  });
  it('a vehicle\'s NT MA keeps its ROF when it turns in full ASL ("non-vehicular"), not in the Starter Kit', () => {
    const shot: OrdnanceShot = { weapon: 'st', target: 'uN7', targetType: 'ITT', ca: 2 };
    expect(rofOf(bed(pieces).engine, bed(pieces).state, shot)).toBe(1);
    const sk = bed(pieces, { asl: false });
    expect(rofOf(sk.engine, sk.state, shot)).toBe(0);
  });
});

describe('C2.29 IFE Long Range', () => {
  /** A hex `n` hexes from `from` on board u. */
  const hexAt = (engine: Engine, s: GameState, from: string, n: number) => {
    const map = statics(engine.env(s)).map;
    return [...map.hexes()].map((h) => h.id).find((h) => map.distance(from, h) === n)!;
  };
  it('IFE fires to 32 hexes in full ASL, halved beyond 16; the Starter Kit stops at 16', () => {
    const pieces: PieceSpec[] = [
      { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uA1' },
      { id: 'g', def: 'ge.AA20L6', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
    ];
    const probe = bed(pieces);
    const t20 = hexAt(probe.engine, probe.state, 'uA1', 20);
    const all = [...pieces, { id: 'r', def: 'ru.447', side: 'ru', hex: t20 }];
    const asl = bed(all);
    const decl = { units: [], sw: ['g'], target: t20, caChange: { weapon: 'g', spines: 1, mount: '360' as const } };
    expect(asl.engine.env(asl.state).query('fire.illegal', { decl, mode: 'prep', side: 'ge' }, null)).toBeNull();
    const sk = bed(all, { asl: false });
    expect(sk.engine.env(sk.state).query('fire.illegal', { decl, mode: 'prep', side: 'ge' }, null)).toMatch(/range/);
    // Offered on the wheel's list, and resolved at half FP (6 → 3).
    const offered = (e: Engine, st: GameState) => e.legalActions(st, 'ge').some((a) => (a['shot'] as OrdnanceShot | undefined)?.targetType === 'IFE' && (a['shot'] as OrdnanceShot).target === t20);
    expect(offered(asl.engine, asl.state)).toBe(true);
    expect(offered(sk.engine, sk.state)).toBe(false);
    const shot = asl.engine.legalActions(asl.state, 'ge').find((a) => (a['shot'] as OrdnanceShot | undefined)?.targetType === 'IFE' && (a['shot'] as OrdnanceShot).target === t20)!;
    const r = act(asl.engine, { ...asl.state }, shot);
    const attack = evs(r, 'sk1.fire.attack')[0]!;
    expect(attack['fp']).toBe(3);
  });
});

describe('C2.241 and C5.6: Intensive Fire in the DFPh', () => {
  it('at any range in full ASL; only at an adjacent hex in the Starter Kit', () => {
    const pieces: PieceSpec[] = [
      { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' },
      { id: 'g', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 0, fire: 'first' } },
      { id: 'e', def: 'ru.447', side: 'ru', hex: 'uN6' },
    ];
    for (const asl of [true, false]) {
      const { engine, state } = bed(pieces, { asl, startPhase: 'DFPh', firstSide: 'ru' });
      const why = engine.env(state).query('ordnance.illegal', { shot: { weapon: 'g', target: 'uN6', targetType: 'ITT', intensive: true }, mode: 'final', side: 'ge' }, null);
      if (asl) expect(why).toBeNull();
      else expect(why).toMatch(/adjacent/);
    }
  });
});

describe('C2.6 for vehicular-mounted Guns and MG', () => {
  const hill: Record<string, Terrain> = { uN8: { terrain: 'open', elevation: 2 }, uN7: { terrain: 'open', elevation: 2 } };
  const pieces: PieceSpec[] = [
    { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0 } },
    { id: 'pzc', def: 'ge.pzivf2.cmg', side: 'ge', heldBy: 'pz' },
    { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN8' },
    { id: 'r2', def: 'ru.447', side: 'ru', hex: 'uN7' },
  ];
  it('a tank\'s MA and CMG fire at a target two levels up only at a range of at least two; not in the Starter Kit', () => {
    const { engine, state } = bed(pieces, { terrain: hill });
    const env = engine.env(state);
    const ordn = (target: string) => env.query('ordnance.illegal', { shot: { weapon: 'pz', target, targetType: 'ITT' }, mode: 'prep', side: 'ge' }, null);
    expect(ordn('uN8')).toMatch(/2 levels above it only at a range of at least 2 \(ASLRB C2.6\)/);
    expect(ordn('uN7') ?? '').not.toMatch(/C2.6/);
    const mg = (target: string) => env.query('fire.illegal', { decl: { units: [], sw: ['pzc'], target }, mode: 'prep', side: 'ge' }, null);
    expect(mg('uN8')).toMatch(/vehicular MG may fire at a target 2 levels above/);
    expect(mg('uN7') ?? '').not.toMatch(/C2.6/);
    const sk = bed(pieces, { terrain: hill, asl: false });
    expect(sk.engine.env(sk.state).query('ordnance.illegal', { shot: { weapon: 'pz', target: 'uN8', targetType: 'ITT' }, mode: 'prep', side: 'ge' }, null) ?? '').not.toMatch(/C2.6/);
  });
  it('a LATW (a SW) is free of it', () => {
    const { engine, state } = bed(
      [
        { id: 's', def: 'ge.467', side: 'ge', hex: 'uN9' },
        { id: 'psk', def: 'ge.BAZ43', side: 'ge', heldBy: 's' },
        { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'uN8', tags: { vca: 3, ca: 3 } },
      ],
      { terrain: hill },
    );
    const why = engine.env(state).query('ordnance.illegal', { shot: { weapon: 'psk', target: 'uN8', targetType: 'VTT' }, mode: 'prep', side: 'ge' }, null);
    expect(why ?? '').not.toMatch(/C2.6/);
  });
});

describe('D3.71 and A19.131: Low Ammo for Guns', () => {
  const pieces = (tags: Record<string, unknown> = {}): PieceSpec[] => [
    { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' },
    { id: 'g', def: 'ge.AT37L', side: 'ge', heldBy: 'c', tags: { ca: 0, ...tags } },
    { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN6' },
  ];
  const shoot = (engine: Engine, s: GameState) => act(engine, s, { type: 'fire.ordnance', shot: { weapon: 'g', target: 'uN6', targetType: 'ITT' } });
  it('under an Ammunition Shortage an inherent B12 Gun has a circled B11: an Original 11 gives Low Ammo, not a malfunction', () => {
    const { engine, state } = bed(pieces(), { shortage: 'ge', dice: [5, 6] });
    const r = shoot(engine, state);
    expect(evs(r, 'sk2.gun.lowAmmo')).toEqual([{ gun: 'g', dr: 11, b: 11 }]);
    expect(evs(r, 'sk2.gun.malf')).toEqual([]);
    expect(r.state.pieces['g']!.tags['lowAmmo']).toBe(true);
    expect(engine.env(r.state).query('sw.breakdown', { sw: 'g', user: 'c' }, 12)).toBe(10);
  });
  it('under Low Ammo the B# is 10 and the circled 11 the X#: an 11 removes the Gun, a 10 malfunctions it', () => {
    const x = bed(pieces({ lowAmmo: true }), { shortage: 'ge', dice: [5, 6] });
    const r = shoot(x.engine, x.state);
    expect(r.state.pieces['g']?.loc.kind ?? 'eliminated').not.toBe('held');
    const y = bed(pieces({ lowAmmo: true }), { shortage: 'ge', dice: [5, 5] });
    const r2 = shoot(y.engine, y.state);
    expect(evs(r2, 'sk2.gun.malf').length).toBe(1);
  });
  it('an Original 12 still malfunctions it; with no Shortage (or in the Starter Kit) an 11 does nothing', () => {
    const a = bed(pieces(), { shortage: 'ge', dice: [6, 6] });
    const r = shoot(a.engine, a.state);
    expect(evs(r, 'sk2.gun.malf').length).toBe(1);
    expect(evs(r, 'sk2.gun.lowAmmo')).toEqual([]);
    for (const asl of [true, false]) {
      const b = bed(pieces(), { asl, dice: [5, 6] });
      const r2 = shoot(b.engine, b.state);
      expect(evs(r2, 'sk2.gun.lowAmmo')).toEqual([]);
      expect(r2.state.pieces['g']!.tags['lowAmmo']).toBeUndefined();
    }
  });
  it('a vehicle\'s MA under the Shortage has a circled B11 too', () => {
    const { engine, state } = bed([{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0 } }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN6' }], { shortage: 'ge', dice: [5, 6] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'pz', target: 'uN6', targetType: 'ITT' } });
    expect(evs(r, 'sk2.gun.lowAmmo')).toEqual([{ gun: 'pz', dr: 11, b: 11 }]);
  });
});

describe('C2.7: a dm mortar is reassembled only where a Gun may stand', () => {
  const house = { uK4: { terrain: 'building-stone', buildingId: 'u-B16', building: { upper: 1 as const, stairwell: 'inherent' as const }, obstacleHeight: 1.5 } };
  it('not at an upper building level; on the ground level it may be', () => {
    const { engine, state } = makeEngine({
      board: 'u',
      terrain: house as never,
      scenario: { firstSide: 'ge', sides: SIDES, forces: [] },
      modules: ASL,
      counters: { 'ge.MTR81s': MTR81 },
      startPhase: 'PFPh',
      pieces: [
        { id: 'up', def: 'ge.467', side: 'ge', hex: 'uK4', level: 1 },
        { id: 'm1', def: 'ge.MTR81s', side: 'ge', heldBy: 'up', tags: { dismantled: true } },
        { id: 'down', def: 'ge.467', side: 'ge', hex: 'uK4' },
        { id: 'm2', def: 'ge.MTR81s', side: 'ge', heldBy: 'down', tags: { dismantled: true } },
        ...far,
      ],
    });
    const env = engine.env(state);
    expect(dmConvertIllegal(env, 'm1', 'ge', false)).toMatch(/^It may not be reassembled here \(ASLRB C2.7\): a Gun cannot occupy an upper building level/);
    expect(dmConvertIllegal(env, 'm2', 'ge', false)).toBeNull();
    expect(engine.legalActions(state, 'ge').some((a) => a.type === 'dm.assemble' && a['sw'] === 'm1')).toBe(false);
  });
});

describe('Low Ammo into the next Player Turn', () => {
  it('the Gun keeps Low Ammo (lasting) and fires again next Player Turn with B10', () => {
    const { engine, state } = bed(
      [
        { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' },
        { id: 'g', def: 'ge.AT37L', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
        { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN6' },
      ],
      { shortage: 'ge', dice: [5, 6, 3, 4] },
    );
    const r = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'g', target: 'uN6', targetType: 'ITT' } });
    expect(r.state.pieces['g']!.tags['lowAmmo']).toBe(true);
    const s = advanceTo(engine, r.state, 'PFPh', 'ge');
    expect(s.pieces['g']!.tags['lowAmmo']).toBe(true);
    expect(s.pieces['g']!.tags['fire']).toBeUndefined();
    expect(engine.env(s).query('sw.breakdown', { sw: 'g', user: 'c' }, 12)).toBe(10);
    expect(engine.legalActions(s, 'ge').some((a) => a.type === 'fire.ordnance' && (a['shot'] as OrdnanceShot).weapon === 'g')).toBe(true);
  });
});
