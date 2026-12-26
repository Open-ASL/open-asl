import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import {
  OBA_AR_ACTION,
  OBA_CONTACT_ACTION,
  OBA_CONVERT_ACTION,
  OBA_CORRECT_ACTION,
  OBA_PREREG_ACTION,
  OBA_STATE_EVENT,
  CZ_DEF,
  CZ_DEF_ID,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  barrageCubes,
  barrageFp,
  batteryState,
  convertIllegal,
  dirBetween,
  ffeArea,
  ffeColumn,
  missionIllegal,
  obaBattery,
  obaBeatKinds,
  obaStamp,
  piecesModule,
  posOf,
  preRegIllegal,
  smoke58Counters,
  statics,
  turnModule,
  type BarrageGrain,
  type BatteryState,
  type CounterDef,
  type HexTerrainSpec,
  type ObaBatteryDef,
  type ObaFfe,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { seatStream, seatView, testFire } from './helpers';

/*
 * Barrage and SMOKE Barrage (ASLRB E12-E12.6): a Fire Mission of a battery with Pre-Registered hexes, nine hexes along a
 * (Alternate) Hex Grain, placed only directly on a Barrage-capable Pre-Registered hex, resolved one column to the left.
 *
 * The map is board y, open ground. The German 105mm battery's Observer is in K5; Russian squads in M5 and M8.
 */
const testOba: RuleModule = {
  id: 'test.barrage',
  install(r) {
    r.action<Action & { battery: string; patch: Partial<BatteryState> }>({
      type: 'test.obaState',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit(OBA_STATE_EVENT, { battery: a.battery, state: { ...batteryState(ctx, a.battery), ...a.patch } });
      },
    });
  },
};
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules];
const RADIO = (nat: string, n: number): CounterDef => ({ id: `${nat}.Radio`, nationality: nat, kind: 'sw', type: 'Radio', fp: 0, range: 0, pp: 1, repair: 1, removeOnRepair6: true, contact: { steps: [{ n }] } }) as unknown as CounterDef;
const COUNTERS: Record<string, CounterDef> = { 'ge.Radio': RADIO('ge', 8), 'ru.Radio': RADIO('ru', 7), [CZ_DEF_ID]: CZ_DEF };
const BATTERIES: ObaBatteryDef[] = [
  { id: 'ge-105', side: 'ge', caliber: 105, radio: 'ge.Radio', preRegistered: 2, wp: true },
  { id: 'ru-122', side: 'ru', caliber: 122, radio: 'ru.Radio' },
];
const TERRAIN: Record<string, HexTerrainSpec> = {};
const PIECES: PieceSpec[] = [
  { id: 'L', def: 'ge.L91', side: 'ge', hex: 'yK5' },
  { id: 'gRadio', def: 'ge.Radio', side: 'ge', heldBy: 'L' },
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yK5' },
  { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yM5' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yM8' },
  { id: 'Lr', def: 'ru.L91', side: 'ru', hex: 'yF9' },
  { id: 'rRadio', def: 'ru.Radio', side: 'ru', heldBy: 'Lr' },
];
function bed(opts: { phase?: string; pieces?: PieceSpec[]; batteries?: ObaBatteryDef[]; seed?: string; dice?: number[] } = {}) {
  const scenario: Partial<ScenarioDef> = {
    date: '20 September 1942',
    month: 9,
    firstSide: 'ge',
    sides: [
      { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
      { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
    ],
    ssr: [{ module: 'oba', params: { batteries: opts.batteries ?? BATTERIES } as unknown as Record<string, unknown>, text: '' }],
  };
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, testOba], startPhase: opts.phase ?? 'PFPh', counters: COUNTERS, terrain: TERRAIN, seed: opts.seed ?? 'barrage', ...(opts.dice ? { dice: opts.dice } : {}) });
}
const ofType = (events: LoggedEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const st = (engine: Engine, s: GameState, id = 'ge-105') => batteryState(engine.env(s), id);
const patch = (engine: Engine, s: GameState, p: Partial<BatteryState>, id = 'ge-105') => act(engine, s, { type: 'test.obaState', battery: id, patch: p } as unknown as Action);
const legalOf = (engine: Engine, s: GameState, side: string, type: string) => engine.legalActions(s, side).filter((a) => a.type === type) as unknown as Record<string, unknown>[];
const cube = (engine: Engine, s: GameState, hex: string) => statics(engine.env(s)).map.hex(hex)!.cube;
/** The alignment recorded as two Barrage hexes beside `hex` (E12.2 "(Barrage: I6-H7)"). */
function grainOf(engine: Engine, s: GameState, hex: string, a: string, b: string): BarrageGrain {
  return [dirBetween(cube(engine, s, hex), cube(engine, s, a))!, dirBetween(cube(engine, s, hex), cube(engine, s, b))!];
}
const lineOf = (engine: Engine, s: GameState, hex: string, g: BarrageGrain) => {
  const map = statics(engine.env(s)).map as unknown as { atCube(c: unknown): { id: string } | undefined };
  return barrageCubes(cube(engine, s, hex), g).map((c) => map.atCube(c)?.id ?? 'off');
};
/** German Access with the Pre-Registered hexes yK1 (Barrage-capable along column K) and yG5, the Observer L fixed. */
function access(opts: { dice?: number[]; barrage?: Record<string, BarrageGrain>; hexes?: string[] } = {}) {
  const b = bed({ dice: [3, 4, 1, 1, ...(opts.dice ?? [])] });
  const g = grainOf(b.engine, b.state, 'yK2', 'yK1', 'yK3');
  let s = patch(b.engine, b.state, { preReg: { hexes: opts.hexes ?? ['yK1', 'yG5'], fixed: true, observer: 'L', barrage: opts.barrage ?? { yK1: g } } }).state;
  s = act(b.engine, s, { type: OBA_CONTACT_ACTION, battery: 'ge-105' } as unknown as Action).state;
  return { engine: b.engine, state: s, g };
}
const ar = (engine: Engine, s: GameState, hex: string, direct?: string) => act(engine, s, { type: OBA_AR_ACTION, battery: 'ge-105', hex, ...(direct ? { direct } : {}) } as unknown as Action);

describe('the Barrage Blast Area (E12.11, E12.2)', () => {
  it('nine hexes along the Hex Grain of the two recorded hexes, the FFE in the middle (E12.31 EX: H6 → H2-H10)', () => {
    const { engine, state } = bed();
    const g = grainOf(engine, state, 'yH6', 'yH5', 'yH7');
    expect(lineOf(engine, state, 'yH6', g).slice().sort()).toEqual(['yH10', 'yH2', 'yH3', 'yH4', 'yH5', 'yH6', 'yH7', 'yH8', 'yH9']);
  });

  it('along an Alternate Hex Grain they zigzag (E12.2 EX: "(Barrage: I6-H7)" is J3 J4 I5 I6 H6 H7 G8 G9 F9)', () => {
    const { engine, state } = bed();
    const g = grainOf(engine, state, 'yH6', 'yI6', 'yH7');
    expect(lineOf(engine, state, 'yH6', g).slice().sort()).toEqual(['yF9', 'yG8', 'yG9', 'yH6', 'yH7', 'yI5', 'yI6', 'yJ3', 'yJ4']);
    // E12.2 EX: the second hex C6 then has only "(Barrage: D5-C7)", parallel to it.
    const g2 = grainOf(engine, state, 'yC6', 'yD5', 'yC7');
    expect(g2.slice().sort()).toEqual(g.slice().sort());
  });

  it('two hexes adjacent to each other, or alignments that are not parallel, are refused when recorded', () => {
    const { engine, state } = bed({ phase: 'PFPh' });
    const env = engine.env(state);
    const col = grainOf(engine, state, 'yK2', 'yK1', 'yK3');
    const zig = grainOf(engine, state, 'yH6', 'yI6', 'yH7');
    const adj = grainOf(engine, state, 'yH6', 'yH5', 'yI6');
    expect(preRegIllegal(env, 'ge', { 'ge-105': ['yK1', 'yG5'] }, { 'ge-105': { yK1: col } })).toBeNull();
    expect(preRegIllegal(env, 'ge', { 'ge-105': ['yK1', 'yG5'] }, { 'ge-105': { yK1: adj } })).toMatch(/not to each other.*E12\.2/);
    expect(preRegIllegal(env, 'ge', { 'ge-105': ['yK1', 'yG5'] }, { 'ge-105': { yK1: col, yG5: zig } })).toMatch(/parallel.*E12\.2/);
    expect(preRegIllegal(env, 'ge', { 'ge-105': ['yK1', 'yG5'] }, { 'ge-105': { yK1: col, yG5: [col[1], col[0]] } })).toBeNull();
    expect(preRegIllegal(env, 'ge', { 'ge-105': ['yK1', 'yG5'] }, { 'ge-105': { yH6: col } })).toMatch(/Pre-Registered hexes.*E12\.2/);
  });

  it('the Pre-Registered hexes and their Barrage option are recorded together before setup', () => {
    const { engine, state } = bed();
    const g = grainOf(engine, state, 'yK2', 'yK1', 'yK3');
    // The record is made by the same secret decision as the hexes (here submitted to the battery straight away).
    const rec = { type: OBA_PREREG_ACTION, hexes: { 'ge-105': ['yK1', 'yG5'] }, barrage: { 'ge-105': { yK1: g } } };
    expect(preRegIllegal(engine.env(state), 'ge', rec.hexes, rec.barrage)).toBeNull();
  });
});

describe('which batteries may fire a Barrage (E12.1, E12.51)', () => {
  it('only with a Barrage-capable Pre-Registered hex; never Rocket OBA; 70-200mm (the chart\'s Barrage column)', () => {
    const { engine, state } = access();
    const env = engine.env(state);
    const ge = obaBattery(env, 'ge-105')!;
    expect(missionIllegal(env, ge, 'barrage')).toBeNull();
    expect(missionIllegal(env, ge, 'smokeBarrage')).toBeNull();
    expect(missionIllegal(env, ge, 'wpBarrage')).toBeNull();
    expect(missionIllegal(env, obaBattery(env, 'ru-122')!, 'barrage')).toMatch(/Pre-Registered hexes.*E12\.1/);
    expect(barrageFp(60)).toBeNull();
    expect([barrageFp(81), barrageFp(105), barrageFp(150), barrageFp(250)]).toEqual([12, 16, 24, null]);
    const none = access({ barrage: {} });
    expect(missionIllegal(none.engine.env(none.state), obaBattery(none.engine.env(none.state), 'ge-105')!, 'barrage')).toMatch(/Barrage-capable.*E12\.2/);
  });

  it('the AR offers a direct Barrage on the Barrage-capable hex only, and never a Barrage from a SR', () => {
    const { engine, state } = access();
    const offers = legalOf(engine, state, 'ge', OBA_AR_ACTION);
    expect(offers.some((a) => a['hex'] === 'yK1' && a['direct'] === 'barrage')).toBe(true);
    expect(offers.some((a) => a['hex'] === 'yK1' && a['direct'] === 'smokeBarrage')).toBe(true);
    expect(offers.some((a) => a['hex'] === 'yG5' && a['direct'] === 'barrage')).toBe(false);
    expect(offers.some((a) => a['hex'] === 'yG5' && a['direct'] === 'he')).toBe(true);
    expect(engine.validate(state, { side: 'ge', decisionId: engine.currentDecision(state)!.id, type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yG5', direct: 'barrage' } as unknown as Action)).toMatch(/Barrage-capable.*E12\.3/);
    // A SR placed instead (no direct FFE) may be Converted to anything but a Barrage.
    const t = ar(engine, state, 'yM6');
    const sr = st(engine, t.state).sr;
    expect(sr).toBeDefined();
    expect(convertIllegal(engine.env(t.state), 'ge', 'ge-105', 'barrage')).toMatch(/only placed directly.*E12\.3/);
    expect(legalOf(engine, t.state, 'ge', OBA_CONVERT_ACTION).some((a) => a['mission'] === 'barrage')).toBe(false);
    expect(legalOf(engine, t.state, 'ge', OBA_CORRECT_ACTION).some((a) => a['mission'] === 'barrage')).toBe(false);
  });
});

describe('placement, alignment and resolution (E12.3-E12.5)', () => {
  it('an Accurate FFE:1 lies on the Pre-Registered hex with its Barrage counters four hexes away, attacked on the 16 column', () => {
    // Accuracy dr 2 (≤ 4 on the Pre-Registered hex), then nine FFE DRs.
    const { engine, state, g } = access({ dice: [2] });
    const t = ar(engine, state, 'yK1', 'barrage');
    const f = st(engine, t.state).ffe!;
    expect(f).toMatchObject({ type: 'barrage', stage: 2, grain: g });
    expect(ffeArea(engine.env(t.state), f).sort()).toEqual(['yK1', 'yK2', 'yK3', 'yK4', 'yK5'].sort());
    const ffe = ofType(t.events, 'asl.oba.ffe')[0]!;
    expect((ffe['ends'] as { hex?: string }[]).map((e) => e.hex ?? 'off').sort()).toEqual(['off', 'yK5']);
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    expect((fire['hexes'] as { column: number; ch: boolean }[]).filter((h) => !h.ch).every((h) => h.column === 16)).toBe(true);
    expect(ofType(t.events, 'asl.oba.preReg')[0]).toMatchObject({ hex: 'yK1', direct: 'barrage' });
    // The Observer's own squad in K5 is in it (an Accurate placement exempts only the Observer, C1.54).
    expect(f.exempt).toBe('L');
  });

  it('a CH doubles the full FP: 105mm on the 36 column (C3.75)', () => {
    const { engine, state } = access();
    const def = obaBattery(engine.env(state), 'ge-105')!;
    expect(ffeColumn(engine.env(state), def, false, 'barrage')).toEqual({ column: 16, drm: 0 });
    expect(ffeColumn(engine.env(state), def, true, 'barrage')).toEqual({ column: 36, drm: 0 });
  });

  it('an inaccurate one keeps its alignment wherever it lands (E12.31)', () => {
    // Accuracy dr 6 (miss), Error white 5 (halved: 3) coloured 3.
    const { engine, state, g } = access({ dice: [6, 5, 3] });
    const t = ar(engine, state, 'yK1', 'barrage');
    const f = st(engine, t.state).ffe!;
    expect(f.at.hex).not.toBe('yK1');
    expect(f.grain).toEqual(g);
    const area = ffeArea(engine.env(t.state), f);
    const col = f.at.hex!.slice(0, 2);
    expect(area.every((h) => h.startsWith(col) && /^\D+\d+$/.test(h))).toBe(true);
  });

  it('it is Corrected only onto or beside a Barrage-capable hex, never to another hex beside the same one (E12.4)', () => {
    const { engine, state, g } = access();
    const f: ObaFfe = { at: posOf(engine.env(state), 'yK2'), stage: 2, type: 'barrage', grain: g };
    let s = patch(engine, state, { ffe: f, step: { at: obaStamp(engine.env(state)), kind: 'options' } }).state;
    const offers = legalOf(engine, s, 'ge', OBA_CORRECT_ACTION).filter((a) => !a['convert']).map((a) => a['hex']);
    // K1 itself is allowed; L1 (beside K1 while the FFE is beside K1) is not; K4 is neither in nor beside K1.
    expect(offers).toContain('yK1');
    expect(offers).not.toContain('yL1');
    expect(offers).not.toContain('yK4');
    s = act(engine, s, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yK1' } as unknown as Action).state;
    expect(st(engine, s).ffe?.grain).toEqual(g);
  });

  it('it is a +1 LOS Hindrance like a Concentration (E12.52), a separate one from each (Q&A to C1.57)', () => {
    const { engine, state, g } = access();
    const s = patch(engine, state, { ffe: { at: posOf(engine.env(state), 'yK3'), stage: 2, type: 'barrage', grain: g } }).state;
    const trace = engine.env(s).query('los.trace', { from: 'yJ3', to: 'yL3' }, { clear: true, hindrance: 0, parts: [] }) as { hindrance: number };
    expect(trace.hindrance).toBe(1);
  });

  it('a SMOKE Barrage places SMOKE over its nine hexes (E12.51)', () => {
    const { engine, state } = bed();
    const g = grainOf(engine, state, 'yK5', 'yK4', 'yK6');
    const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(engine.env(state)), ffe: { at: posOf(engine.env(state), 'yK5'), stage: 1, type: 'smokeBarrage', grain: g } });
    const smoked = ['yK1', 'yK2', 'yK3', 'yK4', 'yK5', 'yK6', 'yK7', 'yK8', 'yK9'].filter((h) => smoke58Counters(t.state.hexMarkers[h]).length > 0);
    expect(smoked).toHaveLength(9);
    expect(st(engine, t.state).ffe?.stage).toBe(2);
  });

  it('the beats: one round per Barrage hex', () => {
    const { engine, state } = access({ dice: [2] });
    const t = ar(engine, state, 'yK1', 'barrage');
    const fire = t.events.find((e) => e.type === 'asl.oba.ffeFire')!;
    expect(obaBeatKinds(fire).filter((k) => k === 'barrageImpact')).toHaveLength((fire.payload as { area: unknown[] }).area.length);
  });
});

describe('hidden information (E12.2 "secretly record")', () => {
  it('the opponent does not see the Barrage option until a Barrage is placed', () => {
    const a = access();
    const ga = grainOf(a.engine, a.state, 'yG5', 'yG4', 'yG6');
    const b = access({ barrage: { yK1: a.g, yG5: ga } });
    for (const viewer of ['ru', null]) expect(seatView(a.engine, a.state, viewer)).toEqual(seatView(b.engine, b.state, viewer));
    // Used for a Concentration, the hex shows; its Barrage option does not.
    const ta = ar(a.engine, a.state, 'yK1', 'he');
    expect(seatView(a.engine, ta.state, 'ru')).not.toContain('"barrage"');
    const c = access({ dice: [2] });
    const tc = ar(c.engine, c.state, 'yK1', 'barrage');
    expect(seatView(c.engine, tc.state, 'ru')).toContain('"barrageShown":["yK1"]');
    expect(seatStream(a.engine, a.state, [], 'ru')).toEqual(seatStream(b.engine, b.state, [], 'ru'));
  });
});

describe('across turns', () => {
  it('the Barrage goes FFE:1 → FFE:2 → FFE:C; the Russians move and fire in their turn and the Germans in theirs', () => {
    const { engine, state } = access({ dice: [2] });
    let s = ar(engine, state, 'yK1', 'barrage').state;
    expect(st(engine, s).ffe?.stage).toBe(2);
    // Into the Russian Player Turn: the FFE:2 is resolved in the German DFPh, then shows FFE:C.
    for (let guard = 0; guard < 300 && !(s.phase === 'AFPh' && s.attacker === 'ru'); guard++) {
      const d = engine.currentDecision(s)!;
      const legal = engine.legalActions(s, d.owner);
      const pick = ['rout.volBreakDone', 'defPass', 'move.end', 'endPhase'].map((t) => legal.find((a) => a.type === t)).find(Boolean) ?? legal.find((a) => !a.type.startsWith('asl.oba.'))!;
      s = engine.submit(s, pick).state;
    }
    expect(s.attacker).toBe('ru');
    expect(st(engine, s).ffe?.stage).toBe('C');
    expect(Object.keys(s.pieces['r1']!.tags).filter((k) => /oba/i.test(k))).toEqual([]);
  });
});

