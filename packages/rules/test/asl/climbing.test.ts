import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { CLIMB, CLIMB_EVENT, CZ_DEF, CZ_DEF_ID, aslConcealmentModules, aslCoreModules, buildAttack, climbCorners, climberSeenFrom, climbersIllegal, fallingDrm, fallingResult, firerLos, moveState, piecesModule, redactState, statics, turnModule, type HexTerrainSpec } from '../../src';
import { overstackEntryMf, targetPenalty } from '../../src/asl/overstacking';
import { acrossSide, mod6, sideToward } from '../../src/common/hexCorners';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Climbing (ASLRB B11.4-B11.434). The B11.434 example: a squad at the foot of the three-level cliff 15S5-T5, laid out on a
 * bare board with the same hex names (T5 at level 0, S5 at level 3, the cliff between them), an enemy far out of sight.
 */

const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const GE_RU = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] };
const CLIFF: Record<string, HexTerrainSpec> = { yS5: { terrain: 'open', elevation: 3 } };
const game = (dice: number[], pieces: PieceSpec[] = [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5' }], startPhase = 'MPh', first = 'ge', weather?: Record<string, unknown>) =>
  makeEngine({ board: 'y', terrain: CLIFF, hexsides: [['yS5', 'yT5', 'cliff']], scenario: { ...GE_RU, firstSide: first, ...(weather ? { weather } : {}) } as never, modules: ASL, startPhase, dice, pieces: [...pieces, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yGG10' }] });
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
const ev = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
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
const germanPhase = (phase: string) => (s: GameState) => s.phase === phase && s.attacker === 'ge' && s.decisions[s.decisions.length - 1]?.kind === 'phase' && s.decisions[s.decisions.length - 1]?.owner === 'ge';

describe('B11.434 EX: the squad climbing the three-level cliff S5-T5', () => {
  it('a 10 makes no progress but it is still Climbing; then a level a turn; partway it cannot leave; at the top it advances across, CX', () => {
    // Falling DRs: 10, then 6, 6 and 6.
    const { engine, state } = game([5, 5, 3, 3, 3, 3, 3, 3]);
    const corner = climbCorners(engine.env(state), 'yT5', 'yS5')![0];
    const climb = { type: 'move.climb', across: 'yS5', corner };
    // Turn 1: the squad announces its climb with all its MF; the two corners of the hexside are offered.
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(engine.legalActions(s, 'ge').filter((a) => a.type === 'move.climb').map((a) => (a as unknown as { corner: number; dir: string }).corner)).toEqual(climbCorners(engine.env(state), 'yT5', 'yS5'));
    let r = act(engine, s, climb);
    expect(ev(r, CLIMB_EVENT)[0]).toMatchObject({ unit: 'g', from: 0, to: 0, final: 10, outcome: 'stays', dir: 'up' });
    s = r.state;
    expect(s.pieces['g']!.tags).toMatchObject({ [CLIMB]: 0, climbAt: `yS5|${corner}`, cx: true });
    expect(s.pieces['g']!.loc).toMatchObject({ hex: 'yT5' });
    // In the APh it could step off at ground level and give the climb up; it does not.
    s = playTo(engine, s, germanPhase('APh'));
    expect(check(engine, s, { type: 'climb.off', units: ['g'] })).toBeNull();
    expect(check(engine, s, { type: 'advance', units: ['g'], to: 'yT6' })).toMatch(/advances only off its Climb counter \(ASLRB B11\.432\)/);
    // Turn 2: it may not move from the hex but by Climbing; the DR is 6 and it is on level 1, still CX.
    s = playTo(engine, s, (x) => germanPhase('MPh')(x) && x.turn === 2);
    expect(s.pieces['g']!.tags).toMatchObject({ [CLIMB]: 0, cx: true });
    s = act(engine, s, { type: 'move.start', units: ['g'] }).state;
    expect(check(engine, s, { type: 'move.step', to: 'yT6' })).toMatch(/moves only by Climbing \(ASLRB B11\.4\)/);
    r = act(engine, s, { ...climb, dir: 'up' });
    expect(ev(r, CLIMB_EVENT)[0]).toMatchObject({ from: 0, to: 1, final: 6, outcome: 'climbs' });
    s = r.state;
    // Partway up it cannot leave the face.
    s = playTo(engine, s, germanPhase('APh'));
    expect(check(engine, s, { type: 'climb.off', units: ['g'] })).toMatch(/partway up the cliff.*ASLRB B11\.432/);
    // Turns 3 and 4: levels 2 and 3.
    for (const [turn, to] of [[3, 2], [4, 3]] as const) {
      s = playTo(engine, s, (x) => germanPhase('MPh')(x) && x.turn === turn);
      s = act(engine, s, { type: 'move.start', units: ['g'] }).state;
      r = act(engine, s, { ...climb, dir: 'up' });
      expect(ev(r, CLIMB_EVENT)[0]).toMatchObject({ to, outcome: 'climbs' });
      s = r.state;
    }
    expect(s.pieces['g']!.tags[CLIMB]).toBe(3);
    // At the level of S5 it may advance across the hexside in the APh: it is in S5, off the face, CX.
    s = playTo(engine, s, germanPhase('APh'));
    r = act(engine, s, { type: 'climb.off', units: ['g'] });
    expect(ev(r, 'asl.climb.off')[0]).toMatchObject({ units: ['g'], to: 'yS5' });
    s = r.state;
    expect(s.pieces['g']!.loc).toMatchObject({ hex: 'yS5' });
    expect(s.pieces['g']!.tags[CLIMB]).toBeUndefined();
    expect(s.pieces['g']!.tags['climbAt']).toBeUndefined();
    expect(s.pieces['g']!.tags['cx']).toBe(true);
    // Play goes on into the Russian turn.
    s = playTo(engine, s, (x) => x.attacker === 'ru');
    expect(s.attacker).toBe('ru');
  });
});

describe('B11.41, B11.433: the Falling DR', () => {
  it('9 or less climbs, 10 or 11 stays, 12 falls; a Commando stays on a 12 and falls only on a 13', () => {
    expect([9, 10, 11, 12].map((n) => fallingResult(n, false))).toEqual(['climbs', 'stays', 'stays', 'falls']);
    expect([11, 12, 13].map((n) => fallingResult(n, true))).toEqual(['climbs', 'stays', 'falls']);
  });
  it('a 12 eliminates the unit and the SW it possesses', () => {
    const { engine, state } = game([6, 6], [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5' }, { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'g' }]);
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    const r = act(engine, s, { type: 'move.climb', across: 'yS5', corner: climbCorners(engine.env(state), 'yT5', 'yS5')![0] });
    expect(ev(r, CLIMB_EVENT)[0]).toMatchObject({ final: 12, outcome: 'falls' });
    expect(r.state.pieces['g']!.loc.kind).toBe('eliminated');
    expect(r.state.pieces['lmg']!.loc.kind).toBe('eliminated');
    expect(moveState(engine.env(r.state))).toBeUndefined();
  });
  it('a climb takes all of a unit\'s MF, by Good Order Infantry carrying no more than its IPC less one', () => {
    const moved = game([]);
    let s = act(moved.engine, moved.state, { type: 'move.start', units: ['g'] }).state;
    s = act(moved.engine, s, { type: 'move.step', to: 'yT6' }).state;
    expect(check(moved.engine, s, { type: 'move.climb', across: 'yS5', corner: 3 })).toMatch(/nothing may be spent before it \(ASLRB B11\.43\)/);
    // A 4-6-7 (IPC 3) with a MMG (4 PP) carries too much: it may take two.
    const heavy = game([], [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5' }, { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g' }]);
    s = act(heavy.engine, heavy.state, { type: 'move.start', units: ['g'] }).state;
    expect(check(heavy.engine, s, { type: 'move.climb', across: 'yS5', corner: climbCorners(heavy.engine.env(heavy.state), 'yT5', 'yS5')![0] })).toMatch(/more than its IPC less one.*ASLRB B11\.41/);
    // The app asks the same of a stack before it starts to move (the Climb entry of its wheel).
    expect(climbersIllegal(heavy.engine.env(heavy.state), ['g'])).toMatch(/more than its IPC less one.*ASLRB B11\.41/);
    expect(climbersIllegal(moved.engine.env(moved.state), ['g'])).toBeNull();
  });
  it('B11.41: +1 to the Falling DR each for rain, snow of any kind and Heavy Winds; a 9 in Heavy Winds makes no progress', () => {
    const corner = (e: Engine, s: GameState) => climbCorners(e.env(s), 'yT5', 'yS5')![0];
    const calm = game([]);
    expect(fallingDrm(calm.engine.env(calm.state), 'yT5')).toEqual({ drm: 0, notes: [] });
    const wet = game([], undefined, 'MPh', 'ge', { sky: 'rain', ground: 'normal', wind: { from: 'W', force: 'heavy', dir: 0 } });
    expect(fallingDrm(wet.engine.env(wet.state), 'yT5')).toEqual({ drm: 2, notes: ['+1 rain', '+1 Heavy Winds'] });
    // Falling snow on snow-covered ground is snow once.
    const white = game([], undefined, 'MPh', 'ge', { sky: 'fallingSnow', ground: 'snow', wind: { from: 'W', force: 'breeze', dir: 0 } });
    expect(fallingDrm(white.engine.env(white.state), 'yT5')).toEqual({ drm: 1, notes: ['+1 snow'] });
    // Heavy Winds: a DR of 9 is a Final 10 and makes no progress; a DR of 11 is a Final 12 and the unit falls.
    const windy = { sky: 'clear', ground: 'normal', wind: { from: 'W', force: 'heavy', dir: 0 } };
    const { engine, state } = game([4, 5], undefined, 'MPh', 'ge', windy);
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    let r = act(engine, s, { type: 'move.climb', across: 'yS5', corner: corner(engine, state) });
    expect(ev(r, CLIMB_EVENT)[0]).toMatchObject({ dr: [4, 5], drm: 1, notes: ['+1 Heavy Winds'], final: 10, outcome: 'stays', from: 0, to: 0 });
    expect(r.state.pieces['g']!.tags).toMatchObject({ [CLIMB]: 0, cx: true });
    // Still Climbing, it may step off at the foot in its APh.
    s = playTo(engine, r.state, germanPhase('APh'));
    expect(check(engine, s, { type: 'climb.off', units: ['g'] })).toBeNull();
    const fall = game([5, 6], undefined, 'MPh', 'ge', windy);
    s = act(fall.engine, fall.state, { type: 'move.start', units: ['g'] }).state;
    r = act(fall.engine, s, { type: 'move.climb', across: 'yS5', corner: corner(fall.engine, fall.state) });
    expect(ev(r, CLIMB_EVENT)[0]).toMatchObject({ drm: 1, final: 12, outcome: 'falls' });
    expect(r.state.pieces['g']!.loc.kind).toBe('eliminated');
    expect(moveState(fall.engine.env(r.state))).toBeUndefined();
  });
  it('B11.41, A4.52: the CX IPC is one PP off the normal IPC, once: a CX leader carrying nothing Climbs on, a CX squad keeps its 2 PP', () => {
    const corner = (e: Engine, s: GameState) => climbCorners(e.env(s), 'yT5', 'yS5')![0];
    // A leader (IPC 1) carries nothing up a cliff; a squad (IPC 3) carries 2 PP: a LMG and a DC here.
    const pieces: PieceSpec[] = [{ id: 'l', def: 'ge.L80', side: 'ge', hex: 'yT5' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5' }, { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'g' }, { id: 'dc', def: 'ge.DC', side: 'ge', heldBy: 'g' }];
    const { engine, state } = game(Array<number>(24).fill(3), pieces);
    expect(climbersIllegal(engine.env(state), ['l', 'g'])).toBeNull();
    let s = act(engine, state, { type: 'move.start', units: ['g', 'l'] }).state;
    s = act(engine, s, { type: 'move.climb', across: 'yS5', corner: corner(engine, state) }).state;
    expect(['l', 'g'].map((u) => [s.pieces[u]!.tags[CLIMB], s.pieces[u]!.tags['cx']])).toEqual([[1, true], [1, true]]);
    // On the face both are CX: the PP is not taken off a second time, and they Climb on in their next MPh.
    expect(climbersIllegal(engine.env(s), ['l', 'g'])).toBeNull();
    s = playTo(engine, s, (x) => x.turn > state.turn && germanPhase('MPh')(x));
    s = act(engine, s, { type: 'move.start', units: ['g', 'l'] }).state;
    const r = act(engine, s, { type: 'move.climb', across: 'yS5', corner: corner(engine, state), dir: 'up' });
    expect(ev(r, CLIMB_EVENT).map((e) => [e['unit'], e['to']])).toEqual([['g', 2], ['l', 2]]);
    // A leader with a LMG carries one PP too many, CX or not.
    const led = game([], [{ id: 'l', def: 'ge.L80', side: 'ge', hex: 'yT5' }, { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'l' }]);
    expect(climbersIllegal(led.engine.env(led.state), ['l'])).toMatch(/more than its IPC less one \(0 PP\).*ASLRB B11\.41/);
  });
  it('from the top the unit is put on the face in the lower hex at the top\'s level, and descends a level', () => {
    const { engine, state } = game([3, 3], [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yS5' }]);
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    const r = act(engine, s, { type: 'move.climb', across: 'yT5', corner: climbCorners(engine.env(state), 'yT5', 'yS5')![1] });
    expect(ev(r, CLIMB_EVENT)[0]).toMatchObject({ lower: 'yT5', upper: 'yS5', from: 3, to: 2, dir: 'down', outcome: 'climbs' });
    expect(r.state.pieces['g']!.loc).toMatchObject({ hex: 'yT5' });
    expect(r.state.pieces['g']!.tags[CLIMB]).toBe(2);
  });
});

describe('B11.431, B11.42: a unit on the cliff face', () => {
  const onFace: PieceSpec = { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5', tags: { climb: 1, climbAt: 'yS5|3', cx: true } };
  it('fires only in its AFPh, within Normal Range', () => {
    const pieces = [onFace, { id: 'x', def: 'ru.447', side: 'ru', hex: 'yT8' }];
    const prep = game([], pieces, 'PFPh');
    expect(check(prep.engine, prep.state, { type: 'fire', decl: { units: ['g'], sw: [], target: 'yT8' } })).toMatch(/fires only in its AFPh \(ASLRB B11\.431\)/);
  });
  it('fire at it takes the -2 of Hazardous Movement in any phase', () => {
    const { engine, state } = makeEngine({ board: 'y', terrain: CLIFF, hexsides: [['yS5', 'yT5', 'cliff']], scenario: { ...GE_RU, firstSide: 'ru' }, modules: ASL, startPhase: 'PFPh', pieces: [onFace, { id: 'x', def: 'ru.447', side: 'ru', hex: 'yT7' }] });
    const env = engine.env(state);
    const trace = env.explain('fire.unitDrm', { attack: { target: 'yT5', parts: [{ firer: 'x' }], targets: ['g'], mode: 'prep', side: 'ru', hindrance: 0 } as never, unit: 'g' }, 0);
    expect(trace.trace.filter((t) => !t.suppressedBy).map((t) => t.id)).toContain('asl.climb.hazardous');
  });
});

describe('B11.42: fire at a unit on the cliff face', () => {
  // The 4-6-7 `g` on level 1 of the S5-T5 face, at the first corner of the hexside; the 4-6-7 `g2` stands in T5 beside it.
  const setup = (russians: Record<string, string>, level = 1) => {
    const probe = game([]);
    const map = statics(probe.engine.env(probe.state)).map;
    const k = sideToward(map, 'yT5', 'yS5')!;
    const corner = climbCorners(probe.engine.env(probe.state), 'yT5', 'yS5')![0];
    const hexes = {
      // Straight out from the foot of the cliff, the hex beyond that, the third hex at the Climbing corner, and a hex
      // beyond the line of the hexside, on S5's side of it.
      opposite: acrossSide(map, 'yT5', mod6(k + 3))!,
      third: acrossSide(map, 'yT5', mod6(k - 1))!,
      flank: acrossSide(map, 'yT5', mod6(k + 2))!,
      beyond: acrossSide(map, acrossSide(map, 'yT5', mod6(k - 1))!, k)!,
    };
    const pieces: PieceSpec[] = [
      { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5', tags: { [CLIMB]: level, climbAt: `yS5|${corner}`, cx: true } },
      { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yT5' },
      ...Object.entries(russians).map(([id, at]) => ({ id, def: 'ru.447', side: 'ru', hex: hexes[at as keyof typeof hexes] })),
    ];
    return { ...game([], pieces, 'PFPh', 'ru'), hexes, corner };
  };

  it('it is seen at its corner from the low ground and along the cliff, never from beyond the cliff hexside but from S5 itself', () => {
    const { engine, state, hexes, corner } = setup({ r1: 'opposite', r2: 'third', r3: 'beyond' });
    const env = engine.env(state);
    const g = state.pieces['g']!;
    expect(climberSeenFrom(env, hexes.opposite, g)).toBe(true);
    expect(climberSeenFrom(env, hexes.third, g)).toBe(true);
    expect(climberSeenFrom(env, 'yS5', g)).toBe(true);
    expect(climberSeenFrom(env, 'yT5', g)).toBe(true);
    // Beyond the hexside's line the terrain itself leaves the corner in sight; it is the cliff hexside that bars the LOS.
    expect(env.query('los.trace', { from: hexes.beyond, to: 'yT5', toAt: { vertex: corner, height: 1 } }, { clear: false, hindrance: 0, parts: [] }).clear).toBe(true);
    expect(climberSeenFrom(env, hexes.beyond, g)).toBe(false);
  });

  it('B11.42: fire at T5 is at the unit standing in it; fire at the corner is at the unit on the face there, from each firing hex that sees it', () => {
    const { engine, state, corner } = setup({ r1: 'opposite', r3: 'beyond' });
    const env = engine.env(state);
    const targets = (units: string[], face?: number) => buildAttack(env, { units, sw: [], target: 'yT5', ...(face === undefined ? {} : { face }) }, 'prep', 'ru').targets;
    expect(targets(['r1'])).toEqual(['g2']);
    expect(targets(['r1'], corner)).toEqual(['g']);
    // From beyond the hexside the corner is fired at for nothing, alone or in a Fire Group.
    expect(targets(['r3'], corner)).toEqual([]);
    expect(targets(['r1', 'r3'], corner)).toEqual(['g']);
    // Nobody Climbs at the other corner of the hexside: no fire is declared at it.
    const other = climbCorners(env, 'yT5', 'yS5')![1];
    expect(check(engine, state, { type: 'fire', decl: { units: ['r1'], sw: [], target: 'yT5', face: other } })).toMatch(/No enemy unit is Climbing at that corner of yT5 \(ASLRB B11\.42\)/);
    const offered = engine.legalActions(state, 'ru').filter((x) => x.type === 'fire').map((x) => (x as unknown as { decl: { target: string; face?: number } }).decl).filter((d) => d.target === 'yT5');
    expect([...new Set(offered.map((d) => d.face))]).toEqual([undefined, corner]);
    // The Russian turn plays on: the fire at the corner from beyond the hexside is made and has no LOS (A6.11); the fire
    // from the low ground attacks the unit on the face alone.
    const wasted = act(engine, state, { type: 'fire', decl: { units: ['r3'], sw: [], target: 'yT5', face: corner } });
    expect(ev(wasted, 'sk1.fire.noLos')).toHaveLength(1);
    expect(ev(wasted, 'sk1.fire.result')).toEqual([]);
    const r = act(engine, wasted.state, { type: 'fire', decl: { units: ['r1'], sw: [], target: 'yT5', face: corner } });
    expect(ev(r, 'sk1.fire.result').map((x) => x['unit'])).toEqual(['g']);
    expect(r.state.pieces['g2']!.tags).toEqual(state.pieces['g2']!.tags);
    expect(playTo(engine, r.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('B11.42: a unit on the face has no favourable TEM, the unit standing in the same Woods hex keeps it', () => {
    const probe = setup({ r1: 'third' });
    // The same position with T5 as Woods, two firers in the third hex at the Climbing corner.
    const { engine, state } = makeEngine({ board: 'y', terrain: { ...CLIFF, yT5: { terrain: 'woods' } }, hexsides: [['yS5', 'yT5', 'cliff']], scenario: { ...GE_RU, firstSide: 'ru' }, modules: ASL, startPhase: 'PFPh', dice: Array<number>(24).fill(4),
      pieces: [
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5', tags: { [CLIMB]: 1, climbAt: `yS5|${probe.corner}`, cx: true } },
        { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yT5' },
        { id: 'r1', def: 'ru.447', side: 'ru', hex: probe.hexes.third },
        { id: 'r2', def: 'ru.447', side: 'ru', hex: probe.hexes.third },
        { id: 'r', def: 'ru.447', side: 'ru', hex: 'yGG10' },
      ] });
    type Attack = { dr: [number, number]; drm: number; explain: { id: string; suppressedBy?: string }[] };
    const shot = (r: { events: { type: string; payload: unknown }[] }) => {
      const attack = r.events.find((e) => e.type === 'sk1.fire.attack')!.payload as Attack;
      const results = Object.fromEntries(r.events.filter((e) => e.type === 'sk1.fire.result').map((e) => [(e.payload as { unit: string }).unit, e.payload as { finalDr: number; explain: { id: string }[] }]));
      return { attack, results, tem: attack.explain.filter((x) => x.id === 'sk1.drm.tem' && !x.suppressedBy).length };
    };
    // At the corner: no Woods TEM in the attack, and the -2 of the unit's Hazardous Movement.
    const first = act(engine, state, { type: 'fire', decl: { units: ['r1'], sw: [], target: 'yT5', face: probe.corner } });
    const face = shot(first);
    expect(face.tem).toBe(0);
    expect(Object.keys(face.results)).toEqual(['g']);
    expect(face.results['g']!.finalDr).toBe(face.attack.dr[0] + face.attack.dr[1] + face.attack.drm - 2);
    expect(face.results['g']!.explain.map((x) => x.id)).toEqual(['asl.climb.hazardous']);
    // At the hex: the Woods' +1 for the unit standing in it.
    const hex = shot(act(engine, first.state, { type: 'fire', decl: { units: ['r2'], sw: [], target: 'yT5' } }));
    expect(hex.tem).toBe(1);
    expect(hex.attack.drm).toBe(face.attack.drm + 1);
    expect(Object.keys(hex.results)).toEqual(['g2']);
    // Height Advantage is no TEM of a unit on the face either.
    const trace = engine.env(state).explain('fire.unitDrm', { attack: { target: 'yT5', parts: [{ firer: 'r1' }], targets: ['g'], mode: 'prep', side: 'ru', hindrance: 0 } as never, unit: 'g' }, 0);
    expect(trace.trace.filter((t) => t.id === 'sk2.drm.height-advantage').every((t) => t.suppressedBy === 'asl.climb.no.sk2.drm.height-advantage')).toBe(true);
    // The Russian turn plays on.
    expect(playTo(engine, first.state, (x) => x.phase === 'MPh').phase).toBe('MPh');
  });

  it('B11.42: Defensive First Fire at a stack Climbing in Woods is at the corner it Climbs at, named or not, and takes no Woods TEM', () => {
    const probe = setup({ r1: 'third' });
    const other = climbCorners(probe.engine.env(probe.state), 'yT5', 'yS5')![1];
    // Falling DR 6, then the fire's dice.
    const { engine, state } = makeEngine({ board: 'y', terrain: { ...CLIFF, yT5: { terrain: 'woods' } }, hexsides: [['yS5', 'yT5', 'cliff']], scenario: GE_RU, modules: ASL, startPhase: 'MPh', dice: Array<number>(24).fill(3),
      pieces: [
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5' },
        { id: 'r1', def: 'ru.447', side: 'ru', hex: probe.hexes.third },
      ] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    s = act(engine, s, { type: 'move.climb', across: 'yS5', corner: probe.corner }).state;
    expect(s.pieces['g']!.tags).toMatchObject({ [CLIMB]: 1 });
    // The corner may be named, the moving stack's own and no other.
    expect(check(engine, s, { type: 'defFire', decl: { units: ['r1'], sw: [], target: 'yT5', face: other } })).toMatch(/Defensive First Fire is at the moving stack/);
    expect(check(engine, s, { type: 'defFire', decl: { units: ['r1'], sw: [], target: 'yT5', face: probe.corner } })).toBeNull();
    const atCorner = act(engine, s, { type: 'defFire', decl: { units: ['r1'], sw: [], target: 'yT5', face: probe.corner } });
    expect(ev(atCorner, 'sk1.fire.attack')[0]).toMatchObject({ attack: { target: 'yT5', face: probe.corner }, drm: 0 });
    expect((ev(atCorner, 'sk1.fire.result').find((x) => x['unit'] === 'g') as { explain: { id: string }[] }).explain.map((x) => x.id)).toEqual(['asl.climb.hazardous']);
    // Declared at the hex it is the same attack: the Woods TEM is given back to the unit on the face.
    const r = act(engine, s, { type: 'defFire', decl: { units: ['r1'], sw: [], target: 'yT5' } });
    const result = ev(r, 'sk1.fire.result').find((x) => x['unit'] === 'g') as { finalDr: number; explain: { id: string }[] } | undefined;
    expect(result?.explain.map((x) => x.id).sort()).toEqual(['asl.climb.hazardous', 'asl.climb.no-tem']);
    expect(result?.finalDr).toBe((ev(atCorner, 'sk1.fire.result').find((x) => x['unit'] === 'g') as { finalDr: number }).finalDr);
    // Either way the fire leaves its Residual FP in the hex, and the turn plays on.
    expect(atCorner.state.hexMarkers['yT5']?.['residualFp']).toBeGreaterThan(0);
    expect(r.state.hexMarkers['yT5']?.['residualFp']).toBe(atCorner.state.hexMarkers['yT5']?.['residualFp']);
    expect(playTo(engine, atCorner.state, germanPhase('APh')).phase).toBe('APh');
  });

  it('B11.42, A6.11: Defensive First Fire from a Location that sees the Woods hex but not the corner the stack Climbs at is wasted: no LOS, no Residual FP', () => {
    const probe = setup({ r1: 'opposite' });
    // The squad Climbs behind the Woods of T5 from the hex straight out from the foot of the cliff. Falling DR 6, then the fire's dice.
    const { engine, state } = makeEngine({ board: 'y', terrain: { ...CLIFF, yT5: { terrain: 'woods' } }, hexsides: [['yS5', 'yT5', 'cliff']], scenario: GE_RU, modules: ASL, startPhase: 'MPh', dice: Array<number>(24).fill(3),
      pieces: [
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5' },
        { id: 'r1', def: 'ru.447', side: 'ru', hex: probe.hexes.opposite },
      ] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    s = act(engine, s, { type: 'move.climb', across: 'yS5', corner: probe.corner }).state;
    const env = engine.env(s);
    expect(env.query('los.trace', { from: probe.hexes.opposite, to: 'yT5' }, { clear: true, hindrance: 0, parts: [] }).clear).toBe(true);
    expect(climberSeenFrom(env, probe.hexes.opposite, s.pieces['g']!)).toBe(false);
    // The fire may be declared, at the corner or at the hex; its LOS is the one to the corner.
    for (const decl of [{ units: ['r1'], sw: [], target: 'yT5', face: probe.corner }, { units: ['r1'], sw: [], target: 'yT5' }]) {
      expect(check(engine, s, { type: 'defFire', decl })).toBeNull();
      expect(firerLos(env, probe.hexes.opposite, decl)).toMatchObject({ clear: false, blockedBy: 'Woods in T5' });
      const r = act(engine, s, { type: 'defFire', decl });
      expect(ev(r, 'sk1.fire.noLos')).toHaveLength(1);
      expect(ev(r, 'sk1.fire.noLos')[0]).toMatchObject({ from: [probe.hexes.opposite], blockedBy: ['Woods in T5'] });
      expect(ev(r, 'sk1.fire.attack')).toEqual([]);
      expect(ev(r, 'sk1.fire.result')).toEqual([]);
      // The firer has fired for all purposes; nothing is left in the hex.
      expect(r.state.pieces['r1']!.tags['fire']).toBeDefined();
      expect(r.state.hexMarkers['yT5']?.['residualFp']).toBeUndefined();
      expect(r.state.pieces['g']!.tags).toMatchObject({ [CLIMB]: 1, cx: true });
      expect(playTo(engine, r.state, germanPhase('APh')).phase).toBe('APh');
    }
  });

  it('B11.42 EX: above the base level a mortar\'s hit attacks it only when the line of fire enters by the hexside opposite the cliff', () => {
    const { engine, state, hexes } = setup({ r1: 'opposite' });
    const env = engine.env(state);
    const spared = (from: string, indirect = true) => env.query('ordnance.hitSpares', { sc: { hex: from } as never, loc: 'yT5', units: ['g', 'g2'], indirect }, []);
    const farOut = acrossSide(statics(env).map, hexes.opposite, mod6(sideToward(statics(env).map, 'yT5', hexes.opposite)!))!;
    expect(spared(hexes.opposite)).toEqual([]);
    expect(spared(farOut)).toEqual([]);
    expect(spared(hexes.flank)).toEqual(['g']);
    expect(spared(hexes.third)).toEqual(['g']);
    // Direct Fire is not barred by this rule; and at the base level of the hex the unit is attacked like any other.
    expect(spared(hexes.flank, false)).toEqual([]);
    const atFoot = setup({ r1: 'opposite' }, 0);
    expect(atFoot.engine.env(atFoot.state).query('ordnance.hitSpares', { sc: { hex: atFoot.hexes.flank } as never, loc: 'yT5', units: ['g', 'g2'], indirect: true }, [])).toEqual([]);
  });
});

describe('B11.431, B11.42, B11.43: a corner of its own, and a level of its own', () => {
  // T5 at the foot of the three-level cliff S5-T5, as above.
  const bed = (pieces: PieceSpec[], opts: { phase: string; first: string; terrain?: Record<string, HexTerrainSpec>; dice?: number[] }) =>
    makeEngine({ board: 'y', terrain: { ...CLIFF, ...(opts.terrain ?? {}) }, hexsides: [['yS5', 'yT5', 'cliff']], scenario: { ...GE_RU, firstSide: opts.first }, modules: ASL, startPhase: opts.phase, dice: opts.dice ?? [], pieces });
  const geometry = () => {
    const probe = game([]);
    const env = probe.engine.env(probe.state);
    const map = statics(env).map;
    const k = sideToward(map, 'yT5', 'yS5')!;
    const [c0, c1] = climbCorners(env, 'yT5', 'yS5')!;
    // The third hex at each corner of the hexside, the hex straight out from the foot, and hexes two out beyond those.
    const third0 = acrossSide(map, 'yT5', mod6(k - 1))!;
    const third1 = acrossSide(map, 'yT5', mod6(k + 1))!;
    const out = acrossSide(map, 'yT5', mod6(k + 3))!;
    return { map, k, c0, c1, third0, third1, out, beyond0: acrossSide(map, third0, mod6(k - 1))!, farOut: acrossSide(map, out, mod6(k + 3))!, beyondTop: acrossSide(map, third0, k)! };
  };
  const climber = (id: string, corner: number, level = 1, def = 'ge.467'): PieceSpec => ({ id, def, side: 'ge', hex: 'yT5', tags: { [CLIMB]: level, climbAt: `yS5|${corner}`, cx: true } });

  it('B11.431: it fires from its level on the face: a target on a hill of that level has no Height Advantage, one above it has', () => {
    const g = geometry();
    // The third hex at the corner is a level-1 hill; the 4-6-7 fires at the Russian on it from level 1 of the face, then from level 0.
    const shot = (level: number) => {
      const { engine, state } = bed([climber('g', g.c0, level), { id: 'r', def: 'ru.447', side: 'ru', hex: g.third0 }], { phase: 'AFPh', first: 'ge', terrain: { [g.third0]: { terrain: 'open', elevation: 1 } }, dice: Array<number>(12).fill(3) });
      const r = act(engine, state, { type: 'fire', decl: { units: ['g'], sw: [], target: g.third0 } });
      expect(ev(r, 'sk1.fire.attack')).toHaveLength(1);
      // The phase goes on.
      expect(act(engine, r.state, { type: 'endPhase' }).state.phase).not.toBe('AFPh');
      return ev(r, 'sk1.fire.result').find((x) => x['unit'] === 'r') as { finalDr: number; explain?: { id: string }[] };
    };
    const level = shot(1);
    expect((level.explain ?? []).map((x) => x.id)).not.toContain('sk2.drm.height-advantage');
    const below = shot(0);
    expect((below.explain ?? []).map((x) => x.id)).toContain('sk2.drm.height-advantage');
    expect(below.finalDr).toBe(level.finalDr + 1);
  });

  it('B11.431: its fire is traced from its corner: it sees along the cliff what a unit in the hex cannot, and nothing beyond the cliff hexside', () => {
    const g = geometry();
    const { engine, state } = bed([climber('g', g.c0), { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yT5' }, { id: 'r', def: 'ru.447', side: 'ru', hex: g.beyondTop }, { id: 'r2', def: 'ru.447', side: 'ru', hex: g.farOut }], { phase: 'AFPh', first: 'ge' });
    const env = engine.env(state);
    const los = (units: string[], target: string) => firerLos(env, 'yT5', { target, units, sw: [] });
    // Out over the low ground both see alike.
    expect(los(['g'], g.farOut).clear).toBe(true);
    expect(los(['g2'], g.farOut).clear).toBe(true);
    // Beyond the hexside, on S5's side of its line: never for the unit on the face, whatever the hex itself sees.
    expect(los(['g'], g.beyondTop)).toMatchObject({ clear: false, blockedBy: expect.stringContaining('B11.42') });
    // A stack of both needs both LOS.
    expect(los(['g', 'g2'], g.beyondTop).clear).toBe(false);
    expect(los(['g', 'g2'], g.farOut).clear).toBe(true);
    // Into the hex at the top it fires straight up the face.
    expect(los(['g'], 'yS5').clear).toBe(true);
    // Fire declared beyond the hexside finds no LOS (A6.11) and is no attack.
    const wasted = act(engine, state, { type: 'fire', decl: { units: ['g'], sw: [], target: g.beyondTop } });
    expect(ev(wasted, 'sk1.fire.noLos')).toHaveLength(1);
    expect(ev(wasted, 'sk1.fire.result')).toEqual([]);
    // In its AFPh it fires at the Russian out on the low ground, and the phase goes on.
    const r = act(engine, state, { type: 'fire', decl: { units: ['g'], sw: [], target: g.farOut } });
    expect(ev(r, 'sk1.fire.attack')).toHaveLength(1);
    expect(ev(r, 'sk1.fire.noLos')).toEqual([]);
    expect(engine.legalActions(r.state, 'ge').some((a) => a.type === 'endPhase')).toBe(true);
  });

  it('B11.42: the corner of a hex whose centre is out of sight may still be fired at, the unit on the face there alone attacked', () => {
    const g = geometry();
    // Probe for a hex that sees the corner at level 2 but not the centre of T5, a stone building standing in `out`.
    const terrain = { [g.out]: { terrain: 'building-stone', buildingId: 'wall', obstacleHeight: 1 } } as Record<string, HexTerrainSpec>;
    const probe = bed([climber('g', g.c0, 2), { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yT5' }], { phase: 'PFPh', first: 'ru', terrain });
    const penv = probe.engine.env(probe.state);
    const from = [...g.map.hexes()].map((h) => h.id).find((h) => {
      if (h === 'yT5' || h === 'yS5' || g.map.distance(h, 'yT5') > 4 || g.map.distance(h, 'yT5') < 2) return false;
      return !penv.query('los.trace', { from: h, to: 'yT5' }, { clear: true, hindrance: 0, parts: [] }).clear && climberSeenFrom(penv, h, probe.state.pieces['g']!);
    })!;
    expect(from).toBeDefined();
    const { engine, state } = bed([climber('g', g.c0, 2), { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yT5' }, { id: 'r', def: 'ru.447', side: 'ru', hex: from }], { phase: 'PFPh', first: 'ru', terrain, dice: [3, 3] });
    const env = engine.env(state);
    expect(firerLos(env, from, { target: 'yT5', units: ['r'], sw: [], face: g.c0 })).toMatchObject({ clear: true, faceOnly: true });
    expect(firerLos(env, from, { target: 'yT5', units: ['r'], sw: [] }).clear).toBe(false);
    expect(buildAttack(env, { units: ['r'], sw: [], target: 'yT5', face: g.c0 }, 'prep', 'ru').targets).toEqual(['g']);
    // The fire is declared at the corner and resolved against the unit on the face alone.
    const r = act(engine, state, { type: 'fire', decl: { units: ['r'], sw: [], target: 'yT5', face: g.c0 } });
    expect(ev(r, 'sk1.fire.result').map((x) => x['unit'])).toEqual(['g']);
    // Fire at the hex itself, as with no unit on the face, has no LOS (A6.11) and is no attack.
    const none = bed([{ id: 'g2', def: 'ge.467', side: 'ge', hex: 'yT5' }, { id: 'r', def: 'ru.447', side: 'ru', hex: from }], { phase: 'PFPh', first: 'ru', terrain, dice: [3, 3] });
    const wasted = act(none.engine, none.state, { type: 'fire', decl: { units: ['r'], sw: [], target: 'yT5' } });
    expect(ev(wasted, 'sk1.fire.noLos')).toHaveLength(1);
    expect(ev(wasted, 'sk1.fire.result')).toEqual([]);
    expect(engine.legalActions(r.state, 'ru').some((a) => a.type === 'endPhase')).toBe(true);
  });

  it('A12.14, B11.42: Climbing in the LOS of a Good Order enemy costs the "?", before the First Fire it draws; that LOS is the one to its corner', () => {
    const g = geometry();
    // The Falling DR 8 takes the concealed 4-6-7 to level 1.
    const climbed = (watcher: string) => {
      const { engine, state } = makeEngine({ board: 'y', terrain: CLIFF, hexsides: [['yS5', 'yT5', 'cliff']], scenario: GE_RU, modules: [...ASL, ...aslConcealmentModules], counters: { [CZ_DEF_ID]: CZ_DEF }, startPhase: 'MPh', dice: Array<number>(20).fill(4), pieces: [{ id: 'q', def: CZ_DEF_ID, side: 'ge', hex: 'yT5' }, { id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5', tags: { concealed: true } }, { id: 'r', def: 'ru.447', side: 'ru', hex: watcher }] });
      const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
      return { engine, state, r: act(engine, s, { type: 'move.climb', across: 'yS5', corner: g.c0 }) };
    };
    // From the third hex at its corner the Russian sees it on the face.
    const seen = climbed(g.third0);
    expect(seen.r.state.pieces['g']!.tags[CLIMB]).toBe(1);
    expect(seen.r.state.pieces['g']!.tags['concealed']).toBeUndefined();
    expect(ev(seen.r, 'sk4.concealment.lost')).toEqual([expect.objectContaining({ units: ['g'], reason: 'moved' })]);
    expect(seen.r.events.findIndex((e) => e.type === 'sk4.concealment.lost')).toBeLessThan(seen.r.events.findIndex((e) => e.type === 'decision.pushed' || e.type === 'engine.decision'));
    expect(seen.engine.currentDecision(seen.r.state)).toMatchObject({ kind: 'firstFire', owner: 'ru' });
    expect(playTo(seen.engine, seen.r.state, germanPhase('APh')).pieces['g']!.tags[CLIMB]).toBe(1);
    // From beyond the cliff hexside the Russian sees the hex, but no unit on its face: the "?" stays.
    const unseen = climbed(g.beyondTop);
    expect(unseen.engine.env(unseen.state).query('los.trace', { from: g.beyondTop, to: 'yT5' }, { clear: false, hindrance: 0, parts: [] }).clear).toBe(true);
    expect(unseen.r.state.pieces['g']!.tags).toMatchObject({ [CLIMB]: 1, concealed: true });
    expect(ev(unseen.r, 'sk4.concealment.lost')).toEqual([]);
    expect(playTo(unseen.engine, unseen.r.state, germanPhase('APh')).pieces['g']!.tags).toMatchObject({ [CLIMB]: 1, concealed: true });
  });

  it('B11.42, A12.1: the enemy sees a "?" of its own over each concealed pile on the face, at its corner and level; the "?" counters stay with a concealed unit in the hex, or go on the first pile', () => {
    const squad = (id: string): PieceSpec => ({ id, def: 'ge.467', side: 'ge', hex: 'yT5', tags: { concealed: true } });
    // The Russian is beyond 16 hexes: Climbing costs no "?" there (A12.14).
    const bed = () => makeEngine({ board: 'y', terrain: CLIFF, hexsides: [['yS5', 'yT5', 'cliff']], scenario: GE_RU, modules: [...ASL, ...aslConcealmentModules], counters: { [CZ_DEF_ID]: CZ_DEF }, startPhase: 'MPh', dice: [4, 4, 4, 4], pieces: [{ id: 'q', def: CZ_DEF_ID, side: 'ge', hex: 'yT5' }, squad('g'), squad('h'), { id: 'r', def: 'ru.447', side: 'ru', hex: 'yA1' }] });
    const { engine, state } = bed();
    const standIn = (e: Engine, s: GameState, piece: string, viewer = 'ru') => e.env(s).query('piece.standIn', { piece, viewer }, null);
    const seen = (e: Engine, s: GameState) => Object.values(redactState(e, s, 'ru').pieces).filter((p) => p.side === 'ge');
    expect(standIn(engine, state, 'g')).toMatchObject({ defId: '?', tags: { counters: 3 } });
    expect(standIn(engine, state, 'g')!.tags[CLIMB]).toBeUndefined();
    const [corner, other] = climbCorners(engine.env(state), 'yT5', 'yS5')!;
    // One of the two goes onto the face, the other stays in the hex: the "?" counter stays in the hex on that unit, and
    // the unit on the face is a "?" pile of its own, one counter high, at its corner.
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    s = act(engine, s, { type: 'move.climb', across: 'yS5', corner }).state;
    expect(s.pieces['g']!.tags).toMatchObject({ [CLIMB]: 1, concealed: true });
    expect(standIn(engine, s, 'g')!.tags).toMatchObject({ [CLIMB]: 1, climbAt: `yS5|${corner}`, concealed: true, counters: 1 });
    expect(standIn(engine, s, 'h')!.tags).toMatchObject({ concealed: true, counters: 2 });
    expect(standIn(engine, s, 'h')!.tags[CLIMB]).toBeUndefined();
    expect(standIn(engine, s, 'q')!.id).toBe(standIn(engine, s, 'h')!.id);
    expect(standIn(engine, s, 'g')!.id).not.toBe(standIn(engine, s, 'h')!.id);
    expect(seen(engine, s).map((p) => `${p.defId} ${p.tags[CLIMB] ?? 'in the hex'}`).sort()).toEqual(['? 1', '? in the hex']);
    // Both Climb at that corner, to level 1: the one "?" is there with them for the enemy; their owner sees the units.
    const both = bed();
    let t = act(both.engine, both.state, { type: 'move.start', units: ['g', 'h'] }).state;
    t = act(both.engine, t, { type: 'move.climb', across: 'yS5', corner }).state;
    expect(t.pieces['h']!.tags).toMatchObject({ [CLIMB]: 1, concealed: true });
    expect(standIn(both.engine, t, 'g')!.tags).toMatchObject({ [CLIMB]: 1, climbAt: t.pieces['g']!.tags['climbAt'], concealed: true, counters: 3 });
    expect(standIn(both.engine, t, 'h')!.id).toBe(standIn(both.engine, t, 'g')!.id);
    expect(standIn(both.engine, t, 'g', 'ge')).toBeNull();
    expect(seen(both.engine, t)).toHaveLength(1);
    // It stays so through the turn, and comes off the corner with them when they step off in their APh.
    t = playTo(both.engine, t, germanPhase('APh'));
    expect(standIn(both.engine, t, 'g')!.tags).toMatchObject({ [CLIMB]: 1 });
    // One at each corner of the hexside: two "?" piles on the face and none in the hex. The "?" counter lies on the first.
    const split = bed();
    const at = (id: string, k: number) => ({ ...split.state.pieces[id]!, tags: { ...split.state.pieces[id]!.tags, [CLIMB]: 1, climbAt: `yS5|${k}`, cx: true } });
    const two: GameState = { ...split.state, pieces: { ...split.state.pieces, g: at('g', corner), h: at('h', other) } };
    const first = corner < other ? 'g' : 'h';
    const second = first === 'g' ? 'h' : 'g';
    expect(standIn(split.engine, two, first)!.tags).toMatchObject({ [CLIMB]: 1, climbAt: two.pieces[first]!.tags['climbAt'], counters: 2 });
    expect(standIn(split.engine, two, second)!.tags).toMatchObject({ [CLIMB]: 1, climbAt: two.pieces[second]!.tags['climbAt'], counters: 1 });
    expect(standIn(split.engine, two, 'q')!.id).toBe(standIn(split.engine, two, first)!.id);
    expect(seen(split.engine, two).map((p) => `${p.defId} ${p.tags['climbAt']}`).sort()).toEqual([`? yS5|${corner}`, `? yS5|${other}`].sort());
    // The game plays on from there: the German ends the phase with both piles still on the face.
    const on = playTo(split.engine, two, germanPhase('APh'));
    expect(seen(split.engine, on).filter((p) => p.tags[CLIMB] !== undefined)).toHaveLength(2);
  });

  it('B11.43: each level of the face stacks by itself, apart from the hex at its foot', () => {
    const g = geometry();
    // Three squads in T5, four on level 1 of the face, one on level 2: seven squads in one hex, and only level 1 is over.
    const ground = ['a', 'b', 'c'].map((id): PieceSpec => ({ id, def: 'ge.467', side: 'ge', hex: 'yT5' }));
    const level1 = ['d', 'e', 'f', 'h'].map((id) => climber(id, g.c0, 1));
    const mover: PieceSpec = { id: 'm', def: 'ge.467', side: 'ge', hex: g.out };
    const { engine, state } = bed([...ground, ...level1, climber('i', g.c0, 2), mover, { id: 'r', def: 'ru.447', side: 'ru', hex: g.farOut }], { phase: 'PFPh', first: 'ru' });
    const env = engine.env(state);
    expect(targetPenalty(env, 'a')).toBe(0);
    expect(targetPenalty(env, 'd')).toBe(1);
    expect(targetPenalty(env, 'i')).toBe(0);
    // A fourth squad entering T5 overstacks the hex by one, whatever stands on the face above it.
    expect(overstackEntryMf(env, 'yT5', ['m'], 'ge')).toBe(1);
    // Fire on the hex takes the -1 against the squads of level 1 only.
    const attack = buildAttack(env, { units: ['r'], sw: [], target: 'yT5' }, 'prep', 'ru');
    const over = (u: string) => env.explain('fire.unitDrm', { attack, unit: u }, 0).trace.some((t) => !t.suppressedBy && /overstacked/.test(t.label ?? '') && t.before !== t.after);
    expect([over('a'), over('d'), over('i')]).toEqual([false, true, false]);
  });
});
