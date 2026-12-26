import { describe, expect, it } from 'vitest';
import type { Action, Ctx, Engine, GameState, LoggedEvent, PieceId, RuleModule } from '@asl/engine';
import { CZ_DEF, CZ_DEF_ID, FP, aslConcealmentModules, aslCoreModules, defOf, gunshieldDrm, nearestSpine, piecesModule, statics, turnModule, type ApplyResultFn, type FireAttackCtx, type GunDef, type HexTerrainSpec, type IftResult } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { GE_VS_BR, act, makeEngine, type PieceSpec } from '../fixtures';
import { seatStream } from './helpers';

/*
 * Guns as targets (ASLRB C11.1–C11.6), full ASL. Board z is Open Ground but for the terrain set here. A German 75L AT Gun
 * and its crew in zK5 fire at zK7, two hexes off, where British units and Guns stand.
 */

/** Applies one IFT result to a Location as an attack of the given kind would (a DC, OBA): the table's own column and DR. */
const applyModule: RuleModule = {
  id: 'test.gunTargets',
  install(r) {
    r.action<Action & { attack: FireAttackCtx; column: number; final: number }>({
      type: 'test.apply',
      decisionKinds: ['phase'],
      resolve(ctx: Ctx, a) {
        const out: Record<PieceId, IftResult> = {};
        ctx.proc<ApplyResultFn>(FP.applyResult)(ctx, a.attack, a.column, a.final, out);
      },
    });
    r.action<Action & { event: string; payload: Record<string, unknown> }>({
      type: 'test.emit',
      decisionKinds: ['phase'],
      resolve: (ctx: Ctx, a) => ctx.emit(a.event, a.payload),
    });
  },
};
const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, applyModule];
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules, applyModule];

const firer: PieceSpec[] = [
  { id: 'c1', def: 'ge.228c', side: 'ge', hex: 'zK5' },
  { id: 'g75', def: 'ge.AT75L', side: 'ge', heldBy: 'c1' },
];
/** A British Gun and its crew in `hex`; `face`: its Covered Arc faces the German Gun (the gunshield then counts). */
const britGun = (n: string, opts: { hex?: string; emplaced?: boolean; face?: boolean; def?: string; crew?: string } = {}): PieceSpec[] => [
  { id: `bc${n}`, def: opts.crew ?? 'br.228c', side: 'br', hex: opts.hex ?? 'zK7' },
  { id: `bg${n}`, def: opts.def ?? 'br.AT57L', side: 'br', heldBy: `bc${n}`, tags: { ca: opts.face ? -1 : -2, ...(opts.emplaced ? { emplaced: true } : {}) } },
];
function bed(pieces: PieceSpec[], opts: { asl?: boolean; dice?: number[]; terrain?: Record<string, HexTerrainSpec>; phase?: string } = {}) {
  const make = (ps: PieceSpec[]) =>
    makeEngine({ board: 'z', scenario: GE_VS_BR, modules: opts.asl === false ? SK : ASL, startPhase: opts.phase ?? 'PFPh', terrain: opts.terrain ?? {}, pieces: ps, counters: { [CZ_DEF_ID]: CZ_DEF }, seed: 'gun-targets', ...(opts.dice ? { dice: opts.dice } : {}) });
  const probe = make(pieces.map((p) => ({ ...p, tags: { ...p.tags, ca: 0 } })));
  const map = statics(probe.engine.env(probe.state)).map;
  const spine = (from: string, to: string) => nearestSpine(map.hex(from)!.cube, 0, map.hex(to)!.cube) ?? 0;
  // The German Gun faces zK7; a British Gun faces zK5 (face) or away from it.
  return make(
    pieces.map((p) => {
      if (p.tags?.['ca'] === undefined && p.id !== 'g75') return p;
      const holder = pieces.find((q) => q.id === p.heldBy);
      const hex = holder?.hex ?? 'zK7';
      const ca = p.id === 'g75' ? spine('zK5', 'zK7') : p.tags!['ca'] === -1 ? spine(hex, 'zK5') : (spine(hex, 'zK5') + 3) % 6;
      return { ...p, tags: { ...p.tags, ca } };
    }),
  );
}
const evs = (r: { events: LoggedEvent[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const shoot = (engine: Engine, s: GameState, shot: Record<string, unknown> = {}) => act(engine, s, { type: 'fire.ordnance', shot: { weapon: 'g75', target: 'zK7', targetType: 'ITT', ...shot } } as never);
/** The Modified To Hit number and the shot's DRM, from a missed probe shot. */
function thOf(pieces: PieceSpec[], shot: Record<string, unknown> = {}, opts: Parameters<typeof bed>[1] = {}): { th: number; drm: number } {
  const { engine, state } = bed(pieces, { ...opts, dice: [6, 6] });
  const s = evs(shoot(engine, state, shot), 'sk2.ordnance.shot')[0]!;
  return { th: s['th'] as number, drm: s['drm'] as number };
}
/** Two dice that total `dr` (2–12). */
const dice2 = (dr: number): [number, number] => [Math.min(6, dr - 1), dr - Math.min(6, dr - 1)];
/** The lowest-to-highest Original DR on `column` whose IFT result passes `pred`, with no IFT DRM. */
function drWhere(engine: Engine, s: GameState, column: number, pred: (r: IftResult) => boolean, drm = 0): number {
  const tables = statics(engine.env(s)).tables;
  for (let dr = 2; dr <= 12; dr++) if (pred(tables.ift(column, dr + drm))) return dr;
  throw new Error(`no DR on ${column}`);
}
const heColumn = (engine: Engine, s: GameState, targetType: 'ITT' | 'ATT' = 'ITT') => statics(engine.env(s)).tables.gunColumn(defOf(engine.env(s), s.pieces['g75']!) as GunDef, targetType)!;
const gone = (s: GameState, id: string) => s.pieces[id]!.loc.kind === 'eliminated';

describe('C11.2 each target its own To Hit number (2nd EX)', () => {
  const pieces = [...firer, { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' }, ...britGun('1'), ...britGun('2', { emplaced: true })];
  it('the shot takes the lowest DRM; a non-Emplaced small Gun needs one less, an Emplaced one three less', () => {
    const { th, drm } = thOf(pieces);
    // The squad's: only the Point Blank Range DRM (Case L, -1 at 2 hexes).
    expect(drm).toBe(-1);
    // Hits the squad only.
    let b = bed(pieces, { dice: [...dice2(th - drm), 6, 6] });
    let r = shoot(b.engine, b.state);
    expect(evs(r, 'sk2.ordnance.hit')[0]!['units']).toEqual(['b1']);
    expect(evs(r, 'asl.gun.thMissed')[0]).toMatchObject({ missed: [{ id: 'bc1', extra: 1 }, { id: 'bc2', extra: 3 }], th });
    // The squad and the non-Emplaced Gun.
    b = bed(pieces, { dice: [...dice2(th - 1 - drm), 6, 6] });
    r = shoot(b.engine, b.state);
    expect(evs(r, 'sk2.ordnance.hit')[0]!['units']).toEqual(['b1', 'bc1']);
    // All three.
    b = bed(pieces, { dice: [...dice2(th - 3 - drm), 6, 6] });
    r = shoot(b.engine, b.state);
    expect(evs(r, 'sk2.ordnance.hit')[0]!['units']).toEqual(['b1', 'bc1', 'bc2']);
    expect(evs(r, 'asl.gun.thMissed')).toHaveLength(0);
  });
  it('a Gun alone keeps the shot-wide DRM: Target Size and Emplacement together (C11.2), the Starter Kit alike', () => {
    const alone = [...firer, ...britGun('2', { emplaced: true })];
    const full = thOf(alone);
    const sk = thOf(alone, {}, { asl: false });
    // +1 Target Size, +2 Emplacement (and full ASL's -1 Point Blank Range).
    expect(full.drm).toBe(2);
    expect(sk.drm).toBe(3);
  });
  it('the Starter Kit gives the whole shot the first Gun\'s Target Size and the best Emplacement', () => {
    expect(thOf(pieces, {}, { asl: false }).drm).toBe(3);
  });
  it('on the Area Target Type only the Target Size is per target; Emplacement is a TEM on the IFT', () => {
    const atAt = [...firer, { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' }, ...britGun('2', { emplaced: true })];
    const { drm } = thOf(atAt, { targetType: 'ATT' });
    const alone = thOf([...firer, ...britGun('2', { emplaced: true })], { targetType: 'ATT' });
    expect(alone.drm - drm).toBe(1);
  });
});

describe('C11.4 Direct Hit: Random Selection with the other targets', () => {
  const pieces = [...firer, { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' }, ...britGun('1')];
  it('a 1KIA falls on the Gun or on the squad, never on both', () => {
    const { th } = thOf(pieces);
    const probe = bed(pieces);
    const col = heColumn(probe.engine, probe.state);
    const kia = drWhere(probe.engine, probe.state, col, (x) => x.kind === 'KIA' && (x.n ?? 1) === 1);
    // Random Selection dr: b1 then bg1 (sorted); the higher is selected.
    const onGun = bed(pieces, { dice: [...dice2(th - 1), ...dice2(kia), 1, 6] });
    let r = shoot(onGun.engine, onGun.state);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg1', unit: 'bc1', result: 'elim', cause: 'KIA' });
    expect(gone(r.state, 'bg1') && gone(r.state, 'bc1')).toBe(true);
    expect(gone(r.state, 'b1')).toBe(false);
    expect(r.state.pieces['b1']!.tags['broken']).toBe(true);
    const onSquad = bed(pieces, { dice: [...dice2(th - 1), ...dice2(kia), 6, 1] });
    r = shoot(onSquad.engine, onSquad.state);
    expect(evs(r, 'asl.gun.directHit')).toHaveLength(0);
    expect(gone(r.state, 'b1')).toBe(true);
    expect(gone(r.state, 'bg1')).toBe(false);
    // A Near Miss with no gunshield (its CA faces away): the crew shares the KIA's other result, broken.
    expect(r.state.pieces['bc1']!.tags['broken']).toBe(true);
  });
  it('the Starter Kit destroys the Gun on any KIA', () => {
    const { th } = thOf(pieces, {}, { asl: false });
    const probe = bed(pieces, { asl: false });
    const col = heColumn(probe.engine, probe.state);
    const kia = drWhere(probe.engine, probe.state, col, (x) => x.kind === 'KIA' && (x.n ?? 1) === 1);
    const b = bed(pieces, { asl: false, dice: [...dice2(th - 1), ...dice2(kia), 6, 1] });
    const r = shoot(b.engine, b.state);
    expect(gone(r.state, 'bg1')).toBe(true);
    expect(evs(r, 'asl.gun.directHit')).toHaveLength(0);
  });
  it('a K/# on a Gun behind its gunshield: selected, Malf-CR; not selected, a Near Miss at +2 (C11.4 EX)', () => {
    const shielded = [...firer, { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' }, ...britGun('1', { face: true })];
    const { th } = thOf(shielded);
    const probe = bed(shielded);
    const col = heColumn(probe.engine, probe.state);
    const k = drWhere(probe.engine, probe.state, col, (x) => x.kind === 'K');
    const tables = statics(probe.engine.env(probe.state)).tables;
    // The Gun selected: malfunctioned, its crew Casualty Reduced (a crew is eliminated); the squad takes the MC.
    let b = bed(shielded, { dice: [...dice2(th - 1), ...dice2(k), 1, 6] });
    let r = shoot(b.engine, b.state);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg1', result: 'malf', cause: 'K' });
    expect(r.state.pieces['bg1']!.tags['malf']).toBe(true);
    expect(gone(r.state, 'bc1')).toBe(true);
    const crewResult = evs(r, 'sk1.fire.result').find((p) => p['unit'] === 'bc1')!;
    // "Gunshield DRM never apply to a Direct Hit."
    expect(crewResult['drm']).toBeUndefined();
    expect(gone(r.state, 'b1')).toBe(false);
    // The squad selected: the crew's Near Miss takes the gunshield's +2 on the same DR.
    b = bed(shielded, { dice: [...dice2(th - 1), ...dice2(k), 6, 1] });
    r = shoot(b.engine, b.state);
    expect(evs(r, 'asl.gun.directHit')).toHaveLength(0);
    const near = evs(r, 'sk1.fire.result').find((p) => p['unit'] === 'bc1')!;
    expect(near).toMatchObject({ drm: 2, finalDr: k + 2, result: tables.ift(col, k + 2) });
    expect(r.state.pieces['bg1']!.tags['malf']).toBeUndefined();
  });
});

describe('C11.52 AP: a K eliminates the Gun and its crew', () => {
  const pieces = [...firer, ...britGun('1')];
  it('full ASL: Elim; the Starter Kit: Malf-CR', () => {
    const { th } = thOf(pieces, { ammo: 'AP' });
    const probe = bed(pieces);
    // AP from a 75mm: the 2 FP column (C8.31).
    const k = drWhere(probe.engine, probe.state, 2, (x) => x.kind === 'K');
    let b = bed(pieces, { dice: [...dice2(th - 1), ...dice2(k)] });
    let r = shoot(b.engine, b.state, { ammo: 'AP' });
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg1', result: 'elim', cause: 'K', ap: true });
    expect(gone(r.state, 'bg1') && gone(r.state, 'bc1')).toBe(true);
    const skTh = thOf(pieces, { ammo: 'AP' }, { asl: false }).th;
    b = bed(pieces, { asl: false, dice: [...dice2(skTh - 1), ...dice2(k)] });
    r = shoot(b.engine, b.state, { ammo: 'AP' });
    expect(gone(r.state, 'bg1')).toBe(false);
    expect(r.state.pieces['bg1']!.tags['malf']).toBe(true);
  });
});

describe('C11.4 the Direct Hit DR is before the gunshield but after the Emplacement TEM', () => {
  it('Area Target Type: an Emplaced Gun\'s +2 TEM turns a KIA into a K (the Starter Kit leaves it out)', () => {
    const pieces = [...firer, ...britGun('1', { emplaced: true })];
    const { th } = thOf(pieces, { targetType: 'ATT' });
    const probe = bed(pieces);
    const col = heColumn(probe.engine, probe.state, 'ATT');
    const tables = statics(probe.engine.env(probe.state)).tables;
    const dr = [...Array(11).keys()].map((i) => i + 2).find((d) => tables.ift(col, d).kind === 'KIA' && tables.ift(col, d + 2).kind === 'K');
    if (dr === undefined) return expect.fail(`no KIA/K pair on the ${col} column`);
    // ATT hit (no CH: not an Original 2), then the IFT DR, then the MC.
    const b = bed(pieces, { dice: [...dice2(Math.max(3, th - 1)), ...dice2(dr), 1, 1] });
    const r = shoot(b.engine, b.state, { targetType: 'ATT' });
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg1', result: 'malf', dr: dr + 2 });
    expect(gone(r.state, 'bg1')).toBe(false);
    const sk = bed(pieces, { asl: false, dice: [...dice2(Math.max(3, thOf(pieces, { targetType: 'ATT' }, { asl: false }).th - 1)), ...dice2(dr), 1, 1] });
    expect(gone(shoot(sk.engine, sk.state, { targetType: 'ATT' }).state, 'bg1')).toBe(true);
  });
});

describe('C11.6 the DC column and OBA (A23.71, C1)', () => {
  const at = (pieces: PieceSpec[], attack: Partial<FireAttackCtx>, column: number, final: number) => {
    const { engine, state } = bed(pieces);
    const full: FireAttackCtx = { mode: 'prep', side: 'ge', target: 'zK7', parts: [], targets: ['bc1'], hindrance: 0, ...attack } as FireAttackCtx;
    return act(engine, state, { type: 'test.apply', attack: full, column, final } as never);
  };
  it('a DC KIA eliminates the Gun and its crew; a K malfunctions it', () => {
    const pieces = [...firer, ...britGun('1')];
    const probe = bed(pieces);
    const tables = statics(probe.engine.env(probe.state)).tables;
    const kia = [...Array(14).keys()].find((d) => tables.ift(30, d).kind === 'KIA')!;
    let r = at(pieces, { dc: 'x' } as never, 30, kia);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg1', result: 'elim', by: 'dc' });
    expect(gone(r.state, 'bg1') && gone(r.state, 'bc1')).toBe(true);
    const k = [...Array(14).keys()].find((d) => tables.ift(30, d).kind === 'K')!;
    r = at(pieces, { dc: 'x' } as never, 30, k);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg1', result: 'malf', by: 'dc' });
  });
  it('an OBA FFE (Indirect Fire): the Direct Hit as ordnance; the gunshield +1 from any direction', () => {
    const pieces = [...firer, ...britGun('1')];
    const probe = bed(pieces);
    const tables = statics(probe.engine.env(probe.state)).tables;
    const kia = [...Array(14).keys()].find((d) => tables.ift(20, d).kind === 'KIA')!;
    const r = at(pieces, { ordnance: { targetType: 'ATT', ch: false, column: 20, indirect: true } }, 20, kia);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg1', result: 'elim', by: 'ordnance' });
  });
  it('small arms: A9.74 on the crew\'s KIA, as before', () => {
    const pieces = [...firer, ...britGun('1')];
    const probe = bed(pieces);
    const tables = statics(probe.engine.env(probe.state)).tables;
    const kia = [...Array(14).keys()].find((d) => tables.ift(8, d).kind === 'KIA')!;
    const r = at(pieces, { parts: [{ piece: 'c1', firer: 'c1', kind: 'inherent', hex: 'zK5', range: 2, dist: 2 }] } as never, 8, kia);
    expect(evs(r, 'asl.gun.directHit')).toHaveLength(0);
    expect(r.events.some((e) => e.type === 'dice.rolled' && /SW bg1 survival/.test(String((e.payload as { label?: string }).label)))).toBe(true);
  });
});

describe('C11.5 gunshields', () => {
  const attack = (parts: { hex: string }[], extra: Partial<FireAttackCtx> = {}): FireAttackCtx =>
    ({ mode: 'prep', side: 'ge', target: 'zK7', parts: parts.map((p) => ({ piece: 'c1', firer: 'c1', kind: 'inherent', range: 2, dist: 2, ...p })), targets: ['bc1'], hindrance: 0, ...extra }) as FireAttackCtx;
  it('+1 against Indirect Fire from outside the CA (+2 in it); none from the Gun\'s own hex; the Starter Kit unchanged', () => {
    const away = bed([...firer, ...britGun('1')]);
    const env = away.engine.env(away.state);
    const mortar = attack([{ hex: 'zK5' }], { ordnance: { targetType: 'ATT', ch: false, column: 8, indirect: true } });
    expect(gunshieldDrm(env, 'bc1', mortar)).toBe(1);
    expect(gunshieldDrm(env, 'bc1', attack([{ hex: 'zK5' }]))).toBe(0);
    const facing = bed([...firer, ...britGun('1', { face: true })]);
    const fenv = facing.engine.env(facing.state);
    expect(gunshieldDrm(fenv, 'bc1', attack([{ hex: 'zK5' }]))).toBe(2);
    expect(gunshieldDrm(fenv, 'bc1', mortar)).toBe(1);
    expect(gunshieldDrm(fenv, 'bc1', attack([{ hex: 'zK7' }]))).toBe(0);
    const sk = bed([...firer, ...britGun('1', { face: true })], { asl: false });
    const senv = sk.engine.env(sk.state);
    expect(gunshieldDrm(senv, 'bc1', attack([{ hex: 'zK7' }]))).toBe(2);
    expect(gunshieldDrm(senv, 'bc1', mortar)).toBe(2);
  });
  it('Indirect Fire into woods: the +1 is chosen against the woods TEM; under an Air Burst it stands beside the -1 (B13.3, C11.4, C11.5)', () => {
    const woods = { zK7: { terrain: 'woods' } } as Record<string, HexTerrainSpec>;
    const plain = bed([...firer, ...britGun('1')], { terrain: woods });
    const env = plain.engine.env(plain.state);
    // No Air Burst: the woods +1 is the better (equal) choice, so the gunshield adds nothing.
    expect(gunshieldDrm(env, 'bc1', attack([{ hex: 'zK5' }], { ordnance: { targetType: 'ATT', ch: false, column: 8, indirect: true } }))).toBe(0);
    const burst = { ordnance: { targetType: 'ATT', ch: false, column: 8, indirect: true, airBurst: true } } as Partial<FireAttackCtx>;
    expect(gunshieldDrm(env, 'bc1', attack([{ hex: 'zK5' }], burst))).toBe(1);
    // An OBA FFE has no firing hex: the same +1 (Q&A to C11.4 & C11.5).
    expect(gunshieldDrm(env, 'bc1', attack([], { ordnance: { targetType: 'ATT', ch: false, column: 8, indirect: true, oba: true, airBurst: true } } as Partial<FireAttackCtx>))).toBe(1);
  });
});

describe('C3.74 and Q&A to C3.71 & C11.4: Critical Hits', () => {
  it('a CH on a Gun alone (the Area Target Type: no unit to aim at): destroyed with no IFT DR', () => {
    const pieces = [...firer, { id: 'bg9', def: 'br.AT57L', side: 'br', hex: 'zK7', tags: { ca: 0 } }];
    const b = bed(pieces, { dice: [1, 1, 1] });
    const r = shoot(b.engine, b.state, { targetType: 'ATT' });
    expect(evs(r, 'sk1.fire.attack')).toHaveLength(0);
    expect(evs(r, 'sk1.fire.noDr')).toHaveLength(1);
    expect(gone(r.state, 'bg9')).toBe(true);
  });
  it('an unmanned Gun alone is a target for the Infantry Target Type (C11.4): a KIA destroys it, a K malfunctions it', () => {
    const pieces = [...firer, { id: 'bg9', def: 'br.AT57L', side: 'br', hex: 'zK7', tags: { ca: 0 } }];
    const probe = bed(pieces);
    expect(probe.engine.legalActions(probe.state, 'ge').some((a) => a.type === 'fire.ordnance' && (a['shot'] as { target: string; targetType: string }).target === 'zK7' && (a['shot'] as { targetType: string }).targetType === 'ITT')).toBe(true);
    const { th, drm } = thOf(pieces);
    const col = heColumn(probe.engine, probe.state);
    const kia = drWhere(probe.engine, probe.state, col, (x) => x.kind === 'KIA');
    let b = bed(pieces, { dice: [...dice2(Math.max(3, th - drm)), ...dice2(kia)] });
    let r = shoot(b.engine, b.state);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg9', result: 'elim', cause: 'KIA' });
    expect(gone(r.state, 'bg9')).toBe(true);
    const k = drWhere(probe.engine, probe.state, col, (x) => x.kind === 'K');
    b = bed(pieces, { dice: [...dice2(Math.max(3, th - drm)), ...dice2(k)] });
    r = shoot(b.engine, b.state);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg9', result: 'malf', cause: 'K' });
    expect(r.state.pieces['bg9']!.tags['malf']).toBe(true);
    // The Starter Kit offers no such shot.
    const sk = bed(pieces, { asl: false });
    expect(sk.engine.legalActions(sk.state, 'ge').some((a) => a.type === 'fire.ordnance' && (a['shot'] as { targetType: string }).targetType === 'ITT')).toBe(false);
  });
  it('a CH on a crewed Gun alone: both destroyed, no IFT DR', () => {
    const b = bed([...firer, ...britGun('1')], { dice: [1, 1, 1] });
    const r = shoot(b.engine, b.state);
    expect(evs(r, 'sk1.fire.attack')).toHaveLength(0);
    expect(gone(r.state, 'bg1') && gone(r.state, 'bc1')).toBe(true);
  });
  it('the CH goes to one target by Random Selection, an unattended Gun among them', () => {
    const pieces = [...firer, { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' }, { id: 'bg9', def: 'br.AT57L', side: 'br', hex: 'zK7', tags: { ca: 0 } }];
    // Original 2: a CH. Random Selection (the higher dr is selected, A.9): b1 1, bg9 6. Then the normal hit's IFT DR.
    const b = bed(pieces, { dice: [1, 1, 1, 6, 6, 6] });
    const r = shoot(b.engine, b.state);
    expect(evs(r, 'asl.gun.directHit')[0]).toMatchObject({ gun: 'bg9', cause: 'CH' });
    expect(gone(r.state, 'bg9')).toBe(true);
    expect(evs(r, 'sk2.ordnance.hit')[0]).toMatchObject({ ch: false, units: ['b1'] });
  });
});

describe('C11.3 Emplacement lost when its crew forfeits Wall Advantage', () => {
  it('a voluntary forfeit clears it for good; a forced loss does not', () => {
    const b = bed([...firer, ...britGun('1', { emplaced: true })]);
    let s = act(b.engine, b.state, { type: 'test.emit', event: 'asl.wa.changed', payload: { unit: 'bc1', wa: false, reason: 'a claim across the hexside (ASLRB B9.324)' } } as never).state;
    expect(s.pieces['bg1']!.tags['emplaced']).toBe(true);
    const r = act(b.engine, s, { type: 'test.emit', event: 'asl.wa.changed', payload: { unit: 'bc1', wa: false, reason: 'forfeited (ASLRB B9.322)' } } as never);
    s = r.state;
    expect(s.pieces['bg1']!.tags['emplaced']).toBeUndefined();
    expect(evs(r, 'asl.gun.emplacementLost')[0]).toMatchObject({ gun: 'bg1', unit: 'bc1', reason: 'wa' });
  });
});

/** Plays on, passing every fire and ending every phase, until `attacker`'s `phase` of `turn` is open. */
function advanceTo(engine: Engine, s0: GameState, phase: string, attacker: string, turn: number): GameState {
  let s = s0;
  for (let i = 0; i < 800 && !(s.turn === turn && s.phase === phase && s.attacker === attacker && engine.currentDecision(s)?.kind === 'phase'); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const x = legal.find((y) => y.type === 'defPass') ?? legal.find((y) => y.type === 'move.end' || y.type === 'vmove.end') ?? legal.find((y) => y.type === 'endPhase') ?? legal.find((y) => y.type === 'wa.done') ?? legal[0]!;
    s = act(engine, s, x).state;
  }
  return s;
}

describe('C11.6 note 3: an unpossessed Gun under Indirect Fire with Personnel there', () => {
  const pieces = [...firer, { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' }, { id: 'bg9', def: 'br.AT57L', side: 'br', hex: 'zK7', tags: { ca: 0 } }];
  const kiaOn = (column: number) => {
    const probe = bed(pieces);
    const tables = statics(probe.engine.env(probe.state)).tables;
    // The highest Final DR with a KIA: a 1KIA.
    return [...Array(14).keys()].reverse().find((d) => tables.ift(column, d).kind === 'KIA')!;
  };
  const apply = (indirect: boolean, dice: number[]) => {
    const { engine, state } = bed(pieces, { dice });
    const attack = { mode: 'prep', side: 'ge', target: 'zK7', parts: [], targets: ['b1'], hindrance: 0, ordnance: { targetType: 'ATT', ch: false, column: 20, indirect } } as unknown as FireAttackCtx;
    return act(engine, state, { type: 'test.apply', attack, column: 20, final: kiaOn(20) } as never);
  };
  it('checks with the A9.74 dr on the same column after the attack, not by Random Selection', () => {
    // dr 1 on the 20 column: a KIA (or K): the Gun is eliminated or malfunctioned, the squad's KIA its own.
    const r = apply(true, [1, 6, 6, 6]);
    expect(evs(r, 'asl.gun.directHit')).toHaveLength(0);
    expect(evs(r, 'asl.gun.randomDestruction')[0]).toMatchObject({ gun: 'bg9', dr: 1, column: 20 });
    expect(gone(r.state, 'b1')).toBe(true);
  });
  it('Direct Fire: the Gun shares the KIA by Random Selection with the squad (C11.4)', () => {
    // Random Selection: b1 6, bg9 1 → the squad.
    const r = apply(false, [6, 1]);
    expect(evs(r, 'asl.gun.randomDestruction')).toHaveLength(0);
    expect(evs(r, 'asl.gun.directHit')).toHaveLength(0);
    expect(gone(r.state, 'b1')).toBe(true);
    expect(gone(r.state, 'bg9')).toBe(false);
  });
});

describe('across the Player Turn', () => {
  it('a Gun malfunctioned by a Direct Hit stays malfunctioned, and lost Emplacement stays lost; the units fire and are fired on next Player Turn', () => {
    const pieces = [...firer, { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' }, ...britGun('1', { face: true, emplaced: true, crew: 'br.457' })];
    const { th, drm } = thOf(pieces);
    const probe = bed(pieces);
    const col = heColumn(probe.engine, probe.state);
    const k = drWhere(probe.engine, probe.state, col, (x) => x.kind === 'K');
    // On the Infantry Target Type the Emplacement TEM went on the To Hit DR (+3 with the Target Size): the DR meets it.
    // Random Selection picks the Gun (b1 1, bg1 6); the MCs pass.
    const b = bed(pieces, { dice: [...dice2(th - drm - 3), ...dice2(k), 1, 6, 1, 1, 1, 1] });
    let s = shoot(b.engine, b.state).state;
    expect(s.pieces['bg1']!.tags['malf']).toBe(true);
    expect(s.pieces['bc1']!.defId).toBe('br.247');
    s = act(b.engine, s, { type: 'test.emit', event: 'asl.wa.changed', payload: { unit: 'bc1', wa: false, reason: 'forfeited (ASLRB B9.322)' } } as never).state;
    const next = advanceTo(b.engine, s, 'PFPh', 'br', 1);
    expect(next.pieces['bg1']!.tags['emplaced']).toBeUndefined();
    expect(next.pieces['bg1']!.loc.kind).not.toBe('eliminated');
    expect(next.pieces['bg1']!.tags['malf']).toBe(true);
    // The British fire back with the squad's own FP; the German Gun crew can be attacked.
    expect(b.engine.env(next).query('fire.illegal', { decl: { units: ['b1'], sw: [], target: 'zK5' }, mode: 'prep', side: 'br' }, null)).toBeNull();
    const back = advanceTo(b.engine, next, 'PFPh', 'ge', 2);
    // The German Gun fires normally the next turn.
    expect(b.engine.env(back).query('ordnance.illegal', { shot: { weapon: 'g75', target: 'zK7', targetType: 'ITT' }, mode: 'prep', side: 'ge' }, null)).toBeNull();
  });
});

describe('what each side sees', () => {
  it('a hidden Gun losing its Emplacement is its owner\'s alone', () => {
    const pieces = [...firer, { id: 'bc1', def: 'br.228c', side: 'br', hex: 'zK7', tags: { hip: true } }, { id: 'bg1', def: 'br.AT57L', side: 'br', heldBy: 'bc1', tags: { ca: 0, emplaced: true, hip: true } }];
    const { engine, state } = bed(pieces, { terrain: { zK7: { terrain: 'woods' } } });
    expect(state.pieces['bg1']!.tags['hip']).toBe(true);
    const r = act(engine, state, { type: 'test.emit', event: 'asl.wa.changed', payload: { unit: 'bc1', wa: false, reason: 'forfeited (ASLRB B9.322)' } } as never);
    expect(JSON.stringify(seatStream(engine, state, r.events, 'ge'))).not.toMatch(/emplacementLost/);
    expect(JSON.stringify(seatStream(engine, state, r.events, 'br'))).toMatch(/emplacementLost/);
  });
  it('a concealed Gun missed by its own To Hit number: the firer is told its +3, not which unit', () => {
    const pieces = [
      ...firer,
      { id: 'b1', def: 'br.457', side: 'br', hex: 'zK7' },
      { id: 'bc1', def: 'br.228c', side: 'br', hex: 'zK7', tags: { concealed: true } },
      { id: 'bg1', def: 'br.AT57L', side: 'br', heldBy: 'bc1', tags: { ca: -2, concealed: true, emplaced: true } },
      { id: 'q1', def: CZ_DEF_ID, side: 'br', hex: 'zK7' },
    ];
    const { th, drm } = thOf(pieces);
    // The Final DR meets the concealed units' Case K number (two lower) but not their own +3.
    const b = bed(pieces, { dice: [...dice2(th - drm - 2), 6, 6, 6, 6, 6, 6] });
    const r = shoot(b.engine, b.state);
    expect(evs(r, 'asl.gun.thMissed')[0]).toMatchObject({ missed: [{ id: 'bc1' }] });
    const ge = JSON.parse(seatStream(b.engine, b.state, r.events, 'ge') as unknown as string) as { type: string; payload: { missed?: unknown[] } }[];
    expect(ge.find((e) => e.type === 'asl.gun.thMissed')!.payload.missed).toEqual([{ extra: 3 }]);
    const br = JSON.parse(seatStream(b.engine, b.state, r.events, 'br') as unknown as string) as { type: string; payload: { missed?: unknown[] } }[];
    expect(br.find((e) => e.type === 'asl.gun.thMissed')!.payload.missed).toEqual([{ id: 'bc1', extra: 3 }]);
  });
});
