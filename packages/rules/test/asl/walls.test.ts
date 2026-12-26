import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, buildAttack, cornerBetween, fortCounters, moveState, movingInfo, piecesModule, statics, turnModule, vehicleEntryCost, type FortPlacement } from '../../src';
import { entrenchedFirerBlocked } from '../../src/asl/roadblocks';
import { firerLos } from '../../src/sk1/fire';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Printed walls and hedges (ASLRB B9.1-B9.3), the rulebook's own examples. Boards 6 and 12 are not in the repository: each
 * example is laid out on a bare test board with the same hex names, its walls and hedges as read from the illustration.
 */

const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const GE_RU = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] };
type Side = [string, string, 'wall' | 'hedge'];
const game = (pieces: PieceSpec[], hexsides: Side[], startPhase = 'PFPh') => makeEngine({ board: 'y', hexsides, scenario: GE_RU, modules: ASL, startPhase, pieces });
const los = (engine: Engine, state: GameState, from: string, to: string) => firerLos(engine.env(state), from, { target: to });
/** The wall or hedge DRM `target` takes against Prep Fire by `firer`, with its label, or 0. */
const wallTem = (engine: Engine, state: GameState, firer: string, target: string) => {
  const env = engine.env(state);
  const side = state.pieces[firer]!.side;
  const attack = buildAttack(env, { units: [firer], sw: [], target: (state.pieces[target]!.loc as { hex: string }).hex }, 'prep', side);
  const t = env.explain('fire.unitDrm', { attack, unit: target }, 0).trace.find((x) => x.id === 'asl.roadblock.tem' && !x.suppressedBy);
  return t ? { drm: (t.after as number) - (t.before as number), label: t.label } : { drm: 0, label: '' };
};

describe('B9.1 EX: a hedge is its hexside with both corners, whatever its drawing does at the ends', () => {
  // The 8-3-8 of the illustration in Y6 (a 4-6-7 here), the 6-2-8 in Z7 (a 4-4-7): the LOS enters Z7 at the corner Y7-Z6-Z7.
  const pieces: PieceSpec[] = [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yY6' }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yZ7' }];
  it('the attack from Y6 into Z7 is affected by the hedge of Y7-Z7; without the hedge it is not', () => {
    const hedge = game(pieces, [['yY7', 'yZ7', 'hedge']]);
    expect(los(hedge.engine, hedge.state, 'yY6', 'yZ7').clear).toBe(true);
    expect(wallTem(hedge.engine, hedge.state, 'g', 'r')).toMatchObject({ drm: 1 });
    expect(wallTem(hedge.engine, hedge.state, 'g', 'r').label).toMatch(/hedge TEM.*hedge Y7–Z7/);
    const bare = game(pieces, []);
    expect(wallTem(bare.engine, bare.state, 'g', 'r')).toMatchObject({ drm: 0 });
  });
});

describe('B9.2 EX: walls and hedges lying lengthwise along a LOS', () => {
  const WALLS: Side[] = [['yX6', 'yY6', 'wall'], ['yX6', 'yY7', 'wall'], ['yX7', 'yY7', 'wall'], ['yX7', 'yY8', 'wall'], ['yX8', 'yY8', 'wall'], ['yX8', 'yY9', 'wall']];
  const HEDGES: Side[] = [['yY7', 'yZ7', 'hedge'], ['yY8', 'yZ7', 'hedge'], ['yY8', 'yZ8', 'hedge'], ['yY9', 'yZ8', 'hedge']];
  // The 4-4-7 in Z9 and the 8-3-8 in X6 (a 4-6-7 here).
  const pieces: PieceSpec[] = [{ id: 'r', def: 'ru.447', side: 'ru', hex: 'yZ9' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yX6' }];
  it('Z9 attacks X6 with the wall\'s +2: both hexspines along the LOS touch the firing or the target hex, and neither far corner has three', () => {
    const { engine, state } = game(pieces, [...WALLS, ...HEDGES]);
    expect(los(engine, state, 'yZ9', 'yX6').clear).toBe(true);
    expect(wallTem(engine, state, 'r', 'g')).toMatchObject({ drm: 2 });
  });
  it('were Y8-Y9 a hedge too, the corner Y8-Y9-Z8 would have one on all three hexspines: no LOS', () => {
    const { engine, state } = game(pieces, [...WALLS, ...HEDGES, ['yY8', 'yY9', 'hedge']]);
    expect(los(engine, state, 'yZ9', 'yX6').clear).toBe(false);
  });
  it('a German unit in Y8 and the 4-4-7 in Z9 each have the +1 of the Z8-Y9 hexspine firing at each other', () => {
    const { engine, state } = game([pieces[0]!, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yY8' }], [...WALLS, ...HEDGES]);
    expect(los(engine, state, 'yZ9', 'yY8').clear).toBe(true);
    expect(wallTem(engine, state, 'r', 'g')).toMatchObject({ drm: 1 });
    expect(wallTem(engine, state, 'g', 'r')).toMatchObject({ drm: 1 });
  });
  it('without the Z8-Y9 hedge, or with it at Y8-Y9 instead, the LOS from Z9 to X6 is blocked at the corner Y8-Y9-Z8', () => {
    const without = game(pieces, [...WALLS, ...HEDGES.filter((h) => !(h[0] === 'yY9' && h[1] === 'yZ8'))]);
    expect(los(without.engine, without.state, 'yZ9', 'yX6').clear).toBe(false);
    const moved = game(pieces, [...WALLS, ...HEDGES.filter((h) => !(h[0] === 'yY9' && h[1] === 'yZ8')), ['yY8', 'yY9', 'hedge']]);
    expect(los(moved.engine, moved.state, 'yZ9', 'yX6').clear).toBe(false);
  });
});

/*
 * The examples on board 3 itself (B9.31, B9.32, B9.321, B9.35). The hexes of the illustrations with the terrain, levels
 * and wall and hedge hexsides of board 3's data (`content/test/board3.test.ts` checks the data).
 */
const BOARD3: Record<string, { terrain: string; elevation?: number; features?: string[] }> = {
  '3T3': { terrain: 'building-wood' },
  '3T4': { terrain: 'building-stone' },
  '3V4': { terrain: 'open', elevation: 1 },
  '3X1': { terrain: 'woods' },
  '3X2': { terrain: 'shellholes' },
  '3Y3': { terrain: 'shellholes' },
  '3Z1': { terrain: 'building-wood' },
  '3Z4': { terrain: 'grain' },
};
const SIDES3: Side[] = [
  ['3T2', '3T3', 'wall'], ['3T3', '3U3', 'wall'], ['3T3', '3U4', 'wall'], ['3U4', '3V4', 'wall'], ['3U5', '3V4', 'wall'],
  ['3U2', '3U3', 'hedge'], ['3Y2', '3Z1', 'hedge'], ['3Y2', '3Z2', 'hedge'], ['3Y3', '3Z2', 'hedge'], ['3Y3', '3Z3', 'hedge'], ['3Y4', '3Z3', 'hedge'], ['3Z3', '3Z4', 'hedge'], ['3W3', '3X2', 'hedge'],
];
const game3 = (pieces: PieceSpec[], startPhase: string, first = 'ge') => makeEngine({ board: '3', terrain: BOARD3 as never, hexsides: SIDES3, scenario: { ...GE_RU, firstSide: first }, modules: ASL, startPhase, pieces });
/** The whole DRM of Prep Fire by `firers` at `target`'s Location, as that unit takes it. */
const drmAt = (engine: Engine, state: GameState, firers: string[], target: string) => {
  const env = engine.env(state);
  const attack = buildAttack(env, { units: firers, sw: [], target: (state.pieces[target]!.loc as { hex: string }).hex }, 'prep', state.pieces[firers[0]!]!.side);
  const a = env.explain('fire.drm', { attack }, 0);
  const u = env.explain('fire.unitDrm', { attack, unit: target }, 0);
  return { total: a.value + u.value, ids: [...a.trace, ...u.trace].filter((t) => !t.suppressedBy && t.before !== t.after).map((t) => t.id) };
};
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};

describe('B9.31, B9.32 EX: the 4-6-7 with Wall Advantage in 3T3', () => {
  const german = (wa = true): PieceSpec => ({ id: 'g', def: 'ge.467', side: 'ge', hex: '3T3', ...(wa ? { tags: { wa: '3T3' } } : {}) });
  it('the 4-4-7 in U3 across the wall: its fire at T3 takes the wall\'s +2 and not the building\'s +2 on top', () => {
    const { engine, state } = game3([german(), { id: 'r', def: 'ru.447', side: 'ru', hex: '3U3' }], 'PFPh', 'ru');
    expect(drmAt(engine, state, ['r'], 'g').total).toBe(2);
  });
  it('fire from T4, which does not cross the wall: with WA no TEM at all; without it the building\'s +2', () => {
    const withWa = game3([german(), { id: 'r', def: 'ru.447', side: 'ru', hex: '3T4' }], 'PFPh', 'ru');
    expect(drmAt(withWa.engine, withWa.state, ['r'], 'g').total).toBe(0);
    const without = game3([german(false), { id: 'r', def: 'ru.447', side: 'ru', hex: '3T4' }], 'PFPh', 'ru');
    expect(drmAt(without.engine, without.state, ['r'], 'g').total).toBe(2);
  });
  it('the 4-6-7 fires at the 4-4-7 in U3 across the wall it holds WA over: no wall TEM for the Russian', () => {
    const { engine, state } = game3([german(), { id: 'r', def: 'ru.447', side: 'ru', hex: '3U3' }], 'PFPh', 'ge');
    expect(drmAt(engine, state, ['g'], 'r').total).toBe(0);
  });
  it('a unit in V4 may not claim WA: it is a level above its wall hexsides (B9.35)', () => {
    const { engine, state } = game3([{ id: 'g', def: 'ge.467', side: 'ge', hex: '3V4' }, { id: 'r', def: 'ru.447', side: 'ru', hex: '3Z1' }], 'MPh', 'ge');
    expect(check(engine, state, { type: 'wa.claim', unit: 'g' })).toMatch(/No wall hexside of its hex at its level/);
  });
});

describe('B9.321, B9.31 EX: the 4-6-7 with Wall Advantage in the shellholes of 3Y3', () => {
  const german: PieceSpec = { id: 'g', def: 'ge.467', side: 'ge', hex: '3Y3', tags: { wa: '3Y3' } };
  const russian: PieceSpec = { id: 'r', def: 'ru.447', side: 'ru', hex: '3Z2' };
  it('the 4-4-7 in Z2 cannot claim WA over the hedge the 4-6-7 holds it over, and has no hedge TEM against it', () => {
    const { engine, state } = game3([german, russian], 'MPh', 'ru');
    expect(check(engine, state, { type: 'wa.claim', unit: 'r' })).toMatch(/B9\.321/);
    expect(drmAt(engine, state, ['g'], 'r').total).toBe(0);
  });
  it('holding WA the 4-6-7 has the hedge\'s +1 against the 4-4-7 and not the shellholes\' +1 as well; against fire that crosses no hedge it has nothing', () => {
    const { engine, state } = game3([german, russian, { id: 'r2', def: 'ru.447', side: 'ru', hex: '3X3' }], 'PFPh', 'ru');
    expect(drmAt(engine, state, ['r'], 'g').total).toBe(1);
    expect(drmAt(engine, state, ['r2'], 'g').total).toBe(0);
  });
  it('fired on by the 4-6-7 and a unit in X2 as one Fire Group, the 4-4-7 has the hedge TEM (A.5)', () => {
    const { engine, state } = game3([german, russian, { id: 'g2', def: 'ge.467', side: 'ge', hex: '3X2' }], 'PFPh', 'ge');
    expect(drmAt(engine, state, ['g'], 'r').total).toBe(0);
    expect(drmAt(engine, state, ['g', 'g2'], 'r').total).toBe(1);
  });
});

/** Test actions: a fortification counter placed outright, and a unit put beneath the entrenchment of its hex. */
const testModule: RuleModule = {
  id: 'test.walls',
  install(r) {
    r.action<Action & { fortSide: string; counters: FortPlacement[] }>({
      type: 'test.fortPlace',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        const n = fortCounters(ctx).length;
        ctx.emit('asl.fort.placed', { side: a.fortSide, counters: a.counters.map((c, i) => ({ ...c, id: `${a.fortSide}.fort${n + i + 1}`, side: a.fortSide })) });
      },
    });
    r.action<Action & { id: string; hex: string }>({
      type: 'test.beneath',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit('piece.moved', { id: a.id, loc: { kind: 'hex', hex: a.hex, pos: { ent: 'foxhole' } } });
      },
    });
  },
};

describe('B9.2, B9.21 EX: the hedges of 3Z3 and the 4-4-7 in X1', () => {
  const german: PieceSpec = { id: 'g', def: 'ge.467', side: 'ge', hex: '3Z3' };
  const russian: PieceSpec = { id: 'r', def: 'ru.447', side: 'ru', hex: '3X1' };
  const game = (startPhase = 'PFPh', first = 'ru') => makeEngine({ board: '3', terrain: BOARD3 as never, hexsides: SIDES3, scenario: { ...GE_RU, firstSide: first }, modules: [...ASL, testModule], startPhase, pieces: [german, russian] });
  const hexsides = (engine: Engine, state: GameState) => engine.env(state).query('los.hexsides', {}, []);

  it('a Snap Shot from X1 at a unit entering Z3: its hedges never block a LOS to any part of their own hex', () => {
    const { engine, state } = game();
    const env = engine.env(state);
    expect(firerLos(env, '3X1', { target: '3Z3' }).clear).toBe(true);
    expect(firerLos(env, '3X1', { target: '3Z3', snap: ['3Z3', '3Z4'] }).clear).toBe(true);
  });

  it('the corner Z3-Z4-AA4: seen from X1 as a point of Z3, blocked by the Y3-Z3 hedge as a point of Z4 (C.5)', () => {
    const { engine, state } = game();
    const map = statics(engine.env(state)).map;
    const from = { hex: '3X1', height: 0 };
    const opts = { hexsides: hexsides(engine, state) };
    const inZ3 = map.losAt!(from, { hex: '3Z3', height: 0, vertex: cornerBetween(map, '3Z3', '3Z4', '3AA4')! }, opts);
    expect(inZ3.clear).toBe(true);
    const inZ4 = map.losAt!(from, { hex: '3Z4', height: 0, vertex: cornerBetween(map, '3Z4', '3Z3', '3AA4')! }, opts);
    expect(inZ4).toMatchObject({ clear: false, obstacle: { terrain: 'hedge', hexside: ['3Y3', '3Z3'] } });
  });

  it('a LOS is judged against the hexsides in play: what was found is kept for the same ones, and not for others (B9.2, B29.2)', () => {
    const { engine, state } = game();
    const map = statics(engine.env(state)).map;
    const from = { hex: '3X1', height: 0 };
    const to = { hex: '3Z4', height: 0, vertex: cornerBetween(map, '3Z4', '3Z3', '3AA4')! };
    const all = hexsides(engine, state);
    expect(hexsides(engine, state)).toBe(all);
    const blocked = map.losAt!(from, to, { hexsides: all });
    expect(blocked.clear).toBe(false);
    // The same hexsides in a list built afresh, as with a roadblock in play: the answer found before.
    expect(map.losAt!(from, to, { hexsides: all.map((o) => ({ ...o })) })).toBe(blocked);
    // Without the hedge that blocked it (a roadblock removed), the LOS is judged again.
    const without = all.filter((o) => !(o.kind === 'hedge' && [o.a, o.b].sort().join() === '3Y3,3Z3'));
    expect(without).toHaveLength(all.length - 1);
    expect(map.losAt!(from, to, { hexsides: without }).clear).toBe(true);
    expect(map.losAt!(from, to, { hexsides: all }).clear).toBe(false);
    expect(map.losAt!(from, to).clear).toBe(true);
  });

  it('beneath a foxhole in Z3 the 4-6-7 and the 4-4-7 in X1 do not see each other; the 4-4-7 still sees the hex and its foxhole', () => {
    let { engine, state } = game();
    state = act(engine, state, { type: 'test.fortPlace', fortSide: 'ge', counters: [{ kind: 'foxhole', hex: '3Z3', hidden: false }] }).state;
    state = act(engine, state, { type: 'test.beneath', id: 'g', hex: '3Z3' }).state;
    const env = engine.env(state);
    expect(entrenchedFirerBlocked(env, 'g', '3X1')).toMatch(/B9\.21/);
    // The Russian fire at Z3 finds no target there: the unit beneath the foxhole is not seen.
    expect(buildAttack(env, { units: ['r'], sw: [], target: '3Z3' }, 'prep', 'ru').targets).toEqual([]);
    expect(firerLos(env, '3X1', { target: '3Z3' }).clear).toBe(true);
    // On top of the ground they see each other.
    const above = makeEngine({ board: '3', terrain: BOARD3 as never, hexsides: SIDES3, scenario: { ...GE_RU, firstSide: 'ru' }, modules: ASL, startPhase: 'PFPh', pieces: [german, russian] });
    expect(buildAttack(above.engine.env(above.state), { units: ['r'], sw: [], target: '3Z3' }, 'prep', 'ru').targets).toEqual(['g']);
  });
});

describe('B9.33 EX: a firer\'s elevation advantage reduces the hedge TEM', () => {
  // Board 12's O7 (a building with levels 1 and 2), O8, P7 and P8, as read from the illustration: the hedge zigzags between
  // the 7s and the 8s, on O7-O8, O8-P7 and P7-P8; every hex at one Base Level.
  const TALL = { yO7: { terrain: 'building-stone', buildingId: 'O7', building: { upper: 2, stairwell: 'inherent' }, obstacleHeight: 2.5 } };
  const HEDGE: Side[] = [['yO7', 'yO8', 'hedge'], ['yO8', 'yP7', 'hedge'], ['yP7', 'yP8', 'hedge']];
  const game = (level: number, extra: PieceSpec[] = []) =>
    makeEngine({ board: 'y', terrain: TALL as never, hexsides: HEDGE, scenario: GE_RU, modules: [...ASL, testModule], startPhase: 'PFPh', pieces: [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yO7', level }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yO8' }, { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yP8' }, ...extra] });

  it('from level 2 of O7 into O8 the hedge is ignored: height 2 exceeds the range of 1', () => {
    const { engine, state } = game(2);
    expect(wallTem(engine, state, 'g', 'r')).toMatchObject({ drm: 0 });
  });
  it('from level 2 at P8 the +1 stands: height 2 does not exceed the range of 2', () => {
    const { engine, state } = game(2);
    expect(wallTem(engine, state, 'g', 'r2')).toMatchObject({ drm: 1 });
  });
  it('from level 1 into O8 the +1 stands: an advantage of 1 does not exceed the range of 1', () => {
    const { engine, state } = game(1);
    expect(wallTem(engine, state, 'g', 'r')).toMatchObject({ drm: 1 });
  });
  it('a unit beneath a foxhole in P7 has its TEM reduced to +1 against the 4-6-7 on level 2', () => {
    let { engine, state } = game(2, [{ id: 'r3', def: 'ru.447', side: 'ru', hex: 'yP7' }]);
    state = act(engine, state, { type: 'test.fortPlace', fortSide: 'ru', counters: [{ kind: 'foxhole', hex: 'yP7', hidden: false }] }).state;
    state = act(engine, state, { type: 'test.beneath', id: 'r3', hex: 'yP7' }).state;
    expect(drmAt(engine, state, ['g'], 'r3').total).toBe(1);
  });
});

describe('B9.4 EX: the hexside\'s one MF is added to the cost of the hex, never doubled', () => {
  it('up across a Crest Line and a hedge into Open Ground costs three MF: 1 + (2 x 1)', () => {
    // Board 55's H7 and I8 as read from the example: I8 Open Ground one level above H7, a hedge between them.
    const { engine, state } = makeEngine({ board: 'y', terrain: { yI8: { terrain: 'open', elevation: 1 } } as never, hexsides: [['yH7', 'yI8', 'hedge']], scenario: GE_RU, modules: ASL, startPhase: 'MPh', pieces: [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yH7' }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yA1' }] });
    const env = engine.env(state);
    expect(env.query('move.cost', { unit: 'g', from: 'yH7', to: 'yI8', viaRoad: false }, 1)).toBe(3);
    // Without the hedge it is the doubled cost of the hex alone.
    const bare = makeEngine({ board: 'y', terrain: { yI8: { terrain: 'open', elevation: 1 } } as never, scenario: GE_RU, modules: ASL, startPhase: 'MPh', pieces: [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yH7' }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yA1' }] });
    expect(bare.engine.env(bare.state).query('move.cost', { unit: 'g', from: 'yH7', to: 'yI8', viaRoad: false }, 1)).toBe(2);
    // The step itself: three of the squad's four MF.
    const s = act(engine, act(engine, state, { type: 'move.start', units: ['g'] }).state, { type: 'move.step', to: 'yI8' }).state;
    expect(s.pieces['g']!.loc).toMatchObject({ hex: 'yI8' });
  });
});

describe('B9.34: a hedge against Indirect Fire', () => {
  it('its TEM is 0, yet it denies FFMO to a mortar whose fire enters the hex across it; fire from a side without a hedge keeps the FFMO', () => {
    // A Russian squad moving in the Open Ground of O8, a hedge on O7-O8. One German fires from O6, across the hedge; the
    // other from O10, where there is none. Each is taken as a mortar's Area Target Type hit, resolved on the IFT.
    const { engine, state } = makeEngine({
      board: 'y',
      hexsides: [['yO7', 'yO8', 'hedge']],
      scenario: { ...GE_RU, firstSide: 'ru' },
      modules: ASL,
      startPhase: 'MPh',
      pieces: [{ id: 'r', def: 'ru.447', side: 'ru', hex: 'yO8' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yO6' }, { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yO10' }],
    });
    const env = engine.env(state);
    const moving = { assault: false, viaRoadIntoWoodsRoad: false, from: 'yO9' };
    const asMortar = (firer: string) => ({ ...buildAttack(env, { units: [firer], sw: [], target: 'yO8' }, 'first', 'ge', ['r'], moving), ordnance: { indirect: true, targetType: 'ATT' } }) as never;
    const ids = (firer: string) => env.explain('fire.unitDrm', { attack: asMortar(firer), unit: 'r' }, 0).trace.filter((t) => !t.suppressedBy).map((t) => t.id);
    expect(ids('g')).toContain('asl.walls.hedge-no-ffmo');
    expect(ids('g')).not.toContain('asl.roadblock.indirect');
    expect(ids('g2')).not.toContain('asl.walls.hedge-no-ffmo');
  });
});

describe('B9.3 EXC, A23.6: a DC Thrown across a wall or hedge hexside has its TEM in both Locations', () => {
  // Board 3's wall of M4-N3 and hedge of L5-M6, on a bare board: every hex Open Ground.
  const SIDES: Side[] = [['3M3', '3M4', 'wall'], ['3M4', '3N3', 'wall'], ['3L5', '3M6', 'hedge']];
  const thrown = (from: string, to: string, dice: number[], tags: PieceSpec['tags'] = {}) => {
    const { engine, state } = makeEngine({
      board: '3',
      terrain: {},
      hexsides: SIDES,
      scenario: GE_RU,
      modules: ASL,
      startPhase: 'PFPh',
      dice: [...dice, ...Array(60).fill(3)],
      pieces: [{ id: 'g', def: 'ge.467', side: 'ge', hex: from, tags }, { id: 'dc', def: 'ge.DC', side: 'ge', heldBy: 'g' }, { id: 'g2', def: 'ge.467', side: 'ge', hex: from }, { id: 'r', def: 'ru.447', side: 'ru', hex: to }],
    });
    const t = act(engine, state, { type: 'fire', decl: { units: [], sw: ['dc'], target: to, dcThrow: 'g' } });
    const results = t.events.filter((e) => e.type === 'sk1.fire.result').map((e) => e.payload as { unit: string; finalDr: number; explain?: { id: string; label?: string }[] });
    const of = (unit: string) => results.find((r) => r.unit === unit)!;
    const wall = (unit: string) => of(unit).explain?.find((n) => n.id === 'asl.roadblock.tem')?.label ?? '';
    return { engine, state: t.state, of, wall };
  };

  it('across the wall of M4-N3: the target\'s DR takes +2 Thrown and +2 wall, the Thrower\'s Location +3 and +2 wall', () => {
    // The target's DR 2+2 = 4, the Thrower's Location's 3+3 = 6.
    const t = thrown('3M4', '3N3', [2, 2, 3, 3]);
    expect(t.of('r').finalDr).toBe(4 + 2 + 2);
    expect(t.wall('r')).toMatch(/\+2 wall TEM.*\(wall M4–N3/);
    expect(t.of('g').finalDr).toBe(6 + 3 + 2);
    expect(t.of('g2').finalDr).toBe(6 + 3 + 2);
    expect(t.wall('g2')).toMatch(/\+2 wall TEM.*\(wall M4–N3/);
    // The DC is spent, and the phase plays on: the other squad still has its Prep Fire.
    expect(t.state.pieces['dc']!.loc.kind).toBe('eliminated');
    const d = t.engine.currentDecision(t.state)!;
    expect(t.engine.legalActions(t.state, d.owner).some((a) => a.type === 'endPhase')).toBe(true);
    expect(act(t.engine, t.state, { type: 'endPhase' }).state.phase).not.toBe('PFPh');
  });

  it('across the hedge of L5-M6: +1 in both Locations', () => {
    const t = thrown('3L5', '3M6', [2, 2, 3, 3]);
    expect(t.of('r').finalDr).toBe(4 + 2 + 1);
    expect(t.wall('r')).toMatch(/\+1 hedge TEM.*\(hedge L5–M6/);
    expect(t.of('g').finalDr).toBe(6 + 3 + 1);
  });

  it('from M4 into M5, across no wall: neither Location has one, though M4 has walls on two other hexsides', () => {
    const t = thrown('3M4', '3M5', [2, 2, 3, 3]);
    expect(t.of('r').finalDr).toBe(4 + 2);
    expect(t.of('g').finalDr).toBe(6 + 3);
    expect(t.wall('r')).toBe('');
    expect(t.wall('g')).toBe('');
  });

  it('the Thrower holding Wall Advantage over the hexside: the target has the wall TEM all the same', () => {
    const t = thrown('3M4', '3N3', [2, 2, 3, 3], { wa: '3M4' });
    expect(t.of('r').finalDr).toBe(4 + 2 + 2);
    expect(t.of('g').finalDr).toBe(6 + 3 + 2);
  });
});

describe('B9.4 and the Terrain Chart: a vehicle crossing a wall or hedge', () => {
  // Open Ground all round: a wall on N5-N6 and a hedge on N5-O6, nothing on N5-M5... the Russians far away.
  const SIDES: Side[] = [['yN5', 'yN6', 'wall'], ['yN5', 'yO6', 'hedge']];
  const bed = (def: string, vca = 0) => makeEngine({ board: 'y', hexsides: SIDES, scenario: GE_RU, modules: ASL, startPhase: 'MPh', pieces: [{ id: 'v', def, side: 'ge', hex: 'yN5', tags: { vca, ca: vca } }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yGG10' }] });
  const cost = (def: string, to: string) => {
    const { engine, state } = bed(def);
    return vehicleEntryCost(engine.env(state), state.pieces['v']!, 'yN5', to, { viaRoad: false });
  };
  /** The step into `to`, with the vehicle facing it: null when legal, else the engine's reason. */
  const step = (def: string, to: string) => {
    const reasons = [0, 1, 2, 3, 4, 5].map((vca) => {
      const { engine, state } = bed(def, vca);
      const s = act(engine, state, { type: 'vmove.start', vehicle: 'v' }).state;
      return { engine, s, why: check(engine, s, { type: 'move.step', to }) };
    });
    return reasons.find((x) => x.why === null) ?? reasons.find((x) => /cross a (wall|hedge)/.test(x.why ?? ''))!;
  };

  it('fully tracked: one MP more than the hex entered, across either; and it moves on', () => {
    expect(cost('ge.pzivf2', 'yN4')).toBe(1);
    expect(cost('ge.pzivf2', 'yN6')).toBe(2);
    expect(cost('ge.pzivf2', 'yO6')).toBe(2);
    const { engine, s, why } = step('ge.pzivf2', 'yN6');
    expect(why).toBeNull();
    const before = moveState(engine.env(s))!.spent['v'] ?? 0;
    const t = act(engine, s, { type: 'move.step', to: 'yN6' }).state;
    expect(t.pieces['v']!.loc).toMatchObject({ kind: 'hex', hex: 'yN6' });
    expect((moveState(engine.env(t))!.spent['v'] ?? 0) - before).toBe(2);
    // No Bog Check for the crossing: the vehicle is not bogged and may go on or stop.
    expect(t.pieces['v']!.tags['bogged']).toBeUndefined();
    const d = engine.currentDecision(t)!;
    expect(engine.legalActions(t, d.owner).length).toBeGreaterThan(0);
  });

  it('an Armored Car: three MP more across a hedge, and never across a wall', () => {
    expect(cost('ge.psw2341', 'yN4')).toBe(3);
    expect(cost('ge.psw2341', 'yO6')).toBe(6);
    expect(step('ge.psw2341', 'yO6').why).toBeNull();
    expect(step('ge.psw2341', 'yN6').why).toMatch(/An Armored Car may not cross a wall \(yN5–yN6; ASLRB B9\.4\)/);
  });

  it('an unarmored vehicle crosses neither', () => {
    expect(step('ge.truck', 'yN6').why).toMatch(/An unarmored vehicle may not cross a wall/);
    expect(step('ge.truck', 'yO6').why).toMatch(/An unarmored vehicle may not cross a hedge/);
  });
});

describe('B9.42 EX (41Q4): a LOS to a vertex, at a unit in Bypass and by a Snap Shot', () => {
  // Board 41 is not in the repository: the example on a bare board with the same hex names, as read from the illustration.
  // Q4 woods, Q5 a building; hedges on Q4-Q5 and O4-P4. The 4-6-7 makes the example's moves; each row then asks whether
  // Defensive First Fire from a hex takes the hedge TEM against it, by the attack as it would be declared (the corner
  // chosen, or the hexside of the Snap Shot).
  const TERRAIN41 = { yQ4: { terrain: 'woods' }, yQ5: { terrain: 'building-wood', buildingId: 'Q5' } };
  const HEDGES41: Side[] = [['yQ4', 'yQ5', 'hedge'], ['yO4', 'yP4', 'hedge']];
  type Step = { to: string; bypass?: string[] };
  const hedgeFrom = (firer: string, start: string, steps: Step[], how: { corner?: [string, string]; snap?: [string, string] }) => {
    const { engine, state } = makeEngine({ board: 'y', terrain: TERRAIN41 as never, hexsides: HEDGES41, scenario: { ...GE_RU, firstSide: 'ge' }, modules: ASL, startPhase: 'MPh', pieces: [{ id: 'g', def: 'ge.467', side: 'ge', hex: start }, { id: 'r', def: 'ru.447', side: 'ru', hex: firer }] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    for (const step of steps) {
      for (let i = 0; i < 6 && engine.currentDecision(s)!.owner !== 'ge'; i++) s = act(engine, s, { type: 'defPass' }).state;
      s = act(engine, s, { type: 'move.step', ...step }).state;
    }
    const env = engine.env(s);
    const ms = moveState(env)!;
    const target = ms.hex!;
    const decl = { units: ['r'], sw: [], target, ...(how.corner ? { at: { [firer]: how.corner } } : {}), ...(how.snap ? { snap: how.snap } : {}) };
    const attack = buildAttack(env, decl as never, 'first', 'ru', ['g'], movingInfo(env, ms));
    const t = env.explain('fire.unitDrm', { attack, unit: 'g' }, 0).trace.find((x) => x.id === 'asl.roadblock.tem' && !x.suppressedBy);
    return { hedge: !!t && /hedge TEM/.test(t.label ?? ''), spent: ms.spent['g'] ?? 0 };
  };
  const rows = (start: string, steps: Step[], how: { corner?: [string, string]; snap?: [string, string] }, yes: string[], no: string[]) => {
    expect(yes.filter((h) => !hedgeFrom(h, start, steps, how).hedge)).toEqual([]);
    expect(no.filter((h) => hedgeFrom(h, start, steps, how).hedge)).toEqual([]);
  };
  const ROUND_Q4: Step[] = [{ to: 'yQ4', bypass: ['yR4'] }];
  const ROUND_Q5: Step[] = [...ROUND_Q4, { to: 'yQ5', bypass: ['yQ4'] }];

  it('bypassing Q4 along Q4-R4, at the Q4-Q5-R4 corner: the hedge counts along it (P4) and from beyond it (O5, Q5), not through Q4 (O4) nor from R4', () => {
    rows('yR3', ROUND_Q4, { corner: ['yQ5', 'yR4'] }, ['yP4', 'yO5', 'yQ5'], ['yO4', 'yR4']);
  });

  it('crossing the hedge to bypass Q5 along Q5-Q4 costs two MF: one for the Bypass, one for the hedge', () => {
    expect(hedgeFrom('yO3', 'yR3', ROUND_Q4, {}).spent).toBe(1);
    expect(hedgeFrom('yO3', 'yR3', ROUND_Q5, {}).spent).toBe(3);
  });

  it('bypassing Q5: at the same corner from P4 and O4, not O5; at the Q5-P4-Q4 corner from R4 and P3, not O3, O4 or O5', () => {
    rows('yR3', ROUND_Q5, { corner: ['yQ4', 'yR4'] }, ['yP4', 'yO4'], ['yO5']);
    rows('yR3', ROUND_Q5, { corner: ['yP4', 'yQ4'] }, ['yR4', 'yP3'], ['yO3', 'yO4', 'yO5']);
  });

  it('a Snap Shot along the O4-P4 hedge at the unit now in O4: along it (O5, P3) and from P4\'s side (P5, Q3, Q4, Q5), not N3, N4, O3 or P2', () => {
    rows('yP4', [{ to: 'yO4' }], { snap: ['yP4', 'yO4'] }, ['yO5', 'yP3', 'yP5', 'yQ3', 'yQ4', 'yQ5'], ['yN3', 'yN4', 'yO3', 'yP2']);
  });

  it('had it entered P3 instead, the Snap Shot has the hedge TEM only from O5, along the hedge', () => {
    rows('yP4', [{ to: 'yP3' }], { snap: ['yP4', 'yP3'] }, ['yO5'], ['yO4', 'yN3', 'yO3', 'yP2', 'yQ3', 'yQ4', 'yP5']);
  });
});
