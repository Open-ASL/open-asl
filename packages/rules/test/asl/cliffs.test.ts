import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, iftCliffRefusal, ordnanceCliffRefusal, piecesModule, statics, turnModule, type HexTerrainSpec } from '../../src';
import { firerLos } from '../../src/sk1/fire';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Cliffs (ASLRB B11.1-B11.4). Board 3's one cliff is C4-D3: C4 woods at level 0, D3 Open Ground at level 2, C3, D2 and
 * D4 at level 1 (`content/test/board3.test.ts` checks the data). The examples of the rulebook that lie in a gully (24E8,
 * 24E7) are not reproduced: Depressions are not in the game; their point is tested on a hill cliff.
 */

const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const GE_RU = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] };
const BOARD3: Record<string, HexTerrainSpec> = { '3C4': { terrain: 'woods' }, '3D3': { terrain: 'open', elevation: 2 }, '3C3': { terrain: 'open', elevation: 1 }, '3D2': { terrain: 'open', elevation: 1 }, '3D4': { terrain: 'open', elevation: 1 }, '3E3': { terrain: 'open', elevation: 2 }, '3E4': { terrain: 'open', elevation: 1 } };
type Side = [string, string, 'wall' | 'hedge' | 'cliff'];
const CLIFF: Side[] = [['3C4', '3D3', 'cliff']];
const game = (pieces: PieceSpec[], startPhase = 'MPh', first = 'ge', hexsides: Side[] = CLIFF, terrain = BOARD3) => makeEngine({ board: '3', terrain, hexsides, scenario: { ...GE_RU, firstSide: first }, modules: ASL, startPhase, pieces });
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
const far: PieceSpec = { id: 'x', def: 'ru.447', side: 'ru', hex: '3Z9' };

describe('B11.4: a cliff hexside is crossed only by Climbing', () => {
  it('from the foot (C4) a stack may not step up into D3, nor from the top down into C4; every other neighbour is entered as usual', () => {
    const up = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: '3C4' }, far]);
    let s = act(up.engine, up.state, { type: 'move.start', units: ['g'] }).state;
    expect(check(up.engine, s, { type: 'move.step', to: '3D3' })).toMatch(/only by Good Order Infantry, Climbing \(ASLRB B11\.4\)/);
    expect(check(up.engine, s, { type: 'move.step', to: '3C5' })).toBeNull();
    const down = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: '3D3' }, far]);
    s = act(down.engine, down.state, { type: 'move.start', units: ['g'] }).state;
    expect(check(down.engine, s, { type: 'move.step', to: '3C4' })).toMatch(/B11\.4/);
    expect(check(down.engine, s, { type: 'move.step', to: '3D4' })).toBeNull();
    // The move goes on by the hill: down to D4 and into the turn.
    s = act(down.engine, s, { type: 'move.step', to: '3D4' }).state;
    expect(s.pieces['g']!.loc).toMatchObject({ hex: '3D4' });
  });
  it('nor by an advance', () => {
    const { engine, state } = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: '3D3' }, far], 'APh');
    expect(check(engine, state, { type: 'advance', units: ['g'], to: '3C4' })).toMatch(/B11\.4/);
    expect(check(engine, state, { type: 'advance', units: ['g'], to: '3D4' })).toBeNull();
  });
});

describe('B11.2, B11.21: a cliff and the LOS', () => {
  it('B11.21: the hex at the foot is a Blind Hex from beyond the hex at the top, whatever the elevation advantage, and seen from the top itself; without the cliff it is seen from both', () => {
    // A one-level cliff on a bare board: the hill of yK5 (level 1) above yK6 (level 0). The viewer is on higher ground one
    // hex behind the top, in yK4 (level 2): an ordinary Crest Line there, one level down within five hexes, hides nothing.
    const HILL: Record<string, HexTerrainSpec> = { yK5: { terrain: 'open', elevation: 1 }, yK4: { terrain: 'open', elevation: 2 } };
    const pieces: PieceSpec[] = [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yK4' }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yK6' }];
    const mk = (hexsides: Side[]) => makeEngine({ board: 'y', terrain: HILL, hexsides, scenario: GE_RU, modules: ASL, startPhase: 'PFPh', pieces });
    const cliff = mk([['yK5', 'yK6', 'cliff']]);
    const map = statics(cliff.engine.env(cliff.state)).map;
    expect(map.losAt!({ hex: 'yK4', height: 2 }, { hex: 'yK6', height: 0 })).toMatchObject({ clear: false, obstacle: { hex: 'yK5', blind: true } });
    expect(map.losAt!({ hex: 'yK4', height: 4 }, { hex: 'yK6', height: 0 })).toMatchObject({ clear: false, obstacle: { hex: 'yK5', blind: true } });
    expect(map.losAt!({ hex: 'yK5', height: 1 }, { hex: 'yK6', height: 0 }).clear).toBe(true);
    const bare = mk([]);
    const plain = statics(bare.engine.env(bare.state)).map;
    expect(plain.losAt!({ hex: 'yK4', height: 2 }, { hex: 'yK6', height: 0 }).clear).toBe(true);
    expect(plain.losAt!({ hex: 'yK5', height: 1 }, { hex: 'yK6', height: 0 }).clear).toBe(true);
    // The fire rule sees the same: no LOS for the squad behind the top, a LOS without the cliff.
    expect(firerLos(cliff.engine.env(cliff.state), 'yK4', { target: 'yK6' }).clear).toBe(false);
    expect(firerLos(bare.engine.env(bare.state), 'yK4', { target: 'yK6' }).clear).toBe(true);
  });
});

describe('B11.2 EX: the 4-4-7 in 15U6 sees the 4-6-8 in V4 along the cliff', () => {
  it('a LOS along a cliff hexside is no more obstructed than by the hill beside it: clear, with or without the cliff', () => {
    // As read from the illustration: U6 and V4 on the lower level, V5 and V6 the hill one level up, cliffs on U5-V5,
    // U6-V5 and U6-V6. The LOS from U6 to V4 runs exactly along the U5-V5 hexside.
    const HILL: Record<string, HexTerrainSpec> = { yV5: { terrain: 'open', elevation: 1 }, yV6: { terrain: 'open', elevation: 1 } };
    const pieces: PieceSpec[] = [{ id: 'r', def: 'ru.447', side: 'ru', hex: 'yU6' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yV4' }];
    const mk = (hexsides: Side[]) => makeEngine({ board: 'y', terrain: HILL, hexsides, scenario: GE_RU, modules: ASL, startPhase: 'PFPh', pieces });
    const cliff = mk([['yU5', 'yV5', 'cliff'], ['yU6', 'yV5', 'cliff'], ['yU6', 'yV6', 'cliff']]);
    expect(firerLos(cliff.engine.env(cliff.state), 'yU6', { target: 'yV4' }).clear).toBe(true);
    const bare = mk([]);
    expect(firerLos(bare.engine.env(bare.state), 'yU6', { target: 'yV4' }).clear).toBe(true);
  });
});

describe('B11.31, B11.32: fire through the cliff hexside at the adjacent Location', () => {
  const fire = (engine: Engine, s: GameState, units: string[], sw: string[], target: string) => check(engine, s, { type: 'fire', decl: { units, sw, target } });
  const german = (hex: string): PieceSpec[] => [
    { id: 'g', def: 'ge.467', side: 'ge', hex },
    { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g' },
    { id: 'g2', def: 'ge.467', side: 'ge', hex },
    { id: 'ft', def: 'ge.FT', side: 'ge', heldBy: 'g2' },
    { id: 'baz', def: 'ge.BAZ43', side: 'ge', heldBy: 'g2' },
    { id: 'c', def: 'ge.228c', side: 'ge', hex },
    { id: 'at', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
    { id: 'c2', def: 'ge.228c', side: 'ge', hex },
    { id: 'aa', def: 'ge.AA88L', side: 'ge', heldBy: 'c2', tags: { ca: 0 } },
    { id: 'c3', def: 'ge.228c', side: 'ge', hex },
    { id: 'mtr', def: 'ge.MTR', side: 'ge', heldBy: 'c3' },
    { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex, tags: { vca: 0, ca: 0 } },
  ];
  // The cliff's own refusal for each weapon, apart from every other fire rule (Covered Arc, a Gun's elevation limits).
  const onIft = (engine: Engine, s: GameState, weapon: string, target: string) => iftCliffRefusal(engine.env(s), weapon, target);
  const asOrdnance = (engine: Engine, s: GameState, weapon: string, target: string) => ordnanceCliffRefusal(engine.env(s), weapon, target);

  it('downward from D3 into C4: Small Arms, a MG, a flamethrower and a LATW other than the PIAT fire; a Gun, a mortar with a longer minimum range and a vehicle do not (B11.31)', () => {
    const { engine, state } = game([...german('3D3'), { id: 'r', def: 'ru.447', side: 'ru', hex: '3C4' }], 'PFPh');
    expect(fire(engine, state, ['g'], [], '3C4')).toBeNull();
    expect(fire(engine, state, ['g'], ['mmg'], '3C4')).toBeNull();
    expect(onIft(engine, state, 'ft', '3C4')).toBeNull();
    expect(asOrdnance(engine, state, 'baz', '3C4')).toBeNull();
    expect(asOrdnance(engine, state, 'at', '3C4')).toMatch(/No ordnance but a LATW.*ASLRB B11\.31/);
    expect(asOrdnance(engine, state, 'aa', '3C4')).toMatch(/ASLRB B11\.31/);
    expect(asOrdnance(engine, state, 'mtr', '3C4')).toMatch(/ASLRB B11\.31/);
    expect(onIft(engine, state, 'pz', '3C4')).toMatch(/No vehicle armament may fire down.*ASLRB B11\.31/);
    expect(asOrdnance(engine, state, 'pz', '3C4')).toMatch(/ASLRB B11\.31/);
    // The tank's bow MG is vehicle armament too.
    expect(onIft(engine, state, 'pz.bmg', '3C4')).toMatch(/No vehicle armament may fire down.*ASLRB B11\.31/);
    // Not across the cliff, nothing of the rule applies.
    expect(asOrdnance(engine, state, 'at', '3C3')).toBeNull();
    expect(onIft(engine, state, 'pz', '3D4')).toBeNull();
    // The squad's fire with its MMG is resolved and the phase goes on.
    const s = act(engine, state, { type: 'fire', decl: { units: ['g'], sw: ['mmg'], target: '3C4' } }).state;
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'phase', owner: 'ge' });
  });
  it('upward from C4 at D3: Small Arms, a MG and an AA Gun fire; a flamethrower, a Bazooka, another Gun and a vehicle do not (B11.32)', () => {
    const { engine, state } = game([...german('3C4'), { id: 'r', def: 'ru.447', side: 'ru', hex: '3D3' }], 'PFPh');
    expect(fire(engine, state, ['g'], [], '3D3')).toBeNull();
    expect(fire(engine, state, ['g'], ['mmg'], '3D3')).toBeNull();
    expect(onIft(engine, state, 'ft', '3D3')).toMatch(/A FT may not fire up.*ASLRB B11\.32/);
    expect(fire(engine, state, [], ['ft'], '3D3')).toMatch(/ASLRB B11\.32/);
    expect(asOrdnance(engine, state, 'baz', '3D3')).toMatch(/ASLRB B11\.32/);
    expect(asOrdnance(engine, state, 'at', '3D3')).toMatch(/ASLRB B11\.32/);
    expect(asOrdnance(engine, state, 'aa', '3D3')).toBeNull();
    expect(asOrdnance(engine, state, 'mtr', '3D3')).toMatch(/ASLRB B11\.32/);
    expect(onIft(engine, state, 'pz', '3D3')).toMatch(/ASLRB B11\.32/);
    expect(onIft(engine, state, 'pz.bmg', '3D3')).toMatch(/No vehicle armament but an AA weapon.*ASLRB B11\.32/);
    expect(asOrdnance(engine, state, 'pz', '3D3')).toMatch(/ASLRB B11\.32/);
  });
});
