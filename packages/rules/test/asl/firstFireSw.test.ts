import { describe, expect, it } from 'vitest';
import type { Engine, GameEvent, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, piecesModule, turnModule, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * ASLRB A8.1: "The DEFENDER must place 'First Fire' counters above all units/weapons that have fired and exhausted their
 * ROF (being sure to place any SW that are still eligible to fire above that First Fire counter)". A8.4: "During Final Fire
 * any of the DEFENDER's units/weapons that are not marked with a First, Final, Intensive, or No Fire counter may fire."
 * A7.351: a squad's inherent FP and one SW may make "a separate attack in the same fire phase".
 *
 * Board u Open Ground: the German DEFENDER in uH2; a Russian squad steps uG6 → uG5 (three hexes), another uJ6 → uJ5.
 * The Starter Kit fires a HS's or SMC's weapon under its holder's First Fire marker in Final Fire (SK4 3.3.3): unchanged.
 */
const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const RU_GE: Partial<ScenarioDef> = { firstSide: 'ru', sides: [{ side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }, { side: 'ge', name: 'German', nationality: 'ge', elr: 3 }] };
const DICE = Array.from({ length: 40 }, (_, i) => (i % 2 ? 3 : 4));

type Decl = { units: string[]; sw: string[]; target: string; directors?: string[] };
const declOf = (a: Record<string, unknown>) => a['decl'] as Decl;
const plain = (d: Decl) => !Object.keys(d).some((k) => !['units', 'sw', 'target', 'directors'].includes(k));
const offered = (engine: Engine, s: GameState, type: string) =>
  engine
    .legalActions(s, engine.currentDecision(s)!.owner)
    .filter((a) => a.type === type)
    .map((a) => declOf(a))
    .filter(plain);
const valid = (engine: Engine, s: GameState, type: string, decl: Decl) => engine.validate(s, { type, decl, side: engine.currentDecision(s)!.owner, decisionId: engine.currentDecision(s)!.id } as never);
const attack = (events: GameEvent[]) => events.find((e) => e.type === 'sk1.fire.attack')?.payload as { fp: number } | undefined;

function bed(asl: boolean, holder: string, extra: PieceSpec[] = []) {
  const pieces: PieceSpec[] = [
    { id: 'r1', def: 'ru.447', side: 'ru', hex: 'uG6' },
    { id: 'r2', def: 'ru.447', side: 'ru', hex: 'uJ6' },
    { id: 'g', def: holder, side: 'ge', hex: 'uH2' },
    { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'g' },
    ...extra,
  ];
  const { engine, state } = makeEngine({ board: 'u', scenario: RU_GE, modules: asl ? ASL : SK, startPhase: 'MPh', pieces, dice: DICE });
  let s = act(engine, state, { type: 'move.start', units: ['r1'] }).state;
  s = act(engine, s, { type: 'move.step', to: 'uG5' }).state;
  expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire' });
  return { engine, s };
}
/** Passes every fire and ends each move until `phase` of `attacker`'s Player Turn. */
function until(engine: Engine, s0: GameState, phase: string, attacker: string) {
  let s = s0;
  for (let i = 0; i < 300 && !(s.phase === phase && s.attacker === attacker); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick =
      legal.find((x) => x.type === 'defPass') ??
      legal.find((x) => x.type === 'move.end') ??
      legal.find((x) => x.type === 'endPhase') ??
      legal.find((x) => x.type === 'rally.done' || x.type === 'rout.pass' || x.type === 'advance.done') ??
      legal.find((x) => !x.type.startsWith('fire') && !x.type.startsWith('defFire') && !x.type.startsWith('move') && !x.type.startsWith('advance.')) ??
      legal[0]!;
    s = act(engine, s, pick).state;
  }
  expect(s.phase).toBe(phase);
  return s;
}
/** The second Russian squad steps into uJ5, three hexes from the German, after the first ends its move. */
function secondMove(engine: Engine, s0: GameState) {
  let s = s0;
  while (engine.currentDecision(s)?.kind === 'firstFire') s = act(engine, s, { type: 'defPass' }).state;
  if (engine.legalActions(s, 'ru').some((a) => a.type === 'move.end')) s = act(engine, s, { type: 'move.end' }).state;
  s = act(engine, s, { type: 'move.start', units: ['r2'] }).state;
  s = act(engine, s, { type: 'move.step', to: 'uJ5' }).state;
  expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire' });
  return s;
}

describe('A8.1, A7.351: a squad\'s inherent FP and its SW First Fire in separate attacks', () => {
  for (const asl of [false, true]) {
    const rules = asl ? 'full ASL' : 'the Starter Kit';
    it(`${rules}: own FP first, then its unfired LMG as First Fire (not Subsequent First Fire) at a later moving stack`, () => {
      const { engine, s: s0 } = bed(asl, 'ge.467');
      let s = act(engine, s0, { type: 'defFire', decl: { units: ['g'], sw: [], target: 'uG5' } }).state;
      expect(s.pieces['g']!.tags['fire']).toBe('first');
      expect(s.pieces['lmg']!.tags['fire']).toBeUndefined();
      s = secondMove(engine, s);
      const lmg = { units: [], sw: ['lmg'], target: 'uJ5' };
      expect(offered(engine, s, 'defFire')).toContainEqual(lmg);
      expect(valid(engine, s, 'defFire', lmg)).toBeNull();
      // Its own FP again would be Subsequent First Fire, held to the closest Known enemy unit (r1 in G5).
      expect(valid(engine, s, 'defFire', { units: ['g'], sw: [], target: 'uJ5' })).toMatch(/closest Known Enemy Unit/);
      const t = act(engine, s, { type: 'defFire', decl: lmg });
      // The LMG's 3 FP, not halved as Subsequent First Fire.
      expect(attack(t.events)?.fp).toBe(3);
    });

    it(`${rules}: the LMG first, then the squad's own FP as First Fire`, () => {
      const { engine, s: s0 } = bed(asl, 'ge.467');
      let s = act(engine, s0, { type: 'defFire', decl: { units: [], sw: ['lmg'], target: 'uG5' } }).state;
      expect(s.pieces['g']!.tags['fire']).toBeUndefined();
      s = secondMove(engine, s);
      const own = { units: ['g'], sw: [], target: 'uJ5' };
      expect(offered(engine, s, 'defFire')).toContainEqual(own);
      expect(attack(act(engine, s, { type: 'defFire', decl: own }).events)?.fp).toBe(4);
    });
  }
});

describe('A8.1, A8.4: a SW still eligible to fire after its HS or leader First Fired', () => {
  const lmgAt = { units: [], sw: ['lmg'], target: 'uG5' };

  it('a HS that First Fired its own FP in the MPh fires its unfired LMG in the DFPh as any unmarked weapon', () => {
    const { engine, s: s0 } = bed(true, 'ge.247');
    let s = act(engine, s0, { type: 'defFire', decl: { units: ['g'], sw: [], target: 'uG5' } }).state;
    s = until(engine, s, 'DFPh', 'ru');
    expect(s.pieces['g']!.tags['fire']).toBe('first');
    expect(valid(engine, s, 'fire', lmgAt)).toBeNull();
    expect(offered(engine, s, 'fire')).toContainEqual(lmgAt);
    // Three hexes away, at full FP: not under the HS's First Fire (adjacent only, halved).
    const t = act(engine, s, { type: 'fire', decl: lmgAt });
    expect(attack(t.events)?.fp).toBe(3);
  });

  it('the Starter Kit: the HS\'s LMG stays under its First Fire (SK4 3.3.3, 4.0)', () => {
    const { engine, s: s0 } = bed(false, 'ge.247');
    let s = act(engine, s0, { type: 'defFire', decl: { units: ['g'], sw: [], target: 'uG5' } }).state;
    s = until(engine, s, 'DFPh', 'ru');
    expect(valid(engine, s, 'fire', lmgAt)).toMatch(/half-squad that fired its own FP may not then fire a weapon/);
    expect(offered(engine, s, 'fire')).not.toContainEqual(lmgAt);
  });

  it('A7.352 within the DFPh: a HS that fires its own FP there may not then fire its LMG', () => {
    const { engine, s: s0 } = bed(true, 'ge.247');
    let s = until(engine, s0, 'DFPh', 'ru');
    s = act(engine, s, { type: 'fire', decl: { units: ['g'], sw: [], target: 'uG5' } }).state;
    expect(valid(engine, s, 'fire', lmgAt)).toMatch(/half-squad that fired its own FP may not then fire a weapon/);
  });

  for (const asl of [false, true]) {
    it(`a leader who directed First Fire: his LMG in the DFPh ${asl ? 'at any target (full ASL)' : 'only at an adjacent hex (SK4 3.3.3)'}`, () => {
      const { engine, s: s0 } = bed(asl, 'ge.L81', [{ id: 'g2', def: 'ge.467', side: 'ge', hex: 'uH2' }]);
      let s = act(engine, s0, { type: 'defFire', decl: { units: ['g2'], sw: [], target: 'uG5', directors: ['g'] } }).state;
      expect(s.pieces['g']!.tags['fire']).toBe('first');
      s = until(engine, s, 'DFPh', 'ru');
      if (asl) {
        expect(valid(engine, s, 'fire', lmgAt)).toBeNull();
        expect(offered(engine, s, 'fire')).toContainEqual(lmgAt);
      } else expect(valid(engine, s, 'fire', lmgAt)).toMatch(/lmg is marked First Fire and may only fire at an adjacent hex/);
    });
  }

  it('into the next Player Turn: no marker left on the HS or its LMG; both fire in the German PFPh', () => {
    const { engine, s: s0 } = bed(true, 'ge.247');
    let s = act(engine, s0, { type: 'defFire', decl: { units: ['g'], sw: [], target: 'uG5' } }).state;
    s = until(engine, s, 'DFPh', 'ru');
    s = act(engine, s, { type: 'fire', decl: lmgAt }).state;
    s = until(engine, s, 'PFPh', 'ge');
    for (const id of ['g', 'lmg']) {
      expect(s.pieces[id]!.tags['fire']).toBeUndefined();
      expect(s.pieces[id]!.tags['ownFpForfeit']).toBeUndefined();
    }
    const target = Object.values(s.pieces).find((p) => p.side === 'ru' && p.loc.kind === 'hex')!;
    const at = (target.loc as { hex: string }).hex;
    expect(valid(engine, s, 'fire', { units: [], sw: ['lmg'], target: at })).toBeNull();
    expect(valid(engine, s, 'fire', { units: ['g'], sw: [], target: at })).toBeNull();
  });
});
