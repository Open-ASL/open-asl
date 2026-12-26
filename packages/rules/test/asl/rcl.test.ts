import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import {
  RCL_NO_FIRE_FROM,
  RCL_NO_LEADERSHIP,
  RCL_PAIR_NO_DIRECT,
  SMC_LONE,
  aslConcealmentModules,
  aslCoreModules,
  aslNightModule,
  gunflashAt,
  boreSightRange,
  fieldOfFireWeapon,
  gunHipIllegal,
  hexesBehind,
  ordnanceDirectorIllegal,
  ordnanceOf,
  ordnanceWeaponIllegal,
  piecesModule,
  rclBackblastZone,
  shotOutlook,
  turnModule,
  type CounterDef,
  type OrdnanceShot,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { seatStream, seatView } from './helpers';

/*
 * Recoilless rifles (ASLRB C12): the German RCL a Gun and the U.S. RCL a SW, both on the C3 To Hit Table; Non-Qualified Use by
 * a squad/HS (C12.2), two SMC without penalty (C12.21), no leadership (C12.21 and its Q&A), the U.S. 57mm in the AFPh after
 * moving (C12.22), no fire from a building etc. (C12.23), no acquisition of a moving target (C12.24), and the Backblast Zone:
 * TI, the 1 FP attack on those that fired or moved, a Flame on an Original 11 (C12.3-C12.4), played on into the next turn.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
/** The counters as the VASL import gives them. */
const RCL_COUNTERS: Record<string, CounterDef> = {
  'ge.RCL75s': { id: 'ge.RCL75s', nationality: 'ge', kind: 'gun', type: 'RCL', caliber: 75, barrel: '*', rof: 1, m: 11, targetSize: 'small', mount: '360', qsu: true, gunshield: false, ammo: { he: true, ap: false }, b: 11, repair: 1, removeOnRepair6: true, specialAmmo: [{ kind: 'HEAT', steps: [{ n: 6 }] }] },
  'am.RCL57': { id: 'am.RCL57', nationality: 'am', kind: 'sw', type: 'RCL', ordnance: { caliber: 57, specialAmmo: [{ kind: 'WP', steps: [{ n: 6 }] }, { kind: 'HEAT', steps: [{ n: 7 }] }] }, fp: 0, range: 0, pp: 3, rof: 1, b: 11, repair: 1, removeOnRepair6: true },
  'am.RCL75': { id: 'am.RCL75', nationality: 'am', kind: 'sw', type: 'RCL', ordnance: { caliber: 75, specialAmmo: [{ kind: 'WP', steps: [{ n: 7 }] }, { kind: 'HEAT', steps: [{ n: 7 }] }] }, fp: 0, range: 0, pp: 5, rof: 1, repair: 1, removeOnRepair6: true },
  'am.hero': { id: 'am.hero', nationality: 'am', kind: 'leader', morale: 9, brokenMorale: 9, leadership: 0, selfRally: true, hero: { fp: 1, range: 4 } },
  'am.L81': { id: 'am.L81', nationality: 'am', kind: 'leader', morale: 8, brokenMorale: 8, leadership: -1, selfRally: true },
};
const SIDES = [
  { side: 'am', name: 'American', nationality: 'am', elr: 3 },
  { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
];
const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uA1' },
  { id: 'afar', def: 'am.536', side: 'am', hex: 'uY1' },
];
function bed(pieces: PieceSpec[], opts: { dice?: number[]; startPhase?: string; terrain?: Record<string, { terrain: string }>; hexMarkers?: Record<string, Record<string, unknown>>; noFar?: boolean } = {}) {
  const scenario = { firstSide: 'am', sides: SIDES, forces: [], date: 'April 1945', month: 4 };
  return makeEngine({ board: 'u', scenario, modules: ASL, pieces: [...pieces, ...(opts.noFar ? [] : far)], counters: RCL_COUNTERS, startPhase: opts.startPhase ?? 'PFPh', dice: opts.dice ?? [], ...(opts.terrain ? { terrain: opts.terrain } : {}), ...(opts.hexMarkers ? { hexMarkers: opts.hexMarkers } : {}) });
}
/** A 6-6-6 with the 57mm in N9; the target squad two hexes north in N7, the hex behind N10. */
const squad57 = (tags: Record<string, string | number | boolean> = {}): PieceSpec[] => [
  { id: 's', def: 'am.666', side: 'am', hex: 'uN9', tags },
  { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 's' },
  { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' },
];
const at = (target = 'uN7', extra: Partial<OrdnanceShot> = {}): OrdnanceShot => ({ weapon: 'r', target, targetType: 'ITT', ...extra });
const illegal = (engine: Engine, s: GameState, shot: OrdnanceShot, mode = 'prep', side = 'am') => engine.env(s).query('ordnance.illegal', { shot, mode, side } as never, null);
const weaponIllegal = (engine: Engine, s: GameState, weapon: string, mode = 'prep', side = 'am') => ordnanceWeaponIllegal(engine.env(s), weapon, mode as never, side);
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const parts = (engine: Engine, s: GameState, shot: OrdnanceShot, mode = 'prep', side = 'am') => shotOutlook(engine.env(s), shot, mode as never, side).parts;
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

describe('C12.1 the two kinds of RCL', () => {
  it('the U.S. RCL is a SW seen as ordnance of type RCL: no Covered Arc, no Intensive Fire; the German one a 360 Gun with no gunshield', () => {
    const { engine, state } = bed([...squad57(), { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uA5' }, { id: 'g', def: 'ge.RCL75s', side: 'ge', heldBy: 'c', tags: { ca: 0 } }]);
    const env = engine.env(state);
    expect(ordnanceOf(env, state.pieces.r!)).toMatchObject({ type: 'RCL', caliber: 57, light: true, noIntensive: true, mount: '360' });
    expect(ordnanceOf(env, state.pieces.g!)).toMatchObject({ type: 'RCL', mount: '360', gunshield: false, qsu: true });
    expect(illegal(engine, state, at('uN7', { ca: 0 }))).toMatch(/no Covered Arc/);
  });
  it('a U.S. RCL never fires on the IFT with a fire group (it uses the To Hit Table)', () => {
    const { engine, state } = bed(squad57());
    expect(engine.env(state).query('fire.illegal', { decl: { units: [], sw: ['r'], target: 'uN7' }, mode: 'prep', side: 'am' } as never, null)).not.toBeNull();
  });
  it('only the German RCL may Bore Sight (C12.24)', () => {
    const { engine, state } = bed([...squad57(), { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uA5' }, { id: 'g', def: 'ge.RCL75s', side: 'ge', heldBy: 'c', tags: { ca: 0 } }]);
    expect(boreSightRange(engine.env(state), 'r')).toBeNull();
    expect(boreSightRange(engine.env(state), 'g')).not.toBeNull();
  });
});

describe('C12.2, C12.21 who fires a RCL, and with what penalty', () => {
  it('a squad fires the U.S. RCL with the Non-Qualified Use penalties; a crew without (SW Chart note J)', () => {
    const sq = bed(squad57());
    expect(illegal(sq.engine, sq.state, at())).toBeNull();
    expect(parts(sq.engine, sq.state, at()).some((p) => /Non-Qualified/.test(p))).toBe(true);
    const crew = bed([{ id: 'c', def: 'am.228c', side: 'am', hex: 'uN9' }, { id: 'r', def: 'am.RCL75', side: 'am', heldBy: 'c' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }]);
    expect(illegal(crew.engine, crew.state, at())).toBeNull();
    expect(parts(crew.engine, crew.state, at()).some((p) => /Non-Qualified/.test(p))).toBe(false);
  });
  it('a lone SMC may not fire it; two SMC of its nationality fire it without penalty', () => {
    const lone = bed([{ id: 'l', def: 'am.L91', side: 'am', hex: 'uN9' }, { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 'l' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }]);
    expect(weaponIllegal(lone.engine, lone.state, 'r')).toMatch(new RegExp(SMC_LONE.replace(/[()]/g, '.')));
    const pair = bed([{ id: 'l', def: 'am.L91', side: 'am', hex: 'uN9' }, { id: 'l2', def: 'am.L81', side: 'am', hex: 'uN9' }, { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 'l' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }]);
    expect(weaponIllegal(pair.engine, pair.state, 'r')).toBeNull();
    expect(illegal(pair.engine, pair.state, at('uN7', { helper: 'l2' }))).toBeNull();
    expect(parts(pair.engine, pair.state, at('uN7', { helper: 'l2' })).some((p) => /Non-Qualified/.test(p))).toBe(false);
  });
  it('a pair one of whom directed fire earlier that Player Turn fires it with the penalties', () => {
    const pair = bed([{ id: 'l', def: 'am.L91', side: 'am', hex: 'uN9', tags: { fire: 'first' } }, { id: 'l2', def: 'am.L81', side: 'am', hex: 'uN9' }, { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 'l' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }], { startPhase: 'DFPh' });
    expect(parts(pair.engine, pair.state, at('uN7', { helper: 'l2' }), 'final').some((p) => /Non-Qualified/.test(p))).toBe(true);
  });
  it('after a shot without penalty both SMC direct no other fire this Player Turn; the mark is gone the next Player Turn', () => {
    const pieces: PieceSpec[] = [
      { id: 'l', def: 'am.L91', side: 'am', hex: 'uN9' },
      { id: 'l2', def: 'am.L81', side: 'am', hex: 'uN9' },
      { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 'l' },
      { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' },
      { id: 'q', def: 'am.666', side: 'am', hex: 'uN9' },
    ];
    const { engine, state } = bed(pieces, { dice: [6, 6, 3, 3, 3, 3, 3, 3, 3, 3] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: at('uN7', { helper: 'l2' }) });
    expect(r.state.pieces.l!.tags['rclPair']).toBe('r');
    expect(r.state.pieces.l2!.tags['rclPair']).toBe('r');
    // Later that Player Turn (here a fresh phase: the same SMC, marked as the shot left him) he directs nothing.
    const later = bed([{ id: 'l2', def: 'am.L81', side: 'am', hex: 'uN9', tags: { rclPair: 'r' } }, { id: 'q', def: 'am.666', side: 'am', hex: 'uN9' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }]);
    expect(later.engine.env(later.state).query('fire.illegal', { decl: { units: ['q'], sw: [], target: 'uN7', directors: ['l2'] }, mode: 'prep', side: 'am' } as never, null)).toBe(RCL_PAIR_NO_DIRECT);
    const next = advanceTo(engine, r.state, 'PFPh', 'ge');
    expect(next.pieces.l!.tags['rclPair']).toBeUndefined();
    expect(next.pieces.l2!.tags['rclPair']).toBeUndefined();
  });
  it('no leader directs a RCL shot, a MMC\'s RCL in his hex either (C12.21 and its Q&A); the German Gun neither', () => {
    const { engine, state } = bed([...squad57(), { id: 'l', def: 'am.L91', side: 'am', hex: 'uN9' }]);
    expect(ordnanceDirectorIllegal(engine.env(state), 'r', 'l', 'am', 'ITT')).toBe(RCL_NO_LEADERSHIP);
    expect(illegal(engine, state, at('uN7', { director: 'l' }))).toBe(RCL_NO_LEADERSHIP);
  });
});

describe('A15.23 a U.S. hero with the RCL', () => {
  it('alone: +1 for a weapon fired by two men, negated by the hero\'s -1 (SW Chart note M)', () => {
    const { engine, state } = bed([{ id: 'h', def: 'am.hero', side: 'am', hex: 'uN9' }, { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 'h' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }]);
    expect(weaponIllegal(engine, state, 'r')).toBeNull();
    expect(parts(engine, state, at())).toEqual(expect.arrayContaining(['-1 hero using a non-MG SW', '+1 hero firing a RCL alone']));
  });
});

describe('C11.3 a RCL is never Emplaced', () => {
  it('so it may not set up hidden (A12.34)', () => {
    const { engine, state } = bed([{ id: 'c', def: 'ge.228c', side: 'ge', hex: 'uA5' }, { id: 'g', def: 'ge.RCL75s', side: 'ge', heldBy: 'c', tags: { ca: 0 } }]);
    expect(gunHipIllegal(engine.env(state), 'g', 'uA5', { g: 'c' })).toMatch(/never Emplaced/);
  });
});

describe('C12.22 the U.S. 57mm in the AFPh', () => {
  it('after moving the 57mm fires with Case C3 +2 and no Case B; the 75mm that moved may not fire', () => {
    const movedPieces = squad57({ moved: true });
    movedPieces[1] = { ...movedPieces[1]!, tags: { mfHeld: true } };
    const moved = bed(movedPieces, { startPhase: 'AFPh' });
    expect(illegal(moved.engine, moved.state, at(), 'advancing')).toBeNull();
    const p = parts(moved.engine, moved.state, at(), 'advancing');
    expect(p.some((x) => /57mm RCL fired in the AFPh after moving/.test(x))).toBe(true);
    expect(p.some((x) => /fire in the AFPh/.test(x) && !/57mm/.test(x))).toBe(false);
    const still = bed(squad57(), { startPhase: 'AFPh' });
    const q = parts(still.engine, still.state, at(), 'advancing');
    expect(q.some((x) => /57mm RCL/.test(x))).toBe(false);
    expect(q.some((x) => /fire in the AFPh/.test(x))).toBe(true);
    const crew75 = bed([{ id: 'c', def: 'am.228c', side: 'am', hex: 'uN9', tags: { moved: true } }, { id: 'r', def: 'am.RCL75', side: 'am', heldBy: 'c', tags: { mfHeld: true } }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }], { startPhase: 'AFPh' });
    expect(weaponIllegal(crew75.engine, crew75.state, 'r', 'advancing')).toBe('A RCL that moved cannot fire in the AFPh');
  });
});

describe('C12.23 where a RCL may not fire from', () => {
  it('a building, rubble, pillbox or vehicle: greyed with the reason; an entrenchment too; the 57mm fires from all but a vehicle "as per 13.8"', () => {
    const b = bed(squad57(), { terrain: { uN9: { terrain: 'building-wood' } } });
    expect(weaponIllegal(b.engine, b.state, 'r')).toBeNull();
    const b75 = bed([{ id: 'c', def: 'am.228c', side: 'am', hex: 'uN9' }, { id: 'r', def: 'am.RCL75', side: 'am', heldBy: 'c' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }], { terrain: { uN9: { terrain: 'building-wood' } } });
    expect(weaponIllegal(b75.engine, b75.state, 'r')).toBe(RCL_NO_FIRE_FROM);
    expect(illegal(b75.engine, b75.state, at())).toBe(RCL_NO_FIRE_FROM);
    const fox57 = bed([{ ...squad57()[0]!, pos: { ent: 'foxhole' } }, ...squad57().slice(1)]);
    expect(weaponIllegal(fox57.engine, fox57.state, 'r')).toBeNull();
    const fox75 = bed([{ id: 'c', def: 'am.228c', side: 'am', hex: 'uN9', pos: { ent: 'foxhole' } }, { id: 'r', def: 'am.RCL75', side: 'am', heldBy: 'c' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }]);
    expect(weaponIllegal(fox75.engine, fox75.state, 'r')).toBe(RCL_NO_FIRE_FROM);
  });
});

describe('A9.21 the restricted Covered Arc of a RCL SW', () => {
  it('in woods the U.S. RCL fixes its arc like a SW MMG; in the open it does not', () => {
    const woods = bed(squad57(), { terrain: { uN9: { terrain: 'woods' } } });
    expect(fieldOfFireWeapon(woods.engine.env(woods.state), 'r')).toBe(true);
    const open = bed(squad57());
    expect(fieldOfFireWeapon(open.engine.env(open.state), 'r')).toBe(false);
  });
});

describe('C12.24 acquisition', () => {
  it('a U.S. (light) RCL never acquires (Q&A to C6.5); the German RCL acquires a stationary target', () => {
    const sw = bed(squad57(), { dice: [6, 6, 3, 3, 3, 3, 3, 3] });
    const r = act(sw.engine, sw.state, { type: 'fire.ordnance', shot: at() });
    expect(evs(r, 'sk2.acquired')).toHaveLength(0);
    const gunBed = bed([{ id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' }, { id: 'g', def: 'ge.RCL75s', side: 'ge', heldBy: 'c', tags: { ca: 0 } }, { id: 't', def: 'am.666', side: 'am', hex: 'uN7' }], { dice: [6, 6, 3, 3, 3, 3, 3, 3], noFar: false });
    // The Germans fire in their own PFPh: the test harness's attacker is the first side, so pass the Americans' turn.
    const s = advanceTo(gunBed.engine, gunBed.state, 'PFPh', 'ge', 1);
    const r2 = act(gunBed.engine, s, { type: 'fire.ordnance', shot: { weapon: 'g', target: 'uN7', targetType: 'ITT' } });
    expect(evs(r2, 'sk2.acquired')).toHaveLength(1);
  });
});

describe('C12.3 the Backblast Zone', () => {
  it('the hex behind along the LOS extended backward; both hexes along a hexspine; its own Location alone firing within the hex', () => {
    const { engine, state } = bed(squad57());
    const env = engine.env(state);
    expect(hexesBehind(env, 'uN9', 'uN7')).toEqual(['uN10']);
    expect(hexesBehind(env, 'uN9', 'uP8')).toEqual(['uM10']);
    expect(hexesBehind(env, 'uN9', 'uP9').sort()).toEqual(['uM10', 'uM9']);
    expect(rclBackblastZone(env, 'r', 'uN7')).toEqual(['uN9', 'uN10']);
    expect(rclBackblastZone(env, 'r', 'uN9')).toEqual(['uN9']);
  });
});

describe('C12.31 TI and the Backblast attack, into the next Player Turn', () => {
  const pieces = (): PieceSpec[] => [
    ...squad57(),
    // In the firing Location: a squad that has not fired (TI only).
    { id: 'idle', def: 'am.666', side: 'am', hex: 'uN9' },
    // Behind: one that Prep Fired (TI and the 1 FP attack), one that did nothing (TI only).
    { id: 'fired', def: 'am.536', side: 'am', hex: 'uN10', tags: { fire: 'prep' } },
    { id: 'still', def: 'am.536', side: 'am', hex: 'uN10' },
    // Outside the zone.
    { id: 'aside', def: 'am.536', side: 'am', hex: 'uO10' },
  ];
  it('every friendly unit in the zone but the firer is TI; those that fired take a 1 FP attack on the colored dr', () => {
    const { engine, state } = bed(pieces(), { dice: [5, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: at() });
    const bb = evs(r, 'asl.rcl.backblast')[0]!;
    expect(bb).toMatchObject({ weapon: 'r', hexes: ['uN9', 'uN10'], colored: 2 });
    expect((bb.ti as string[]).sort()).toEqual(['fired', 'idle', 'still']);
    expect(bb.attacked).toEqual(['fired']);
    const attack = evs(r, 'sk1.fire.attack').find((a) => (a.explain as { id: string }[]).some((x) => x.id === 'asl.rcl.backblast'))!;
    expect(attack).toMatchObject({ fp: 1, dr: [2, 0], drm: 0 });
    expect(r.state.pieces.s!.tags['ti']).toBeUndefined();
    expect(r.state.pieces.aside!.tags['ti']).toBeUndefined();
    // TI: no fire, no move this Player Turn (A4.8).
    const env = engine.env(r.state);
    expect(env.query('fire.illegal', { decl: { units: ['idle'], sw: [], target: 'uN7' }, mode: 'prep', side: 'am' } as never, null)).toMatch(/TI/);
    expect(env.query('move.cannotStart', { units: ['still'] } as never, null)).toMatch(/TI/);
    // The next Player Turn: no TI, the units move and fire again.
    const next = advanceTo(engine, r.state, 'PFPh', 'am', 2);
    for (const id of ['idle', 'still', 'fired']) expect(next.pieces[id]?.tags['ti']).toBeUndefined();
    const env2 = engine.env(next);
    expect(env2.query('move.cannotStart', { units: ['still'] } as never, null)).toBeNull();
    expect(env2.query('fire.illegal', { decl: { units: ['idle'], sw: [], target: 'uN7' }, mode: 'prep', side: 'am' } as never, null)).toBeNull();
    expect(weaponIllegal(engine, next, 'r')).toBeNull();
  });
  it('a unit in Melee in the zone is TI whatever its side; an enemy unit out of Melee is not', () => {
    const quiet = bed([...squad57(), { id: 'foe', def: 'ge.467', side: 'ge', hex: 'uN10' }], { dice: [5, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3] });
    expect(evs(act(quiet.engine, quiet.state, { type: 'fire.ordnance', shot: at() }), 'asl.rcl.backblast')[0]!.ti).toEqual([]);
    const { engine, state } = bed([...pieces(), { id: 'foe', def: 'ge.467', side: 'ge', hex: 'uN10' }], { hexMarkers: { uN10: { melee: true } }, dice: [5, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: at() });
    expect(evs(r, 'asl.rcl.backblast')[0]!.ti).toContain('foe');
  });
  it('an unarmored vehicle in the zone and its Passengers are TI; one that moved is attacked on the ★ Vehicle line (C12.31, A7.308)', () => {
    const TRUCK = { id: 'am.truck', nationality: 'am', name: 'truck', kind: 'vehicle', tracked: false, movementType: 'truck', mp: 28, groundPressure: 'normal', unarmored: true, af: { hull: { front: 0, side: 0, rear: 0 }, turret: { front: 0, side: 0, rear: 0 } }, turret: 'NT', targetSize: 'normal', mg: {}, ceDrm: 0, crewMorale: 7, cvp: 0, pp: 21 } as unknown as CounterDef;
    const run = (truckTags: Record<string, boolean | number>) => {
      const g = makeEngine({ board: 'u', scenario: { firstSide: 'am', sides: SIDES, forces: [], date: 'April 1945', month: 4 }, modules: ASL, pieces: [...squad57(), { id: 'tr', def: 'am.truck', side: 'am', hex: 'uN10', tags: { vca: 0, ...truckTags } }, { id: 'pa', def: 'am.536', side: 'am', hex: 'uN10' }, ...far], counters: { ...RCL_COUNTERS, 'am.truck': TRUCK }, startPhase: 'PFPh', dice: [5, 2, ...Array(20).fill(3)] });
      const s = { ...g.state, pieces: { ...g.state.pieces, pa: { ...g.state.pieces.pa!, loc: { kind: 'aboard' as const, by: 'tr' } } } };
      return { engine: g.engine, r: act(g.engine, s, { type: 'fire.ordnance', shot: at() }) };
    };
    const first = run({});
    const still = first.r;
    const bb = evs(still, 'asl.rcl.backblast')[0]!;
    expect((bb.ti as string[]).sort()).toEqual(['pa', 'tr']);
    expect(bb.attacked).toEqual([]);
    expect(still.state.pieces.tr!.tags['ti']).toBe(true);
    // The truck moved this Player Turn: the colored dr 2 on the 1 FP column's Kill 3 eliminates it.
    const moved = run({ movingTarget: true }).r;
    expect(evs(moved, 'asl.rcl.backblast')[0]!.attacked).toEqual(['tr']);
    expect(evs(moved, 'asl.truck.vehicleLine')[0]).toMatchObject({ vehicle: 'tr', kill: 3, dr: 2 });
    // Into the next Player Turn: the TI is gone.
    const next = advanceTo(first.engine, still.state, 'PFPh', 'am', 2);
    expect(next.pieces.tr!.tags['ti']).toBeUndefined();
    expect(next.pieces.pa!.tags['ti']).toBeUndefined();
  });
  it('at night the RCL\'s shot makes its Location a Gunflash (E1.8)', () => {
    const g = makeEngine({ board: 'u', scenario: { firstSide: 'am', sides: SIDES, forces: [], date: 'April 1945', month: 4, ssr: [{ module: 'night', params: { baseNvr: 3 }, text: '' }] } as never, modules: ASL, extra: [aslNightModule], pieces: [...squad57(), ...far], counters: RCL_COUNTERS, startPhase: 'PFPh', dice: [5, 2, ...Array(20).fill(3)] });
    expect(gunflashAt(g.engine.env(g.state), 'uN9')).toBe(false);
    const r = act(g.engine, g.state, { type: 'fire.ordnance', shot: at() });
    expect(gunflashAt(g.engine.env(r.state), 'uN9')).toBe(true);
  });
  it('a TI crew may not fire its Gun (A4.8)', () => {
    const { engine, state } = bed([{ id: 'c', def: 'am.228c', side: 'am', hex: 'uN9', tags: { ti: true } }, { id: 'r', def: 'am.RCL75', side: 'am', heldBy: 'c' }, { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' }]);
    expect(weaponIllegal(engine, state, 'r')).toMatch(/TI this Player Turn/);
  });
});

describe('C12.4 a Flame on an Original 11', () => {
  it('each zone hex with Burnable Terrain rolls for a Flame; none on another DR', () => {
    const woods = { uN10: { terrain: 'woods' } };
    const eleven = bed(squad57(), { terrain: woods, dice: [5, 6, 3, 3, 3, 3, 3, 3, 3, 3] });
    const r = act(eleven.engine, eleven.state, { type: 'fire.ordnance', shot: at() });
    expect(evs(r, 'asl.fire.attackFlame').filter((f) => f.source === 'rcl').map((f) => f.loc)).toEqual(['uN10']);
    const ten = bed(squad57(), { terrain: woods, dice: [5, 5, 3, 3, 3, 3, 3, 3, 3, 3] });
    const r2 = act(ten.engine, ten.state, { type: 'fire.ordnance', shot: at() });
    expect(evs(r2, 'asl.fire.attackFlame')).toHaveLength(0);
  });
});

describe('C12.22 concealment, and what the other side is told', () => {
  it('the U.S. RCL\'s firer loses its "?" in a Good Order enemy LOS beyond 16 hexes', () => {
    const { engine, state } = bed([
      { id: 's', def: 'am.666', side: 'am', hex: 'uN9', tags: { concealed: true } },
      { id: 'r', def: 'am.RCL57', side: 'am', heldBy: 's' },
      { id: 'e', def: 'ge.467', side: 'ge', hex: 'uN7' },
    ], { dice: [6, 6, 3, 3, 3, 3, 3, 3] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: at() });
    expect(r.state.pieces.s!.tags['concealed']).toBeUndefined();
  });
  it('the Germans\' view and stream are the same whichever concealed American is beside the firer (the Backblast lists only units they see)', () => {
    const run = (which: string) => {
      const pieces: PieceSpec[] = [
        ...squad57(),
        { id: 'hidden', def: which, side: 'am', hex: 'uN10', tags: { concealed: true } },
      ];
      const { engine, state } = bed(pieces, { dice: [5, 2, 3, 3, 3, 3, 3, 3, 3, 3] });
      const r = act(engine, state, { type: 'fire.ordnance', shot: at() });
      return { view: seatView(engine, r.state, 'ge'), stream: seatStream(engine, state, r.events, 'ge') };
    };
    const a = run('am.666');
    const b = run('am.536');
    expect(a.stream).toBe(b.stream);
    expect(a.view).toBe(b.view);
  });
});
