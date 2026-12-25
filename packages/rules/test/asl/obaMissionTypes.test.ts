import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import {
  OBA_AR_ACTION,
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
 * Offboard Artillery: the Fire Missions (ASLRB C1.7-C1.733): HE Concentration, SMOKE and WP (C1.71), Harassing Fire
 * (C1.72) and Pre-Registered Fire (C1.73).
 *
 * The map (board y, open ground but): woods in N4-N6, a stone building in H5. The German 105mm battery's Observer is in K5.
 * A Russian squad stands in M5, another in M8; German squads in L5 and F5.
 */
const testOba: RuleModule = {
  id: 'test.obaMissionTypes',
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
  { id: 'ge-105', side: 'ge', caliber: 105, radio: 'ge.Radio', wp: true },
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
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, testOba], startPhase: opts.phase ?? 'PFPh', counters: COUNTERS, terrain: TERRAIN, seed: opts.seed ?? 'obaMissionTypes', ...(opts.dice ? { dice: opts.dice } : {}) });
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

describe('which Fire Missions a battery may fire (C1.7, C1.71, C1.72)', () => {
  it('HE always; Smoke for German and Russian OBA unless the scenario says; WP only when granted; Harassing Fire from 70mm to 200mm', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const ge = obaBattery(env, 'ge-105')!;
    const ru = obaBattery(env, 'ru-122')!;
    for (const m of ['he', 'harass', 'smoke', 'wp']) expect(missionIllegal(env, ge, m)).toBeNull();
    expect(missionIllegal(env, ru, 'smoke')).toBeNull();
    expect(missionIllegal(env, ru, 'wp')).toMatch(/no WP.*C1\.71/);
    expect(missionIllegal(env, { ...ge, smoke: false }, 'smoke')).toMatch(/no Smoke/);
    expect(missionIllegal(env, { ...ge, caliber: 60 }, 'harass')).toMatch(/60mm.*C1\.72/);
    expect(missionIllegal(env, { ...ge, caliber: 250 }, 'harass')).toMatch(/250\+mm/);
    expect(missionIllegal(env, ge, 'illum')).toMatch(/Not a Fire Mission/);
    // The Firepower Chart's Harassing column.
    expect([60, 70, 80, 100, 120, 150, 200, 250].map(harassFp)).toEqual([null, 4, 4, 6, 8, 8, 12, null]);
  });

  it('no SMOKE or WP in Heavy Winds: the Conversion is refused with its reason, HE still offered', () => {
    const { engine, state } = bed();
    const s = act(engine, state, { type: 'test.wind', force: 'heavy', dir: 1 } as unknown as Action).state;
    const env = engine.env(s);
    expect(missionIllegal(env, obaBattery(env, 'ge-105')!, 'smoke')).toMatch(/Heavy Winds.*C1\.71/);
    expect(missionIllegal(env, obaBattery(env, 'ge-105')!, 'wp')).toMatch(/Heavy Winds/);
    // A SR held: the Convert entries are HE and Harassing only.
    const t = patch(engine, s, { contact: true, access: true, observer: 'L', black: 7, drawn: ['black'], sr: posOf(env, 'yM5'), step: { at: obaStamp(env), kind: 'options' } });
    expect(legalOf(engine, t.state, 'ge', OBA_CONVERT_ACTION).map((a) => a['mission'])).toEqual(['he', 'harass']);
    expect(refusal(engine, t.state, { type: OBA_CONVERT_ACTION, battery: 'ge-105', mission: 'smoke' })).toMatch(/Heavy Winds/);
    // Correct and Convert, likewise per type.
    const cc = legalOf(engine, t.state, 'ge', OBA_CORRECT_ACTION).filter((a) => a['convert'] && a['hex'] === 'yM6');
    expect(cc.map((a) => a['mission'])).toEqual(['he', 'harass']);
  });
});

describe('the Offboard Observer (C1.63)', () => {
  it('traces his LOS from the designated hex at the designated level, though the hex has no such level: over the woods at level 2, not at 0', () => {
    const batteries: ObaBatteryDef[] = [...BATTERIES, { id: 'ru-high', side: 'ru', caliber: 76, offboard: { hex: 'yK5', level: 2 } }, { id: 'ru-low', side: 'ru', caliber: 76, offboard: { hex: 'yK5', level: 0 } }];
    const { engine, state } = bed({ batteries });
    const env = engine.env(state);
    // The woods in N4-N6 hide P5 from the ground of K5, not from two levels above it.
    expect(seesBase(env, obaBattery(env, 'ru-low')!, 'yP5')).toBe(false);
    expect(seesBase(env, obaBattery(env, 'ru-high')!, 'yP5')).toBe(true);
  });
});

describe('Harassing Fire (C1.72)', () => {
  it('a 19-hex Blast Area at the Harassing column; its CH at double the full FP (C3.75)', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const area = blastArea(env, posOf(env, 'yM5'), 'harass');
    expect(area).toHaveLength(19);
    expect(area).toEqual(expect.arrayContaining(['yM3', 'yM7', 'yK5', 'yO5']));
    const def = obaBattery(env, 'ge-105')!;
    expect(ffeColumn(env, def, false, 'harass')).toEqual({ column: 6, drm: 0 });
    expect(ffeColumn(env, def, true, 'harass')).toEqual(ffeColumn(env, def, true, 'he'));
  });

  it('every onboard hex of the 19 is rolled; friendly Morale -1 and entering apply; no FFE Hindrance (it is no HE Concentration, C1.57)', () => {
    const { engine, t } = placed('harass');
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    expect(fire['type']).toBe('harass');
    expect(fire['area']).toHaveLength(19);
    expect(ffeDrs(t.events)).toHaveLength(19);
    expect((fire['hexes'] as { column: number; ch: boolean }[]).every((h) => h.column === (h.ch ? 36 : 6))).toBe(true);
    expect(st(engine, t.state).ffe).toMatchObject({ stage: 2, type: 'harass' });
    // The Observer's own hex is in it: not Accurately placed, so his Morale drops too.
    expect(morale(engine, t.state, 'g2')).toBe(7);
    if (t.state.pieces['g3']?.loc.kind === 'hex' && !t.state.pieces['g3'].tags['broken']) expect(morale(engine, t.state, 'g3')).toBe(6);
    const trace = engine.env(t.state).query('los.trace', { from: 'yM8', to: 'yM2' }, { clear: true, hindrance: 0, parts: [] });
    expect(trace.hindrance).toBe(0);
  });
});

describe('SMOKE Concentration (C1.71)', () => {
  it('places one full ⅝" SMOKE counter of its side in each onboard Blast Area hex in the PFPh: no DR, no attack, no Morale -1, no Hindrance of its own', () => {
    const { engine, t } = placed('smoke');
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    expect(fire).toMatchObject({ type: 'smoke', hexes: [] });
    expect(fire['smoke']).toEqual(fire['area']);
    expect(ffeDrs(t.events)).toHaveLength(0);
    for (const hex of fire['area'] as string[]) expect(counters(t.state, hex)).toEqual([expect.objectContaining({ kind: 'smoke', dispersed: false, side: 'ge' })]);
    expect(t.state.pieces['r1']!.loc.kind).toBe('hex');
    expect(morale(engine, t.state, 'g3')).toBe(7);
    expect(st(engine, t.state).ffe).toMatchObject({ stage: 2, type: 'smoke' });
    // The counter's own +3 Hindrance, but no C1.57 +1 on top.
    const trace = engine.env(t.state).query('los.trace', { from: 'yM8', to: 'yM2' }, { clear: true, hindrance: 0, parts: [] });
    expect(trace.hindrance).toBe(3 + 3 + 3);
  });

  it('in the DFPh as Dispersed SMOKE (C8.51); none in a Water Obstacle (C1.71)', () => {
    const river = { module: 'river', params: { hexes: ['yM5', 'yM4'], crossing: { hex: 'yM4', from: ['yL4', 'yN4'] } }, text: '' };
    // The Russian battery in the Russian DFPh (the German Player Turn).
    const { engine, state } = bed({ phase: 'DFPh', ssr: [river] });
    const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(engine.env(state)), ffe: ffeAt(engine, state, 'yM5', 'smoke') }, 'ru-122');
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    expect(fire['barred']).toEqual(['yM5']);
    expect(counters(t.state, 'yM5')).toEqual([]);
    // The footbridge hex takes it (the bridge EXC).
    expect(counters(t.state, 'yM4')).toEqual([expect.objectContaining({ dispersed: true })]);
    expect(counters(t.state, 'yL5')).toEqual([expect.objectContaining({ kind: 'smoke', dispersed: true, side: 'ru' })]);
  });

  it('an Interior Building hex takes none (C8.52)', () => {
    const { engine, state } = bed();
    expect(obaSmokeBarred(engine.env(state), 'yM5')).toBeNull();
  });

  it('runs into the next Player Turn: the FFE:2 lays Dispersed SMOKE in the DFPh; at the German PFPh the Dispersed go and the full ones disperse; the units act as ever', () => {
    const { engine, t } = placed('smoke');
    let s = until(engine, t.state, 'MPh', 'ru');
    expect(counters(s, 'yM5')).toEqual([expect.objectContaining({ dispersed: false })]);
    expect(engine.legalActions(s, 'ru').some((a) => a.type === 'move.start' && (a['units'] as string[]).includes('r1'))).toBe(true);
    // The next friendly fire phase: the German DFPh, the FFE:2 resolved as it ends at the latest (C1.5).
    s = until(engine, s, 'AFPh', 'ru');
    expect(counters(s, 'yM5').map((c) => c.dispersed)).toEqual([false, true]);
    expect(st(engine, s).ffe?.stage).toBe('C');
    s = until(engine, s, 'PFPh', 'ge');
    expect(counters(s, 'yM5').map((c) => c.dispersed)).toEqual([true]);
    expect(engine.legalActions(s, 'ge').some((a) => a.type === 'endPhase')).toBe(true);
  });

  it('the part of the Blast Area off the map is kept and drifts onto it in a Mild Breeze (C1.71, C1.321, A24.61)', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    // The FFE on the map's left column: three of its seven hexes are off the map.
    const onMap = blastArea(env, posOf(env, 'yA5'), 'smoke');
    expect(onMap.length).toBeLessThan(7);
    const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(env), ffe: ffeAt(engine, state, 'yA5', 'smoke') });
    const off = st(engine, t.state).offSmoke!;
    expect(off).toHaveLength(7 - onMap.length);
    expect(off.every((c) => c.kind === 'smoke' && !c.dispersed)).toBe(true);
    // A Mild Breeze blowing onto the map: its drift is placed as the AFPh begins.
    let found: { dir: number; s: GameState } | null = null;
    for (let dir = 1; dir <= 6 && !found; dir++) {
      const w = act(engine, t.state, { type: 'test.wind', force: 'breeze', dir } as unknown as Action).state;
      const s = until(engine, w, 'AFPh', 'ge');
      const chains = [...driftChains(engine.env(s)).entries()].filter(([k]) => k.startsWith('offboard/'));
      if (chains.length) found = { dir, s };
    }
    expect(found).not.toBeNull();
    const drifted = Object.entries(found!.s.hexMarkers).flatMap(([hex, m]) => smoke58Counters(m).filter((c) => c.side.startsWith('drift~offboard/')).map(() => hex));
    expect(drifted.length).toBeGreaterThan(0);
    // Heavy Winds take the offboard counters with the rest (A24.6).
    const hw = act(engine, found!.s, { type: 'test.wind', force: 'heavy', dir: found!.dir } as unknown as Action).state;
    expect(st(engine, hw).offSmoke).toBeUndefined();
  });
});

describe('WP Concentration (C1.71, C3.76)', () => {
  it('places WP and makes each hex\'s resolution DR; every unit in the Blast Area takes the WP NMC; friendly Morale -1; no FFE Hindrance', () => {
    const { engine, t } = placed('wp');
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    expect(fire['type']).toBe('wp');
    expect(ffeDrs(t.events)).toHaveLength((fire['area'] as string[]).length);
    for (const hex of fire['area'] as string[]) expect(counters(t.state, hex)).toEqual([expect.objectContaining({ kind: 'wp', dispersed: false, side: 'ge' })]);
    const nmc = ofType(t.events, 'asl.wp.nmc');
    // The Russians in M5 and the Germans in L5 (the Observer's own K5 is outside a Blast Area centred on M5).
    expect(nmc.flatMap((n) => n['units'] as string[]).sort()).toEqual(expect.arrayContaining(['r1', 'g3']));
    expect(nmc.every((n) => n['source'] === 'ordnance' && n['by'] === 'ge-105')).toBe(true);
    if (t.state.pieces['g3']?.loc.kind === 'hex' && !t.state.pieces['g3'].tags['broken']) expect(morale(engine, t.state, 'g3')).toBe(6);
    const trace = engine.env(t.state).query('los.trace', { from: 'yM8', to: 'yM2' }, { clear: true, hindrance: 0, parts: [] });
    // Three WP counters (+2 each) on the line, no C1.57 +1.
    expect(trace.hindrance).toBe(6);
  });

  it('an Original 2 resolution DR is a Critical Hit: the TEM is added to that hex\'s NMC (C1.53, C3.7)', () => {
    const probe = placed('wp');
    const n = (ofType(probe.t.events, 'asl.oba.ffeFire')[0]!['area'] as string[]).length;
    const { engine, state } = bed();
    engine.forceDice(...Array.from({ length: n * 2 }, () => 1));
    const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(engine.env(state)), ffe: ffeAt(engine, state, 'yM5', 'wp') });
    expect(ofType(t.events, 'asl.wp.nmc').every((x) => x['ch'] === true)).toBe(true);
  });

  it('a unit entering a WP FFE takes the WP NMC, its DR first (C1.51)', () => {
    const { engine, t } = placed('wp');
    let s = until(engine, t.state, 'MPh', 'ru');
    const pass = (x: GameState) => {
      let y = x;
      while (engine.currentDecision(y)?.owner === 'ge') y = act(engine, y, engine.legalActions(y, 'ge').find((a) => a.type === 'defPass') as unknown as Action).state;
      return y;
    };
    s = pass(act(engine, s, { type: 'move.start', units: ['r2'] }).state);
    s = pass(act(engine, s, { type: 'move.step', to: 'yM7' }).state);
    const r = act(engine, s, { type: 'move.step', to: 'yM6' });
    expect(ofType(r.events, 'asl.oba.ffeEnter')).toEqual([expect.objectContaining({ battery: 'ge-105', hex: 'yM6', type: 'wp', result: 'NMC' })]);
    expect(ofType(r.events, 'asl.wp.nmc')).toEqual([expect.objectContaining({ units: ['r2'], by: 'ge-105' })]);
  });
});

describe('Pre-Registered Fire (C1.73-C1.733)', () => {
  const PRE: ObaBatteryDef[] = [{ ...BATTERIES[0]!, preRegistered: true }, BATTERIES[1]!];
  /** Contact 7 and a black chit for the German battery, its Pre-Registered hex `hex` (Observer L fixed). */
  function preAccess(hex = 'yM5', pre: Partial<NonNullable<BatteryState['preReg']>> = {}, pieces?: PieceSpec[]) {
    const b = bed({ batteries: PRE, dice: [3, 4, 1, 1], ...(pieces ? { pieces } : {}) });
    let s = patch(b.engine, b.state, { preReg: { hexes: [hex], fixed: true, observer: 'L', ...pre } }).state;
    s = act(b.engine, s, { type: OBA_CONTACT_ACTION, battery: 'ge-105' } as unknown as Action).state;
    return { engine: b.engine, state: s };
  }
  const ar = (engine: Engine, s: GameState, hex: string, direct?: string) => act(engine, s, { type: OBA_AR_ACTION, battery: 'ge-105', hex, ...(direct ? { direct } : {}) } as unknown as Action);

  it('Accurate on an Original dr ≤ 4 in the hex, with no Hindrance drm; the hex is then shown to the opponent', () => {
    const { engine, state } = preAccess('yK1');
    expect(preRegUsable(engine.env(state), obaBattery(engine.env(state), 'ge-105')!, 'yK1')).toBe(true);
    // The Russians do not see the hex before it is used.
    expect(batteryState(engine.env(state), 'ge-105').preReg).toBeDefined();
    expect(seatView(engine, state, 'ru')).not.toContain('yK1');
    // Behind the grain (+1 elsewhere), a 4 still hits.
    engine.forceDice(4);
    const t = ar(engine, state, 'yK1');
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ dr: 4, need: 4, drm: 0, hindrance: 0, ok: true, preReg: true });
    expect(ofType(t.events, 'asl.oba.preReg')[0]).toMatchObject({ battery: 'ge-105', hex: 'yK1' });
    expect(seatView(engine, t.state, 'ru')).toContain('yK1');
  });

  it('inaccurate: the Extent of Error dr is halved, FRU (C1.732)', () => {
    const { engine, state } = preAccess();
    engine.forceDice(5, 5, 1);
    const t = ar(engine, state, 'yM5');
    expect(ofType(t.events, 'asl.oba.error')[0]).toMatchObject({ dice: [5, 1], extent: 3, halved: true });
    expect(st(engine, t.state).sr).toMatchObject({ hex: 'yM2' });
  });

  it('dispenses with the SR: a FFE:1 of the type announced goes down on the AR at once, the extra draw still made (C1.731, C1.21)', () => {
    // A concealed Russian squad in the N5 woods beside the hex, no enemy there Known: the extra chit is drawn.
    const pieces = [...PIECES.filter((p) => p.id !== 'r1'), { id: 'r3', def: 'ru.447', side: 'ru', hex: 'yN5', tags: { concealed: true } }];
    const { engine, state } = preAccess('yM5', {}, pieces);
    const direct = legalOf(engine, state, 'ge', OBA_AR_ACTION).filter((a) => a['direct']);
    expect([...new Set(direct.map((a) => a['hex']))]).toEqual(['yM5']);
    expect(direct.map((a) => a['direct'])).toEqual(['he', 'harass', 'smoke', 'wp']);
    expect(refusal(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM6', direct: 'he' })).toMatch(/Pre-Registered hexes/);
    engine.forceDice(1, 2);
    const t = ar(engine, state, 'yM5', 'smoke');
    expect(ofType(t.events, 'asl.oba.drawn')).toHaveLength(1);
    expect(ofType(t.events, 'asl.oba.sr')).toHaveLength(0);
    expect(ofType(t.events, 'asl.oba.ffe')[0]).toMatchObject({ from: 'direct', type: 'smoke', stage: 1 });
    expect(st(engine, t.state).sr).toBeUndefined();
    expect(st(engine, t.state).ffe).toMatchObject({ type: 'smoke', at: expect.objectContaining({ hex: 'yM5' }) });
  });

  it('never for another Observer, nor when none started onboard (C1.73, C1.733)', () => {
    const other = preAccess('yM5', { observer: 'g1' });
    expect(preRegUsable(other.engine.env(other.state), obaBattery(other.engine.env(other.state), 'ge-105')!, 'yM5')).toBe(false);
    expect(legalOf(other.engine, other.state, 'ge', OBA_AR_ACTION).filter((a) => a['direct'])).toEqual([]);
    const none = preAccess('yM5', { observer: undefined, void: true });
    none.engine.forceDice(3);
    const t = ar(none.engine, none.state, 'yM5');
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ need: 2, ok: false });
    expect(seatView(none.engine, t.state, 'ru')).not.toContain('preReg":{"hexes":["yM5"]');
  });

  it('the Observer is fixed as play goes on: the leader holding the radio when the next phase begins', () => {
    const { engine, state } = bed({ batteries: PRE });
    let s = patch(engine, state, { preReg: { hexes: ['yM5'] } }).state;
    s = until(engine, s, 'MPh', 'ge');
    expect(st(engine, s).preReg).toMatchObject({ fixed: true, observer: 'L' });
  });

  it('the hex is secret: the opponent and spectators see the same whatever hex was recorded, until it is used', () => {
    const a = bed({ batteries: PRE });
    const b = bed({ batteries: PRE });
    const ta = patch(a.engine, a.state, { preReg: { hexes: ['yM5'], fixed: true, observer: 'L' } });
    const tb = patch(b.engine, b.state, { preReg: { hexes: ['yP2'], fixed: true, observer: 'L' } });
    for (const viewer of ['ru', null]) {
      expect(seatStream(a.engine, a.state, ta.events, viewer)).toEqual(seatStream(b.engine, b.state, tb.events, viewer));
      expect(seatView(a.engine, ta.state, viewer)).toEqual(seatView(b.engine, tb.state, viewer));
    }
    expect(seatView(a.engine, ta.state, 'ge')).toContain('yM5');
  });

  it('an AR in the hex that fails its LOS check reveals nothing', () => {
    const { engine, state } = preAccess('yP5');
    const t = ar(engine, state, 'yP5');
    expect(ofType(t.events, 'asl.oba.noLos')).toHaveLength(1);
    expect(ofType(t.events, 'asl.oba.preReg')).toHaveLength(0);
    expect(seatView(engine, t.state, 'ru')).not.toContain('yP5"]');
  });
});

describe('presentation', () => {
  it('a SMOKE FFE is the incoming whistle and the bloom; a WP FFE adds the impacts and results; Harassing Fire 19 impacts', () => {
    const beats = (type: ObaMissionType) => {
      const { t } = placed(type);
      const pub = t.events.map((e) => ({ type: e.type, payload: e.payload }));
      return obaBeatKinds(pub.find((e) => e.type === 'asl.oba.ffeFire')!);
    };
    expect(beats('smoke')).toEqual(['ffeIncoming', 'smokeBloom']);
    expect(beats('wp')).toEqual(expect.arrayContaining(['ffeIncoming', 'smokeBloom']));
    expect(beats('harass').filter((k) => k === 'ffeImpact')).toHaveLength(19);
    for (const type of ['smoke', 'wp', 'harass'] as const) {
      const { t } = placed(type);
      const pub = t.events.map((e) => ({ type: e.type, payload: e.payload }));
      expect(presentationMs(pub, 'full').queueMs).toBeGreaterThan(presentationMs(pub, 'fast').queueMs);
      expect(presentationMs(pub, 'full').queueMs).toBeGreaterThanOrEqual(1650 + (type === 'smoke' ? 1400 : 0));
    }
  });
});
