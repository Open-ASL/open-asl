import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import {
  OBA_AR_ACTION,
  OBA_CANCEL_ACTION,
  OBA_CANCEL_CHOICE_DECISION,
  OBA_CANCEL_MISSION_ACTION,
  OBA_CONTACT_ACTION,
  OBA_CONVERT_ACTION,
  OBA_CORRECT_ACTION,
  OBA_FFEC_REMOVE_ACTION,
  OBA_FFEC_SR_ACTION,
  OBA_LEAVE_ACTION,
  OBA_STATE_EVENT,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  batteryState,
  blastArea,
  obaBeatKinds,
  obaStep,
  pendingObaChoices,
  piecesModule,
  posOf,
  presentationMs,
  statics,
  turnModule,
  type BatteryState,
  type CounterDef,
  type HexTerrainSpec,
  type ObaBatteryDef,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { seatStream, testFire } from './helpers';

/*
 * Offboard Artillery: the request sequence (ASLRB C1.3-C1.4, C1.21's extra draw, C1.321, C1.322, C1.33-C1.35, C1.62, C1.63,
 * A25.212).
 *
 * The map (board y, open ground but): woods in N4-N6, which hide P5 from the Observer in K5 but not the two levels above it
 * (as the C1.6 EX's W4); a level-2 rise in M1-N2; grain in K3 (+1 Hindrance on the LOS to K1); a stone building in H5.
 */
const testOba: RuleModule = {
  id: 'test.obaMission',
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
const COUNTERS: Record<string, CounterDef> = { 'ge.Radio': RADIO('ge', 8), 'ru.Radio': RADIO('ru', 7) };
const BATTERIES: ObaBatteryDef[] = [
  { id: 'ge-105', side: 'ge', caliber: 105, radio: 'ge.Radio' },
  { id: 'ru-122', side: 'ru', caliber: 122, radio: 'ru.Radio' },
  { id: 'ru-76', side: 'ru', caliber: 76, offboard: { hex: 'yK5', level: 0 } },
];
const TERRAIN: Record<string, HexTerrainSpec> = {
  yN4: { terrain: 'woods' },
  yN5: { terrain: 'woods' },
  yN6: { terrain: 'woods' },
  yM1: { terrain: 'open', elevation: 2 },
  yM2: { terrain: 'open', elevation: 2 },
  yN1: { terrain: 'open', elevation: 2 },
  yN2: { terrain: 'open', elevation: 2 },
  yK3: { terrain: 'grain' },
  yH5: { terrain: 'building-stone' },
};
const PIECES: PieceSpec[] = [
  { id: 'L', def: 'ge.L91', side: 'ge', hex: 'yK5' },
  { id: 'gRadio', def: 'ge.Radio', side: 'ge', heldBy: 'L' },
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yK5' },
  { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yF5' },
  { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yP5' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yM8' },
  { id: 'Lr', def: 'ru.L91', side: 'ru', hex: 'yF9' },
  { id: 'rRadio', def: 'ru.Radio', side: 'ru', heldBy: 'Lr' },
];
function bed(opts: { dice?: number[]; phase?: string; pieces?: PieceSpec[]; ssr?: Record<string, unknown>; night?: boolean } = {}) {
  const scenario: Partial<ScenarioDef> = {
    date: '20 September 1942',
    month: 9,
    firstSide: 'ge',
    sides: [
      { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
      { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
    ],
    ssr: [{ module: 'oba', params: { batteries: BATTERIES, ...(opts.ssr ?? {}) } as unknown as Record<string, unknown>, text: '' }, ...(opts.night ? [{ module: 'night', params: { baseNvr: 5 }, text: '' }] : [])],
  };
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, testOba], startPhase: opts.phase ?? 'PFPh', counters: COUNTERS, terrain: TERRAIN, ...(opts.dice ? { dice: opts.dice } : {}), seed: 'obaMission' });
}
const ofType = (events: LoggedEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const types = (events: LoggedEvent[]) => events.map((e) => e.type).filter((x) => x.startsWith('asl.oba.') && x !== OBA_STATE_EVENT);
const legalOf = (engine: Engine, s: GameState, side: string, type: string) => engine.legalActions(s, side).filter((a) => a.type === type) as unknown as Record<string, unknown>[];
const refusal = (engine: Engine, s: GameState, a: Record<string, unknown>) => engine.validate(s, { side: engine.currentDecision(s)!.owner, decisionId: engine.currentDecision(s)!.id, ...a } as unknown as Action);
const st = (engine: Engine, s: GameState, id = 'ge-105') => batteryState(engine.env(s), id);
const pos = (engine: Engine, s: GameState, hex: string) => posOf(engine.env(s), hex);
/** Radio Contact 7 and a black chit for the German 105mm battery. */
function access(opts: Parameters<typeof bed>[0] = {}) {
  const b = bed({ ...opts, dice: [3, 4, 1, 1, ...(opts.dice ?? [])] });
  return { engine: b.engine, state: act(b.engine, b.state, { type: OBA_CONTACT_ACTION, battery: 'ge-105' } as unknown as Action).state };
}
/** The German battery with Contact (held from a preceding phase), Access, and `patch` (a SR or FFE), at the start of its next PFPh. */
function heldWith(patch: Partial<BatteryState>, opts: Parameters<typeof bed>[0] = {}) {
  const b = bed(opts);
  const s = act(b.engine, b.state, { type: 'test.obaState', battery: 'ge-105', patch: { contact: true, access: true, observer: 'L', contactAt: '0:ge:PFPh', black: 7, drawn: ['black'], ...patch } } as unknown as Action).state;
  return { engine: b.engine, state: s };
}
/** Maintains Contact (DR 3+3 -1) with the given extra dice after. */
function maintain(engine: Engine, s: GameState, ...dice: number[]) {
  engine.forceDice(3, 3, ...dice);
  return act(engine, s, { type: OBA_CONTACT_ACTION, battery: 'ge-105' } as unknown as Action);
}
const arAt = (engine: Engine, s: GameState, hex: string, ...dice: number[]) => {
  if (dice.length) engine.forceDice(...dice);
  return act(engine, s, { type: OBA_AR_ACTION, battery: 'ge-105', hex } as unknown as Action);
};
/** Pass every decision until `phase` (of `attacker`) begins. */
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

describe('the board as the Observer sees it (C1.3, C1.32, C1.62)', () => {
  it('reads LOS, the Blast Height and the Hindrance from the Observer', async () => {
    const { seesHex, seesHeight, accuracyHindrance, obaBattery } = await import('../../src');
    const { engine, state } = bed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-105')!;
    // Woods in N5 hide P5's Base Level, not the two levels above it (the C1.6 EX's W4).
    expect(seesHex(env, def, 'yM5')).toBe(true);
    expect(seesHex(env, def, 'yP5')).toBe(false);
    expect(seesHeight(env, def, posOf(env, 'yP5'))).toBe(true);
    // Far beyond the woods, not even the Blast Height.
    expect(seesHeight(env, def, posOf(env, 'yX5'))).toBe(false);
    expect(accuracyHindrance(env, def, 'yK1')).toBe(1);
    expect(accuracyHindrance(env, def, 'yM5')).toBe(0);
    expect(accuracyHindrance(env, def, 'yX5')).toBeNull();
  });
  it('a HE Concentration Blast Area is the hex and the six adjacent, offboard hexes left out (C1.32)', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    expect(blastArea(env, posOf(env, 'yM5'))).toHaveLength(7);
    expect(blastArea(env, posOf(env, 'yA5')).length).toBeLessThan(7);
  });
});

describe('the AR (C1.3)', () => {
  it('is offered on every hex of the map once Access is held: its LOS is checked only once it is down (A6.11)', () => {
    const { engine, state } = access();
    expect(obaStep(engine.env(state), 'ge-105')).toBe('ar');
    const hexes = legalOf(engine, state, 'ge', OBA_AR_ACTION).map((a) => a['hex']);
    expect(hexes).toHaveLength([...statics(engine.env(state)).map.hexes()].length);
    expect(hexes).toContain('yX5');
    expect(legalOf(engine, state, 'ru', OBA_AR_ACTION)).toEqual([]);
  });
  it('is not offered before Contact and Access, nor to a battery without them', () => {
    const { engine, state } = bed();
    expect(legalOf(engine, state, 'ge', OBA_AR_ACTION)).toEqual([]);
    expect(refusal(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM5' })).toMatch(/Radio Contact/);
  });
  it('Accurate: the SR lands on it, and the battery and Observer are done for the phase (C1.322)', () => {
    const { engine, state } = access();
    const t = arAt(engine, state, 'yM5', 2);
    expect(types(t.events)).toEqual(['asl.oba.ar', 'asl.oba.accuracy', 'asl.oba.sr']);
    expect(ofType(t.events, 'asl.oba.ar')[0]).toMatchObject({ hex: 'yM5', los: true, observer: 'L', obsHex: 'yK5' });
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ dr: 2, need: 2, drm: 0, ok: true });
    expect(st(engine, t.state).sr).toMatchObject({ hex: 'yM5' });
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('done');
    expect(legalOf(engine, t.state, 'ge', OBA_AR_ACTION)).toEqual([]);
    expect(refusal(engine, t.state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: 'yM4' })).toMatch(/over for the phase/);
  });
  it('inaccurate: the Error DR names the hexside (coloured) and the hexes (white) along that Hex Grain (C1.31)', () => {
    const { engine, state } = access();
    // Accuracy 3 > 2; Error white 2, coloured 1: two hexes across the top hexside.
    const t = arAt(engine, state, 'yM5', 3, 2, 1);
    expect(ofType(t.events, 'asl.oba.error')[0]).toMatchObject({ hex: 'yM5', dice: [2, 1], dir: 1, extent: 2, cap: null });
    expect(st(engine, t.state).sr).toMatchObject({ hex: 'yM3' });
    expect(ofType(t.events, 'asl.oba.sr')[0]).toMatchObject({ accurate: false, ar: 'yM5' });
  });
  it('a round may drift off the map: the SR is kept there, with no hex (C1.321)', () => {
    const { engine, state } = access();
    const t = arAt(engine, state, 'yK2', 6, 5, 1);
    const sr = st(engine, t.state).sr!;
    expect(sr.hex).toBeUndefined();
    expect(ofType(t.events, 'asl.oba.error')[0]!['path']).toHaveLength(5);
  });
  it('the Hindrances of his LOS are Accuracy drm (C1.62): grain +1 makes a 2 miss', () => {
    const { engine, state } = access();
    const t = arAt(engine, state, 'yK1', 2, 1, 1);
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ dr: 2, drm: 1, hindrance: 1, ok: false });
  });
  it('no LOS once it is down: the AR comes off, the actions are over, nothing to Cancel with nothing onboard', () => {
    const { engine, state } = access();
    const t = arAt(engine, state, 'yX5');
    expect(types(t.events)).toEqual(['asl.oba.ar', 'asl.oba.noLos']);
    expect(st(engine, t.state).sr).toBeUndefined();
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('done');
    expect(engine.currentDecision(t.state)!.kind).toBe('phase');
  });
  it('Russian OBA needs ≤ 1; under the Early War Doctrine (A25.212) it is never Accurate: no dr is made', () => {
    const ru = bed({ phase: 'DFPh', dice: [3, 3, 1, 1] });
    let s = act(ru.engine, ru.state, { type: OBA_CONTACT_ACTION, battery: 'ru-122' } as unknown as Action).state;
    ru.engine.forceDice(1);
    let t = act(ru.engine, s, { type: OBA_AR_ACTION, battery: 'ru-122', hex: 'yF7' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ need: 1, dr: 1, ok: true });
    const ewd = bed({ phase: 'DFPh', dice: [3, 3, 1, 1], ssr: { earlyWarDoctrine: true } });
    s = act(ewd.engine, ewd.state, { type: OBA_CONTACT_ACTION, battery: 'ru-122' } as unknown as Action).state;
    ewd.engine.forceDice(4, 2);
    t = act(ewd.engine, s, { type: OBA_AR_ACTION, battery: 'ru-122', hex: 'yF7' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ dr: null, need: 0, ok: false, impossible: 'never' });
    expect(ofType(t.events, 'asl.oba.error')).toHaveLength(1);
  });
  it('an Offboard Observer needs ≤ 1 (C1.63); an Accuracy dr that cannot succeed is not made (C1.4 EX)', () => {
    const ru = bed({ phase: 'DFPh', dice: [1, 1] });
    const s = act(ru.engine, ru.state, { type: OBA_CONTACT_ACTION, battery: 'ru-76' } as unknown as Action).state;
    ru.engine.forceDice(1, 1);
    // From K5, K1 is behind the grain (+1): 1 + 1 > 1, so no dr; the Error DR follows at once.
    const t = act(ru.engine, s, { type: OBA_AR_ACTION, battery: 'ru-76', hex: 'yK1' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.accuracy')[0]).toMatchObject({ need: 1, drm: 1, dr: null, impossible: 'drm' });
  });
});

describe('the extra draw (C1.21, C1.6)', () => {
  const concealedNear = (hex: string, tagged = true): PieceSpec[] => [...PIECES, { id: 'r3', def: 'ru.447', side: 'ru', hex, ...(tagged ? { tags: { concealed: true } } : {}) }];
  it('is drawn when an enemy unit is in/adjacent to the AR but none is Known to the Observer, and mixed back', () => {
    const { engine, state } = access({ pieces: concealedNear('yN5') });
    expect(statics(engine.env(state)).map.distance('yM5', 'yN5')).toBe(1);
    const t = arAt(engine, state, 'yM5', 1, 1, 1);
    expect(types(t.events)).toEqual(['asl.oba.ar', 'asl.oba.drawn', 'asl.oba.accuracy', 'asl.oba.sr']);
    expect(ofType(t.events, 'asl.oba.drawn')[0]).toMatchObject({ extra: true, chit: 'black', why: 'ar' });
    expect(st(engine, t.state)).toMatchObject({ black: 7, red: 3, drawn: ['black'] });
    // The event names no unit: which units forced it stays the opponent's.
    expect(JSON.stringify(ofType(t.events, 'asl.oba.drawn'))).not.toContain('r3');
  });
  it('a red extra chit takes the AR off and ends the actions; it never counts toward the two reds', () => {
    const { engine, state } = access({ pieces: concealedNear('yN5') });
    const t = arAt(engine, state, 'yM5', 2, 4);
    expect(types(t.events)).toEqual(['asl.oba.ar', 'asl.oba.drawn', 'asl.oba.accessLost', 'asl.oba.removed']);
    expect(st(engine, t.state)).toMatchObject({ reds: 0, red: 3 });
    expect(st(engine, t.state).access).toBeUndefined();
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('done');
  });
  it('is not drawn when one of them is Known: unconcealed, or concealed in non-Concealment Terrain in his LOS', () => {
    const a = access({ pieces: concealedNear('yN5', false) });
    expect(types(arAt(a.engine, a.state, 'yM5', 1).events)).not.toContain('asl.oba.drawn');
    const b = access({ pieces: [...concealedNear('yN5'), { id: 'r4', def: 'ru.447', side: 'ru', hex: 'yM6', tags: { concealed: true } }] });
    expect(types(arAt(b.engine, b.state, 'yM5', 1).events)).not.toContain('asl.oba.drawn');
  });
  it('at night a concealed unit in non-Concealment Terrain in his LOS is not Known to him (C1.6 EXC): the extra chit is drawn', () => {
    const day = access({ pieces: [...concealedNear('yN5'), { id: 'r4', def: 'ru.447', side: 'ru', hex: 'yM6', tags: { concealed: true } }] });
    expect(types(arAt(day.engine, day.state, 'yM5', 1).events)).not.toContain('asl.oba.drawn');
    const night = access({ night: true, pieces: [...concealedNear('yN5'), { id: 'r4', def: 'ru.447', side: 'ru', hex: 'yM6', tags: { concealed: true } }] });
    const t = arAt(night.engine, night.state, 'yM5', 1, 1, 1);
    expect(ofType(t.events, 'asl.oba.drawn')[0]).toMatchObject({ extra: true, why: 'ar' });
    // An unconcealed unit stays Known at night.
    const seen = access({ night: true, pieces: [...concealedNear('yN5'), { id: 'r4', def: 'ru.447', side: 'ru', hex: 'yM6' }] });
    expect(types(arAt(seen.engine, seen.state, 'yM5', 1).events)).not.toContain('asl.oba.drawn');
  });
  it('a hidden unit, or none at all, takes no extra draw', () => {
    const a = access({ pieces: [...PIECES, { id: 'r3', def: 'ru.447', side: 'ru', hex: 'yN5', tags: { hip: true } }] });
    expect(types(arAt(a.engine, a.state, 'yM5', 1).events)).not.toContain('asl.oba.drawn');
    const b = access();
    expect(types(arAt(b.engine, b.state, 'yC3', 1).events)).not.toContain('asl.oba.drawn');
  });
});

describe('the SR and FFE options (C1.33-C1.337, C1.4)', () => {
  it('with a SR from the previous phase, Maintenance draws nothing and one of the options is due', () => {
    const { engine, state } = heldWith({ sr: { q: 0, r: 0, s: 0 } });
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yM5') } } as unknown as Action).state;
    const t = maintain(engine, s0);
    expect(types(t.events)).toEqual(['asl.oba.contact']);
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('options');
    for (const a of [OBA_LEAVE_ACTION, OBA_CANCEL_ACTION]) expect(legalOf(engine, t.state, 'ge', a)).toHaveLength(1);
    // C1.7: a Conversion per Fire Mission type the 105mm German battery has (HE, Harassing Fire, Smoke; no WP).
    expect(legalOf(engine, t.state, 'ge', OBA_CONVERT_ACTION).map((a) => a['mission'])).toEqual(['he', 'harass', 'smoke']);
    expect(legalOf(engine, t.state, 'ge', OBA_CORRECT_ACTION).length).toBeGreaterThan(100);
    // A mandatory choice holds the side's attacks and the phase's end.
    expect(pendingObaChoices(engine.env(t.state), 'ge').map((b) => b.id)).toEqual(['ge-105']);
    expect(refusal(engine, t.state, { type: 'endPhase' })).toMatch(/First choose/);
    expect(legalOf(engine, t.state, 'ge', 'endPhase')).toEqual([]);
  });
  it('the C1.6 EX: a SR in P5 (only its Blast Height seen) may be left, Corrected or Cancelled, not Converted', () => {
    const { engine, state } = heldWith({});
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yP5') } } as unknown as Action).state;
    const t = maintain(engine, s0);
    expect(refusal(engine, t.state, { type: OBA_LEAVE_ACTION, battery: 'ge-105' })).toBeNull();
    expect(refusal(engine, t.state, { type: OBA_CONVERT_ACTION, battery: 'ge-105' })).toMatch(/Base Level/);
    expect(refusal(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM5', convert: true })).toBeNull();
    // The EX: Correcting ≤ three hexes keeps it no farther than one hex off; then (C1.333 met) it must Convert.
    engine.forceDice(3, 6, 3);
    const c = act(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM5', convert: true } as unknown as Action);
    expect(ofType(c.events, 'asl.oba.error')[0]).toMatchObject({ extent: 1, cap: 1, dice: [6, 3] });
    const landed = st(engine, c.state);
    expect(landed.sr).toBeUndefined();
    // The FFE:1 lands, is resolved at once (C1.5) and becomes a FFE:2.
    expect(landed.ffe).toMatchObject({ stage: 2, type: 'he' });
    expect(ofType(c.events, 'asl.oba.ffe')[0]).toMatchObject({ from: 'sr', stage: 1 });
    expect(obaStep(engine.env(c.state), 'ge-105')).toBe('done');
  });
  it('C1.332: a SR Corrected to be Converted that errs into a hex its Observer may not Convert in stays a SR, and its event says so', () => {
    const { engine, state } = heldWith({});
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yA1') } } as unknown as Action).state;
    // 14 hexes Corrected, +2: Accuracy impossible; five hexes of error (white 6, capped, C1.4) toward each hexside in turn.
    const outcomes = [1, 2, 3, 4, 5, 6].map((side) => {
      const t = maintain(engine, s0);
      engine.forceDice(6, side);
      const c = act(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM9', convert: true } as unknown as Action);
      expect(ofType(c.events, 'asl.oba.error')[0]).toMatchObject({ dice: [6, side], extent: 5 });
      const sr = ofType(c.events, 'asl.oba.sr')[0] as Record<string, unknown>;
      const ffe = ofType(c.events, 'asl.oba.ffe');
      // Converted (an FFE:1 from the SR) exactly when the event carries no such flag.
      expect(sr).toMatchObject({ convert: true });
      expect(!!sr['convertBarred']).toBe(ffe.length === 0);
      if (sr['convertBarred']) expect(st(engine, c.state).sr).toBeDefined();
      return !!sr['convertBarred'];
    });
    // Both cases come up five hexes around M9 for the Observer in K5.
    expect(outcomes).toContain(true);
    expect(outcomes).toContain(false);
  });
  it('Correcting to Convert adds +1 at 7-12 hexes, +2 at 13-18; a SR is Corrected up to 18 hexes, never in its own hex', () => {
    const { engine, state } = heldWith({});
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yC5') } } as unknown as Action).state;
    const t = maintain(engine, s0);
    expect(refusal(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yC5' })).toMatch(/present hex/);
    expect(refusal(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yW5' })).toMatch(/18 hexes/);
    engine.forceDice(1);
    const near = act(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yK7', convert: true } as unknown as Action);
    expect(ofType(near.events, 'asl.oba.accuracy')[0]).toMatchObject({ convertDrm: 1, drm: 1, dr: 1, ok: true });
    const far = maintain(engine, act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yA1') } } as unknown as Action).state);
    engine.forceDice(1, 1, 1);
    const f = act(engine, far.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM9', convert: true } as unknown as Action);
    // 14 hexes, +2: Accuracy impossible (1 + 2 > 2), the error capped at one hex a multiple of three (FRU): 5.
    expect(ofType(f.events, 'asl.oba.accuracy')[0]).toMatchObject({ convertDrm: 2, dr: null, impossible: 'drm' });
    expect(ofType(f.events, 'asl.oba.error')[0]).toMatchObject({ cap: 5 });
  });
  it('C1.335: neither its Blast Height nor a Known unit beside it seen: it must be Corrected (no Accuracy dr, error uncapped) or Cancelled', () => {
    const { engine, state } = heldWith({}, { pieces: PIECES.filter((p) => p.id !== 'r1') });
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yX5') } } as unknown as Action).state;
    const t = maintain(engine, s0);
    expect(refusal(engine, t.state, { type: OBA_LEAVE_ACTION, battery: 'ge-105' })).toMatch(/Corrected or Cancelled/);
    expect(refusal(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yP3', convert: true })).toMatch(/Blast Height/);
    engine.forceDice(6, 4);
    const c = act(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yQ2' } as unknown as Action);
    expect(ofType(c.events, 'asl.oba.accuracy')[0]).toMatchObject({ dr: null, impossible: 'must' });
    expect(ofType(c.events, 'asl.oba.error')[0]).toMatchObject({ cap: null, extent: 6 });
  });
  it('Q&A to C1.335: only a Known unit beside the SR is seen: no Correction, but Cancel and a new AR (C1.336)', () => {
    // A SR offboard west of A5, a Known Russian in A5 in the Observer's LOS.
    const pieces = [...PIECES, { id: 'r5', def: 'ru.447', side: 'ru', hex: 'yA5' }];
    const { engine, state } = heldWith({}, { pieces });
    const a5 = pos(engine, state, 'yA5');
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: { q: a5.q - 1, r: a5.r, s: a5.s + 1 } } } as unknown as Action).state;
    const t = maintain(engine, s0);
    expect(refusal(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yB5' })).toMatch(/Cancel it and place an AR/);
    expect(refusal(engine, t.state, { type: OBA_CONVERT_ACTION, battery: 'ge-105' })).toMatch(/Offboard/);
    const c = act(engine, t.state, { type: OBA_CANCEL_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(st(engine, c.state).sr).toBeUndefined();
    expect(st(engine, c.state).access).toBe(true);
    expect(obaStep(engine.env(c.state), 'ge-105')).toBe('ar');
    expect(types(c.events)).toEqual(['asl.oba.removed']);
  });
  it('C1.333: a SR whose Base Level he sees is Converted to a FFE:1 in its hex; an un-Known enemy there takes an extra chit', () => {
    const pieces = [...PIECES, { id: 'r3', def: 'ru.447', side: 'ru', hex: 'yN5', tags: { concealed: true } }];
    const { engine, state } = heldWith({}, { pieces });
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yM5') } } as unknown as Action).state;
    const t = maintain(engine, s0, 1, 1);
    const c = act(engine, t.state, { type: OBA_CONVERT_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(types(c.events)).toEqual(['asl.oba.drawn', 'asl.oba.ffe', 'asl.oba.ffeFire', 'asl.oba.ffeFlip']);
    expect(ofType(c.events, 'asl.oba.drawn')[0]).toMatchObject({ extra: true, why: 'convert' });
    expect(ofType(c.events, 'asl.oba.ffe')[0]!['area']).toHaveLength(7);
  });
  it('a FFE:1/2 may be left (C1.334), Corrected up to 3 hexes (C1.4) or Cancelled, which ends the mission and Access (C1.35)', () => {
    const { engine, state } = heldWith({});
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { ffe: { at: pos(engine, state, 'yM5'), stage: 1, type: 'he' } } } as unknown as Action).state;
    const t = maintain(engine, s0);
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('options');
    expect(refusal(engine, t.state, { type: OBA_LEAVE_ACTION, battery: 'ge-105' })).toBeNull();
    expect(refusal(engine, t.state, { type: OBA_CONVERT_ACTION, battery: 'ge-105' })).toMatch(/Nothing/);
    expect(refusal(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM9' })).toMatch(/3 hexes/);
    expect(refusal(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM7', convert: true })).toMatch(/Only a SR/);
    engine.forceDice(1);
    const moved = act(engine, t.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM7' } as unknown as Action);
    // Moved, it is resolved there this phase (C1.5) and becomes a FFE:2.
    expect(st(engine, moved.state).ffe).toMatchObject({ stage: 2, at: { hex: 'yM7' } });
    expect(ofType(moved.events, 'asl.oba.ffe')[0]).toMatchObject({ from: 'move', was: { hex: 'yM5' } });
    const c = act(engine, t.state, { type: OBA_CANCEL_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(st(engine, c.state).ffe).toBeUndefined();
    expect(st(engine, c.state).access).toBeUndefined();
    expect(obaStep(engine.env(c.state), 'ge-105')).toBe('done');
  });
});

describe('the FFE:C (C1.34-C1.343) and the end of Access (C1.21, C1.22)', () => {
  const ffeC = (hex: string, pieces = PIECES) => {
    const { engine, state } = heldWith({}, { pieces });
    return { engine, state: act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { ffe: { at: pos(engine, state, hex), stage: 'C', type: 'he' } } } as unknown as Action).state };
  };
  it('is drawn for; with Access and a LOS to its Blast Height before the draw, one of C1.341-C1.343 is due', () => {
    const { engine, state } = ffeC('yM5');
    const t = maintain(engine, state, 1, 1);
    expect(ofType(t.events, 'asl.oba.drawn')).toHaveLength(1);
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('ffeC');
    for (const a of [OBA_FFEC_SR_ACTION, OBA_FFEC_REMOVE_ACTION]) expect(legalOf(engine, t.state, 'ge', a)).toHaveLength(1);
    expect(legalOf(engine, t.state, 'ge', OBA_CONVERT_ACTION).map((a) => a['mission'])).toEqual(['he', 'harass', 'smoke']);
    // C1.341: a SR in its place, then Corrected or left.
    const sr = act(engine, t.state, { type: OBA_FFEC_SR_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(st(engine, sr.state)).toMatchObject({ sr: { hex: 'yM5' } });
    expect(st(engine, sr.state).ffe).toBeUndefined();
    expect(obaStep(engine.env(sr.state), 'ge-105')).toBe('srAfterFfeC');
    expect(refusal(engine, sr.state, { type: OBA_LEAVE_ACTION, battery: 'ge-105' })).toBeNull();
    expect(refusal(engine, sr.state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yM7' })).toBeNull();
    expect(refusal(engine, sr.state, { type: OBA_CONVERT_ACTION, battery: 'ge-105' })).toMatch(/Nothing/);
    // C1.343: removed, then an AR may be placed.
    const rm = act(engine, t.state, { type: OBA_FFEC_REMOVE_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(st(engine, rm.state).ffe).toBeUndefined();
    expect(obaStep(engine.env(rm.state), 'ge-105')).toBe('ar');
    // C1.342: Converted to a new FFE:1 (resolved at once, C1.5, and turned to FFE:2).
    const cv = act(engine, t.state, { type: OBA_CONVERT_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(ofType(cv.events, 'asl.oba.ffe')[0]).toMatchObject({ stage: 1 });
    expect(st(engine, cv.state).ffe).toMatchObject({ stage: 2 });
  });
  it('without that LOS it comes off at once and an AR may be placed (C1.343, Q&A to C1.34)', () => {
    const { engine, state } = ffeC('yX5', PIECES.filter((p) => p.id !== 'r1'));
    const t = maintain(engine, state, 1, 1);
    expect(st(engine, t.state).ffe).toBeUndefined();
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('ar');
  });
  it('a red chit drawn for it takes it off and ends the actions (C1.21)', () => {
    const { engine, state } = ffeC('yM5');
    const t = maintain(engine, state, 2, 4);
    expect(st(engine, t.state).ffe).toBeUndefined();
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('done');
  });
  it('Access ends with a RPh in which it is onboard; without Contact it is then Cancelled (C1.21, C1.22)', () => {
    const a = ffeC('yM5');
    // Not rolled for in this PFPh, Contact lapses involuntarily (he sees its Blast Height): Access and the FFE:C stay.
    let s = until(a.engine, a.state, 'MPh', 'ge');
    expect(st(a.engine, s)).toMatchObject({ access: true, ffe: { stage: 'C' } });
    expect(st(a.engine, s).contact).toBeUndefined();
    s = until(a.engine, s, 'RPh', 'ru');
    const t = a.engine.submit(s, a.engine.legalActions(s, a.engine.currentDecision(s)!.owner).find((x) => x.type === 'endPhase')!);
    const after = until(a.engine, t.state, 'PFPh', 'ru');
    const b = batteryState(a.engine.env(after), 'ge-105');
    expect([b.access, b.ffe]).toEqual([undefined, undefined]);
  });
});

describe('the opponent may Cancel the Fire Mission when the AR finds no LOS (C1.3)', () => {
  const correcting = () => {
    const { engine, state } = heldWith({});
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yM5') } } as unknown as Action).state;
    return { engine, state: maintain(engine, s0).state };
  };
  it('is asked of the opponent; Cancelled: the SR comes off and Access is lost', () => {
    const { engine, state } = correcting();
    const t = act(engine, state, { type: OBA_CORRECT_ACTION, battery: 'ge-105', hex: 'yP5' } as unknown as Action);
    const d = engine.currentDecision(t.state)!;
    expect(d).toMatchObject({ kind: OBA_CANCEL_CHOICE_DECISION, owner: 'ru' });
    expect(engine.legalActions(t.state, 'ru').map((a) => a['cancel'])).toEqual([true, false]);
    const c = act(engine, t.state, { type: OBA_CANCEL_MISSION_ACTION, cancel: true } as unknown as Action);
    expect(st(engine, c.state).sr).toBeUndefined();
    expect(st(engine, c.state).access).toBeUndefined();
    expect(engine.currentDecision(c.state)!.kind).toBe('phase');
    const k = act(engine, t.state, { type: OBA_CANCEL_MISSION_ACTION, cancel: false } as unknown as Action);
    expect(st(engine, k.state).sr).toMatchObject({ hex: 'yM5' });
    expect(st(engine, k.state).access).toBe(true);
  });
});

describe('across turns', () => {
  it('a SR placed in the PFPh stays; the Observer is done; the next phase asks its options; the units act normally', () => {
    const { engine, state } = access();
    let s = arAt(engine, state, 'yM5', 1).state;
    expect(refusal(engine, s, { type: 'endPhase' })).toBeNull();
    s = until(engine, s, 'MPh', 'ge');
    // C1.6: the Observer may not move after a PFPh radio use; his squad may.
    expect(engine.env(s).query('move.cannotStart', { units: ['L'], doubleTime: false, assault: false }, null)).toMatch(/PFPh/);
    expect(engine.env(s).query('move.cannotStart', { units: ['g1'], doubleTime: false, assault: false }, null)).toBeNull();
    s = until(engine, s, 'DFPh', 'ru');
    // Not rolled for, Contact goes: he sees M5's Blast Height, so the loss is involuntary and the SR stays (C1.22).
    s = until(engine, s, 'PFPh', 'ru');
    const b = batteryState(engine.env(s), 'ge-105');
    expect(b.contact).toBeUndefined();
    expect(b.sr).toMatchObject({ hex: 'yM5' });
    expect(b.access).toBe(true);
    s = until(engine, s, 'PFPh', 'ge');
    expect(s.pieces['L']!.tags['obaUsed']).toBeUndefined();
    // A new Contact (no Maintenance) and the options for the SR, as C1.33 asks.
    engine.forceDice(3, 3);
    const t = act(engine, s, { type: OBA_CONTACT_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.drawn')).toEqual([]);
    expect(obaStep(engine.env(t.state), 'ge-105')).toBe('options');
  });
  it('a voluntary loss (no roll, no Blast Height in view) Cancels the mission: the SR comes off', () => {
    const { engine, state } = heldWith({}, { pieces: PIECES.filter((p) => p.id !== 'r1') });
    let s = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yX5') } } as unknown as Action).state;
    const e = act(engine, s, { type: 'endPhase' });
    expect(ofType(e.events, 'asl.oba.contactLost')[0]).toMatchObject({ voluntary: true });
    expect(ofType(e.events, 'asl.oba.removed')[0]).toMatchObject({ why: 'voluntary' });
    const b = batteryState(engine.env(e.state), 'ge-105');
    expect([b.contact, b.access, b.sr]).toEqual([undefined, undefined, undefined]);
  });
  it('a mandatory choice left as the phase ends takes the passive option (leave it if he may)', () => {
    const { engine, state } = heldWith({});
    const s0 = act(engine, state, { type: 'test.obaState', battery: 'ge-105', patch: { sr: pos(engine, state, 'yM5') } } as unknown as Action).state;
    const t = maintain(engine, s0);
    // The start is closed by an attack only once the choice is made: the attack is refused meanwhile.
    expect(engine.env(t.state).query('fire.illegal', { decl: { units: ['g2'], sw: [], target: 'yF3' }, mode: 'prep', side: 'ge' }, null)).toMatch(/First choose/);
    const l = act(engine, t.state, { type: OBA_LEAVE_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(engine.env(l.state).query('fire.illegal', { decl: { units: ['g2'], sw: [], target: 'yF3' }, mode: 'prep', side: 'ge' }, null)).toBeNull();
    expect(st(engine, l.state).sr).toMatchObject({ hex: 'yM5' });
  });
});

describe('hidden information and presentation', () => {
  it('a hidden Observer is left out of the AR events the opponent receives; the AR hex is public', () => {
    const hip = PIECES.map((p) => (p.id === 'L' || p.id === 'g1' || p.id === 'gRadio' ? { ...p, tags: { hip: true } } : p));
    const { engine, state } = access({ pieces: hip });
    const t = arAt(engine, state, 'yM5', 1);
    const theirs = JSON.parse(seatStream(engine, state, t.events, 'ru')) as { type: string; payload: Record<string, unknown> }[];
    const ar = theirs.find((e) => e.type === 'asl.oba.ar')!;
    expect(ar.payload).toMatchObject({ hex: 'yM5', los: true });
    expect(ar.payload['observer']).toBeUndefined();
    expect(ar.payload['obsHex']).toBeUndefined();
    expect(JSON.stringify(theirs.filter((e) => e.type.startsWith('asl.oba.') && e.type !== OBA_STATE_EVENT))).not.toContain('yK5');
    const mine = JSON.parse(seatStream(engine, state, t.events, 'ge')) as { type: string; payload: Record<string, unknown> }[];
    expect(mine.find((e) => e.type === 'asl.oba.ar')!.payload).toMatchObject({ observer: 'L', obsHex: 'yK5' });
  });
  it('each step is a beat of its kind; the drift one beat a hex; its rolls make no dice toasts', () => {
    const { engine, state } = access();
    const t = arAt(engine, state, 'yM5', 3, 2, 1);
    const pub = t.events.map((e) => ({ type: e.type, payload: e.payload }));
    expect(obaBeatKinds(pub.find((e) => e.type === 'asl.oba.error')!)).toEqual(['errorDirection', 'errorStep', 'errorStep']);
    expect(presentationMs(pub, 'full').queueMs).toBe(550 + 1100 + 1100 + 330 * 2 + 2100);
    expect(presentationMs(pub, 'fast').queueMs).toBe(250 + 500 + 450 + 130 * 2 + 600);
  });
});
