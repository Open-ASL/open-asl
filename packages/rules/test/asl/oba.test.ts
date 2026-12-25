import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import {
  CZ_DEF,
  CZ_DEF_ID,
  OBA_CONTACT_ACTION,
  OBA_USED,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  batteryState,
  drawPileOf,
  hidesByOwnRight,
  obaAccessRow,
  obaBeatKinds,
  obaContactOptions,
  obaDraw,
  obaFp,
  piecesModule,
  presentationMs,
  securityAreaOf,
  obaBattery,
  turnModule,
  type CounterDef,
  type FireDeclaration,
  type HexTerrainSpec,
  type ObaBatteryDef,
  type SetupAction,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { seatStream, seatView, testFire } from './helpers';

/*
 * Offboard Artillery: batteries, radios and Field Phones, Radio Contact and Battery Access (ASLRB C1.1-C1.24, C1.6, C1.61,
 * C1.63; the A25 OBA ACCESS column).
 */
/** Test-only actions: an extra Battery Access draw (C1.21), and a unit moved to a hex. */
const testOba: RuleModule = {
  id: 'test.oba',
  install(r) {
    r.action<Action & { battery: string }>({
      type: 'test.obaExtra',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        obaDraw(ctx, a.battery, { extra: true, why: 'ar' });
      },
    });
    r.action<Action & { unit: string; hex: string }>({
      type: 'test.moveTo',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit('piece.moved', { id: a.unit, loc: { kind: 'hex', hex: a.hex } });
      },
    });
  },
};
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules];

const RADIO = (nat: string, steps: { n: number; from?: { year: number; month?: number } }[]): CounterDef =>
  ({ id: `${nat}.Radio`, nationality: nat, kind: 'sw', type: 'Radio', fp: 0, range: 0, pp: 1, repair: 1, removeOnRepair6: true, contact: { steps } }) as unknown as CounterDef;
const PHONE = (nat: string): CounterDef => ({ id: `${nat}.Phone`, nationality: nat, kind: 'sw', type: 'Phone', fp: 0, range: 0, pp: 0, x: 12, contact: { steps: [{ n: 11 }] } }) as unknown as CounterDef;
const COUNTERS: Record<string, CounterDef> = {
  'ge.Radio': RADIO('ge', [{ n: 8 }]),
  'ru.Radio': RADIO('ru', [{ n: 6 }, { n: 7, from: { year: 1942, month: 7 } }, { n: 8, from: { year: 1943, month: 7 } }]),
  'ge.Phone': PHONE('ge'),
};

const BATTERIES: ObaBatteryDef[] = [
  { id: 'ge-105', side: 'ge', caliber: 105, radio: 'ge.Radio' },
  { id: 'ge-81', side: 'ge', caliber: 81, battalionMortar: true, preRegistered: true, radio: 'ge.Phone', edge: 'N' },
  { id: 'ru-122', side: 'ru', caliber: 122, ammo: 'scarce', radio: 'ru.Radio' },
  { id: 'ru-76', side: 'ru', caliber: 76, offboard: { hex: 'yA1', level: 2 } },
];
const SCENARIO = (extra: Partial<ScenarioDef> = {}, c124 = false): Partial<ScenarioDef> => ({
  date: '20 September 1942',
  month: 9,
  firstSide: 'ge',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
    { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
  ],
  ssr: [{ module: 'oba', params: { batteries: BATTERIES, ...(c124 ? { c124: true } : {}) } as unknown as Record<string, unknown>, text: '' }],
  ...extra,
});

/** The German 9-2 with the radio at K5, the 8-1 with the Field Phone at F5, two squads; the Russian 9-1 with his radio. */
const PIECES: PieceSpec[] = [
  { id: 'L91g', def: 'ge.L91', side: 'ge', hex: 'yK5' },
  { id: 'gRadio', def: 'ge.Radio', side: 'ge', heldBy: 'L91g' },
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yK5' },
  { id: 'L81', def: 'ge.L81', side: 'ge', hex: 'yF5' },
  { id: 'gPhone', def: 'ge.Phone', side: 'ge', heldBy: 'L81' },
  { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yF5' },
  { id: 'L91', def: 'ru.L91', side: 'ru', hex: 'yK8' },
  { id: 'rRadio', def: 'ru.Radio', side: 'ru', heldBy: 'L91' },
  { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yK8' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yF3' },
];

function bed(opts: { dice?: number[]; phase?: string; pieces?: PieceSpec[]; seed?: string; c124?: boolean; scenario?: Partial<ScenarioDef>; terrain?: Record<string, HexTerrainSpec> } = {}) {
  return makeEngine({
    ...(opts.terrain ? { terrain: opts.terrain } : {}),
    pieces: opts.pieces ?? PIECES,
    scenario: SCENARIO(opts.scenario, opts.c124),
    modules: ASL,
    extra: [aslObaModule, testFire, testOba],
    startPhase: opts.phase ?? 'PFPh',
    counters: COUNTERS,
    ...(opts.dice ? { dice: opts.dice } : {}),
    seed: opts.seed ?? 'oba',
  });
}
const contact = (engine: Engine, state: GameState, battery: string) => act(engine, state, { type: OBA_CONTACT_ACTION, battery } as unknown as Action);
const legalContacts = (engine: Engine, state: GameState, side: string) =>
  engine
    .legalActions(state, side)
    .filter((a) => a.type === OBA_CONTACT_ACTION)
    .map((a) => (a as unknown as { battery: string }).battery)
    .sort();
const ofType = (events: LoggedEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const endPhase = (engine: Engine, state: GameState) => act(engine, state, { type: 'endPhase' }).state;
/** Pass every decision until `phase` (of `attacker`) begins. */
function until(engine: Engine, state: GameState, phase: string, attacker?: string): GameState {
  let s = state;
  for (let guard = 0; guard < 400; guard++) {
    if (s.phase === phase && (!attacker || s.attacker === attacker)) return s;
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick = ['rout.volBreakDone', 'defPass', 'move.end', 'cc.declare', 'endPhase'].map((t) => legal.find((a) => a.type === t && (t !== 'cc.declare' || (a['attacks'] as unknown[]).length === 0))).find(Boolean) ?? legal.find((a) => a.type !== OBA_CONTACT_ACTION)!;
    s = engine.submit(s, pick).state;
  }
  throw new Error(`never reached ${phase}`);
}
const fireDecl = (units: string[], target: string, sw: string[] = []): FireDeclaration => ({ units, sw, target });

describe('the A25 OBA ACCESS column and the Draw Pile (C1.211)', () => {
  it('gives each nationality its chits, by date for the Finns', () => {
    expect(obaAccessRow('ge', { year: 1942, month: 9 })).toEqual({ black: 8, red: 3, accuracy: 2 });
    expect(obaAccessRow('ru', { year: 1944, month: 1 })).toEqual({ black: 5, red: 2, accuracy: 1 });
    expect(obaAccessRow('br', { year: 1944, month: 1 })).toEqual({ black: 8, red: 2, accuracy: 2 });
    expect(obaAccessRow('am', { year: 1944, month: 1 })).toMatchObject({ black: 10, red: 3, accuracy: 2, plentifulIncluded: true });
    expect(obaAccessRow('fi', { year: 1940, month: 1 })!.black).toBe(6);
    expect(obaAccessRow('fi', { year: 1942, month: 6 })!.black).toBe(7);
    expect(obaAccessRow('fi', { year: 1944, month: 9 })).toMatchObject({ black: 8, plentifulIncluded: true });
    expect(obaAccessRow('fi', { year: 1944, month: 10 })!.black).toBe(7);
    // Japanese and Chinese OBA wait for their chapter.
    expect(obaAccessRow('ja', { year: 1944, month: 1 })).toBeNull();
  });
  it('adds a black chit for a Pre-Registered hex and for Plentiful ammo, a red one for Scarce', () => {
    const ge = obaAccessRow('ge', { month: 1 })!;
    expect(drawPileOf(ge, 'normal', false)).toEqual({ black: 8, red: 3 });
    expect(drawPileOf(ge, 'plentiful', true)).toEqual({ black: 10, red: 3 });
    expect(drawPileOf(ge, 'scarce', false)).toEqual({ black: 8, red: 4 });
    // A25.33: the U.S. column includes the Plentiful chit; Normal ammo deducts it.
    const am = obaAccessRow('am', { month: 1 })!;
    expect(drawPileOf(am, 'plentiful', false)).toEqual({ black: 10, red: 3 });
    expect(drawPileOf(am, 'normal', false)).toEqual({ black: 9, red: 3 });
  });
  it('reads the Firepower Chart by caliber', () => {
    expect(obaFp(60)).toEqual({ fp: 8, drm: 0 });
    expect(obaFp(81)).toEqual({ fp: 16, drm: 0 });
    expect(obaFp(105)).toEqual({ fp: 20, drm: 0 });
    expect(obaFp(122)).toEqual({ fp: 24, drm: 0 });
    expect(obaFp(150)).toEqual({ fp: 30, drm: 0 });
    expect(obaFp(280)).toEqual({ fp: 36, drm: -1 });
  });
  it("sets up each battery's pile from the scenario", () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    expect(batteryState(env, 'ge-105')).toMatchObject({ black: 8, red: 3, drawn: [], reds: 0 });
    expect(batteryState(env, 'ge-81')).toMatchObject({ black: 9, red: 3 });
    expect(batteryState(env, 'ru-122')).toMatchObject({ black: 5, red: 3 });
    expect(batteryState(env, 'ru-76')).toMatchObject({ black: 5, red: 2 });
  });
});

describe('Radio Contact (C1.2, C1.22, C1.6)', () => {
  it('is offered to the phase owner at the start of his PFPh, for each battery whose Observer may call it', () => {
    const { engine, state } = bed();
    expect(legalContacts(engine, state, 'ge')).toEqual(['ge-105', 'ge-81']);
    expect(legalContacts(engine, state, 'ru')).toEqual([]);
    const opts = obaContactOptions(engine.env(state), 'ru');
    expect(opts.find((o) => o.battery.id === 'ru-122')!.illegal).toMatch(/ATTACKER/);
  });
  it('is offered to the DEFENDER, not the ATTACKER, in the DFPh', () => {
    const { engine, state } = bed({ phase: 'DFPh' });
    expect(legalContacts(engine, state, 'ru')).toEqual(['ru-122', 'ru-76']);
    expect(legalContacts(engine, state, 'ge')).toEqual([]);
  });
  it('is no longer offered once the side has attacked in the phase', () => {
    const { engine, state } = bed({ dice: [3, 4] });
    const s = act(engine, state, { type: 'test.fire', decl: fireDecl(['g2'], 'yF3'), mode: 'prep' } as unknown as Action).state;
    expect(legalContacts(engine, s, 'ge')).toEqual([]);
    expect(obaContactOptions(engine.env(s), 'ge')[0]!.illegal).toMatch(/start of the phase/);
  });
  it('needs a Good Order leader possessing the working radio', () => {
    const broken = PIECES.map((p) => (p.id === 'L91g' ? { ...p, tags: { broken: true } } : p));
    const a = bed({ pieces: broken });
    expect(legalContacts(a.engine, a.state, 'ge')).toEqual(['ge-81']);
    expect(obaContactOptions(a.engine.env(a.state), 'ge')[0]!.illegal).toMatch(/Good Order/);
    const malf = PIECES.map((p) => (p.id === 'gRadio' ? { ...p, tags: { malf: true } } : p));
    const b = bed({ pieces: malf });
    expect(obaContactOptions(b.engine.env(b.state), 'ge')[0]!.illegal).toMatch(/broken down/);
    // A squad holding the radio is no Observer.
    const squad = PIECES.map((p) => (p.id === 'gRadio' ? { ...p, heldBy: 'g1' } : p));
    const c = bed({ pieces: squad });
    expect(obaContactOptions(c.engine.env(c.state), 'ge')[0]!.illegal).toMatch(/leader/);
  });
  it('succeeds on a DR ≤ the Contact value, then draws a Battery Access chit at once (C1.21)', () => {
    // Contact DR 3+4 = 7 ≤ 8; the draw: 0 → the first chit, black.
    const { engine, state } = bed({ dice: [3, 4, 1, 1] });
    const t = contact(engine, state, 'ge-105');
    const [c] = ofType(t.events, 'asl.oba.contact');
    expect(c).toMatchObject({ battery: 'ge-105', ok: true, need: 8, drm: 0, maintain: false, observer: 'L91g', hex: 'yK5' });
    const [d] = ofType(t.events, 'asl.oba.drawn');
    expect(d).toMatchObject({ chit: 'black', extra: false, pile: 11, lost: false });
    const st = batteryState(engine.env(t.state), 'ge-105');
    expect(st).toMatchObject({ contact: true, access: true, black: 7, red: 3, drawn: ['black'], held: true, observer: 'L91g' });
  });
  it('fails on a higher DR, with no draw and no second attempt that phase', () => {
    const { engine, state } = bed({ dice: [5, 5] });
    const t = contact(engine, state, 'ge-105');
    expect(ofType(t.events, 'asl.oba.contact')[0]).toMatchObject({ ok: false });
    expect(ofType(t.events, 'asl.oba.drawn')).toEqual([]);
    expect(legalContacts(engine, t.state, 'ge')).toEqual(['ge-81']);
    expect(engine.validate(t.state, { type: OBA_CONTACT_ACTION, battery: 'ge-105', side: 'ge', decisionId: engine.currentDecision(t.state)!.id } as unknown as Action)).toMatch(/already/);
  });
  it('breaks the radio down on an Original 12; a Field Phone is eliminated by its X12', () => {
    const { engine, state } = bed({ dice: [6, 6, 6, 6] });
    const t = contact(engine, state, 'ge-105');
    expect(t.state.pieces['gRadio']!.tags['malf']).toBe(true);
    expect(ofType(t.events, 'asl.oba.contact')[0]).toMatchObject({ ok: false, broke: true });
    const u = contact(engine, t.state, 'ge-81');
    expect(u.state.pieces['gPhone']!.loc.kind).toBe('eliminated');
  });
  it('C1.24: a Field Phone malfunctions instead (B12), and radios repair on R2 with a 6 no change', () => {
    const { engine, state } = bed({ dice: [6, 6], c124: true });
    const t = contact(engine, state, 'ge-81');
    expect(t.state.pieces['gPhone']!.tags['malf']).toBe(true);
    const env = engine.env(t.state);
    expect(env.query('sw.repairNumber', { sw: 'gPhone' }, null)).toBe(2);
    expect(env.query('sw.repairSixRemoves', { sw: 'gRadio' }, true)).toBe(false);
    // Without C1.24 the counter's values stand.
    const plain = bed();
    expect(plain.engine.env(plain.state).query('sw.repairNumber', { sw: 'gRadio' }, 1)).toBe(1);
    expect(plain.engine.env(plain.state).query('sw.repairSixRemoves', { sw: 'gRadio' }, true)).toBe(true);
  });
  it('an Offboard Observer makes Contact automatically, with no DR (C1.63)', () => {
    const { engine, state } = bed({ phase: 'DFPh', dice: [1, 1] });
    const t = contact(engine, state, 'ru-76');
    expect(ofType(t.events, 'asl.oba.contact')[0]).toMatchObject({ ok: true, need: null, dice: null, offboard: true });
    expect(ofType(t.events, 'asl.oba.drawn')).toHaveLength(1);
  });
  it('the Russian radio Contact value follows the date (C1.2 EX)', () => {
    const { engine, state } = bed({ phase: 'DFPh' });
    expect(obaContactOptions(engine.env(state), 'ru').find((o) => o.battery.id === 'ru-122')!.need).toBe(7);
    const late = bed({ phase: 'DFPh', scenario: { date: '1 August 1943', month: 8 } });
    expect(obaContactOptions(late.engine.env(late.state), 'ru').find((o) => o.battery.id === 'ru-122')!.need).toBe(8);
  });
});

describe('the Observer after using a radio (C1.6)', () => {
  it('is marked Prep Fire, may not fire, direct or move in the next MPh; his squad may', () => {
    const { engine, state } = bed({ dice: [3, 4, 1, 1] });
    const s = contact(engine, state, 'ge-105').state;
    expect(s.pieces['L91g']!.tags['fire']).toBe('prep');
    expect(typeof s.pieces['L91g']!.tags[OBA_USED]).toBe('string');
    const env = engine.env(s);
    expect(env.query('fire.illegal', { decl: { ...fireDecl(['g1'], 'yK8'), directors: ['L91g'] }, mode: 'prep', side: 'ge' }, null)).toMatch(/radio/);
    expect(env.query('unit.actionIllegal', { unit: 'L91g' }, null)).toMatch(/radio/);
    expect(env.query('unit.actionIllegal', { unit: 'g1' }, null)).toBeNull();
    const m = until(engine, s, 'MPh', 'ge');
    // The Prep Fire marker already keeps him from moving; a concealed Observer, unmarked, is kept by C1.6 itself.
    expect(engine.env(m).query('move.cannotStart', { units: ['L91g'], doubleTime: false, assault: false }, null)).toBeTruthy();
    expect(engine.env(m).query('move.cannotStart', { units: ['g1'], doubleTime: false, assault: false }, null)).toBeNull();
  });
  it('a hidden or concealed Observer gets no fire marker and keeps his "?"', () => {
    const cz = PIECES.map((p) => (p.id === 'L91g' ? { ...p, tags: { concealed: true } } : p));
    const { engine, state } = bed({ pieces: cz, dice: [3, 4, 1, 1] });
    const s = contact(engine, state, 'ge-105').state;
    expect(s.pieces['L91g']!.tags['fire']).toBeUndefined();
    expect(s.pieces['L91g']!.tags['concealed']).toBe(true);
    const m = until(engine, s, 'MPh', 'ge');
    expect(engine.env(m).query('move.cannotStart', { units: ['L91g'], doubleTime: false, assault: false }, null)).toMatch(/radio in the PFPh/);
  });
  it('the radio is no weapon: no fire declaration may use it', () => {
    const { engine, state } = bed();
    expect(engine.env(state).query('fire.illegal', { decl: fireDecl([], 'yK6', ['gRadio']), mode: 'prep', side: 'ge' }, null)).toBeTruthy();
    expect(engine.env(state).query('fire.illegal', { decl: fireDecl(['g1'], 'yK6', ['gRadio']), mode: 'prep', side: 'ge' }, null)).toBeTruthy();
  });
  it('the marker is gone and the leader acts normally as the next Player Turn begins', () => {
    const { engine, state } = bed({ dice: [3, 4, 1, 1] });
    let s = contact(engine, state, 'ge-105').state;
    s = until(engine, s, 'PFPh', 'ru');
    expect(s.pieces['L91g']!.tags[OBA_USED]).toBeUndefined();
    expect(engine.env(s).query('unit.actionIllegal', { unit: 'L91g' }, null)).toBeNull();
    s = until(engine, s, 'MPh', 'ge');
    expect(s.pieces['L91g']!.tags[OBA_USED]).toBeUndefined();
    expect(engine.env(s).query('move.cannotStart', { units: ['L91g'], doubleTime: false, assault: false }, null)).toBeNull();
  });
});

describe('Maintenance and losing Contact (C1.22, C1.61)', () => {
  const made = () => {
    // Contact 7 and a black chit in the German PFPh.
    const b = bed({ dice: [3, 4, 1, 1] });
    return { engine: b.engine, state: contact(b.engine, b.state, 'ge-105').state };
  };
  it('is offered in the next phase the side may call, with the -1 DRM', () => {
    const { engine, state } = made();
    const s = until(engine, state, 'DFPh', 'ru');
    const o = obaContactOptions(engine.env(s), 'ge').find((x) => x.battery.id === 'ge-105')!;
    expect(o).toMatchObject({ maintain: true, drm: -1, illegal: null });
    expect(legalContacts(engine, s, 'ge')).toContain('ge-105');
    // Battalion mortar OBA: -2.
    expect(obaContactOptions(engine.env(s), 'ge').find((x) => x.battery.id === 'ge-81')!.maintain).toBe(false);
  });
  it('a Maintenance DR keeps Contact and draws again: the previous chit is removed for good', () => {
    const { engine, state } = made();
    let s = until(engine, state, 'DFPh', 'ru');
    engine.forceDice(4, 5, 1, 1);
    const t = contact(engine, s, 'ge-105');
    expect(ofType(t.events, 'asl.oba.contact')[0]).toMatchObject({ ok: true, maintain: true, drm: -1 });
    s = t.state;
    expect(batteryState(engine.env(s), 'ge-105')).toMatchObject({ contact: true, access: true, black: 6, drawn: ['black', 'black'] });
  });
  it('not rolling for it at the start of the phase loses Contact and Access voluntarily', () => {
    const { engine, state } = made();
    let s = until(engine, state, 'DFPh', 'ru');
    s = endPhase(engine, s);
    const st = batteryState(engine.env(s), 'ge-105');
    expect(st.contact).toBeUndefined();
    expect(st.access).toBeUndefined();
    expect(st.held).toBeUndefined();
  });
  it('the side attacking first in the phase ends the start: Contact not rolled for is lost voluntarily', () => {
    const { engine, state } = made();
    let s = until(engine, state, 'DFPh', 'ru');
    engine.forceDice(3, 4);
    const t = act(engine, s, { type: 'test.fire', decl: fireDecl(['g2'], 'yF3'), mode: 'final' } as unknown as Action);
    s = t.state;
    expect(ofType(t.events, 'asl.oba.contactLost')[0]).toMatchObject({ battery: 'ge-105', voluntary: true });
    expect(batteryState(engine.env(s), 'ge-105').access).toBeUndefined();
  });
  it('a failed Maintenance DR loses Contact involuntarily: Access is kept', () => {
    const { engine, state } = made();
    let s = until(engine, state, 'DFPh', 'ru');
    engine.forceDice(5, 6);
    s = contact(engine, s, 'ge-105').state;
    const st = batteryState(engine.env(s), 'ge-105');
    expect(st.contact).toBeUndefined();
    expect(st.access).toBe(true);
    expect(typeof st.involuntaryAt).toBe('string');
  });
  it('an Observer no longer in Good Order loses Contact at once, involuntarily (C1.61)', () => {
    const { engine, state } = made();
    const broken = { ...state, pieces: { ...state.pieces, L91g: { ...state.pieces['L91g']!, tags: { ...state.pieces['L91g']!.tags, broken: true } } } } as GameState;
    // Any action runs the check.
    engine.forceDice(3, 3, 1, 1);
    const t = contact(engine, broken, 'ge-81');
    expect(ofType(t.events, 'asl.oba.contactLost')[0]).toMatchObject({ battery: 'ge-105', voluntary: false, why: 'notGoodOrder' });
    expect(batteryState(engine.env(t.state), 'ge-105').access).toBe(true);
  });
});

describe('Battery Access chits (C1.21, C1.211)', () => {
  it('a red chit fails Access, is kept out, and the second red loses the battery for the scenario', () => {
    // 11 chits (8B/3R): value 8 → index 8 → red. Then 10 chits (7B/3R... the red gone: 8B/2R): value 9 → red.
    const { engine, state } = bed({ dice: [3, 4, 2, 3] });
    let t = contact(engine, state, 'ge-105');
    expect(ofType(t.events, 'asl.oba.drawn')[0]).toMatchObject({ chit: 'red', lost: false });
    let st = batteryState(engine.env(t.state), 'ge-105');
    expect(st).toMatchObject({ contact: true, black: 8, red: 2, reds: 1, drawn: ['red'] });
    expect(st.access).toBeUndefined();
    let s = until(engine, t.state, 'DFPh', 'ru');
    engine.forceDice(3, 4, 2, 4);
    t = contact(engine, s, 'ge-105');
    expect(ofType(t.events, 'asl.oba.drawn')[0]).toMatchObject({ chit: 'red', lost: true });
    st = batteryState(engine.env(t.state), 'ge-105');
    expect(st).toMatchObject({ lost: true, reds: 2, drawn: ['red', 'red'] });
    s = until(engine, t.state, 'PFPh', 'ge');
    expect(legalContacts(engine, s, 'ge')).not.toContain('ge-105');
    expect(obaContactOptions(engine.env(s), 'ge')[0]!.illegal).toMatch(/for the scenario/);
  });
  it('an extra chit is shown and mixed back; a red one never counts toward the two', () => {
    const { engine, state } = bed({ dice: [3, 4, 1, 1] });
    const s = contact(engine, state, 'ge-105').state;
    // C1.21's extra draw is made at AR placement and Conversion: drawn here by a test action.
    const before = batteryState(engine.env(s), 'ge-105');
    engine.forceDice(2, 3);
    const t = act(engine, s, { type: 'test.obaExtra', battery: 'ge-105' } as unknown as Action);
    const [d] = ofType(t.events, 'asl.oba.drawn');
    expect(d).toMatchObject({ chit: 'red', extra: true, lost: false });
    const after = batteryState(engine.env(t.state), 'ge-105');
    expect(after).toMatchObject({ black: before.black, red: before.red, reds: 0, drawn: before.drawn });
    expect(after.access).toBeUndefined();
  });
});

describe('Field Phones (C1.23)', () => {
  it('a Field Phone and its Observer may set up hidden in Concealment Terrain with no special rule, never in the open', () => {
    const { engine, state } = bed({ terrain: { yF5: { terrain: 'woods' } } });
    const env = engine.env(state);
    const why = (hidden: string[], placements: Record<string, string>, sw: Record<string, string> = {}) =>
      env.query('setup.illegal', { side: 'ge', todo: Object.keys(placements), action: { type: 'setup.place', side: 'ge', decisionId: 'd', placements, hidden, sw } as unknown as SetupAction }, null);
    expect(why(['L81'], { L81: 'yF5', g2: 'yF5' })).toBeNull();
    expect(why(['L81'], { L81: 'yF6' })).toMatch(/only in Concealment Terrain \(ASLRB C1\.23, A12\.3\)/);
    // The squad beside him has no such right; given the phone by the setup, it has. A radio's possessor has none (C1.23 is
    // the Field Phone's).
    expect(hidesByOwnRight(env, 'g2', 'yF5')).toBeNull();
    expect(hidesByOwnRight(env, 'g2', 'yF5', { gPhone: 'g2' })).toEqual({ why: null });
    expect(hidesByOwnRight(env, 'L81', 'yF5', { gPhone: 'g2' })).toBeNull();
    expect(hidesByOwnRight(env, 'L91g', 'yF5')).toBeNull();
  });
  it('the setup hides the Observer with his Field Phone where he may (C1.23)', () => {
    const { engine, state } = makeEngine({
      board: 'y',
      terrain: { yF5: { terrain: 'woods' } },
      scenario: SCENARIO({ forces: [{ id: 'ge', side: 'ge', units: [{ def: 'ge.L81', count: 1, withSw: ['ge.Phone'] }], setup: { kind: 'area', description: 'test', hexes: ['yF5', 'yF6'] } }], ssr: [{ module: 'oba', params: { batteries: [{ id: 'ge-81', side: 'ge', caliber: 81, radio: 'ge.Phone', edge: 'N' }] }, text: '' }] } as never) as never,
      modules: ASL,
      extra: [aslObaModule],
      startPhase: 'setup',
      counters: { ...COUNTERS, [CZ_DEF_ID]: CZ_DEF },
      pieces: [{ id: 'r1', def: 'ru.447', side: 'ru', hex: 'yK8' }],
    });
    const leader = Object.values(state.pieces).find((p) => p.defId === 'ge.L81')!.id;
    const phone = Object.values(state.pieces).find((p) => p.defId === 'ge.Phone')!.id;
    const d = engine.currentDecision(state)!;
    const place = (hex: string) => ({ type: 'setup.place', side: d.owner, decisionId: d.id, placements: { [leader]: hex }, hidden: [leader] }) as unknown as Action;
    expect(engine.validate(state, place('yF6'))).toMatch(/only in Concealment Terrain/);
    const t = engine.submit(state, place('yF5'));
    expect([t.state.pieces[leader]!.tags['hip'], t.state.pieces[phone]!.tags['hip']]).toEqual([true, true]);
    expect(t.state.pieces[phone]!.loc).toMatchObject({ kind: 'held', by: leader });
  });
  it('stay in their Location when their possessor moves away', () => {
    const { engine, state } = bed();
    const t = act(engine, state, { type: 'test.moveTo', unit: 'L81', hex: 'yF6' } as unknown as Action);
    expect(t.state.pieces['L81']!.loc).toMatchObject({ kind: 'hex', hex: 'yF6' });
    expect(t.state.pieces['gPhone']!.loc).toMatchObject({ kind: 'hex', hex: 'yF5' });
    // A radio goes with its possessor.
    const u = act(engine, state, { type: 'test.moveTo', unit: 'L91g', hex: 'yK6' } as unknown as Action);
    expect(u.state.pieces['gRadio']!.loc).toMatchObject({ kind: 'held', by: 'L91g' });
  });
  it('have a Security Area from the phone to the Friendly Board Edge, along its hex column', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-81')!;
    // C1.23 EX: a phone in E5 has E5-E1 with the north edge friendly, E5-E10 with the south.
    expect(securityAreaOf(env, def, 'yE5')).toEqual(['yE5', 'yE4', 'yE3', 'yE2', 'yE1']);
    expect(securityAreaOf(env, { ...def, edge: 'S' }, 'yE5')).toEqual(['yE5', 'yE6', 'yE7', 'yE8', 'yE9', 'yE10']);
    // A column with a half hex at the edge runs to it.
    expect(securityAreaOf(env, def, 'yF5')).toEqual(['yF5', 'yF4', 'yF3', 'yF2', 'yF1', 'yF0']);
    expect(batteryState(env, 'ge-81').securityArea).toEqual(['yF5', 'yF4', 'yF3', 'yF2', 'yF1', 'yF0']);
  });
  it("are cut by the opponent's Original 2 DR for his unit in the area", () => {
    // The Russian squad at F3 (in the area) fires in the DFPh with an Original 2.
    const { engine, state } = bed({ phase: 'DFPh', dice: [1, 1] });
    const t = act(engine, state, { type: 'test.fire', decl: fireDecl(['r2'], 'yF5'), mode: 'final' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.lineCut')[0]).toMatchObject({ battery: 'ge-81' });
    expect(t.state.pieces['gPhone']!.loc.kind).toBe('eliminated');
    expect(batteryState(engine.env(t.state), 'ge-81').cut).toBe(true);
  });
  it('are not cut by an Original 2 for a unit outside the area, nor by its own side', () => {
    const { engine, state } = bed({ phase: 'DFPh', dice: [1, 1] });
    const t = act(engine, state, { type: 'test.fire', decl: fireDecl(['r1'], 'yK5'), mode: 'final' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.lineCut')).toEqual([]);
    const g = bed({ dice: [1, 1] });
    const u = act(g.engine, g.state, { type: 'test.fire', decl: fireDecl(['g2'], 'yF3'), mode: 'prep' } as unknown as Action);
    expect(ofType(u.events, 'asl.oba.lineCut')).toEqual([]);
  });
});

describe('hidden information', () => {
  it('the Draw Pile order is in no view: every seed gives the same views before the draw', () => {
    const views = ['a', 'b', 'c'].map((seed) => {
      const { engine, state } = bed({ seed });
      return ['ge', 'ru', null].map((v) => seatView(engine, state, v)).join('|');
    });
    expect(new Set(views).size).toBe(1);
  });
  it('the drawn chit is shown to both sides', () => {
    const { engine, state } = bed({ dice: [3, 4, 2, 3] });
    const t = contact(engine, state, 'ge-105');
    for (const v of ['ge', 'ru', null]) {
      const stream = JSON.parse(seatStream(engine, state, t.events, v)) as { type: string; payload: Record<string, unknown> }[];
      expect(stream.find((e) => e.type === 'asl.oba.drawn')!.payload).toMatchObject({ chit: 'red', battery: 'ge-105' });
    }
  });
  it("the Security Area is its owner's", () => {
    const { engine, state } = bed();
    const mine = JSON.parse(seatView(engine, state, 'ge'));
    const theirs = JSON.parse(seatView(engine, state, 'ru'));
    expect(mine.ext['asl.oba'].batteries['ge-81'].securityArea).toBeDefined();
    expect(theirs.ext['asl.oba'].batteries['ge-81'].securityArea).toBeUndefined();
  });
  it('a hidden Observer is left out of the Contact event the opponent receives, which still plays', () => {
    const hip = PIECES.map((p) => (p.id === 'L81' || p.id === 'g2' ? { ...p, tags: { hip: true } } : p.id === 'gPhone' ? { ...p, tags: { hip: true } } : p));
    const { engine, state } = bed({ pieces: hip, dice: [3, 4, 1, 1] });
    const t = contact(engine, state, 'ge-81');
    const theirs = JSON.parse(seatStream(engine, state, t.events, 'ru')) as { type: string; payload: Record<string, unknown> }[];
    const c = theirs.find((e) => e.type === 'asl.oba.contact')!;
    expect(c.payload['observer']).toBeUndefined();
    expect(c.payload['hex']).toBeUndefined();
    expect(c.payload['ok']).toBe(true);
    expect(theirs.find((e) => e.type === 'asl.oba.drawn')).toBeDefined();
    expect(JSON.stringify(theirs)).not.toContain('L81');
    const mine = JSON.parse(seatStream(engine, state, t.events, 'ge')) as { type: string; payload: Record<string, unknown> }[];
    expect(mine.find((e) => e.type === 'asl.oba.contact')!.payload['observer']).toBe('L81');
  });
});

describe('presentation beats', () => {
  it('a Contact DR and the draw are beats of their own, not dice toasts', () => {
    const { engine, state } = bed({ dice: [3, 4, 1, 1] });
    const t = contact(engine, state, 'ge-105');
    const pub = t.events.map((e) => ({ type: e.type, payload: e.payload }));
    expect(obaBeatKinds(pub.find((e) => e.type === 'asl.oba.drawn')!)).toEqual(['accessShuffle', 'accessDraw', 'accessResult']);
    expect(presentationMs(pub, 'full').queueMs).toBe(2300 + 2000 + 1800 + 2100);
    expect(presentationMs(pub, 'fast').queueMs).toBe(900 + 500 + 950 + 1100);
    expect(presentationMs(pub, 'off').queueMs).toBe(0);
  });
});
