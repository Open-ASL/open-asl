import { describe, expect, it } from 'vitest';
import type { Engine, GameEvent, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, inCoveredArc, nearestSpine, piecesModule, statics, turnModule, type CounterDef, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { maIllegal } from '../../src/sk3/vehicleFire';
import { vehicleCannotBegin } from '../../src/sk3/vehicleMove';
import { COUNTERS, TABLES, act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * What a To Kill or Area Target Type result does to a vehicle in full ASL beyond the Starter Kit's wreck (ASLRB C7.6, C7.7,
 * D5.5, D5.6, D5.7, C7.42):
 * - "Any Final To Kill DR ≤ half of the Final TK# of a vehicle target turns that vehicle into a burning wreck ... The PRC of
 *   any vehicle which becomes a burning wreck are eliminated with no chance to roll for survival" (C7.6); a red CS# is -1 to
 *   that DR (C7.7 note A, D5.7);
 * - after any other elimination, "If ... the vehicle's owner makes a Final DR ≤ its CS#, a vehicle-crew counter is placed
 *   beneath the wreck" in Hazardous Movement for the phase (D5.6), +1 if it was Shocked or Stunned (D5.34);
 * - "An immediate TC is required of the non-Shocked, non-Stunned Inherent crew of a vehicle ... that becomes immobilized by
 *   any non-CC attack", failure placing the crew beneath an Abandoned vehicle (D5.5);
 * - Shock and Unconfirmed Kill roll for recuperation "At the end of the next RPh" (C7.42).
 * Board u, open ground.
 */

const MODS: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const RU_GE: Partial<ScenarioDef> = { firstSide: 'ru', sides: [{ side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }, { side: 'ge', name: 'German', nationality: 'ge', elr: 3 }] };
const GE_RU: Partial<ScenarioDef> = { ...RU_GE, firstSide: 'ge' };

/** The vehicular crews (A1.123: 1-2-7 and 1-2-8), and the CS# the fixture vehicles carry on their counters. */
const crew = (id: string, morale: number): CounterDef => ({ id, nationality: id.slice(0, 2), kind: 'crew', quality: 'E', fp: 1, range: 2, morale, brokenMorale: morale, selfRally: true, assaultFire: false, elrExempt: true }) as CounterDef;
const counters = (extra: Record<string, Partial<CounterDef>> = {}): Record<string, CounterDef> => ({
  'ge.127c': crew('ge.127c', 7),
  'ge.128c': crew('ge.128c', 8),
  'ru.127c': crew('ru.127c', 7),
  'ge.pzivf2': { ...COUNTERS['ge.pzivf2']!, cs: 6, ...extra['ge.pzivf2'] } as CounterDef,
  'ru.T34M43': { ...COUNTERS['ru.T34M43']!, cs: 5, ...extra['ru.T34M43'] } as CounterDef,
});

// The MG's AP To Kill number is 11 here, so against the PzKpfw IVF2's front hull (6) the Final Kill Number is 5 (as
// `mgVehicles.test.ts`). The AT Gun's is 20 (Case D adds nothing at 3 hexes).
const tables = {
  toHit: ((def, tt, range) => (def.type === 'MG' ? (tt === 'VTT' && range >= 1 && range <= 12 ? { black: 10, ch: 0, red: 10, chRed: 0 } : null) : TABLES.toHit(def, tt, range))) as typeof TABLES.toHit,
  toKill: ((def, ammo, range) => (def.type === 'MG' ? (ammo === 'AP' ? 11 : null) : def.type === 'AT' && ammo === 'AP' ? 20 : TABLES.toKill(def, ammo, range))) as typeof TABLES.toKill,
};

const ev = (events: GameEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const created = (events: GameEvent[]) => ev(events, 'piece.created').map((p) => p['piece'] as { id: string; defId: string; side: string; loc: { hex?: string }; tags: Record<string, unknown> });

/** A Russian squad with a LMG in uK5 shoots at a PzKpfw IVF2 facing it in uK8 (front hull on a colored dr ≥ the white). */
function mgShot(dice: number[], opts: { pz?: Partial<CounterDef>; tags?: Record<string, unknown>; modules?: RuleModule[] } = {}) {
  const { engine, state } = makeEngine({ board: 'u', scenario: RU_GE, modules: opts.modules ?? MODS, tables, startPhase: 'PFPh', dice, counters: counters({ 'ge.pzivf2': opts.pz ?? {} }), pieces: [
    { id: 'q', def: 'ru.447', side: 'ru', hex: 'uK5' },
    { id: 'm', def: 'ru.LMG', side: 'ru', heldBy: 'q' },
    { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uK8', tags: { vca: 0, ca: 0, ...opts.tags } },
  ] });
  return { engine, ...act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'm', target: 'uK8', targetType: 'VTT' } }) };
}

describe('The burning wreck (ASLRB C7.6, C7.7 note A, D5.7)', () => {
  it('a Final To Kill DR at most half the Final TK# burns the wreck and its crew dies with it: no Crew Survival DR', () => {
    const t = mgShot([2, 3, 1, 1, 1, 1]);
    expect(ev(t.events, 'sk3.toKill')[0]).toMatchObject({ finalTk: 5, result: 'kill' });
    expect(t.state.pieces['pz']!.tags).toMatchObject({ wreck: true, burning: true });
    expect(ev(t.events, 'asl.wreck.burning')[0]).toMatchObject({ vehicle: 'pz', rule: 'tk', dr: 2, limit: 5 });
    expect(ev(t.events, 'asl.vehicle.crewSurvival')).toHaveLength(0);
    expect(created(t.events)).toHaveLength(0);
  });

  it('a red CS# is -1 to that DR for Burning Wreck purposes only: a 3 against a Final TK# of 5 burns it', () => {
    const plain = mgShot([2, 3, 1, 2, 6, 6]);
    expect(plain.state.pieces['pz']!.tags['burning']).toBeUndefined();
    const red = mgShot([2, 3, 1, 2], { pz: { csRed: true } });
    expect(red.state.pieces['pz']!.tags).toMatchObject({ wreck: true, burning: true });
    expect(ev(red.events, 'asl.wreck.burning')[0]).toMatchObject({ dr: 3, limit: 5, redCs: true });
  });

  it('the Starter Kit has no burning wreck and no Crew Survival', () => {
    const sk = mgShot([2, 3, 1, 1, 1, 1], { modules: SK });
    expect(sk.state.pieces['pz']!.tags['burning']).toBeUndefined();
    expect(created(sk.events)).toHaveLength(0);
  });

  it('a FT Original To Kill DR of 2 always destroys and burns (C7.344); never in the Starter Kit', () => {
    const asl = makeEngine({ board: 'u', modules: MODS, pieces: [] });
    expect(asl.engine.env(asl.state).query('ft.vsAfv.autoKill', { dr: 2 }, false)).toBe(true);
    expect(asl.engine.env(asl.state).query('ft.vsAfv.autoKill', { dr: 3 }, false)).toBe(false);
    const sk = makeEngine({ board: 'u', modules: SK, pieces: [] });
    expect(sk.engine.env(sk.state).query('ft.vsAfv.autoKill', { dr: 2 }, false)).toBe(false);
  });
});

describe('Crew Survival (ASLRB D5.6, D5.34, D5.8)', () => {
  it('a DR ≤ the CS# puts the vehicular crew beneath the wreck, its MF spent, in Hazardous Movement for the phase', () => {
    // To Kill 1+2 = 3: a wreck, not burning; Crew Survival 3+3 = 6 ≤ CS 6.
    const t = mgShot([2, 3, 1, 2, 3, 3]);
    expect(t.state.pieces['pz']!.tags['wreck']).toBe(true);
    expect(ev(t.events, 'asl.vehicle.crewSurvival')[0]).toMatchObject({ vehicle: 'pz', cs: 6, drm: 0, survived: true });
    const [c] = created(t.events);
    // The crew morale 8 picks the 1-2-8 (A1.123).
    expect(c).toMatchObject({ defId: 'ge.128c', side: 'ge', loc: { hex: 'uK8' } });
    expect(t.state.pieces[c!.id]!.tags['bailedOut']).toBeDefined();
    // It did not fire and was no moving target: no fire marker (D5.8).
    expect(t.state.pieces[c!.id]!.tags['fire']).toBeUndefined();
  });

  it('a DR above the CS# loses the crew; a Shocked or Stunned crew adds one (D5.34)', () => {
    expect(created(mgShot([2, 3, 1, 2, 4, 3]).events)).toHaveLength(0);
    const shocked = mgShot([2, 3, 1, 2, 3, 3], { tags: { shock: 'shock' } });
    expect(ev(shocked.events, 'asl.vehicle.crewSurvival')[0]).toMatchObject({ drm: 1, survived: false });
    const plus1 = mgShot([2, 3, 1, 2, 3, 3], { tags: { stun: 'plus1' } });
    expect(ev(plus1.events, 'asl.vehicle.crewSurvival')[0]).toMatchObject({ drm: 1, survived: false });
  });

  it('a lower-case cs# gives the crew no Crew Survival DR', () => {
    const t = mgShot([2, 3, 1, 2, 1, 1], { pz: { csPassengersOnly: true } });
    expect(ev(t.events, 'asl.vehicle.crewSurvival')[0]).toMatchObject({ noChance: true });
    expect(created(t.events)).toHaveLength(0);
  });

  it('the survivor is out of Hazardous Movement as the phase ends, and moves and fires in the next Player Turn', () => {
    const t = mgShot([2, 3, 1, 2, 3, 3]);
    const id = created(t.events)[0]!.id;
    let s = until(t.engine, t.state, 'MPh');
    expect(s.pieces[id]!.tags['bailedOut']).toBeUndefined();
    s = until(t.engine, s, 'PFPh', 'ge');
    expect(s.pieces[id]!.loc).toMatchObject({ hex: 'uK8' });
    expect(t.engine.legalActions(s, 'ge').some((a) => a.type === 'fire' && JSON.stringify(a).includes(id))).toBe(true);
    s = until(t.engine, s, 'MPh', 'ge');
    expect(t.engine.legalActions(s, 'ge').some((a) => a.type === 'move.start' && (a['units'] as string[]).includes(id))).toBe(true);
  });
});

/** The spine a Gun in `gunHex` must point at to cover `target`. */
function spineFor(engine: Engine, state: GameState, gunHex: string, target: string): number {
  const map = statics(engine.env(state)).map;
  if (inCoveredArc(map.hex(gunHex)!.cube, 0, map.hex(target)!.cube)) return 0;
  return nearestSpine(map.hex(gunHex)!.cube, 0, map.hex(target)!.cube)!;
}

/** A German 75L AT Gun in uK5 fires AP at a T-34 facing it in uK8; `t34` its tags. */
function gunShot(dice: number[], t34: Record<string, unknown> = {}, modules = MODS) {
  const pieces = (ca: number): PieceSpec[] => [
    { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uK5' },
    { id: 'at', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca } },
    { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'uK8', tags: { vca: 0, ca: 0, ...t34 } },
  ];
  const opts = { board: 'u', scenario: GE_RU, modules, tables, startPhase: 'PFPh', counters: counters() };
  const probe = makeEngine({ ...opts, pieces: pieces(0) });
  const { engine, state } = makeEngine({ ...opts, dice, pieces: pieces(spineFor(probe.engine, probe.state, 'uK5', 'uK8')) });
  return { engine, ...act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'at', target: 'uK8', targetType: 'VTT', ammo: 'AP' } }) };
}

describe('The Immobilization TC (ASLRB D5.5)', () => {
  // The Final TK# against the T-34's front hull (11): 20 - 11 = 9. To Hit 2+3: hull (colored ≥ white).
  const finalTk = () => ev(gunShot([2, 3, 6, 5]).events, 'sk3.toKill')[0]!['finalTk'] as number;

  it('a To Kill DR equal to the Final TK# on the hull Immobilizes: the crew takes a TC at once and stays on a pass', () => {
    const tk = finalTk();
    expect(tk).toBe(9);
    // TK 4+5 = 9: Immobilized; TC 4+4 = 8 ≤ crew morale 8.
    const t = gunShot([2, 3, 4, 5, 4, 4]);
    expect(t.state.pieces['t']!.tags['immob']).toBe(true);
    expect(ev(t.events, 'asl.vehicle.immobilizationTc')[0]).toMatchObject({ vehicle: 't', why: 'immobilized', passed: true });
    expect(t.state.pieces['t']!.tags['abandoned']).toBeUndefined();
    expect(t.state.pieces['t']!.tags['immobTcDue']).toBeUndefined();
  });

  it('failing it places the crew beneath the vehicle, which is Abandoned: it may not fire, and its weapons are greyed with the reason', () => {
    const t = gunShot([2, 3, 4, 5, 5, 5]);
    expect(ev(t.events, 'asl.vehicle.immobilizationTc')[0]).toMatchObject({ passed: false });
    expect(t.state.pieces['t']!.tags['abandoned']).toBe(true);
    const [c] = created(t.events);
    expect(c).toMatchObject({ defId: 'ru.127c', side: 'ru', loc: { hex: 'uK8' } });
    expect(t.state.pieces[c!.id]!.tags['bailedOut']).toBeDefined();
    // The Abandoned T-34 has no crew to fire or move (D5.41), now or in its own Player Turn.
    const env = t.engine.env(t.state);
    expect(maIllegal(env, { weapon: 't', target: 'uK5', targetType: 'VTT' }, 'final')).toMatch(/Abandoned.*D5\.41/);
    const s = until(t.engine, t.state, 'MPh', 'ru');
    expect(vehicleCannotBegin(t.engine.env(s), 't')).toMatch(/Abandoned/);
    expect(s.pieces['t']!.tags['abandoned']).toBe(true);
    expect(s.pieces[c!.id]!.tags['bailedOut']).toBeUndefined();
  });

  it('a Stunned crew takes no TC; nor does a CC Immobilization', () => {
    const t = gunShot([2, 3, 4, 5, 5, 5], { stun: 'fresh' });
    expect(t.state.pieces['t']!.tags['immob']).toBe(true);
    expect(ev(t.events, 'asl.vehicle.immobilizationTc')).toHaveLength(0);
  });

  it('an already Immobilized vehicle hit without effect takes it when an Original DR of 5 would have destroyed it', () => {
    // TK 5+6 = 11 > 9 + 1: no effect; 5 < 9 would have destroyed it. TC 3+3 passes.
    const t = gunShot([2, 3, 5, 6, 3, 3], { immob: true });
    expect(ev(t.events, 'sk3.toKill')[0]).toMatchObject({ result: 'none' });
    expect(ev(t.events, 'asl.vehicle.immobilizationTc')[0]).toMatchObject({ why: 'wouldHave', passed: true });
    // A mobile one: no TC.
    expect(ev(gunShot([2, 3, 5, 6, 3, 3]).events, 'asl.vehicle.immobilizationTc')).toHaveLength(0);
  });

  it('the Starter Kit takes no TC', () => {
    const t = gunShot([2, 3, 4, 5, 5, 5], {}, SK);
    expect(t.state.pieces['t']!.tags['immob']).toBe(true);
    expect(t.state.pieces['t']!.tags['abandoned']).toBeUndefined();
    expect(created(t.events)).toHaveLength(0);
  });
});

describe('Shock and Unconfirmed Kill recuperation at the end of the RPh (ASLRB C7.42)', () => {
  const shocked = (tag: string, modules = MODS) =>
    makeEngine({ board: 'u', scenario: RU_GE, modules, tables, startPhase: 'CCPh', dice: Array(40).fill(5), counters: counters(), pieces: [
      { id: 'q', def: 'ru.447', side: 'ru', hex: 'uK5' },
      { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uK8', tags: { vca: 0, ca: 0, shock: tag } },
    ] });

  it('full ASL rolls as the RPh ends, not as it begins; a UK that fails is a wreck with no Crew Survival DR', () => {
    const { engine, state } = shocked('uk');
    let s = until(engine, state, 'RPh');
    expect(s.pieces['pz']!.tags['shock']).toBe('uk');
    const res = engine.submit(s, engine.legalActions(s, engine.currentDecision(s)!.owner).find((a) => a.type === 'endPhase')!);
    s = until(engine, res.state, 'PFPh');
    expect(s.pieces['pz']!.tags['wreck']).toBe(true);
    expect(s.pieces['pz']!.tags['burning']).toBeUndefined();
    expect(Object.values(s.pieces).filter((p) => p.defId.endsWith('c') && p.side === 'ge')).toHaveLength(0);
  });

  it('the Starter Kit rolls as the RPh begins (SK4 3.1 g)', () => {
    const { engine, state } = shocked('shock', SK);
    const s = until(engine, state, 'RPh');
    expect(s.pieces['pz']!.tags['shock']).toBe('uk');
  });
});

/** Pass every decision until `phase` (of `attacker`'s Player Turn, if given) has begun. */
function until(engine: Engine, state: GameState, phase: string, attacker?: string): GameState {
  let s = state;
  for (let guard = 0; guard < 400; guard++) {
    if (s.phase === phase && (!attacker || s.attacker === attacker) && engine.currentDecision(s)?.kind === 'phase') return s;
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick = ['defPass', 'defRofDecline', 'rout.volBreakDone', 'rout.stay', 'cc.arranged', 'endPhase'].map((x) => legal.find((a) => a.type === x)).find(Boolean) ?? legal.find((a) => a.type === 'cc.declare' && (a['attacks'] as unknown[]).length === 0) ?? legal[0];
    if (!pick) throw new Error(`cannot pass ${d.kind} (${d.owner}) in ${s.phase}`);
    s = engine.submit(s, pick).state;
  }
  throw new Error(`never reached ${phase}`);
}
