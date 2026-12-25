import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import {
  IR_MORTAR_ACTION,
  OBA_CONTACT_ACTION,
  OBA_AR_ACTION,
  OBA_IR_ACTION,
  OBA_STATE_EVENT,
  CZ_DEF,
  CZ_DEF_ID,
  T,
  arIllegal,
  aslConcealmentModules,
  aslCoreModules,
  aslNightModule,
  aslObaModule,
  batteryState,
  endIrMission,
  illuminated,
  irPlacementIllegal,
  mortarIrIllegal,
  nightExt,
  obaIrIllegal,
  ordnanceWeaponIllegal,
  piecesModule,
  seenAsGunflashOnly,
  statics,
  turnModule,
  type BatteryState,
  type CounterDef,
  type FireAttackCtx,
  type ObaBatteryDef,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { canon, seatView, testFire } from './helpers';

/*
 * Night (ASLRB E1) as IR needs it: the NVR, Gunflashes, Illumination by IR from an onboard mortar (E1.93, C8.7) and from
 * OBA (E1.931), E1.91's initial use and E1.81's fire at a Gunflash beyond NVR.
 *
 * Board y, open ground, Base NVR 2. Germans (attacking) in B5 and B8 (a mortar with IR), Russians in D5 and K5.
 */
const testOba: RuleModule = {
  id: 'test.nightOba',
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
const MTR: CounterDef = { id: 'ge.MTRir', nationality: 'ge', kind: 'sw', type: 'MTR', ordnance: { caliber: 50, barrel: '*', minRange: 2, maxRange: 13, ir: true }, fp: 0, range: 13, pp: 5, rof: 3, repair: 1, removeOnRepair6: true } as unknown as CounterDef;
const COUNTERS: Record<string, CounterDef> = { 'ge.Radio': RADIO('ge', 8), 'ge.MTRir': MTR, [CZ_DEF_ID]: CZ_DEF };
const BATTERIES: ObaBatteryDef[] = [{ id: 'ge-81', side: 'ge', caliber: 81, radio: 'ge.Radio', ir: true }];
const PIECES: PieceSpec[] = [
  { id: 'L', def: 'ge.L91', side: 'ge', hex: 'yB5' },
  { id: 'gRadio', def: 'ge.Radio', side: 'ge', heldBy: 'L' },
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yB5' },
  { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yB8' },
  { id: 'mtr', def: 'ge.MTRir', side: 'ge', heldBy: 'g2' },
  { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yD5' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yK5' },
];
/** A Russian squad two hexes from the mortar: its LOS to an enemy unit (E1.91). */
const SEEN: PieceSpec[] = [...PIECES, { id: 'r3', def: 'ru.447', side: 'ru', hex: 'yD8' }];
function bed(opts: { phase?: string; pieces?: PieceSpec[]; night?: boolean; dice?: number[]; seed?: string } = {}) {
  const scenario: Partial<ScenarioDef> = {
    date: '20 September 1942',
    month: 9,
    firstSide: 'ge',
    sides: [
      { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
      { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
    ],
    ssr: [
      { module: 'oba', params: { batteries: BATTERIES } as unknown as Record<string, unknown>, text: '' },
      ...(opts.night === false ? [] : [{ module: 'night', params: { baseNvr: 2 }, text: '' }]),
    ],
  };
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, aslNightModule, testFire, testOba], startPhase: opts.phase ?? 'PFPh', counters: COUNTERS, terrain: {}, seed: opts.seed ?? 'night', ...(opts.dice ? { dice: opts.dice } : {}) });
}
const los = (engine: Engine, s: GameState, from: string, to: string) => engine.env(s).query('los.trace', { from, to }, { clear: true, hindrance: 0, parts: [] });
const legalOf = (engine: Engine, s: GameState, side: string, type: string) => engine.legalActions(s, side).filter((a) => a.type === type) as unknown as Record<string, unknown>[];
const fire = (engine: Engine, s: GameState, units: string[], target: string, mode = 'prep') => act(engine, s, { type: 'test.fire', decl: { units, sw: [], target }, mode } as never).state;
/** Plays on, passing every choice, until `phase` of `attacker`'s Player Turn begins. */
function until(engine: Engine, state: GameState, phase: string, attacker: string): GameState {
  let s = state;
  for (let guard = 0; guard < 600; guard++) {
    if (s.phase === phase && s.attacker === attacker) return s;
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick = ['rout.volBreakDone', 'defPass', 'move.end', 'endPhase'].map((t) => legal.find((a) => a.type === t)).find(Boolean) ?? legal.find((a) => !a.type.startsWith('asl.') && a.type !== 'fire')!;
    s = engine.submit(s, pick).state;
  }
  throw new Error(`never reached ${phase}`);
}

describe('ASLRB E1.1 Night Visibility Range', () => {
  it('a Location beyond the NVR is out of LOS; within it, and by day, the LOS stands', () => {
    const { engine, state } = bed();
    expect(los(engine, state, 'yB5', 'yD5').clear).toBe(true);
    const far = los(engine, state, 'yB5', 'yE5');
    expect(far.clear).toBe(false);
    expect(far.blockedBy).toMatch(/Night Visibility Range of 2 \(ASLRB E1\.1\)/);
    const day = bed({ night: false });
    expect(los(day.engine, day.state, 'yB5', 'yK5').clear).toBe(true);
  });
});

describe('ASLRB E1.8 Gunflashes', () => {
  it('a unit that fires reveals its Location to a unit beyond its NVR; the Gunflash comes off with the Player Turn', () => {
    const { engine, state } = bed();
    expect(los(engine, state, 'yK5', 'yB5').clear).toBe(false);
    let s = fire(engine, state, ['g1'], 'yD5');
    expect(nightExt(engine.env(s)).flash?.map((f) => f.loc)).toEqual(['yB5']);
    // The Russians in K5 now see B5; B5 still does not see K5 (Gunflashes are not Illumination).
    expect(los(engine, s, 'yK5', 'yB5').clear).toBe(true);
    expect(los(engine, s, 'yB5', 'yK5').clear).toBe(false);
    // E1.91: an attack vs an enemy unit frees either side's IR.
    expect(nightExt(engine.env(s)).trigger).toEqual(['ge', 'ru']);
    s = until(engine, s, 'RPh', 'ru');
    expect(nightExt(engine.env(s)).flash ?? []).toEqual([]);
    expect(los(engine, s, 'yK5', 'yB5').clear).toBe(false);
  });

  it('E1.81: fire at a Gunflash beyond the firer NVR is vs a concealed target; within NVR it is not', () => {
    const { engine, state } = bed();
    const s = fire(engine, state, ['g1'], 'yD5');
    const env = engine.env(s);
    const part = (firer: string, hex: string) => ({ piece: firer, firer, kind: 'inherent' as const, hex, range: 4, dist: statics(env).map.distance(hex, 'yB5') });
    const far: FireAttackCtx = { mode: 'final', side: 'ru', target: 'yB5', parts: [part('r2', 'yK5')], targets: ['g1', 'L'], hindrance: 0 };
    const near: FireAttackCtx = { ...far, parts: [part('r1', 'yD5')] };
    expect(seenAsGunflashOnly(env, far)).toBe(true);
    expect(seenAsGunflashOnly(env, near)).toBe(false);
    expect(env.query('fire.areaTargets', { attack: far }, [])).toEqual(['g1', 'L']);
    expect(env.query('fire.areaTargets', { attack: near }, [])).toEqual([]);
  });
});

describe('ASLRB E1.93, C8.7 IR from an onboard mortar', () => {
  it('E1.91: no IR until the mortar sees an enemy unit; the wheel reason says so', () => {
    const { engine, state } = bed({ pieces: PIECES.filter((p) => p.id !== 'r1') });
    expect(mortarIrIllegal(engine.env(state), 'ge', 'mtr')).toMatch(/E1\.91/);
    expect(legalOf(engine, state, 'ge', IR_MORTAR_ACTION)).toEqual([]);
  });

  it('method 3 needs a whole multiple of six hexes within the mortar range; method 2 a Gunflash or Known enemy unit in LOS', () => {
    const { engine, state } = bed({ pieces: [...PIECES.filter((p) => p.id !== 'r1'), { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yC8' }] });
    const env = engine.env(state);
    const range = { min: 2, max: 13 };
    expect(irPlacementIllegal(env, 'ge', 'yB8', 'yH8', 3, range)).toBeNull();
    expect(irPlacementIllegal(env, 'ge', 'yB8', 'yG8', 3, range)).toMatch(/six hexes/);
    expect(irPlacementIllegal(env, 'ge', 'yB8', 'yC8', 2, range)).toMatch(/normal range/);
    expect(irPlacementIllegal(env, 'ge', 'yB8', 'yK5', 2)).toMatch(/Gunflash or Known enemy unit/);
    expect(mortarIrIllegal(env, 'ge', 'mtr')).toBeNull();
    const offered = legalOf(engine, state, 'ge', IR_MORTAR_ACTION);
    expect(offered.some((a) => a['hex'] === 'yH8' && a['method'] === 3)).toBe(true);
  });

  it('fires: Usage dr, To Hit DR, Random Direction DR; Illuminates six hexes; No Fire, Gunflash; all off next Player Turn', () => {
    // Usage dr 2; To Hit DR 3+3; placement DR white 2, coloured 3 (direction hexside 0).
    const { engine, state } = bed({ pieces: SEEN, dice: [2, 3, 3, 2, 3] });
    const t = act(engine, state, { type: IR_MORTAR_ACTION, weapon: 'mtr', hex: 'yH8', method: 3 } as never);
    let s = t.state;
    const ev = t.events.find((e) => e.type === 'asl.ir.fired')!.payload as Record<string, unknown>;
    expect(ev['initial']).toBe('yH8');
    expect(ev['extent']).toBe(2);
    const env = engine.env(s);
    const at = (ev['at'] as { hex?: string }).hex!;
    expect(statics(env).map.distance('yH8', at)).toBe(2);
    expect(illuminated(env, at)).toBe(true);
    // The Russians in K5 are seen beyond the NVR once Illuminated.
    if (statics(env).map.distance(at, 'yK5') <= 6) expect(los(engine, s, 'yB5', 'yK5').clear).toBe(true);
    expect(s.pieces['mtr']!.tags[T.fire]).toBe('prep');
    expect(nightExt(env).flash?.some((f) => f.loc === 'yB8')).toBe(true);
    expect(nightExt(env).irFree).toBe(true);
    // One attempt per phase, and none after.
    expect(mortarIrIllegal(env, 'ge', 'mtr')).not.toBeNull();
    // E1.931: No Fire for the rest of the Player Turn: no shot of any kind, Intensive Fire included.
    expect(ordnanceWeaponIllegal(env, 'mtr', 'prep', 'ge')).toMatch(/No Fire/);
    expect(engine.legalActions(s, 'ge').some((a) => JSON.stringify(a).includes('"mtr"') && a.type !== 'phase.end')).toBe(false);
    s = until(engine, s, 'AFPh', 'ge');
    expect(ordnanceWeaponIllegal(engine.env(s), 'mtr', 'advancing', 'ge')).toMatch(/No Fire/);
    s = until(engine, s, 'PFPh', 'ru');
    expect(nightExt(engine.env(s)).noFire).toBeUndefined();
    expect(illuminated(engine.env(s), at)).toBe(false);
    expect(s.pieces['mtr']!.tags[T.fire]).toBeUndefined();
    s = until(engine, s, 'PFPh', 'ge');
    expect(mortarIrIllegal(engine.env(s), 'ge', 'mtr')).toBeNull();
  });

  it('a failed Usage dr is not firing; an Original To Hit DR of 12 malfunctions it with a Gunflash and no IR', () => {
    const fail = bed({ pieces: SEEN, dice: [5] });
    const t1 = act(fail.engine, fail.state, { type: IR_MORTAR_ACTION, weapon: 'mtr', hex: 'yH8', method: 3 } as never);
    expect(t1.events.some((e) => e.type === 'asl.ir.fired')).toBe(false);
    expect(t1.state.pieces['mtr']!.tags[T.fire]).toBeUndefined();
    const malf = bed({ pieces: SEEN, dice: [1, 6, 6] });
    const t2 = act(malf.engine, malf.state, { type: IR_MORTAR_ACTION, weapon: 'mtr', hex: 'yH8', method: 3 } as never);
    expect(t2.events.some((e) => e.type === 'asl.ir.fired')).toBe(false);
    expect(t2.state.pieces['mtr']!.tags[T.malf]).toBe(true);
    expect(nightExt(malf.engine.env(t2.state)).flash?.some((f) => f.loc === 'yB8')).toBe(true);
  });

  it('only at the start of the phase, before any attack', () => {
    const { engine, state } = bed({ pieces: SEEN });
    expect(mortarIrIllegal(engine.env(state), 'ge', 'mtr')).toBeNull();
    const s = fire(engine, state, ['g1'], 'yD5');
    expect(mortarIrIllegal(engine.env(s), 'ge', 'mtr')).toMatch(/start of the phase/);
  });

  it('every IR event and its Illumination are public', () => {
    const { engine, state } = bed({ pieces: SEEN, dice: [2, 3, 3, 2, 3] });
    const s = act(engine, state, { type: IR_MORTAR_ACTION, weapon: 'mtr', hex: 'yH8', method: 3 } as never).state;
    expect(seatView(engine, s, 'ru')).toContain(canon((s.ext['asl.night'] as { illum: unknown }).illum));
  });
});

describe('ASLRB E1.931 IR from OBA', () => {
  it('declared with the Contact attempt; the Observer fires it as a SR; three IR complete the Mission and its chit returns', () => {
    // Contact DR 2+2; the Access draw; the placement DR white 1, coloured 1.
    const { engine, state } = bed({ dice: [2, 2], seed: 'night-oba' });
    const offered = legalOf(engine, state, 'ge', OBA_CONTACT_ACTION);
    expect(offered).toContainEqual(expect.objectContaining({ battery: 'ge-81', ir: true }));
    let s = act(engine, state, { type: OBA_CONTACT_ACTION, battery: 'ge-81', ir: true } as never).state;
    let st = batteryState(engine.env(s), 'ge-81');
    if (!st.access) return; // a red chit: nothing more to check with this seed
    expect(st.ir).toEqual({ fired: 0, chits: 1 });
    expect(arIllegal(engine.env(s), 'ge', 'ge-81', 'yD5')).toMatch(/IR Fire Mission/);
    // The AR the rules refuse is never offered either: no AR, direct FFE or Pre-Registered entry for an IR Mission.
    expect(legalOf(engine, s, 'ge', OBA_AR_ACTION).filter((a) => a['battery'] === 'ge-81')).toEqual([]);
    expect(obaIrIllegal(engine.env(s), 'ge', 'ge-81', 'yH5', 3)).toBeNull();
    expect(legalOf(engine, s, 'ge', OBA_IR_ACTION).some((a) => a['hex'] === 'yH5')).toBe(true);
    s = act(engine, s, { type: OBA_IR_ACTION, battery: 'ge-81', hex: 'yH5', method: 3 } as never).state;
    st = batteryState(engine.env(s), 'ge-81');
    expect(st.ir?.fired).toBe(1);
    expect(nightExt(engine.env(s)).illum?.length).toBe(1);
    // E1.931: the Mission completed, its black chit is reshuffled.
    const done = endIrMission({ ...st, ir: { fired: 3, chits: 1 } });
    expect(done.black).toBe(st.black + 1);
    expect(done.drawn.filter((c) => c === 'black').length).toBe(st.drawn.filter((c) => c === 'black').length - 1);
    expect(done.ir).toBeUndefined();
  });
});
