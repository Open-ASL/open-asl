import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, buildAttack, piecesModule, turnModule } from '../../src';
import { firerLos } from '../../src/sk1/fire';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { makeEngine, type PieceSpec } from '../fixtures';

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
    expect(wallTem(hedge.engine, hedge.state, 'g', 'r').label).toMatch(/hedge TEM.*hedge yY7–yZ7/);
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
