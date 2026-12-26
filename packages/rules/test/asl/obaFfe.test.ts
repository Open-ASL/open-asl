import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import {
  OBA_CONTACT_ACTION,
  OBA_FFE_NOW_ACTION,
  OBA_STATE_EVENT,
  TAG_LIFECYCLE,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  batteryState,
  blastArea,
  ffeColumn,
  obaBattery,
  obaBeatKinds,
  obaStamp,
  piecesModule,
  posOf,
  presentationMs,
  turnModule,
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
import { seatStream, testFire } from './helpers';

/*
 * Offboard Artillery: the Fire For Effect (ASLRB C1.5-C1.57).
 *
 * The map (board y, open ground but): woods in N4-N6, a stone building in H5. The German 105mm battery's Observer is in K5;
 * its FFE is placed on M5. A Russian squad stands in M5, another in M8 (outside); a German squad in L5 (inside, beside
 * the FFE), another in F5.
 */
const testOba: RuleModule = {
  id: 'test.obaFfe',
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
const PHONE = (nat: string): CounterDef => ({ id: `${nat}.Phone`, nationality: nat, kind: 'sw', type: 'Phone', fp: 0, range: 0, pp: 0, x: 12, contact: { steps: [{ n: 11 }] } }) as unknown as CounterDef;
const COUNTERS: Record<string, CounterDef> = { 'ge.Radio': RADIO('ge', 8), 'ru.Radio': RADIO('ru', 7), 'ru.Phone': PHONE('ru') };
const BATTERIES: ObaBatteryDef[] = [
  { id: 'ge-105', side: 'ge', caliber: 105, radio: 'ge.Radio' },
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
function bed(opts: { phase?: string; pieces?: PieceSpec[]; batteries?: ObaBatteryDef[]; seed?: string } = {}) {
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
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, testOba], startPhase: opts.phase ?? 'PFPh', counters: COUNTERS, terrain: TERRAIN, seed: opts.seed ?? 'obaFfe' });
}
const ofType = (events: LoggedEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const st = (engine: Engine, s: GameState, id = 'ge-105') => batteryState(engine.env(s), id);
const ffeAt = (engine: Engine, s: GameState, hex: string, stage: ObaFfe['stage'] = 1): ObaFfe => ({ at: posOf(engine.env(s), hex), stage, type: 'he' });
const patch = (engine: Engine, s: GameState, p: Partial<BatteryState>, id = 'ge-105') => act(engine, s, { type: 'test.obaState', battery: id, patch: p } as unknown as Action);
/** A FFE:1 on M5 whose battery may no longer attempt Contact this phase (the attempt made): resolved as the action ends. */
function placed(opts: Parameters<typeof bed>[0] & { hex?: string; stage?: ObaFfe['stage'] } = {}) {
  const { engine, state } = bed(opts);
  const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(engine.env(state)), ffe: ffeAt(engine, state, opts.hex ?? 'yM5', opts.stage ?? 1) });
  return { engine, state, t };
}
const contact = (engine: Engine, s: GameState, battery = 'ge-105') => act(engine, s, { type: OBA_CONTACT_ACTION, battery } as unknown as Action);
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

describe('resolving a FFE (C1.5)', () => {
  it('a FFE:1 is resolved once in its phase, hex by hex, and becomes a FFE:2', () => {
    const { engine, state, t } = placed();
    const fire = ofType(t.events, 'asl.oba.ffeFire');
    expect(fire).toHaveLength(1);
    const hexes = (fire[0]!['hexes'] as { hex: string; dice: number[] }[]).map((h) => h.hex);
    const area = blastArea(engine.env(state), posOf(engine.env(state), 'yM5'));
    expect(area).toHaveLength(7);
    // Every onboard hex of the Blast Area is rolled, empty open ground too (C1.5).
    expect(hexes).toEqual(area);
    // One DR per hex (labelled, off the dice toasts).
    expect(t.events.filter((e) => e.type === 'dice.rolled' && /^FFE DR \(ge-105\)/.test(String((e.payload as { label: string }).label)))).toHaveLength(hexes.length);
    expect(ofType(t.events, 'asl.oba.ffeFlip')).toEqual([expect.objectContaining({ battery: 'ge-105', from: 1, to: 2 })]);
    expect(st(engine, t.state).ffe).toMatchObject({ stage: 2, resolvedAt: obaStamp(engine.env(t.state)) });
    // Once a phase: nothing more happens on the next action.
    const again = patch(engine, t.state, {});
    expect(ofType(again.events, 'asl.oba.ffeFire')).toHaveLength(0);
  });

  it('attacks friend and foe alike at the battery FP; an Original 2 is a CH on the doubled FP (C1.5, C1.53, C.7)', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-105')!;
    expect(ffeColumn(env, def, false)).toEqual({ column: 20, drm: 0 });
    // 40 FP: the 36 column, -1 per whole 8 FP over 36: none.
    expect(ffeColumn(env, def, true)).toEqual({ column: 36, drm: 0 });
    expect(ffeColumn(env, { ...def, caliber: 150 }, true)).toEqual({ column: 36, drm: -3 });
    expect(ffeColumn(env, { ...def, caliber: 250 }, false)).toEqual({ column: 36, drm: -1 });
    // Every DR a 2: KIA in each attacked hex, German and Russian squads alike.
    const probe = placed();
    const n = (ofType(probe.t.events, 'asl.oba.ffeFire')[0]!['hexes'] as unknown[]).length;
    engine.forceDice(...Array.from({ length: n * 2 }, () => 1));
    const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], tried: obaStamp(env), ffe: ffeAt(engine, state, 'yM5') });
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    const m5 = (fire['hexes'] as { hex: string; ch: boolean; column: number; kia: boolean; locs: { result: string }[] }[]).find((h) => h.hex === 'yM5')!;
    expect(m5).toMatchObject({ ch: true, column: 36, kia: true });
    expect(m5.locs[0]!.result).toMatch(/KIA/);
    for (const id of ['r1', 'g3']) expect(t.state.pieces[id]?.loc.kind ?? 'eliminated').not.toBe('hex');
    expect(t.state.pieces['r2']!.loc.kind).toBe('hex');
    expect(t.state.pieces['g1']!.loc.kind).toBe('hex');
  });

  it('an Original KIA DR in an enemy Field Phone Security Area cuts its line (C1.23)', () => {
    const batteries: ObaBatteryDef[] = [...BATTERIES, { id: 'ru-81', side: 'ru', caliber: 81, radio: 'ru.Phone', edge: 'S' }];
    const pieces: PieceSpec[] = [...PIECES, { id: 'rPhone', def: 'ru.Phone', side: 'ru', heldBy: 'Lr' }];
    const probe = (() => {
      const { engine, state } = bed({ batteries, pieces });
      return { engine, state, n: (ofType(patch(engine, state, { access: true, tried: obaStamp(engine.env(state)), ffe: ffeAt(engine, state, 'yM5') }).events, 'asl.oba.ffeFire')[0]!['hexes'] as unknown[]).length };
    })();
    // With a Russian Field Phone uncut, every Blast Area hex is rolled (its Security Area is secret).
    expect(probe.n).toBe(7);
    const { engine, state } = bed({ batteries, pieces });
    const s1 = patch(engine, state, { securityArea: ['yM5', 'yM6'] }, 'ru-81').state;
    engine.forceDice(...Array.from({ length: 14 }, () => 1));
    const t = patch(engine, s1, { access: true, tried: obaStamp(engine.env(s1)), ffe: ffeAt(engine, s1, 'yM5') });
    expect(ofType(t.events, 'asl.oba.lineCut')).toEqual([expect.objectContaining({ battery: 'ru-81' })]);
    expect(st(engine, t.state, 'ru-81').cut).toBe(true);
  });

  it('a unit beneath a foxhole has +4 TEM against the FFE (B27.3, C1.52)', () => {
    const { engine, state } = bed({ pieces: PIECES.map((p) => (p.id === 'r1' ? { ...p, pos: { ent: 'foxhole' as const } } : p)) });
    const env = engine.env(state);
    const attack = { mode: 'final' as const, side: 'ge', target: 'yM5', parts: [], targets: ['r1'], hindrance: 0, ordnance: { targetType: 'ATT' as const, ch: false, column: 20, indirect: true, oba: true } };
    const withFox = env.query('fire.unitDrm', { attack, unit: 'r1' }, 0);
    const mortar = env.query('fire.unitDrm', { attack: { ...attack, ordnance: { ...attack.ordnance, oba: false } }, unit: 'r1' }, 0);
    expect(withFox - mortar).toBe(2);
  });

  it('rolls an empty open hex like any other: every Location of every onboard Blast Area hex has its DR (C1.5, B23.32)', () => {
    const { engine, t } = placed({ hex: 'yH6' });
    const fire = ofType(t.events, 'asl.oba.ffeFire')[0]!;
    const rolled = fire['hexes'] as { hex: string; locs: { loc: string }[] }[];
    expect(rolled.map((h) => h.hex)).toEqual(fire['area']);
    // The building's upper level takes the hex's DR too, empty or not.
    const env = engine.env(t.state);
    for (const h of rolled) expect(h.locs.map((l) => l.loc)).toEqual(env.query('fire.indirectLocations', { target: h.hex }, [h.hex]));
  });

  it('a FFE:C is never resolved in a fire phase (C1.34)', () => {
    const { t } = placed({ stage: 'C' });
    expect(ofType(t.events, 'asl.oba.ffeFire')).toHaveLength(0);
  });

  it('waits on the Contact attempt: the side attacks only after it, or after firing the FFE without it (C1.5, C1.22)', () => {
    const { engine, state } = bed();
    const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], ffe: ffeAt(engine, state, 'yM5') });
    expect(ofType(t.events, 'asl.oba.ffeFire')).toHaveLength(0);
    const decl = { decl: { units: ['g2'], sw: [], target: 'yF3' }, mode: 'prep' as const, side: 'ge' };
    expect(engine.env(t.state).query('fire.illegal', decl, null)).toMatch(/First attempt Contact/);
    expect(engine.legalActions(t.state, 'ge').filter((a) => a.type === OBA_FFE_NOW_ACTION)).toEqual([expect.objectContaining({ battery: 'ge-105' })]);
    const now = act(engine, t.state, { type: OBA_FFE_NOW_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(ofType(now.events, 'asl.oba.ffeFire')).toHaveLength(1);
    expect(engine.env(now.state).query('fire.illegal', decl, null)).toBeNull();
    // The attempt is forgone for the phase.
    expect(engine.validate(now.state, { type: OBA_CONTACT_ACTION, battery: 'ge-105', side: 'ge', decisionId: engine.currentDecision(now.state)!.id } as unknown as Action)).not.toBeNull();
  });

  it('a failed Contact attempt leaves the FFE to be resolved at once (C1.22)', () => {
    const { engine, state } = bed();
    const t = patch(engine, state, { access: true, black: 7, drawn: ['black'], ffe: ffeAt(engine, state, 'yM5') });
    engine.forceDice(5, 6);
    const c = contact(engine, t.state);
    expect(ofType(c.events, 'asl.oba.contact')[0]).toMatchObject({ ok: false });
    expect(ofType(c.events, 'asl.oba.ffeFire')).toHaveLength(1);
  });

  it('runs into the next Player Turn: the FFE:2 is resolved in the next friendly fire phase (the DFPh) and becomes a FFE:C; the units still act', () => {
    const { engine, t } = placed();
    let s = until(engine, t.state, 'MPh', 'ru');
    // The Russian MPh: the survivors outside the Blast Area may move.
    expect(engine.legalActions(s, 'ru').some((a) => a.type === 'move.start')).toBe(true);
    s = until(engine, s, 'DFPh', 'ru');
    // "the next friendly PFPh/DFPh (whichever comes first)": the German DFPh; its attacks wait for the FFE.
    expect(st(engine, s).ffe).toMatchObject({ stage: 2 });
    expect(engine.env(s).query('fire.illegal', { decl: { units: ['g2'], sw: [], target: 'yF3' }, mode: 'final', side: 'ge' }, null)).toMatch(/First attempt Contact/);
    const now = act(engine, s, { type: OBA_FFE_NOW_ACTION, battery: 'ge-105' } as unknown as Action);
    expect(ofType(now.events, 'asl.oba.ffeFlip')).toEqual([expect.objectContaining({ from: 2, to: 'C' })]);
    expect(st(engine, now.state).ffe).toMatchObject({ stage: 'C' });
    expect(engine.env(now.state).query('fire.illegal', { decl: { units: ['g2'], sw: [], target: 'yF3' }, mode: 'final', side: 'ge' }, null)).toBeNull();
    // Without Contact the FFE:C comes off as the next RPh ends (C1.21, C1.22); then the German turn plays normally.
    s = until(engine, now.state, 'PFPh', 'ge');
    expect(st(engine, s).ffe).toBeUndefined();
    expect(s.turn).toBe(2);
    // No tag of the FFE's own is left on any unit.
    for (const p of Object.values(s.pieces)) for (const k of Object.keys(p.tags)) expect(TAG_LIFECYCLE[k] ?? 'unlisted').not.toBe('unlisted');
    // The German squads fire and move normally.
    expect(engine.env(s).query('fire.illegal', { decl: { units: ['g2'], sw: [], target: 'yF3' }, mode: 'prep', side: 'ge' }, null)).toBeNull();
    s = until(engine, s, 'MPh', 'ge');
    expect(engine.legalActions(s, 'ge').some((a) => a.type === 'move.start')).toBe(true);
  });
  it('a FFE:2 not settled by the end of the friendly fire phase is resolved as it ends (C1.5, C1.22)', () => {
    const { engine, t } = placed();
    const s = until(engine, t.state, 'DFPh', 'ru');
    const end = until(engine, s, 'RtPh', 'ru');
    expect(st(engine, end).ffe).toMatchObject({ stage: 'C' });
  });
});

describe('units entering a FFE (C1.51)', () => {
  it('a unit moving into a Blast Area hex is attacked there, with FFMO (MPh), the FFE of any stage', () => {
    // The FFE:1 resolved, now a FFE:2 (a FFE:C without Contact would come off as the Russian RPh ends, C1.21).
    const { engine, t } = placed();
    let s = until(engine, t.state, 'MPh', 'ru');
    // The Germans decline every First Fire chance.
    const pass = (x: GameState) => {
      let y = x;
      while (engine.currentDecision(y)?.owner === 'ge') y = act(engine, y, engine.legalActions(y, 'ge').find((a) => a.type === 'defPass') as unknown as Action).state;
      return y;
    };
    s = pass(act(engine, s, { type: 'move.start', units: ['r2'] }).state);
    s = pass(act(engine, s, { type: 'move.step', to: 'yM7' }).state);
    const r = act(engine, s, { type: 'move.step', to: 'yM6' });
    const enter = ofType(r.events, 'asl.oba.ffeEnter');
    expect(enter).toEqual([expect.objectContaining({ battery: 'ge-105', hex: 'yM6', how: 'move', column: 20 })]);
    // Open ground, moving: FFMO -1 and FFNAM -1 apply in the MPh.
    expect(enter[0]!['drm']).toBe(-2);
    // Only the entering stack: no other unit and no terrain.
    expect(JSON.stringify(enter)).not.toContain('r1');
  });
});

describe('friendly units within a FFE (C1.54)', () => {
  it('lowers the Morale of the battery side units in its Blast Area by one, never the enemy or the exempt Observer', () => {
    const { engine, t } = placed();
    expect(morale(engine, t.state, 'g3')).toBe(6);
    expect(morale(engine, t.state, 'g2')).toBe(7);
    const r1 = t.state.pieces['r1'];
    if (r1?.loc.kind === 'hex') expect(morale(engine, t.state, 'r1')).toBe(7);
    // An Observer within it by his Accurate placement keeps his Morale.
    const { engine: e2, state: s2 } = bed();
    const ffe = { ...ffeAt(e2, s2, 'yL5'), exempt: 'L', resolvedAt: obaStamp(e2.env(s2)) };
    const p = patch(e2, s2, { access: true, black: 7, drawn: ['black'], tried: obaStamp(e2.env(s2)), ffe });
    expect(e2.env(p.state).query('unit.morale', { unit: 'L' }, 9)).toBe(9);
    expect(e2.env(p.state).query('unit.morale', { unit: 'g1' }, 7)).toBe(6);
  });
});

describe('the FFE as a LOS Hindrance (C1.57)', () => {
  it('+1 to a LOS traced into, through or out of the Blast Area, two FFEs +2', () => {
    const { engine, state } = bed();
    const trace = (s: GameState, from: string, to: string) => engine.env(s).query('los.trace', { from, to }, { clear: true, hindrance: 0, parts: [] });
    expect(trace(state, 'yM8', 'yM2').hindrance).toBe(0);
    const one = patch(engine, state, { access: true, tried: obaStamp(engine.env(state)), ffe: ffeAt(engine, state, 'yM5', 'C') }).state;
    // Through it, out of it, into it: +1 (never more than +1 for one FFE, however many of its hexes the LOS crosses).
    expect(trace(one, 'yM8', 'yM2').hindrance).toBe(1);
    expect(trace(one, 'yM5', 'yM2').hindrance).toBe(1);
    expect(trace(one, 'yM2', 'yM4').hindrance).toBe(1);
    expect(trace(one, 'yF9', 'yF3').hindrance).toBe(0);
    const two = patch(engine, one, { access: true, tried: obaStamp(engine.env(one)), ffe: ffeAt(engine, one, 'yM1', 'C') }, 'ru-122').state;
    expect(trace(two, 'yM8', 'yM1').hindrance).toBe(2);
  });
});

describe('hidden information and presentation', () => {
  it('a HIP unit in an open, otherwise empty Blast Area hex: the other side and spectators see the same stream and timing as with none (C1.5, A12.3)', () => {
    // A 70mm FFE on open ground: the first seed whose twin without the hidden unit has an empty hex where the DR does nothing.
    const batteries: ObaBatteryDef[] = [{ ...BATTERIES[0]!, caliber: 70 }, BATTERIES[1]!];
    let found: { seed: string; b: ReturnType<typeof placed>; quiet: string } | null = null;
    for (let i = 0; !found && i < 50; i++) {
      const b = placed({ batteries, hex: 'yJ8', seed: `twin${i}` });
      const rolled = ofType(b.t.events, 'asl.oba.ffeFire')[0]!['hexes'] as { hex: string; locs: { result: string }[] }[];
      const quiet = rolled.find((h) => h.hex !== 'yK5' && h.locs.every((l) => l.result === '—'))?.hex;
      if (quiet) found = { seed: `twin${i}`, b, quiet };
    }
    const { seed, b, quiet } = found!;
    const a = placed({ batteries, hex: 'yJ8', seed, pieces: [...PIECES, { id: 'rh', def: 'ru.447', side: 'ru', hex: quiet, tags: { hip: true } }] });
    for (const viewer of ['ge', null]) {
      const sa = seatStream(a.engine, a.state, a.t.events, viewer);
      expect(sa).toEqual(seatStream(b.engine, b.state, b.t.events, viewer));
      expect(sa).not.toContain('"rh"');
      for (const level of ['full', 'fast'] as const) expect(presentationMs(JSON.parse(sa), level)).toEqual(presentationMs(JSON.parse(seatStream(b.engine, b.state, b.t.events, viewer)), level));
    }
    // The hidden unit's hex was rolled all the same; nothing came of it, so it stays hidden.
    expect(a.t.state.pieces['rh']?.tags['hip']).toBe(true);
    expect(ofType(a.t.events, 'asl.oba.ffeFire')[0]!['hexes']).toEqual(expect.arrayContaining([expect.objectContaining({ hex: quiet })]));
  });

  it('a hidden unit in the Blast Area changes nothing of the FFE the other side is shown', () => {
    const hidden = [...PIECES, { id: 'rh', def: 'ru.447', side: 'ru', hex: 'yN5', tags: { hip: true } }];
    const a = placed({ pieces: hidden });
    const b = placed();
    const fireOf = (x: typeof a) => (JSON.parse(seatStream(x.engine, x.state, x.t.events, 'ge')) as { type: string; payload: unknown }[]).find((e) => e.type === 'asl.oba.ffeFire')!.payload;
    expect(fireOf(a)).toEqual(fireOf(b));
    expect(JSON.stringify(fireOf(a))).not.toContain('rh');
  });

  it('each part of the resolution is a beat of its kind, paced by the presentation clock', () => {
    const { t } = placed();
    const pub = t.events.map((e) => ({ type: e.type, payload: e.payload }));
    const fire = pub.find((e) => e.type === 'asl.oba.ffeFire')!;
    const n = (fire.payload as { area: string[] }).area.length;
    expect(obaBeatKinds(fire)).toEqual(['ffeIncoming', ...Array.from({ length: n }, () => 'ffeImpact'), 'ffeSettle', 'ffeResult']);
    expect(obaBeatKinds(pub.find((e) => e.type === 'asl.oba.ffeFlip')!)).toEqual(['ffeFlip']);
    expect(presentationMs(pub, 'full').queueMs).toBeGreaterThanOrEqual(1650 + n * 170 + 1000 + 1800 + 800);
    expect(presentationMs(pub, 'fast').queueMs).toBeGreaterThanOrEqual(300 + n * 60 + 450 + 900 + 350);
  });
});
