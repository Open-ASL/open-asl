import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import {
  OBA_AR_ACTION,
  OBA_CANCEL_ACTION,
  OBA_FFEC_REMOVE_ACTION,
  OBA_FFEC_SR_ACTION,
  OBA_LEAVE_ACTION,
  convertIllegal,
  correctIllegal,
  ffeCSrIllegal,
  obaContactIllegal,
  obaFp,
  hasShellhole,
  terrainOf,
  OBA_CONTACT_ACTION,
  OBA_CONVERT_ACTION,
  OBA_CORRECT_ACTION,
  OBA_STATE_EVENT,
  CZ_DEF,
  CZ_DEF_ID,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  batteryState,
  blastArea,
  driftChains,
  ffeColumn,
  harassFp,
  missionIllegal,
  obaBattery,
  seesBase,
  obaBeatKinds,
  obaSmokeBarred,
  obaStamp,
  piecesModule,
  posOf,
  presentationMs,
  preRegUsable,
  smoke58Counters,
  turnModule,
  type BatteryState,
  type CounterDef,
  type HexTerrainSpec,
  type ObaBatteryDef,
  type ObaFfe,
  type ObaMissionType,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { seatStream, seatView, testFire } from './helpers';

/*
 * Rocket OBA (ASLRB C1.9): "No SR is placed nor is a FFE subject to Correction. Rocket OBA never receives more than one
 * Fire Mission per battery. Rocketry is inaccurate and consequently never gets the benefit of an Accuracy dr; Error is
 * automatic (although Extent of Error may be halved by Pre-Registered Fire). After gaining Battery Access, the firer merely
 * places his AR (1.21 applies), rolls for Error, and places his FFE. Rocket OBA has the same Blast Area as Harassing Fire
 * but is resolved with full FP. Rocket OBA cannot use Harassing Fire, Barrage, IR or SMOKE."
 *
 * The map (board y, open ground but): woods in N4-N6, a stone building in H5. The German 150mm rocket battery's Observer is
 * in K5. A Russian squad stands in M5, another in M8; German squads in L5 and F5.
 */
const testOba: RuleModule = {
  id: 'test.rocketOba',
  install(r) {
    r.action<Action & { battery: string; patch: Partial<BatteryState> }>({
      type: 'test.obaState',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit(OBA_STATE_EVENT, { battery: a.battery, state: { ...batteryState(ctx, a.battery), ...a.patch } });
      },
    });
    r.action<Action & { force: string; dir?: number }>({
      type: 'test.wind',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit('asl.wind.set', { wind: { force: a.force, ...(a.dir !== undefined ? { dir: a.dir } : {}) }, reason: 'test' });
      },
    });
  },
};
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules];
const RADIO = (nat: string, n: number): CounterDef => ({ id: `${nat}.Radio`, nationality: nat, kind: 'sw', type: 'Radio', fp: 0, range: 0, pp: 1, repair: 1, removeOnRepair6: true, contact: { steps: [{ n }] } }) as unknown as CounterDef;
const COUNTERS: Record<string, CounterDef> = { 'ge.Radio': RADIO('ge', 8), 'ru.Radio': RADIO('ru', 7), [CZ_DEF_ID]: CZ_DEF };
const BATTERIES: ObaBatteryDef[] = [
  { id: 'ge-105', side: 'ge', caliber: 150, radio: 'ge.Radio', rocket: true },
  { id: 'ru-122', side: 'ru', caliber: 122, radio: 'ru.Radio' },
];
const TERRAIN: Record<string, HexTerrainSpec> = {
  yN4: { terrain: 'woods' },
  yN5: { terrain: 'woods' },
  yN6: { terrain: 'woods' },
  yH5: { terrain: 'building-stone' },
};
const PIECES: PieceSpec[] = [
  { id: 'L', def: 'ge.L91', side: 'ge', hex: 'yK5' },
  { id: 'gRadio', def: 'ge.Radio', side: 'ge', heldBy: 'L' },
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yK5' },
  { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yF5' },
  { id: 'g3', def: 'ge.467', side: 'ge', hex: 'yL5' },
  { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yM5' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yM8' },
  { id: 'Lr', def: 'ru.L91', side: 'ru', hex: 'yF9' },
  { id: 'rRadio', def: 'ru.Radio', side: 'ru', heldBy: 'Lr' },
];
function bed(opts: { phase?: string; pieces?: PieceSpec[]; batteries?: ObaBatteryDef[]; seed?: string; ssr?: ScenarioDef['ssr']; dice?: number[] } = {}) {
  const scenario: Partial<ScenarioDef> = {
    date: '20 September 1942',
    month: 9,
    firstSide: 'ge',
    sides: [
      { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
      { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
    ],
    ssr: [{ module: 'oba', params: { batteries: opts.batteries ?? BATTERIES } as unknown as Record<string, unknown>, text: '' }, ...(opts.ssr ?? [])],
  };
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, testOba], startPhase: opts.phase ?? 'PFPh', counters: COUNTERS, terrain: TERRAIN, seed: opts.seed ?? 'rocketOba', ...(opts.dice ? { dice: opts.dice } : {}) });
}
const ofType = (events: LoggedEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const st = (engine: Engine, s: GameState, id = 'ge-105') => batteryState(engine.env(s), id);
const ffeAt = (engine: Engine, s: GameState, hex: string, type: ObaMissionType, stage: ObaFfe['stage'] = 1): ObaFfe => ({ at: posOf(engine.env(s), hex), stage, type });
const patch = (engine: Engine, s: GameState, p: Partial<BatteryState>, id = 'ge-105') => act(engine, s, { type: 'test.obaState', battery: id, patch: p } as unknown as Action);
const legalOf = (engine: Engine, s: GameState, side: string, type: string) => engine.legalActions(s, side).filter((a) => a.type === type) as unknown as Record<string, unknown>[];
const refusal = (engine: Engine, s: GameState, a: Record<string, unknown>) => engine.validate(s, { side: engine.currentDecision(s)!.owner, decisionId: engine.currentDecision(s)!.id, ...a } as unknown as Action);
/** A FFE of `type` on `hex` whose battery may no longer attempt Contact this phase: resolved as the action ends. */
function placed(type: ObaMissionType, opts: Parameters<typeof bed>[0] & { hex?: string; stage?: ObaFfe['stage'] } = {}) {
  const { engine, state } = bed(opts);
  const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(engine.env(state)), ffe: ffeAt(engine, state, opts.hex ?? 'yM5', type, opts.stage ?? 1) });
  return { engine, state, t };
}
function until(engine: Engine, state: GameState, phase: string, attacker?: string): GameState {
  let s = state;
  for (let guard = 0; guard < 400; guard++) {
    if (s.phase === phase && (!attacker || s.attacker === attacker)) return s;
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick = ['rout.volBreakDone', 'defPass', 'move.end', 'cc.declare', 'endPhase'].map((t) => legal.find((a) => a.type === t && (t !== 'cc.declare' || (a['attacks'] as unknown[]).length === 0))).find(Boolean) ?? legal.find((a) => !a.type.startsWith('asl.oba.'))!;
    s = engine.submit(s, pick).state;
  }
  throw new Error(`never reached ${phase}`);
}
const morale = (engine: Engine, s: GameState, unit: string) => engine.env(s).query('unit.morale', { unit }, 7);
const counters = (s: GameState, hex: string) => smoke58Counters(s.hexMarkers[hex]);
const ffeDrs = (events: LoggedEvent[]) => events.filter((e) => e.type === 'dice.rolled' && /^FFE DR/.test(String((e.payload as { label: string }).label)));


/** The battery with Contact and Access, its Observer L, at the AR step of the phase. */
function ready(opts: Parameters<typeof bed>[0] & { patch?: Partial<BatteryState> } = {}) {
  const { engine, state } = bed(opts);
  const env = engine.env(state);
  const t = patch(engine, state, { contact: true, access: true, observer: 'L', black: 7, red: 0, drawn: ['black'], tried: obaStamp(env), step: { at: obaStamp(env), kind: 'ar' }, ...opts.patch });
  return { engine, state: t.state };
}

describe('Rocket OBA: its Fire Mission (C1.9)', () => {
  it('HE only: Harassing Fire, SMOKE and WP are refused with the C1.9 reason', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-105')!;
    expect(missionIllegal(env, def, 'he')).toBeNull();
    for (const m of ['harass', 'smoke', 'wp']) expect(missionIllegal(env, def, m)).toMatch(/Rocket OBA cannot use Harassing Fire, Barrage, IR or SMOKE \(ASLRB C1\.9\)/);
    // A conventional battery beside it keeps its choices.
    expect(missionIllegal(env, obaBattery(env, 'ru-122')!, 'harass')).toBeNull();
  });

  it('the AR is offered on every hex with no separate direct-FFE choice; a direct type other than HE is refused', () => {
    const { engine, state } = ready();
    const ars = legalOf(engine, state, 'ge', OBA_AR_ACTION);
    expect(ars.length).toBeGreaterThan(100);
    expect(ars.every((a) => a['direct'] === undefined)).toBe(true);
    expect(refusal(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM5', direct: 'harass' })).toMatch(/C1\.9/);
    expect(refusal(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM5' })).toBeNull();
  });
});

describe('Rocket OBA: AR, automatic Error, FFE (C1.9)', () => {
  it('no Accuracy dr, the Error DR always, a FFE:1 where it lands (no SR): 19 hexes at the full 150mm FP', () => {
    const { engine, state } = ready();
    const t = act(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM5' } as unknown as Action);
    const acc = ofType(t.events, 'asl.oba.accuracy')[0]!;
    expect(acc).toMatchObject({ dr: null, ok: false, impossible: 'rocket', direct: 'he' });
    expect(t.events.some((e) => e.type === 'dice.rolled' && /^Accuracy dr/.test(String((e.payload as { label: string }).label)))).toBe(false);
    const err = ofType(t.events, 'asl.oba.error')[0]!;
    expect(err).toBeDefined();
    expect(ofType(t.events, 'asl.oba.sr')).toHaveLength(0);
    const ffe = ofType(t.events, 'asl.oba.ffe')[0]!;
    expect(ffe).toMatchObject({ type: 'he', stage: 1, from: 'direct', rocket: true });
    expect(ffe['at']).toEqual(err['to']);
    // C1.9: "the same Blast Area as Harassing Fire but is resolved with full FP".
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    expect(fire).toMatchObject({ type: 'he', rocket: true });
    const area = fire['area'] as string[];
    expect(area.length).toBe(blastArea(engine.env(t.state), err['to'] as never, 'harass').length);
    expect(area.length).toBeGreaterThan(7);
    expect((fire['hexes'] as { column: number; ch: boolean }[]).every((h) => h.ch || h.column === obaFp(150).fp)).toBe(true);
    expect(obaFp(150).fp).toBe(30);
    const after = st(engine, t.state);
    expect(after.ffe).toMatchObject({ stage: 2, type: 'he', rocket: true });
    expect(after.sr).toBeUndefined();
    expect(after.missions).toBe(1);
    // The beats: the rounds ripple at the rocket's own pace, so the server's clock counts what the screens play.
    expect(obaBeatKinds({ type: 'asl.oba.ffeFire', payload: fire })).toContain('rocketImpact');
    expect(obaBeatKinds({ type: 'asl.oba.ffeFire', payload: fire })).not.toContain('ffeImpact');
  });

  it('in a Pre-Registered hex the Extent of Error is halved (FRU), and there is still no Accuracy dr', () => {
    const { engine, state } = ready({ patch: { preReg: { hexes: ['yM5'], fixed: true, observer: 'L' } } });
    const t = act(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM5' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ dr: null, impossible: 'rocket' });
    const err = ofType(t.events, 'asl.oba.error')[0]!;
    expect(err['halved']).toBe(true);
    expect(err['extent']).toBe(Math.ceil((err['dice'] as number[])[0]! / 2));
  });
});

describe('shellholes from a FFE (B2.1)', () => {
  it('an Original KIA of a ≥150mm Concentrated HE FFE (Rocket OBA\'s is one) leaves a shellhole in Open Ground; a smaller one does not', () => {
    for (const [caliber, shell] of [[150, true], [120, false]] as const) {
      const { engine, state } = bed({ batteries: [{ id: 'ge-105', side: 'ge', caliber, radio: 'ge.Radio', rocket: true }, BATTERIES[1]!] });
      engine.forceDice(1, 3);
      const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(engine.env(state)), ffe: { ...ffeAt(engine, state, 'yM5', 'he', 1), rocket: true } });
      const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
      expect((fire['hexes'] as { hex: string; kia: boolean }[])[0]).toMatchObject({ hex: 'yM5', kia: true });
      expect(hasShellhole(engine.env(t.state), 'yM5')).toBe(shell);
      expect(terrainOf(engine.env(t.state), 'yM5').id).toBe(shell ? 'shellholes' : 'open');
    }
  });
});

describe('Rocket OBA: no Correction, no SR, one Fire Mission (C1.9)', () => {
  it('its FFE:2 may be left or Cancelled, never Corrected; its FFE:C only removed: the SR and Convert are refused with C1.9', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const f2: ObaFfe = { ...ffeAt(engine, state, 'yM5', 'he', 2), rocket: true };
    const s = patch(engine, state, { contact: true, access: true, observer: 'L', black: 7, drawn: ['black'], tried: obaStamp(env), missions: 1, ffe: f2, step: { at: obaStamp(env), kind: 'options' } }).state;
    expect(correctIllegal(engine.env(s), 'ge', 'ge-105', null)).toMatch(/nor is a Rocket OBA FFE subject to Correction \(ASLRB C1\.9\)/);
    expect(legalOf(engine, s, 'ge', OBA_CORRECT_ACTION)).toHaveLength(0);
    expect(legalOf(engine, s, 'ge', OBA_CANCEL_ACTION)).toHaveLength(1);
    // The FFE:C: removal only.
    const fc: ObaFfe = { ...ffeAt(engine, state, 'yM5', 'he', 'C'), rocket: true };
    const c = patch(engine, state, { contact: true, access: true, observer: 'L', black: 7, drawn: ['black'], tried: obaStamp(env), missions: 1, ffe: fc, step: { at: obaStamp(env), kind: 'ffeC' } }).state;
    const cenv = engine.env(c);
    expect(ffeCSrIllegal(cenv, 'ge', 'ge-105')).toMatch(/No SR is placed for Rocket OBA \(ASLRB C1\.9\)/);
    expect(convertIllegal(cenv, 'ge', 'ge-105', 'he')).toMatch(/one Fire Mission per battery \(ASLRB C1\.9\)/);
    expect(legalOf(engine, c, 'ge', OBA_FFEC_SR_ACTION)).toHaveLength(0);
    expect(legalOf(engine, c, 'ge', OBA_CONVERT_ACTION)).toHaveLength(0);
    expect(legalOf(engine, c, 'ge', OBA_FFEC_REMOVE_ACTION)).toHaveLength(1);
  });

  it('once its Fire Mission is over the battery may make no further Contact; a conventional battery may', () => {
    const { engine, state } = bed();
    const s = patch(engine, state, { missions: 1 }).state;
    expect(obaContactIllegal(engine.env(s), 'ge', 'ge-105')).toMatch(/one Fire Mission per battery.*C1\.9/);
    expect(legalOf(engine, s, 'ge', OBA_CONTACT_ACTION)).toHaveLength(0);
    // While its FFE is still on the map the battery keeps calling (C1.22's Maintenance).
    const on = patch(engine, state, { missions: 1, ffe: { ...ffeAt(engine, state, 'yM5', 'he', 2), rocket: true } }).state;
    expect(obaContactIllegal(engine.env(on), 'ge', 'ge-105')).toBeNull();
  });

  it('into the next Player Turn: the FFE resolves, flips to FFE:C, is removed, the battery is spent, and the German units move and fire', () => {
    const { engine, state } = ready();
    let s = act(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM5' } as unknown as Action).state;
    expect(st(engine, s).ffe?.stage).toBe(2);
    s = until(engine, s, 'PFPh', 'ru');
    s = until(engine, s, 'DFPh', 'ge');
    s = until(engine, s, 'RPh', 'ge');
    s = until(engine, s, 'PFPh', 'ge');
    // The Fire Mission is over (its FFE resolved and gone): the battery is spent for the scenario.
    expect(st(engine, s).ffe).toBeUndefined();
    expect(st(engine, s).missions).toBe(1);
    expect(obaContactIllegal(engine.env(s), 'ge', 'ge-105')).toMatch(/C1\.9/);
    expect(legalOf(engine, s, 'ge', OBA_CONTACT_ACTION)).toHaveLength(0);
    // The German squads fire, then move.
    expect(legalOf(engine, s, 'ge', 'fire').length).toBeGreaterThan(0);
    s = until(engine, s, 'MPh', 'ge');
    expect(engine.legalActions(s, 'ge').some((a) => a.type.startsWith('move'))).toBe(true);
  });
});
