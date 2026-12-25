import { describe, expect, it } from 'vitest';
import type { Action, Ctx, Engine, GameState, RuleModule } from '@asl/engine';
import { DR_ORIGINAL, HD_CHOICE_DECISION, MULTIPLE_HIT_DECISION, MULTIPLE_HIT_EVENT, aslConcealmentModules, aslCoreModules, multipleHits, piecesModule, shotContext, turnModule, type CounterDef, type DrOriginalFn, type MultipleHitQuestion, type OrdnanceShot, type OriginalDr } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { bed as hdBed, vttShot } from './hullDownBed';

/*
 * Multiple Hits (ASLRB C3.8): a 15-40mm Gun's non-CH hit on Original Doubles on the Vehicle or Infantry Target Type is two
 * hits, the firer using one Effects DR; the second hit's location by the first To Kill DR; a Hull Down target's hull hits
 * (Q&A C3.8 & D4.2); the firer may decline the second IFT DR, and either rolled DR counts for the SAN (Q&A A14.1 & C3.8).
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
/** The German 37L AT Gun as the counters give it. */
const AT37L = { id: 'ge.AT37L', nationality: 'ge', kind: 'gun', type: 'AT', caliber: 37, barrel: 'L', rof: 3, m: 12, targetSize: 'small', mount: 'NT', qsu: true, gunshield: true, ammo: { he: true, ap: true }, repair: 1, removeOnRepair6: true } as CounterDef;
const SCENARIO = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], forces: [] };
const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' },
  { id: 'rfar', def: 'ru.447', side: 'ru', hex: 'uA10' },
];

/** Records every Original DR told to `dr.original` as an event, to see which DR the SAN is checked against. */
const sanModule: RuleModule = {
  id: 'test.multipleHits.san',
  install(r) {
    r.event<OriginalDr>({ type: 'test.dr', apply() {} });
    r.procedure<DrOriginalFn>(DR_ORIGINAL, (next) => (ctx: Ctx, dr: OriginalDr) => {
      ctx.emit('test.dr', dr);
      next?.(ctx, dr);
    });
  },
};

function bed(pieces: PieceSpec[], opts: { asl?: boolean; dice?: number[] } = {}) {
  const g = makeEngine({ board: 'u', scenario: SCENARIO, modules: opts.asl === false ? SK : ASL, extra: [sanModule], pieces: [...pieces, ...far], counters: { 'ge.AT37L': AT37L }, startPhase: 'PFPh', dice: opts.dice ?? [] });
  return { engine: g.engine, state: g.state };
}
const shotOf = (engine: Engine, s: GameState, weapon: string, target: string, tt: OrdnanceShot['targetType']) => {
  const x = engine
    .legalActions(s, engine.currentDecision(s)!.owner)
    .map((a) => a['shot'] as OrdnanceShot)
    .find((sh) => a(sh) && sh.weapon === weapon && sh.target === target && sh.targetType === tt && !sh.ammo && !sh.intensive && !sh.deliberateImmobilization);
  if (!x) throw new Error(`no ${tt} shot by ${weapon} at ${target}`);
  return x;
};
const a = (sh: OrdnanceShot | undefined): sh is OrdnanceShot => !!sh;
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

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

const gun = (def: string, target: PieceSpec): PieceSpec[] => [
  { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' },
  { id: 'g', def, side: 'ge', heldBy: 'c', tags: { ca: 0 } },
  target,
];
const tank: PieceSpec = { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'uN7', tags: { vca: 3, ca: 3 } };
const squad: PieceSpec = { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN7' };

describe('which hits are Multiple Hits (ASLRB C3.8)', () => {
  it('a 37mm Gun\'s non-CH hit on Original Doubles; not a CH, not other dice, not a 75mm, never in the Starter Kit', () => {
    const { engine, state } = bed(gun('ge.AT37L', tank));
    const env = engine.env(state);
    const sc = shotContext(env, { weapon: 'g', target: 'uN7', targetType: 'VTT' }, 'prep', 'ge');
    const hit = { hit: true, ch: false, dice: [3, 3] as [number, number] };
    expect(multipleHits(sc, hit as never)).toBe(true);
    expect(multipleHits(sc, { ...hit, ch: true } as never)).toBe(false);
    expect(multipleHits(sc, { ...hit, dice: [3, 4] } as never)).toBe(false);
    expect(multipleHits(sc, { ...hit, improbable: true } as never)).toBe(false);
    expect(multipleHits({ ...sc, shot: { ...sc.shot, targetType: 'ATT' } }, hit as never)).toBe(false);
    expect(multipleHits({ ...sc, shot: { ...sc.shot, deliberateImmobilization: true } }, hit as never)).toBe(false);
    expect(multipleHits({ ...sc, def: { ...sc.def, caliber: 75 } }, hit as never)).toBe(false);
    expect(multipleHits({ ...sc, def: { ...sc.def, type: 'MG' } }, hit as never)).toBe(false);
    // The Starter Kit: one hit, one To Kill DR, no question.
    const sk = bed(gun('ge.AT37L', tank), { asl: false, dice: [3, 3, 6, 6, 6, 6] });
    const r = act(sk.engine, sk.state, { type: 'fire.ordnance', shot: shotOf(sk.engine, sk.state, 'g', 'uN7', 'VTT') });
    expect(sk.engine.currentDecision(r.state)!.kind).not.toBe(MULTIPLE_HIT_DECISION);
    expect(evs(r, MULTIPLE_HIT_EVENT)).toEqual([]);
  });
});

describe('Multiple Hits on the Vehicle Target Type (ASLRB C3.8, C3.9)', () => {
  it('two To Kill DR, the second hit placed by the first DR; the firer uses either; then the turn goes on', () => {
    // TH 3+3 (hull, doubles); TK DR 5+4 (its colored die above the white: the second hit on the hull); TK DR 2+1.
    const { engine, state } = bed(gun('ge.AT37L', tank), { dice: [3, 3, 5, 4, 2, 1] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: shotOf(engine, state, 'g', 'uN7', 'VTT') });
    const d = engine.currentDecision(r.state)!;
    expect(d.kind).toBe(MULTIPLE_HIT_DECISION);
    expect(d.owner).toBe('ge');
    const q = d.data as unknown as MultipleHitQuestion;
    expect(q.stage).toBe('pick');
    expect(q.options.map((o) => o.dice)).toEqual([[5, 4], [2, 1]]);
    expect(q.options.every((o) => o.location)).toBe(true);
    expect(engine.legalActions(r.state, 'ge').map((x) => x['pick'])).toEqual(['first', 'second']);
    expect(engine.validate(r.state, { type: 'multipleHit.choose', pick: 'keep', side: 'ge', decisionId: d.id } as Action)).toBeTruthy();
    const r2 = act(engine, r.state, { type: 'multipleHit.choose', pick: 'second' });
    expect(evs(r2, MULTIPLE_HIT_EVENT)).toEqual([{ weapon: 'g', target: 'uN7', targetType: 'VTT', dice: [[5, 4], [2, 1]], used: 1 }]);
    // The To Kill uses the second DR.
    expect(evs(r2, 'sk3.toKill').map((x) => x['dr'])).toEqual([[2, 1]]);
    // Nothing left over: the Gun fires again in the Germans' next Player Turn, at the same tank.
    const s = advanceTo(engine, r2.state, 'PFPh', 'ge');
    expect(s.turn).toBe(2);
    expect(engine.currentDecision(s)!.kind).toBe('phase');
    expect(shotOf(engine, s, 'g', 'uN7', 'VTT')).toBeTruthy();
  });

  it('a first hull hit vs a Hull Down target: no To Kill DR, no second hit (Q&A C3.8 & D4.2)', () => {
    // The T-34 beneath a trench in N5 is Hull Down to all; the Gun two hexes off; TH 3+3 places the hit on the hull.
    const g = hdBed({ pieces: [{ id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN7' }, { id: 'g', def: 'ge.AT37L', side: 'ge', heldBy: 'c', tags: { ca: 0 } }], counters: { 'ge.AT37L': AT37L }, dice: [3, 3, 6, 6, 6, 6] });
    const shot = vttShot(g.engine, g.state, 'g', 'uN5') as unknown as OrdnanceShot;
    const r = act(g.engine, g.state, { type: 'fire.ordnance', shot });
    let st = r.state;
    // The owner's Hull Down or TEM choice where the hex has TEM: Hull Down.
    if (g.engine.currentDecision(st)!.kind === HD_CHOICE_DECISION) st = act(g.engine, st, { type: 'hd.choose', choice: 'hd' }).state;
    expect(g.engine.currentDecision(st)!.kind).not.toBe(MULTIPLE_HIT_DECISION);
  });

  it('at the deadline the better To Kill result is used', () => {
    const { engine, state } = bed(gun('ge.AT37L', tank), { dice: [3, 3, 5, 4, 2, 1] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: shotOf(engine, state, 'g', 'uN7', 'VTT') });
    const d = engine.currentDecision(r.state)!;
    const auto = engine.ruleset.autoResolvers.get(MULTIPLE_HIT_DECISION)!.map((x) => x.resolve(engine.env(r.state), d, 'timeout')).find(Boolean) as Action;
    const q = d.data as unknown as MultipleHitQuestion;
    expect(auto['pick']).toBe(q.options[1]!.rank > q.options[0]!.rank ? 'second' : 'first');
  });
});

describe('Multiple Hits on the Infantry Target Type (ASLRB C3.8; Q&A A14.1 & C3.8)', () => {
  it('the firer may keep the first IFT DR and roll no second', () => {
    // TH 3+3 at two hexes (Case L -1): Final 5 vs TH 8, a hit, no CH. IFT DR 4+2.
    const { engine, state } = bed(gun('ge.AT37L', squad), { dice: [3, 3, 4, 2] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: shotOf(engine, state, 'g', 'uN7', 'ITT') });
    const d = engine.currentDecision(r.state)!;
    expect(d.kind).toBe(MULTIPLE_HIT_DECISION);
    const q = d.data as unknown as MultipleHitQuestion;
    expect(q.stage).toBe('roll');
    expect(q.options).toHaveLength(1);
    expect(q.options[0]!.dice).toEqual([4, 2]);
    expect(engine.legalActions(r.state, 'ge').map((x) => x['pick'])).toEqual(['roll', 'keep']);
    const r2 = act(engine, r.state, { type: 'multipleHit.choose', pick: 'keep' });
    expect(evs(r2, MULTIPLE_HIT_EVENT)[0]).toMatchObject({ used: 0, declined: true, dice: [[4, 2]] });
    expect(evs(r2, 'test.dr').filter((x) => x['kind'] === 'IFT').map((x) => x['total'])).toEqual([6]);
  });

  it('rolled, the firer uses either DR, and both are Original IFT DR for the enemy SAN', () => {
    const { engine, state } = bed(gun('ge.AT37L', squad), { dice: [3, 3, 4, 2, 1, 1] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: shotOf(engine, state, 'g', 'uN7', 'ITT') });
    const r2 = act(engine, r.state, { type: 'multipleHit.choose', pick: 'roll' });
    const d = engine.currentDecision(r2.state)!;
    expect(d.kind).toBe(MULTIPLE_HIT_DECISION);
    const q = d.data as unknown as MultipleHitQuestion;
    expect(q.stage).toBe('pick');
    expect(q.options.map((o) => o.dice)).toEqual([[4, 2], [1, 1]]);
    expect(q.options.every((o) => o.groups?.length)).toBe(true);
    const r3 = act(engine, r2.state, { type: 'multipleHit.choose', pick: 'first' });
    expect(evs(r3, MULTIPLE_HIT_EVENT)[0]).toMatchObject({ used: 0, dice: [[4, 2], [1, 1]] });
    expect(evs(r3, 'test.dr').filter((x) => x['kind'] === 'IFT').map((x) => x['total']).sort()).toEqual([2, 6]);
  });
});
