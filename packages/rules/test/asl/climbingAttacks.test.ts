import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { CLIMB, aslCoreModules, climbCorners, fireLanes, piecesModule, statics, turnModule, type HexTerrainSpec } from '../../src';
import { acrossSide, mod6, sideToward } from '../../src/common/hexCorners';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * The other attacks on units on a cliff face (ASLRB B11.42, with A9.5, A23.6, A9.22, A9.222 and the To Hit process):
 * ordnance, Spraying Fire, a Thrown DC (with A23.6's own throw across the cliff hexside) and a Fire Lane. The cliff of the B11.434 example, 15S5-T5, laid out on a bare board
 * with the same hex names: T5 at level 0 (Woods where a test says so), S5 at level 3. The Russian 4-4-7 `r` is on the face
 * at the first corner of the hexside, the one T5 shares with S6; `r2` stands in T5. The Germans fire from S6 (the third
 * hex at that corner), from R6 beyond it, or from S5 at the top.
 */

const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const SIDES = [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }];
const OPEN = { terrain: 'open' } as const;
const WOODS_T5: Record<string, HexTerrainSpec> = { yS5: { terrain: 'open', elevation: 3 }, yT5: { terrain: 'woods' } };
const BARE: Record<string, HexTerrainSpec> = { yS5: { terrain: 'open', elevation: 3 }, yT4: OPEN, yT5: OPEN, yT6: OPEN, yT7: OPEN, yT8: OPEN, yT9: OPEN, yU7: OPEN };
const game = (pieces: PieceSpec[], o: { phase?: string; first?: string; dice?: number[]; terrain?: Record<string, HexTerrainSpec> } = {}) =>
  makeEngine({ board: 'y', terrain: o.terrain ?? WOODS_T5, hexsides: [['yS5', 'yT5', 'cliff']], scenario: { firstSide: o.first ?? 'ge', sides: SIDES } as never, modules: ASL, startPhase: o.phase ?? 'PFPh', dice: o.dice ?? Array<number>(40).fill(3), pieces });
const where = (() => {
  const probe = game([{ id: 'x', def: 'ge.467', side: 'ge', hex: 'yA1' }, { id: 'y', def: 'ru.447', side: 'ru', hex: 'yGG10' }]);
  const env = probe.engine.env(probe.state);
  const map = statics(env).map;
  const k = sideToward(map, 'yT5', 'yS5')!;
  const [corner, other] = climbCorners(env, 'yT5', 'yS5')!;
  const third = acrossSide(map, 'yT5', mod6(k - 1))!;
  const opposite = acrossSide(map, 'yT5', mod6(k + 3))!;
  return { corner, other, third, out: acrossSide(map, third, mod6(k - 1))!, blind: acrossSide(map, opposite, mod6(k + 3))! };
})();
const { corner, other, third, out, blind } = where;
const onFace = (id: string, level = 1): PieceSpec => ({ id, def: 'ru.447', side: 'ru', hex: 'yT5', tags: { [CLIMB]: level, climbAt: `yS5|${corner}`, cx: true } });
const russians = (level = 1): PieceSpec[] => [onFace('r', level), { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yT5' }, { id: 'far', def: 'ru.447', side: 'ru', hex: 'yGG10' }];
const pak = (hex: string, ca = 0): PieceSpec[] => [{ id: 'c', def: 'ge.228c', side: 'ge', hex }, { id: 'pak', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca } }];
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
type Ev = { events: { type: string; payload: unknown }[] };
const ev = (r: Ev, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const ids = (x: Record<string, unknown> | undefined) => ((x?.['explain'] as { id: string }[] | undefined) ?? []).map((e) => e.id);
/** Plays on, passing and ending phases, until `until` holds. */
const playTo = (engine: Engine, s0: GameState, until: (s: GameState) => boolean) => {
  let s = s0;
  for (let i = 0; i < 400 && !until(s); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const a = legal.find((x) => x.type === 'defPass') ?? legal.find((x) => x.type === 'move.end') ?? legal.find((x) => x.type === 'endPhase') ?? legal[0]!;
    s = act(engine, s, a).state;
  }
  return s;
};
const shotsAt = (engine: Engine, s: GameState, type = 'fire.ordnance') =>
  engine.legalActions(s, 'ge').filter((a) => a.type === type).map((a) => (a as unknown as { shot: { target: string; targetType: string; face?: number; ammo?: string; intensive?: boolean } }).shot).filter((x) => x.target === 'yT5');

describe('B11.42: ordnance at units on the cliff face', () => {
  it('a shot is aimed at the hex or at the corner: the Infantry and the Area Target Type, never where no enemy Climbs', () => {
    const { engine, state } = game([...russians(), ...pak(out)]);
    const offered = shotsAt(engine, state).filter((x) => !x.ammo && !x.intensive).map((x) => `${x.targetType}${x.face === undefined ? '' : `@${x.face}`}`);
    expect(offered).toEqual(['ITT', `ITT@${corner}`, 'ATT', `ATT@${corner}`]);
    expect(check(engine, state, { type: 'fire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'ITT', face: other } })).toMatch(/No enemy unit is Climbing at that corner of yT5 \(ASLRB B11\.42\)/);
    expect(check(engine, state, { type: 'fire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'VTT', face: corner } })).toBeTruthy();
  });

  it('at the corner: no Woods TEM on the To Hit DR, the -2 of Hazardous Movement there and not again on the IFT DR, the unit on the face alone hit', () => {
    // To Hit DR 6 and the IFT DR 6; at two hexes Case L adds −1 to the ITT roll (C6.3).
    const { engine, state } = game([...russians(), ...pak(out)]);
    const r = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'ITT', face: corner } });
    const shot = ev(r, 'sk2.ordnance.shot')[0]!;
    expect(shot).toMatchObject({ target: 'yT5', face: corner, drm: -3, targets: ['r'] });
    expect(ids(shot).sort()).toEqual(['asl.climb.th.hazardous', 'asl.th.caseL.itt']);
    const results = ev(r, 'sk1.fire.result');
    expect(results.map((x) => x['unit'])).toEqual(['r']);
    expect(ids(results[0])).not.toContain('asl.climb.hazardous');
    expect(r.state.pieces['r2']!.tags).toEqual(state.pieces['r2']!.tags);
    // The German turn plays on.
    expect(playTo(engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('at the hex: the Woods TEM on the To Hit DR, the unit standing in the hex alone hit', () => {
    const { engine, state } = game([...russians(), ...pak(out)]);
    const r = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'ITT' } });
    const shot = ev(r, 'sk2.ordnance.shot')[0]!;
    expect(shot).toMatchObject({ drm: 0, targets: ['r2'] });
    expect(ids(shot).sort()).toEqual(['asl.th.caseL.itt', 'sk2.th.tem']);
    expect(ev(r, 'sk1.fire.result').map((x) => x['unit'])).toEqual(['r2']);
    expect(r.state.pieces['r']!.tags).toEqual(state.pieces['r']!.tags);
    expect(playTo(engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('the Area Target Type at the corner: its hit takes no Woods TEM on the IFT DR either', () => {
    const { engine, state } = game([...russians(), ...pak(out)]);
    const atCorner = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'ATT', face: corner } });
    expect(ev(atCorner, 'sk2.ordnance.shot')[0]).toMatchObject({ drm: -2, targets: ['r'] });
    expect(ev(atCorner, 'sk2.ordnance.hit')[0]).toMatchObject({ drm: 0, units: ['r'] });
    const atHex = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'ATT' } });
    expect(ev(atHex, 'sk2.ordnance.shot')[0]).toMatchObject({ drm: 0, targets: ['r2'] });
    expect(ev(atHex, 'sk2.ordnance.hit')[0]).toMatchObject({ drm: 1, units: ['r2'] });
    expect(playTo(engine, atCorner.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('the shot is traced to the corner: from beyond the Woods of T5 it is made and has no LOS (A6.11)', () => {
    // V6, two hexes out on the far side of T5 from the corner.
    const { engine, state } = game([...russians(), ...pak('yV6')]);
    const r = act(engine, state, { type: 'fire.ordnance', shot: engineShot(engine, state, 'ITT') });
    expect(ev(r, 'sk2.ordnance.noLos')[0]).toMatchObject({ target: 'yT5', face: corner });
    expect(ev(r, 'sk1.fire.result')).toEqual([]);
    expect(playTo(engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it("a mortar's fire is placed in the hex, never at a corner", () => {
    const { engine, state } = game([...russians(), { id: 'g', def: 'ge.467', side: 'ge', hex: 'yR7' }, { id: 'mtr', def: 'ge.MTR', side: 'ge', heldBy: 'g' }]);
    expect(check(engine, state, { type: 'fire.ordnance', shot: { weapon: 'mtr', target: 'yT5', targetType: 'ATT', face: corner } })).toMatch(/A mortar's Indirect Fire is placed in the hex.*ASLRB B11\.42/);
  });

  it('Defensive First Fire at a stack Climbing in Woods: no TEM on the To Hit DR, the -2 of Hazardous Movement once, at the hex or at its corner', () => {
    // The Falling DR 6 takes the squad to level 1; then the To Hit DR.
    const { engine, state } = game([{ id: 'r', def: 'ru.447', side: 'ru', hex: 'yT5' }, ...pak(out)], { phase: 'MPh', first: 'ru' });
    let s = act(engine, state, { type: 'move.start', units: ['r'] }).state;
    s = act(engine, s, { type: 'move.climb', across: 'yS5', corner }).state;
    expect(s.pieces['r']!.tags).toMatchObject({ [CLIMB]: 1 });
    expect(shotsAt(engine, s, 'defFire.ordnance').every((x) => x.face === undefined)).toBe(true);
    // The corner may be named, the moving stack's own and no other; the shot is the same.
    expect(check(engine, s, { type: 'defFire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'ITT', face: other } })).toMatch(/Defensive First Fire is at the moving stack/);
    for (const face of [undefined, corner]) {
      const r = act(engine, s, { type: 'defFire.ordnance', shot: { weapon: 'pak', target: 'yT5', targetType: 'ITT', ...(face !== undefined ? { face } : {}) } });
      const shot = ev(r, 'sk2.ordnance.shot')[0]!;
      expect(shot).toMatchObject({ drm: -3, targets: ['r'] });
      expect(ids(shot).sort()).toEqual(['asl.th.caseL.itt', 'sk2.th.hazardous']);
      expect(ids(ev(r, 'sk1.fire.attack')[0])).not.toContain('sk2.drm.ch-reversed-tem');
      expect(ids(ev(r, 'sk1.fire.result')[0])).not.toContain('asl.climb.hazardous');
    }
  });

  it('A6.11: Defensive First Fire by a Gun that sees the Woods hex but not the corner the stack Climbs at is a shot with no LOS', () => {
    // The Gun two hexes straight out from the foot of the cliff, T5 in its Covered Arc: the corner is behind the Woods of T5.
    const { engine, state } = game([{ id: 'r', def: 'ru.447', side: 'ru', hex: 'yT5' }, ...pak(blind, 4)], { phase: 'MPh', first: 'ru' });
    let s = act(engine, state, { type: 'move.start', units: ['r'] }).state;
    s = act(engine, s, { type: 'move.climb', across: 'yS5', corner }).state;
    expect(s.pieces['r']!.tags).toMatchObject({ [CLIMB]: 1 });
    for (const face of [undefined, corner]) {
      const shot = { weapon: 'pak', target: 'yT5', targetType: 'ITT', ...(face !== undefined ? { face } : {}) };
      expect(check(engine, s, { type: 'defFire.ordnance', shot })).toBeNull();
      const r = act(engine, s, { type: 'defFire.ordnance', shot });
      expect(ev(r, 'sk2.ordnance.noLos')[0]).toMatchObject({ weapon: 'pak', target: 'yT5', blockedBy: 'Woods in T5' });
      expect(ev(r, 'sk2.ordnance.shot')).toEqual([]);
      expect(ev(r, 'sk1.fire.result')).toEqual([]);
      expect(r.state.hexMarkers['yT5']?.['residualFp']).toBeUndefined();
      expect(playTo(engine, r.state, (x) => x.phase === 'APh').phase).toBe('APh');
    }
  });
});

/** The offered Infantry or Area Target Type shot of the Gun at the corner (with the turn it needs). */
function engineShot(engine: Engine, s: GameState, targetType: string) {
  return shotsAt(engine, s).find((x) => x.face === corner && x.targetType === targetType && !x.ammo && !x.intensive)!;
}

describe('B11.42, A9.5: Spraying Fire with a corner of the cliff face as a target point', () => {
  const mg = (): PieceSpec[] => [...russians(), { id: 'r3', def: 'ru.447', side: 'ru', hex: 'yT6' }, { id: 'g', def: 'ge.467', side: 'ge', hex: out }, { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g' }];
  const attacks = (r: Ev) => ev(r, 'sk1.fire.attack').map((x) => x['attack'] as { target: string; face?: number; spray?: string[] });

  it('the corner and the hex beside it, in either order: one DR, the unit on the face and the units of the other hex attacked', () => {
    const { engine, state } = game(mg());
    const sprays = engine.legalActions(state, 'ge').filter((a) => a.type === 'fire').map((a) => (a as unknown as { decl: { target: string; face?: number; spray?: string; sprayFace?: number } }).decl).filter((d) => d.spray !== undefined);
    expect(sprays.map((d) => `${d.target}${d.face === undefined ? '' : `@${d.face}`}+${d.spray}${d.sprayFace === undefined ? '' : `@${d.sprayFace}`}`).sort()).toEqual([`yT5+yT6`, `yT5@${corner}+yT6`, `yT6+yT5`, `yT6+yT5@${corner}`].sort());
    const first = act(engine, state, { type: 'fire', decl: { units: [], sw: ['mmg'], target: 'yT5', face: corner, spray: 'yT6' } });
    expect(attacks(first)).toEqual([expect.objectContaining({ target: 'yT5', face: corner, spray: ['yT5', 'yT6'] }), expect.objectContaining({ target: 'yT6', spray: ['yT5', 'yT6'] })]);
    expect(attacks(first)[1]!.face).toBeUndefined();
    expect(ev(first, 'sk1.fire.result').map((x) => x['unit'])).toEqual(['r', 'r3']);
    expect(ev(first, 'sk1.fire.attack').map((x) => x['dr'])).toEqual([[3, 3], [3, 3]]);
    const second = act(engine, state, { type: 'fire', decl: { units: [], sw: ['mmg'], target: 'yT6', spray: 'yT5', sprayFace: corner } });
    expect(attacks(second)).toEqual([expect.objectContaining({ target: 'yT6' }), expect.objectContaining({ target: 'yT5', face: corner })]);
    expect(ev(second, 'sk1.fire.result').map((x) => x['unit'])).toEqual(['r3', 'r']);
    // The unit standing in T5 is in neither attack; the German turn plays on.
    expect(first.state.pieces['r2']!.tags).toEqual(state.pieces['r2']!.tags);
    expect(playTo(engine, first.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('never a hex and its own corner, a corner where no enemy Climbs, nor a second corner without a spray', () => {
    const { engine, state } = game(mg());
    expect(check(engine, state, { type: 'fire', decl: { units: [], sw: ['mmg'], target: 'yT5', spray: 'yT5', sprayFace: corner } })).toMatch(/two different Locations \(ASLRB A9\.5\)/);
    expect(check(engine, state, { type: 'fire', decl: { units: [], sw: ['mmg'], target: 'yT6', spray: 'yT5', sprayFace: other } })).toMatch(/No enemy unit is Climbing at that corner of yT5 \(ASLRB B11\.42\)/);
    expect(check(engine, state, { type: 'fire', decl: { units: [], sw: ['mmg'], target: 'yT6', sprayFace: corner } })).toMatch(/Only Spraying Fire has a second target point \(ASLRB A9\.5\)/);
  });
});

describe('B11.42, A23.6: a DC Thrown at units on the cliff face', () => {
  const thrower = (hex: string, level: number): PieceSpec[] => [...russians(level), { id: 'g', def: 'ge.467', side: 'ge', hex }, { id: 'dc', def: 'ge.DC', side: 'ge', heldBy: 'g' }];
  const thrown = (face?: number) => ({ type: 'fire', decl: { units: [], sw: ['dc'], target: 'yT5', dcThrow: 'g', ...(face === undefined ? {} : { face }) } });
  const attacked = (r: Ev) => ev(r, 'sk1.fire.result').map((x) => x['unit']);

  it('from the hex at the corner, at a unit on the face at its own level: the unit on the face alone, with no Woods TEM; then the Thrower\'s Location', () => {
    const { engine, state } = game(thrower(third, 0));
    const r = act(engine, state, thrown(corner));
    expect(ev(r, 'asl.dc.throw')[0]).toMatchObject({ target: 'yT5', face: corner, throwerAttack: true });
    const [atTarget, atThrower] = ev(r, 'sk1.fire.attack');
    expect(atTarget).toMatchObject({ drm: 2, attack: { target: 'yT5', face: corner } });
    expect(ids(atTarget)).toEqual(['asl.dcThrown.target']);
    expect(atThrower).toMatchObject({ drm: 3, attack: { target: third } });
    expect(attacked(r)).toEqual(['r', 'g']);
    expect(r.state.pieces['r2']!.tags).toEqual(state.pieces['r2']!.tags);
    expect(playTo(engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('Thrown at the hex it attacks the unit standing there, with the Woods TEM, and no unit on the face', () => {
    const { engine, state } = game(thrower(third, 0));
    const r = act(engine, state, thrown());
    expect(ids(ev(r, 'sk1.fire.attack')[0])).toEqual(['sk1.drm.tem', 'asl.dcThrown.target']);
    expect(attacked(r)).toEqual(['r2', 'g']);
    expect(r.state.pieces['r']!.tags).toEqual(state.pieces['r']!.tags);
  });

  it('never up to a unit a full level above the thrower; down from the top of the cliff it is, and the Thrower\'s Location is spared', () => {
    const low = game(thrower(third, 1));
    expect(check(low.engine, low.state, thrown(corner))).toMatch(/cannot be Thrown up to a higher elevation.*ASLRB A23\.6, B11\.43/);
    expect(low.engine.legalActions(low.state, 'ge').filter((a) => a.type === 'fire').map((a) => (a as unknown as { decl: { dcThrow?: string; face?: number } }).decl).filter((d) => d.dcThrow).map((d) => d.face)).toEqual([undefined]);
    const top = game(thrower('yS5', 1));
    const r = act(top.engine, top.state, thrown(corner));
    expect(ev(r, 'asl.dc.throw')[0]).toMatchObject({ face: corner, throwerAttack: false });
    expect(attacked(r)).toEqual(['r']);
    expect(playTo(top.engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('A23.61: not from the hex of the face itself, the thrower\'s own Location', () => {
    const { engine, state } = game(thrower('yT5', 0));
    expect(check(engine, state, thrown(corner))).toMatch(/may not be Thrown into the Location of the unit possessing it \(ASLRB A23\.61\)/);
  });

  it('A23.6 EXC: the two levels are counted to the unit on the face; one level below the top, the Thrower\'s Location is attacked too', () => {
    const { engine, state } = game(thrower('yS5', 2));
    const r = act(engine, state, thrown(corner));
    expect(ev(r, 'asl.dc.throw')[0]).toMatchObject({ face: corner, throwerAttack: true });
    expect(ev(r, 'sk1.fire.attack').map((a) => a['drm'])).toEqual([2, 3]);
    expect(attacked(r)).toEqual(['r', 'g']);
    expect(playTo(engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('Defensive First Fire at a stack Climbing: never up to it a full level above the thrower; from the top, the levels counted to the stack', () => {
    // The Russian 4-4-7, on the face at level 1, Climbs to level 2 (the Falling DR 6).
    const climbed = (hex: string) => {
      const { engine, state } = game([onFace('r'), { id: 'far', def: 'ru.447', side: 'ru', hex: 'yGG10' }, { id: 'g', def: 'ge.467', side: 'ge', hex }, { id: 'dc', def: 'ge.DC', side: 'ge', heldBy: 'g' }], { phase: 'MPh', first: 'ru' });
      let s = act(engine, state, { type: 'move.start', units: ['r'] }).state;
      s = act(engine, s, { type: 'move.climb', across: 'yS5', corner, dir: 'up' }).state;
      expect(s.pieces['r']!.tags).toMatchObject({ [CLIMB]: 2 });
      return { engine, s };
    };
    const dff = { type: 'defFire', decl: { units: [], sw: ['dc'], target: 'yT5', dcThrow: 'g' } };
    const low = climbed(third);
    expect(check(low.engine, low.s, dff)).toMatch(/the stack on the cliff face is a level or more above the thrower \(ASLRB A23\.6, B11\.43\)/);
    expect(low.engine.legalActions(low.s, 'ge').filter((a) => a.type === 'defFire' && (a as unknown as { decl: { dcThrow?: string } }).decl.dcThrow)).toEqual([]);
    const top = climbed('yS5');
    const r = act(top.engine, top.s, dff);
    expect(ev(r, 'asl.dc.throw')[0]).toMatchObject({ throwerAttack: true });
    expect(attacked(r)).toEqual(['r', 'g']);
    expect(playTo(top.engine, r.state, (x) => x.phase === 'APh').phase).toBe('APh');
  });
});

describe('A23.6: a DC Thrown across a cliff hexside', () => {
  const pieces = (from: string, to: string): PieceSpec[] => [{ id: 'g', def: 'ge.467', side: 'ge', hex: from }, { id: 'dc', def: 'ge.DC', side: 'ge', heldBy: 'g' }, { id: 'r2', def: 'ru.447', side: 'ru', hex: to }, { id: 'far', def: 'ru.447', side: 'ru', hex: 'yGG10' }];
  const thrown = (target: string) => ({ type: 'fire', decl: { units: [], sw: ['dc'], target, dcThrow: 'g' } });
  const attacked = (r: Ev) => ev(r, 'sk1.fire.result').map((x) => x['unit']);
  const ONE_LEVEL: Record<string, HexTerrainSpec> = { yS5: { terrain: 'open', elevation: 1 }, yT5: OPEN };

  it('down from the top into the ground-level Location at the foot, with its TEM; three levels above, the Thrower\'s Location is spared', () => {
    const { engine, state } = game(pieces('yS5', 'yT5'));
    const r = act(engine, state, thrown('yT5'));
    expect(ev(r, 'asl.dc.throw')[0]).toMatchObject({ target: 'yT5', from: 'yS5', throwerAttack: false });
    expect(ids(ev(r, 'sk1.fire.attack')[0])).toEqual(['sk1.drm.tem', 'asl.dcThrown.target']);
    expect(attacked(r)).toEqual(['r2']);
    expect(playTo(engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('down a cliff of one level both Locations are attacked', () => {
    const { engine, state } = game(pieces('yS5', 'yT5'), { terrain: ONE_LEVEL });
    const r = act(engine, state, thrown('yT5'));
    expect(ev(r, 'asl.dc.throw')[0]).toMatchObject({ throwerAttack: true });
    expect(ev(r, 'sk1.fire.attack').map((a) => a['drm'])).toEqual([2, 3]);
    expect(attacked(r)).toEqual(['r2', 'g']);
  });

  it('never up it, whatever its height', () => {
    for (const terrain of [WOODS_T5, ONE_LEVEL]) {
      const { engine, state } = game(pieces('yT5', 'yS5'), { terrain });
      expect(check(engine, state, thrown('yS5'))).toMatch(/cannot be Thrown up to a higher elevation \(ASLRB A23\.6\)/);
      expect(engine.legalActions(state, 'ge').filter((a) => a.type === 'fire' && (a as unknown as { decl: { dcThrow?: string } }).decl.dcThrow)).toEqual([]);
    }
  });
});

describe('B11.42, A9.22, A9.222: a Fire Lane and a unit on the cliff face', () => {
  // The German MMG in T9 looks up the Hex Grain of column T; r1 steps from U7 into T7 and draws its fire, which lays a lane
  // to T4 (2 FP in T7, T6, T5 and T4). Then r2 Climbs in T5, at the corner on the MG's side of the cliff.
  const laid = (falling: [number, number]) => {
    // The MMG's DR 11 has no effect; the Falling DR; then the lane's DR 8.
    const { engine, state } = game([{ id: 'r1', def: 'ru.447', side: 'ru', hex: 'yU7' }, { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yT5' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT9' }, { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g' }], { phase: 'MPh', first: 'ru', terrain: BARE, dice: [6, 5, ...falling, ...Array<number>(30).fill(4)] });
    let s = act(engine, state, { type: 'move.start', units: ['r1'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'yT7' }).state;
    s = act(engine, s, { type: 'defFire', decl: { units: [], sw: ['mmg'], target: 'yT7', fireLane: ['mmg'] } }).state;
    s = act(engine, s, { type: 'fireLane.place', mg: 'mmg', grain: 'hex', to: 'yT4' }).state;
    expect(fireLanes(engine.env(s))[0]!.locs.map((l) => l.loc)).toContain('yT5');
    s = playTo(engine, s, (x) => engine.currentDecision(x)?.kind === 'phase' && !engine.legalActions(x, 'ru').some((a) => a.type === 'move.end'));
    s = act(engine, s, { type: 'move.start', units: ['r2'] }).state;
    const r = act(engine, s, { type: 'move.climb', across: 'yS5', corner });
    return { engine, r };
  };
  const laneAttacks = (r: Ev) => ev(r, 'sk1.fire.attack').filter((x) => ids(x).includes('asl.fireLane'));

  it('at the level of the Location the lane lies in, its corner in the LOS of the manning Infantry, it is attacked: no TEM, the -2 of Hazardous Movement', () => {
    // A Falling DR of 10: no progress, still on level 0 of the face.
    const { engine, r } = laid([5, 5]);
    expect(r.state.pieces['r2']!.tags).toMatchObject({ [CLIMB]: 0 });
    expect(laneAttacks(r)).toHaveLength(1);
    expect(laneAttacks(r)[0]).toMatchObject({ fp: 2, attack: { target: 'yT5' } });
    const result = ev(r, 'sk1.fire.result').find((x) => x['unit'] === 'r2')!;
    expect(ids(result)).toEqual(['asl.climb.hazardous']);
    // No lane is laid again by this MG; the Russian turn plays on.
    expect(playTo(engine, r.state, (x) => x.phase === 'DFPh').phase).toBe('DFPh');
  });

  it('a level up the face it is above the lane: not attacked', () => {
    const { engine, r } = laid([3, 3]);
    expect(r.state.pieces['r2']!.tags).toMatchObject({ [CLIMB]: 1 });
    expect(laneAttacks(r)).toEqual([]);
    expect(playTo(engine, r.state, (x) => x.phase === 'DFPh').phase).toBe('DFPh');
  });

  it('no lane is declared with fire at a stack on the face above the MG\'s level; one is at a stack still on level 0', () => {
    const start = (falling: [number, number]) => {
      const { engine, state } = game([{ id: 'r2', def: 'ru.447', side: 'ru', hex: 'yT5' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT9' }, { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g' }], { phase: 'MPh', first: 'ru', terrain: BARE, dice: [...falling, ...Array<number>(30).fill(4)] });
      const s = act(engine, state, { type: 'move.start', units: ['r2'] }).state;
      return { engine, s: act(engine, s, { type: 'move.climb', across: 'yS5', corner }).state };
    };
    const lane = { type: 'defFire', decl: { units: [], sw: ['mmg'], target: 'yT5', fireLane: ['mmg'] } };
    const up = start([3, 3]);
    expect(check(up.engine, up.s, lane)).toMatch(/A Fire Lane needs a target at the MG's own level: the stack is on the cliff face at another \(ASLRB A9\.22, B11\.43\)/);
    const foot = start([5, 5]);
    expect(check(foot.engine, foot.s, lane)).toBeNull();
  });
});
