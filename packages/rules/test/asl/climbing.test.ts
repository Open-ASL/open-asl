import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { CLIMB, CLIMB_EVENT, aslCoreModules, climbCorners, fallingResult, moveState, piecesModule, turnModule, type HexTerrainSpec } from '../../src';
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
const game = (dice: number[], pieces: PieceSpec[] = [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yT5' }], startPhase = 'MPh') =>
  makeEngine({ board: 'y', terrain: CLIFF, hexsides: [['yS5', 'yT5', 'cliff']], scenario: GE_RU, modules: ASL, startPhase, dice, pieces: [...pieces, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yGG10' }] });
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
