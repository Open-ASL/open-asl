import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import {
  CREEP_CORRECT_ACTION,
  CREEP_CORRECT_DECISION,
  OBA_STATE_EVENT,
  CZ_DEF,
  CZ_DEF_ID,
  aimOf,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  barrageCubes,
  batteryState,
  creepCandidates,
  creepPath,
  creepRecordIllegal,
  defaultCreepRecord,
  dirBetween,
  ffeArea,
  grainTo,
  missionIllegal,
  obaBattery,
  obaContactIllegal,
  piecesModule,
  posOf,
  statics,
  turnModule,
  type BarrageGrain,
  type BatteryState,
  type CounterDef,
  type CreepingState,
  type HexTerrainSpec,
  type ObaBatteryDef,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { seatView, testFire } from './helpers';

/*
 * Creeping Barrage (ASLRB E12.7-E12.771): the Scenario Attacker's (the Germans, entering along the west edge) 105mm
 * Creeping Barrage, Correcting itself toward its Aiming Hex on the east edge in each German PFPh (and DFPh with "FFE:1-2").
 *
 * The map is board y, open ground; Russian squads in M5 and M8, a German squad in B5.
 */
const testOba: RuleModule = {
  id: 'test.creeping',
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
  { id: 'ge-cb', side: 'ge', caliber: 105, creeping: { edge: 'W' } },
  { id: 'ru-122', side: 'ru', caliber: 122, radio: 'ru.Radio' },
];
const TERRAIN: Record<string, HexTerrainSpec> = {};
const PIECES: PieceSpec[] = [
  { id: 'L', def: 'ge.L91', side: 'ge', hex: 'yB5' },
  { id: 'gRadio', def: 'ge.Radio', side: 'ge', heldBy: 'L' },
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yB5' },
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
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, testOba], startPhase: opts.phase ?? 'PFPh', counters: COUNTERS, terrain: TERRAIN, seed: opts.seed ?? 'creeping', ...(opts.dice ? { dice: opts.dice } : {}) });
}
const st = (engine: Engine, s: GameState, id = 'ge-cb') => batteryState(engine.env(s), id);
const patch = (engine: Engine, s: GameState, p: Partial<BatteryState>, id = 'ge-cb') => act(engine, s, { type: 'test.obaState', battery: id, patch: p } as unknown as Action);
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
const cb = (engine: Engine, s: GameState) => st(engine, s, 'ge-cb');
/** Plays on, passing every choice, until `phase` of `attacker`'s Player Turn `turn` begins. */
function until(engine: Engine, state: GameState, phase: string, attacker: string, turn?: number): GameState {
  let s = state;
  for (let guard = 0; guard < 600; guard++) {
    if (s.phase === phase && s.attacker === attacker && (turn === undefined || s.turn === turn)) return s;
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick = ['rout.volBreakDone', 'defPass', 'move.end', 'endPhase'].map((t) => legal.find((a) => a.type === t)).find(Boolean) ?? legal.find((a) => !a.type.startsWith('asl.oba.') && a.type !== 'fire')!;
    s = engine.submit(s, pick).state;
  }
  throw new Error(`never reached ${phase}`);
}
/** The record, timed with a black chit (it begins in the German Turn 1 PFPh), on a Rally Phase start. */
function creeping(c: Partial<CreepingState> = {}, opts: { seed?: string; batteries?: ObaBatteryDef[] } = {}) {
  const b = bed({ phase: 'RPh', ...opts });
  const rec = defaultCreepRecord(b.engine.env(b.state), obaBattery(b.engine.env(b.state), 'ge-cb')!)!;
  const g = grainTo(b.engine.env(b.state), rec.hex, rec.aim)!;
  const full: CreepingState = { hex: rec.hex, grain: rec.grain, steps: g.steps, length: g.length, mode: 'ffe12', turns: 6, timed: true, chit: 'black', pre: 0, preDone: 0, ...c };
  const s = patch(b.engine, b.state, { creeping: full }, 'ge-cb').state;
  return { engine: b.engine, state: s, rec };
}

describe('the record (E12.71)', () => {
  it('a Barrage-capable hex parallel to the Friendly Board Edge, an Aiming Hex on the opposite edge along one of its grains', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-cb')!;
    const rec = defaultCreepRecord(env, def)!;
    expect(creepRecordIllegal(env, def, rec)).toBeNull();
    // West edge: the Barrage lies along a hex column (hexrow A's alignment), three hexes in.
    expect(rec.hex.startsWith('yD')).toBe(true);
    expect(lineOf(engine, state, rec.hex, rec.grain).filter((h) => h !== 'off').every((h) => h.startsWith('yD'))).toBe(true);
    expect(statics(env).map.edge('E')).toContain(rec.aim);
    const across = grainOf(engine, state, 'yD5', 'yE5', 'yC5');
    expect(creepRecordIllegal(env, def, { ...rec, grain: across })).toMatch(/parallel the Friendly Board Edge/);
    expect(creepRecordIllegal(env, def, { ...rec, aim: 'yM5' })).toMatch(/opposite the Friendly Board Edge/);
    expect(creepRecordIllegal(env, def, { ...rec, mode: 'x' as 'ffe1' })).toMatch(/FFE:1-2/);
    expect(creepRecordIllegal(env, def, { ...rec, turns: 0 })).toMatch(/one or more Game Turns/);
    // The Creeping Barrage Hex Grain from the hex to the Aiming Hex.
    const g = grainTo(env, rec.hex, rec.aim)!;
    expect(creepPath(cube(engine, state, rec.hex), g.steps, g.length).length).toBe(g.length + 1);
  });

  it('it is secret: two records look the same to the Russians and to spectators', () => {
    const a = creeping();
    const b = creeping({ mode: 'ffe1', turns: 2 });
    for (const viewer of ['ru', null]) expect(seatView(a.engine, a.state, viewer)).toEqual(seatView(b.engine, b.state, viewer));
    expect(seatView(a.engine, a.state, 'ge')).toContain('"mode":"ffe12"');
  });
});

describe('the Creeping Barrage in play (E12.73-E12.76)', () => {
  it('Turn 1 PFPh: a direct FFE:1 in the Pre-Registered hex, resolved, then a FFE:2; the record follows an error (E12.732)', () => {
    const { engine, state, rec } = creeping();
    const s = until(engine, state, 'MPh', 'ge', 1);
    const b = cb(engine, s);
    expect(b.ffe).toMatchObject({ stage: 2, type: 'barrage', creeping: true, grain: rec.grain });
    expect(b.creeping!.hex).toBe(b.ffe!.at.hex);
    expect(barrageCubes(b.ffe!.at, b.ffe!.grain!)).toHaveLength(9);
    expect(ffeArea(engine.env(s), b.ffe!).length).toBeGreaterThanOrEqual(5);
  });

  it('the Russian Turn 1 DFPh ("FFE:1-2"): Corrected two hexes toward the Aiming Hex, resolved, FFE:C; Turn 2 PFPh: on again', () => {
    const { engine, state } = creeping();
    let s = until(engine, state, 'MPh', 'ge', 1);
    const first = cb(engine, s).ffe!.at;
    s = until(engine, s, 'AFPh', 'ru', 1);
    const b = cb(engine, s);
    expect(b.ffe?.stage).toBe('C');
    expect(b.creeping!.used).toBe(1);
    const aim = aimOf(engine.env(s), b.creeping!);
    const d = (a: { q: number; r: number; s: number }, z: { q: number; r: number; s: number }) => Math.max(Math.abs(a.q - z.q), Math.abs(a.r - z.r), Math.abs(a.s - z.s));
    expect(d(b.ffe!.at, aim)).toBeLessThan(d(first, aim));
    s = until(engine, s, 'MPh', 'ge', 2);
    expect(cb(engine, s).ffe?.stage).toBe(2);
    expect(d(cb(engine, s).ffe!.at, aim)).toBeLessThan(d(b.ffe!.at, aim));
  });

  it('"FFE:1": the DFPh resolves the FFE:2 where it is, without a Correction', () => {
    const { engine, state } = creeping({ mode: 'ffe1' });
    let s = until(engine, state, 'MPh', 'ge', 1);
    const at = cb(engine, s).ffe!.at;
    s = until(engine, s, 'AFPh', 'ru', 1);
    expect(cb(engine, s).ffe).toMatchObject({ stage: 'C', at });
  });

  it('it Lifts as the first friendly fire phase after its Game Turns of use begins; the units then move and fire as ever', () => {
    const { engine, state } = creeping({ turns: 1 });
    let s = until(engine, state, 'MPh', 'ge', 2);
    const b = cb(engine, s);
    expect(b.ffe).toBeUndefined();
    expect(b.creeping!.lifted).toBe(true);
    // The Lift is public.
    expect(seatView(engine, s, 'ru')).toContain('"lifted":true');
    // The Germans move in their MPh, nothing of the Barrage left on the map; the Russians fire in their turn.
    expect(engine.legalActions(s, 'ge').some((a) => a.type.startsWith('move'))).toBe(true);
    s = until(engine, s, 'PFPh', 'ru', 2);
    expect(cb(engine, s).ffe).toBeUndefined();
  });

  it('it Lifts when no hex of the grain two hexes on is closer to the Aiming Hex', () => {
    const { engine, state } = creeping({ length: 2 });
    let s = until(engine, state, 'MPh', 'ge', 1);
    s = until(engine, s, 'MPh', 'ge', 2);
    const b = cb(engine, s);
    expect(b.creeping!.lifted).toBe(true);
    expect(b.ffe).toBeUndefined();
  });

  it('with two such hexes its owner picks one on the map (E12.74)', () => {
    const { engine, state } = creeping();
    let s = until(engine, state, 'MPh', 'ge', 1);
    const c = cb(engine, s).creeping!;
    // An FFE:C one hex off the line, beside its second hex: two hexes of the line are two hexes away and closer.
    const env = engine.env(s);
    const path = creepPath(cube(engine, s, c.hex), c.steps, c.length);
    let off: string | null = null;
    for (const h of [...statics(env).map.hexes()]) {
      const at = posOf(env, h.id);
      if (creepCandidates(env, c, at).length > 1) {
        off = h.id;
        break;
      }
    }
    expect(off).not.toBeNull();
    void path;
    s = patch(engine, s, { ffe: { ...cb(engine, s).ffe!, at: posOf(env, off!), stage: 'C' } }, 'ge-cb').state;
    s = until(engine, s, 'RPh', 'ru', 1);
    s = until(engine, s, 'RPh', 'ge', 2);
    // German Turn 2: as the PFPh begins the choice is asked.
    for (let guard = 0; guard < 50 && engine.currentDecision(s)!.kind !== CREEP_CORRECT_DECISION; guard++) {
      const d = engine.currentDecision(s)!;
      const legal = engine.legalActions(s, d.owner);
      const pick = ['rout.volBreakDone', 'endPhase'].map((t) => legal.find((a) => a.type === t)).find(Boolean) ?? legal[0]!;
      s = engine.submit(s, pick).state;
    }
    expect(engine.currentDecision(s)!.kind).toBe(CREEP_CORRECT_DECISION);
    expect(s.phase).toBe('PFPh');
    const offers = legalOf(engine, s, 'ge', CREEP_CORRECT_ACTION);
    expect(offers.length).toBeGreaterThan(1);
    expect(cb(engine, s).ffe?.stage).toBe(1);
    s = act(engine, s, { type: CREEP_CORRECT_ACTION, battery: 'ge-cb', hex: offers[1]!['hex'] } as unknown as Action).state;
    expect(cb(engine, s).ffe?.stage).toBe(2);
    expect(engine.currentDecision(s)!.kind).toBe('phase');
  });

  it('a +2 FFE Hindrance (E12.75; +1 when the scenario has rain or Deep Snow)', () => {
    const { engine, state } = creeping();
    const s = until(engine, state, 'MPh', 'ge', 1);
    const f = cb(engine, s).ffe!;
    const hex = f.at.hex!;
    const col = cube(engine, s, hex);
    const map = statics(engine.env(s)).map as unknown as { atCube(c: unknown): { id: string } | undefined };
    // A LOS across the Barrage line, through the FFE's hex.
    const a = map.atCube({ q: col.q - 2, r: col.r + 1, s: col.s + 1 })?.id;
    const z = map.atCube({ q: col.q + 2, r: col.r - 1, s: col.s - 1 })?.id;
    const trace = engine.env(s).query('los.trace', { from: a!, to: z! }, { clear: true, hindrance: 0, parts: [] }) as { hindrance: number; parts: { label: string }[] };
    expect(trace.parts.some((p) => p.label === '+2 FFE (105mm)')).toBe(true);
    const wet = creeping({}, { batteries: [{ ...BATTERIES[0]!, creeping: { edge: 'W', wet: true } }, BATTERIES[1]!] });
    const s2 = until(wet.engine, wet.state, 'MPh', 'ge', 1);
    const t2 = wet.engine.env(s2).query('los.trace', { from: a!, to: z! }, { clear: true, hindrance: 0, parts: [] }) as { parts: { label: string }[] };
    expect(t2.parts.some((p) => p.label === '+1 FFE (105mm)')).toBe(true);
  });

  it('no Contact while it creeps (E12.77); after it Lifts a radio allotted by SSR may convert it (E12.771)', () => {
    const radio: ObaBatteryDef[] = [{ ...BATTERIES[0]!, radio: 'ge.Radio' }, BATTERIES[1]!];
    const { engine, state } = creeping({ turns: 1 }, { batteries: radio });
    let s = until(engine, state, 'PFPh', 'ge', 1);
    expect(obaContactIllegal(engine.env(s), 'ge', 'ge-cb')).toMatch(/conducting a Creeping Barrage.*E12\.77/);
    s = until(engine, s, 'PFPh', 'ge', 2);
    expect(cb(engine, s).creeping!.lifted).toBe(true);
    expect(obaContactIllegal(engine.env(s), 'ge', 'ge-cb')).toBeNull();
    expect(missionIllegal(engine.env(s), obaBattery(engine.env(s), 'ge-cb')!, 'barrage')).toMatch(/E12\.771/);
    const none = creeping({ turns: 1 });
    const n = until(none.engine, none.state, 'PFPh', 'ge', 2);
    expect(obaContactIllegal(none.engine.env(n), 'ge', 'ge-cb')).toMatch(/no longer usable/);
  });
});
