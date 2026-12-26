import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import { WA_CLAIM_DECISION, WA_WINDOW_DECISION, aslCoreModules, buildAttack, moveState, piecesModule, turnModule, type HexTerrainSpec } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * When Wall Advantage is claimed and given up (ASLRB B9.322, B9.41), from the rulebook's examples. Boards 41 and 55 are not
 * in the repository: each example is laid out on a bare board with the same hex names, its buildings, walls and hedges as
 * read from the illustration.
 */

const testModule: RuleModule = {
  id: 'test.waTiming',
  install(r) {
    // A move out of its Location that fails (A12.15: a hidden unit in the hex entered sends the mover back). The event is the
    // concealment rules'; this ruleset has none, so it is declared here.
    r.event<{ unit: string; loc: string }>({ type: 'asl.cz.repulsed', apply() {} });
    r.action<Action & { unit: string; loc: string }>({ type: 'test.repulsed', decisionKinds: ['phase'], resolve: (ctx, a) => ctx.emit('asl.cz.repulsed', { unit: a.unit, loc: a.loc }) });
  },
};
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, testModule];
const sides = (first: string) => ({ firstSide: first, sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] });
type Side = [string, string, 'wall' | 'hedge'];
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
const drmAt = (engine: Engine, state: GameState, firers: string[], target: string, mode = 'prep', moving?: unknown) => {
  const env = engine.env(state);
  const hex = (state.pieces[target]!.loc as { hex: string }).hex;
  const attack = buildAttack(env, { units: firers, sw: [], target: hex }, mode as never, state.pieces[firers[0]!]!.side, moving ? [target] : undefined, moving as never);
  const a = env.explain('fire.drm', { attack }, 0);
  const u = env.explain('fire.unitDrm', { attack, unit: target }, 0);
  return { total: a.value + u.value, ids: [...a.trace, ...u.trace].filter((t) => !t.suppressedBy && t.before !== t.after).map((t) => t.id) };
};
const wa = (s: GameState, id: string) => typeof s.pieces[id]!.tags['wa'] === 'string';

describe('B9.31 EX (41Q5): giving WA up once an enemy attack is resolved, and the claim that follows', () => {
  // Q5 and Q6 wooden buildings; hedges round Q5 on every hexside but P4-Q5. The 4-6-7 holds WA in Q5; the 5-2-7 (a
  // 4-4-7 here) is in P4, with no hedge between, and the 4-4-7 in Q6 across the Q5-Q6 hedge.
  const TERRAIN: Record<string, HexTerrainSpec> = { yQ5: { terrain: 'building-wood', buildingId: 'Q5' }, yQ6: { terrain: 'building-wood', buildingId: 'Q6' } };
  const HEDGES: Side[] = [['yQ4', 'yQ5', 'hedge'], ['yQ5', 'yR4', 'hedge'], ['yQ5', 'yR5', 'hedge'], ['yQ5', 'yQ6', 'hedge'], ['yP5', 'yQ5', 'hedge']];
  const pieces: PieceSpec[] = [
    { id: 'g', def: 'ge.467', side: 'ge', hex: 'yQ5', tags: { wa: 'yQ5' } },
    { id: 'r', def: 'ru.447', side: 'ru', hex: 'yP4' },
    { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yQ6' },
  ];
  it('no TEM against the fire from P4 while it holds WA; the attack resolved, it forfeits and has the building; the 4-4-7 across the hedge then claims at once', () => {
    // The Russian Prep Fire from P4: DR 6+5, no effect.
    const { engine, state } = makeEngine({ board: 'y', terrain: TERRAIN, hexsides: HEDGES, scenario: sides('ru'), modules: ASL, startPhase: 'PFPh', dice: [6, 5], pieces });
    expect(drmAt(engine, state, ['r'], 'g').total).toBe(0);
    // The 4-4-7 in Q6 is denied WA by the German's.
    expect(check(engine, state, { type: 'wa.claim', unit: 'r2' })).toMatch(/B9\.32/);
    let s = act(engine, state, { type: 'fire', decl: { units: ['r'], sw: [], target: 'yQ5' } }).state;
    // The attack is completed: the German is asked whether he keeps WA in Q5.
    expect(engine.currentDecision(s)).toMatchObject({ kind: WA_WINDOW_DECISION, owner: 'ge', data: { hex: 'yQ5' } });
    s = act(engine, s, { type: 'wa.forfeit', unit: 'g' }).state;
    expect(wa(s, 'g')).toBe(false);
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'phase', owner: 'ru' });
    // Without WA the building's +2 stands against the fire from P4.
    expect(drmAt(engine, s, ['r'], 'g').total).toBe(2);
    // Every enemy unit sharing its hedge has given WA up: the 4-4-7 in Q6 may claim it at once, in its PFPh.
    expect(check(engine, s, { type: 'wa.claim', unit: 'r2' })).toBeNull();
    s = act(engine, s, { type: 'wa.claim', unit: 'r2' }).state;
    expect(wa(s, 'r2')).toBe(true);
    // Fired on by the 4-4-7, which now has WA over the Q5-Q6 hedge, the German has the building TEM, not the hedge's as well.
    expect(drmAt(engine, s, ['r2'], 'g').total).toBe(2);
  });
  it('keeping WA closes the window and the Russian fires on', () => {
    const { engine, state } = makeEngine({ board: 'y', terrain: TERRAIN, hexsides: HEDGES, scenario: sides('ru'), modules: ASL, startPhase: 'PFPh', dice: [6, 5], pieces });
    let s = act(engine, state, { type: 'fire', decl: { units: ['r'], sw: [], target: 'yQ5' } }).state;
    s = act(engine, s, { type: 'wa.done' }).state;
    expect(wa(s, 'g')).toBe(true);
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'phase', owner: 'ru' });
  });
});

describe('B9.41 EX (55G6-H6): WA is lost on starting to move, and the enemy across may claim it first', () => {
  // The 4-6-7 in G6 holds WA over the G6-H5 wall and so denies it to the 7-4-7 (a 4-4-7 here) in the H5 building. It
  // moves to H6, Open Ground beside the H5-H6 wall.
  const TERRAIN: Record<string, HexTerrainSpec> = { yH5: { terrain: 'building-wood', buildingId: 'H5' } };
  const WALLS: Side[] = [['yG6', 'yH5', 'wall'], ['yH5', 'yH6', 'wall'], ['yH6', 'yI6', 'wall'], ['yH6', 'yI7', 'wall']];
  const pieces: PieceSpec[] = [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yG6', tags: { wa: 'yG6' } }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yH5' }];
  const start = () => {
    const { engine, state } = makeEngine({ board: 'y', terrain: TERRAIN, hexsides: WALLS, scenario: sides('ge'), modules: ASL, startPhase: 'MPh', pieces });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'yH6' }).state;
    return { engine, s };
  };
  it('the mover has left its WA behind and the 7-4-7 is asked before the mover can gain it in H6', () => {
    const { engine, s } = start();
    expect(engine.currentDecision(s)).toMatchObject({ kind: WA_CLAIM_DECISION, owner: 'ru', data: { units: ['r'] } });
  });
  it('if the 7-4-7 claims, the mover has no WA in H6 and is fired on with FFMO and no wall TEM', () => {
    const { engine, s: asked } = start();
    const s = act(engine, asked, { type: 'wa.answer', claim: ['r'] }).state;
    expect([wa(s, 'r'), wa(s, 'g')]).toEqual([true, false]);
    expect(s.pieces['g']!.loc).toMatchObject({ hex: 'yH6' });
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ru' });
    const ms = moveState(engine.env(s))!;
    const fire = drmAt(engine, s, ['r'], 'g', 'first', { assault: false, viaRoadIntoWoodsRoad: false, from: ms.from });
    expect(fire.ids).toContain('sk1.drm.ffmo');
    expect(fire.total).toBe(-2);
  });
  it('if it does not, the mover gains WA on entering H6 and has the wall TEM against the fire from H5, with no FFMO', () => {
    const { engine, s: asked } = start();
    const s = act(engine, asked, { type: 'wa.answer', claim: [] }).state;
    expect([wa(s, 'r'), wa(s, 'g')]).toEqual([false, true]);
    const ms = moveState(engine.env(s))!;
    const fire = drmAt(engine, s, ['r'], 'g', 'first', { assault: false, viaRoadIntoWoodsRoad: false, from: ms.from });
    // -1 FFNAM, the FFMO cancelled behind the wall, +2 wall TEM.
    expect(fire.total).toBe(1);
  });
});

describe('B9.41: an exit that fails', () => {
  it('the unit has lost WA all the same and takes none again of its own choice in that MPh', () => {
    const TERRAIN: Record<string, HexTerrainSpec> = { yH5: { terrain: 'building-wood', buildingId: 'H5' } };
    const { engine, state } = makeEngine({ board: 'y', terrain: TERRAIN, hexsides: [['yH5', 'yH6', 'wall']], scenario: sides('ge'), modules: ASL, startPhase: 'MPh', pieces: [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yH5', tags: { wa: 'yH5' } }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yA1' }] });
    const s = act(engine, state, { type: 'test.repulsed', unit: 'g', loc: 'yH4' }).state;
    expect(wa(s, 'g')).toBe(false);
    expect(check(engine, s, { type: 'wa.claim', unit: 'g' })).toMatch(/Its exit from the Location failed.*ASLRB B9\.41/);
  });
});

describe('B9.31 EX (41Q6): claiming WA after entering, with no more MF spent, and the First Fire that follows', () => {
  // Q5 and Q6 wooden buildings, R5 a level higher. Hedges round Q5, and on P5-Q6; none on Q6-Q7 or Q6-R5. The 4-6-7 holds
  // WA in Q5, which denies it to the 4-4-7 in P5 (they share the P5-Q5 hedge). The 4-6-8 (a 4-6-7 here) moves from R5 into
  // Q6; the 6-2-8 (a 4-4-7 here) is in Q7.
  const TERRAIN: Record<string, HexTerrainSpec> = { yQ5: { terrain: 'building-wood', buildingId: 'Q5' }, yQ6: { terrain: 'building-wood', buildingId: 'Q6' }, yR5: { terrain: 'open', elevation: 1 } };
  const HEDGES: Side[] = [['yQ4', 'yQ5', 'hedge'], ['yQ5', 'yR4', 'hedge'], ['yQ5', 'yR5', 'hedge'], ['yQ5', 'yQ6', 'hedge'], ['yP5', 'yQ5', 'hedge'], ['yP5', 'yQ6', 'hedge']];
  const pieces: PieceSpec[] = [
    { id: 'g', def: 'ge.467', side: 'ge', hex: 'yQ5', tags: { wa: 'yQ5' } },
    { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yR5' },
    { id: 'r', def: 'ru.447', side: 'ru', hex: 'yP5' },
    { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yQ7' },
  ];
  const entered = (dice: number[]) => {
    const { engine, state } = makeEngine({ board: 'y', terrain: TERRAIN, hexsides: HEDGES, scenario: sides('ge'), modules: ASL, startPhase: 'MPh', dice: [...dice, ...Array(40).fill(6)], pieces });
    let s = act(engine, state, { type: 'move.start', units: ['g2'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'yQ6' }).state;
    return { engine, s };
  };
  /** The whole DRM of a First Fire attack on `g2`, from its result. */
  const firstFire = (engine: Engine, s: GameState, firer: string) => {
    const r = act(engine, s, { type: 'defFire', decl: { units: [firer], sw: [], target: 'yQ6' } });
    const res = r.events.filter((e) => e.type === 'sk1.fire.result').map((e) => e.payload as { unit: string; finalDr: number; explain?: { id: string }[] }).find((x) => x.unit === 'g2')!;
    const att = r.events.find((e) => e.type === 'sk1.fire.attack')!.payload as { dr: [number, number]; explain?: { id: string }[] };
    return { state: r.state, drm: res.finalDr - att.dr[0] - att.dr[1], ids: [...(att.explain ?? []), ...(res.explain ?? [])].map((n) => n.id) };
  };

  it('before the claim First Fire takes the building TEM; the 4-6-8 then claims, and the DEFENDER may First Fire again', () => {
    const { engine, s } = entered([6, 6]);
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ru' });
    // The 4-4-7 in Q7 fires now: +2 building, -1 FFNAM.
    const f = firstFire(engine, s, 'r2');
    expect(f.drm).toBe(1);
    expect(f.ids).not.toContain('asl.wa.ffmo');
  });

  it('claiming it, the 4-6-8 is First Fired on across the hedge with the hedge TEM, and from Q7 with FFMO and no TEM', () => {
    const { engine, s: s0 } = entered([6, 6, 6, 6]);
    // The DEFENDER holds its fire; the 4-6-8 has not ended its MPh and claims WA without spending another MF.
    let s = act(engine, s0, { type: 'defPass' }).state;
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'phase', owner: 'ge' });
    const mf = moveState(engine.env(s))!.spent['g2'];
    expect(check(engine, s, { type: 'wa.claim', unit: 'g2' })).toBeNull();
    s = act(engine, s, { type: 'wa.claim', unit: 'g2' }).state;
    expect(wa(s, 'g2')).toBe(true);
    expect(moveState(engine.env(s))!.spent['g2']).toBe(mf);
    // The claim opens First Fire again.
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ru' });
    // From Q7, across no hedge: no building TEM for a unit claiming WA, -1 FFNAM, -1 FFMO.
    const fromQ7 = firstFire(engine, s, 'r2');
    expect(fromQ7.drm).toBe(-2);
    expect(fromQ7.ids).toContain('asl.wa.ffmo');
    // That attack resolved, the German is asked whether the 4-6-8 keeps WA in Q6 (B9.322); it does.
    expect(engine.currentDecision(fromQ7.state)).toMatchObject({ kind: WA_WINDOW_DECISION, owner: 'ge', data: { hex: 'yQ6' } });
    s = act(engine, fromQ7.state, { type: 'wa.done' }).state;
    expect(wa(s, 'g2')).toBe(true);
    // From P5, across the P5-Q6 hedge: +1 hedge, -1 FFNAM, and no FFMO behind the hedge.
    const fromP5 = firstFire(engine, s, 'r');
    expect(fromP5.drm).toBe(0);
    expect(fromP5.ids).not.toContain('asl.wa.ffmo');
    // The move ends and the turn goes on.
    let end = fromP5.state;
    for (let i = 0; i < 6 && engine.currentDecision(end)!.kind !== 'phase'; i++) end = act(engine, end, { type: engine.currentDecision(end)!.kind === WA_WINDOW_DECISION ? 'wa.done' : 'defPass' }).state;
    expect(check(engine, end, { type: 'move.end' })).toBeNull();
  });
});
