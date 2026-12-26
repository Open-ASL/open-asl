import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import {
  OBA_STATE_EVENT,
  TAG_LIFECYCLE,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  batteryState,
  blastArea,
  fortCounters,
  obaStamp,
  piecesModule,
  posOf,
  redactState,
  sideToward,
  statics,
  turnModule,
  type BatteryState,
  type CounterDef,
  type FortPlacement,
  type HexTerrainSpec,
  type ObaBatteryDef,
  type ObaFfe,
  type ObaMissionType,
  type ScenarioDef,
} from '../../src';
import { FFE_ENTER, ffeAtHex, type FfeEnterFn } from '../../src/asl/ffeEnter';
import { CREW_SURVIVAL_EVENT, IMMOB_TC_DUE, IMMOB_TC_EVENT } from '../../src/asl/vehicleKills';
import { COLLATERAL_EVENT, VEHICLE_LINE_EVENT } from '../../src/asl/trucks';
import { WRECK_BURNING_TAG } from '../../src/asl/mgVehicles';
import { T3 } from '../../src/sk3/status';
import { CZ_DEF, CZ_DEF_ID } from '../../src/asl/concealment';
import { casualtyEntitled } from '../../src/asl/search';
import { slipAwayHexes } from '../../src/asl/infantryOvr';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { COUNTERS, act, makeEngine, type PieceSpec } from '../fixtures';
import { seatStream, testFire } from './helpers';

/*
 * What a FFE does beyond the units it attacks, and the rules of Chapters A and B that name a FFE: Wire (B26.52), minefields
 * (B28.62, B28.45), pillboxes (B30.92), roadblocks (B29.5), Desperation Morale (A10.62), the rout (A10.51), the Infantry OVR
 * slip-away (A4.151), the Search Casualty dr (A12.154), the CCPh moves into a Blast Area and the units becoming more
 * vulnerable in one (C1.51), and an AFV's crew under OBA (C1.55, D.8B).
 *
 * Board y, open ground but woods N4–N6 and a stone building H5. The German 105mm battery (Observer L in K5) is the FFE's.
 * The fixture IFT's 20 column (105mm): DR ≤ 6 KIA, 7 K/2, 8 K/1, 9 2MC, 10 1MC, 11 NMC, 12 PTC.
 */
const testRows: RuleModule = {
  id: 'test.obaRows',
  install(r) {
    r.action<Action & { battery: string; patch: Partial<BatteryState> }>({
      type: 'test.obaState',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit(OBA_STATE_EVENT, { battery: a.battery, state: { ...batteryState(ctx, a.battery), ...a.patch } });
      },
    });
    r.action<Action & { fortSide: string; counters: FortPlacement[] }>({
      type: 'test.fortPlace',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        const n = fortCounters(ctx).length;
        ctx.emit('asl.fort.placed', { side: a.fortSide, counters: a.counters.map((c, i) => ({ ...c, id: `${a.fortSide}.fort${n + i + 1}`, side: a.fortSide })) });
      },
    });
    r.action<Action & { id: string; tags: Record<string, unknown> }>({
      type: 'test.tag',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit('piece.tagged', { id: a.id, tags: a.tags as Record<string, never> });
      },
    });
    r.action<Action & { units: string[]; from: string; to: string; how: 'withdraw' | 'street' }>({
      type: 'test.ffeEnter',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        for (const id of a.units) ctx.emit('piece.moved', { id, loc: { kind: 'hex', hex: a.to } });
        ctx.proc<FfeEnterFn>(FFE_ENTER)(ctx, a.units, a.from, a.to, a.how);
      },
    });
    r.action<Action & { unit: string }>({
      type: 'test.wa',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit('asl.wa.changed', { unit: a.unit, wa: true, reason: 'claimed (ASLRB B9.322)' });
      },
    });
  },
};
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules];
const RADIO: CounterDef = { id: 'ge.Radio', nationality: 'ge', kind: 'sw', type: 'Radio', fp: 0, range: 0, pp: 1, repair: 1, removeOnRepair6: true, contact: { steps: [{ n: 8 }] } } as unknown as CounterDef;
const BATTERIES: ObaBatteryDef[] = [{ id: 'ge-105', side: 'ge', caliber: 105, radio: 'ge.Radio' }];
const TERRAIN: Record<string, HexTerrainSpec> = {
  yN4: { terrain: 'woods' },
  yN5: { terrain: 'woods' },
  yN6: { terrain: 'woods' },
  yH5: { terrain: 'building-stone' },
};
const PIECES: PieceSpec[] = [
  { id: 'L', def: 'ge.L91', side: 'ge', hex: 'yK5' },
  { id: 'gRadio', def: 'ge.Radio', side: 'ge', heldBy: 'L' },
  { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yA1' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yA10' },
];
function bed(opts: { phase?: string; pieces?: PieceSpec[]; batteries?: ObaBatteryDef[]; seed?: string; counters?: Record<string, CounterDef> } = {}) {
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
  return makeEngine({ pieces: opts.pieces ?? PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, testRows], startPhase: opts.phase ?? 'PFPh', counters: { 'ge.Radio': RADIO, [CZ_DEF_ID]: CZ_DEF as unknown as CounterDef, ...opts.counters }, terrain: TERRAIN, seed: opts.seed ?? 'obaRows' });
}
const ofType = (events: LoggedEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const ffeOn = (engine: Engine, s: GameState, hex: string, type: ObaMissionType = 'he', stage: ObaFfe['stage'] = 1): ObaFfe => ({ at: posOf(engine.env(s), hex), stage, type });
const patch = (engine: Engine, s: GameState, p: Partial<BatteryState>, id = 'ge-105') => act(engine, s, { type: 'test.obaState', battery: id, patch: p } as unknown as Action);
const place = (engine: Engine, s: GameState, side: string, counters: FortPlacement[]) => act(engine, s, { type: 'test.fortPlace', fortSide: side, counters } as unknown as Action).state;
/** Resolve a FFE:1 on `hex` with the DR `drs[h]` in each Blast Area hex `h` (12 elsewhere); `extra` dice after them. */
function resolveWith(engine: Engine, s: GameState, hex: string, drs: Record<string, [number, number]>, type: ObaMissionType = 'he', extra: number[] = []) {
  const area = blastArea(engine.env(s), posOf(engine.env(s), hex), type);
  engine.forceDice(...area.flatMap((h) => drs[h] ?? [6, 6]), ...extra);
  return patch(engine, s, { access: true, black: 7, drawn: ['black'], tried: obaStamp(engine.env(s)), ffe: ffeOn(engine, s, hex, type) });
}
const counterAt = (engine: Engine, s: GameState, hex: string, kind: string) => fortCounters(engine.env(s)).find((c) => c.hex === hex && c.kind === kind);
const fortView = (engine: Engine, s: GameState, viewer: string | null) => (redactState(engine, s, viewer).ext['asl.fortifications'] as { counters: Record<string, unknown>[] } | undefined)?.counters ?? [];

describe('Wire in a HE Concentration FFE (B26.52)', () => {
  it('an Original KIA removes it; a K does not; Harassing Fire never does', () => {
    const { engine, state } = bed();
    const s = place(engine, state, 'ru', [{ kind: 'wire', hex: 'yJ8', hidden: false }]);
    const kia = resolveWith(engine, s, 'yJ8', { yJ8: [3, 3] });
    expect(counterAt(engine, kia.state, 'yJ8', 'wire')).toBeUndefined();
    expect(ofType(kia.events, 'asl.fort.removed')).toEqual([expect.objectContaining({ id: 'ru.fort1' })]);
    const k = resolveWith(engine, s, 'yJ8', { yJ8: [4, 4] });
    expect(counterAt(engine, k.state, 'yJ8', 'wire')).toBeDefined();
    const harass = resolveWith(engine, s, 'yJ8', { yJ8: [1, 2] }, 'harass');
    expect(counterAt(engine, harass.state, 'yJ8', 'wire')).toBeDefined();
  });

  it('a unit entering the FFE leaves the Wire alone (C1.51)', () => {
    const { engine, state } = bed();
    let s = place(engine, state, 'ru', [{ kind: 'wire', hex: 'yJ8', hidden: false }]);
    s = resolveWith(engine, s, 'yJ8', { yJ8: [6, 6] }).state;
    engine.forceDice(1, 2, 6, 6);
    const t = act(engine, s, { type: 'test.ffeEnter', units: ['r2'], from: 'yA10', to: 'yJ8', how: 'withdraw' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.ffeEnter')).toHaveLength(1);
    expect(counterAt(engine, t.state, 'yJ8', 'wire')).toBeDefined();
  });
});

describe('minefields in a HE Concentration FFE (B28.62, B28.45)', () => {
  it('an Original K lowers a hidden A-P minefield one column, an Original KIA eliminates it; the other side is told nothing', () => {
    const { engine, state } = bed();
    const s = place(engine, state, 'ru', [{ kind: 'mines', hex: 'yJ8', hidden: true, mines: { ap: 12, at: 2 } }]);
    const k = resolveWith(engine, s, 'yJ8', { yJ8: [4, 4] });
    expect(counterAt(engine, k.state, 'yJ8', 'mines')?.mines).toEqual({ ap: 8, at: 1 });
    const k2 = resolveWith(engine, k.state, 'yJ8', { yJ8: [4, 3] });
    expect(counterAt(engine, k2.state, 'yJ8', 'mines')?.mines).toEqual({ ap: 6 });
    const k3 = resolveWith(engine, k2.state, 'yJ8', { yJ8: [4, 3] });
    // Six A-P factors lowered: eliminated; hidden, it simply goes.
    expect(counterAt(engine, k3.state, 'yJ8', 'mines')).toBeUndefined();
    const kia = resolveWith(engine, s, 'yJ8', { yJ8: [2, 3] });
    expect(counterAt(engine, kia.state, 'yJ8', 'mines')).toBeUndefined();
    // The twin with no minefield at all: the German and spectator streams are the same.
    const { engine: e2, state: s2 } = bed();
    for (const [a, dice] of [[k, [4, 4]], [kia, [2, 3]]] as const) {
      const b = resolveWith(e2, s2, 'yJ8', { yJ8: dice as [number, number] });
      for (const viewer of ['ge', null]) expect(seatStream(engine, s, a.events, viewer)).toEqual(seatStream(e2, s2, b.events, viewer));
    }
    // The owner is shown the change.
    expect(seatStream(engine, s, k.events, 'ru')).toContain('asl.fort.mines');
  });

  it('a Known minefield whose strength was shown: the new strength is shown; eliminated, it becomes a Dummy counter', () => {
    const { engine, state } = bed();
    const s = place(engine, state, 'ru', [{ kind: 'mines', hex: 'yJ8', hidden: false, mines: { ap: 8, known: true, strengthRevealed: true } }]);
    const k = resolveWith(engine, s, 'yJ8', { yJ8: [4, 4] });
    expect(fortView(engine, k.state, 'ge')).toEqual([expect.objectContaining({ hex: 'yJ8', mines: expect.objectContaining({ ap: 6 }) })]);
    const kia = resolveWith(engine, s, 'yJ8', { yJ8: [2, 3] });
    expect(counterAt(engine, kia.state, 'yJ8', 'mines')?.mines).toEqual({ known: true, dummy: true });
    // To the Germans it is still a Known minefield, the Dummy unseen (B28.47).
    expect(JSON.stringify(fortView(engine, kia.state, 'ge'))).not.toContain('dummy');
  });

  it('a Known minefield of unrevealed strength: its new strength stays unrevealed', () => {
    const { engine, state } = bed();
    const s = place(engine, state, 'ru', [{ kind: 'mines', hex: 'yJ8', hidden: false, mines: { ap: 12, known: true } }]);
    const k = resolveWith(engine, s, 'yJ8', { yJ8: [4, 4] });
    expect(counterAt(engine, k.state, 'yJ8', 'mines')?.mines).toMatchObject({ ap: 8 });
    expect(fortView(engine, k.state, 'ge')).toEqual(fortView(engine, s, 'ge'));
    expect(seatStream(engine, s, k.events, 'ge')).not.toContain('asl.fort.mines');
  });

  it('Harassing Fire leaves minefields alone (C1.72 is no Concentration)', () => {
    const { engine, state } = bed();
    const s = place(engine, state, 'ru', [{ kind: 'mines', hex: 'yJ8', hidden: true, mines: { ap: 12 } }]);
    const t = resolveWith(engine, s, 'yJ8', { yJ8: [1, 2] }, 'harass');
    expect(counterAt(engine, t.state, 'yJ8', 'mines')?.mines).toEqual({ ap: 12 });
  });
});

describe('pillboxes and roadblocks under a FFE (B30.92, B29.5)', () => {
  it('an Original 2 of a ≥ 70mm battery eliminates a pillbox and its contents; a "gray" one needs ≥ 100mm', () => {
    const pb = (hex: string, factors: [1 | 2 | 3, 3 | 4 | 5, 5 | 6 | 7]): FortPlacement => ({ kind: 'pillbox', hex, hidden: false, ca: 0, pillbox: { capacity: factors[0], ca: factors[1], nca: factors[2] } });
    const { engine, state } = bed();
    const s = place(engine, state, 'ru', [pb('yJ8', [1, 3, 5])]);
    const ch = resolveWith(engine, s, 'yJ8', { yJ8: [1, 1] });
    expect(counterAt(engine, ch.state, 'yJ8', 'pillbox')).toBeUndefined();
    expect(ofType(ch.events, 'asl.pb.eliminated')).toEqual([expect.objectContaining({ hex: 'yJ8' })]);
    // Not by a 3.
    const kia = resolveWith(engine, s, 'yJ8', { yJ8: [1, 2] });
    expect(counterAt(engine, kia.state, 'yJ8', 'pillbox')).toBeDefined();
    // A gray pillbox and an 80mm battery: no.
    const small = bed({ batteries: [{ ...BATTERIES[0]!, caliber: 80 }] });
    const g = place(small.engine, small.state, 'ru', [pb('yJ8', [2, 5, 7])]);
    const ch80 = resolveWith(small.engine, g, 'yJ8', { yJ8: [1, 1] });
    expect(counterAt(small.engine, ch80.state, 'yJ8', 'pillbox')).toBeDefined();
  });

  it('a roadblock hexside of a Blast Area hex: the Original DR +2, a KIA removes it', () => {
    const { engine, state } = bed();
    const side = sideToward(statics(engine.env(state)).map, 'yJ8', 'yJ9')!;
    const s = place(engine, state, 'ru', [{ kind: 'roadblock', hex: 'yJ8', hidden: false, hexside: side }]);
    // 4 + 2 = 6: KIA on the 20 column.
    const kia = resolveWith(engine, s, 'yJ8', { yJ8: [2, 2] });
    expect(counterAt(engine, kia.state, 'yJ8', 'roadblock')).toBeUndefined();
    // 5 + 2 = 7: K/2, it stays.
    const k = resolveWith(engine, s, 'yJ8', { yJ8: [2, 3], yJ9: [6, 6] });
    expect(counterAt(engine, k.state, 'yJ8', 'roadblock')).toBeDefined();
  });
});

describe('Desperation Morale from a FFE (A10.62)', () => {
  const broken: PieceSpec[] = [...PIECES, { id: 'rb', def: 'ru.447', side: 'ru', hex: 'yJ8', tags: { broken: true } }];
  it('a broken unit in a hex the HE FFE resolves is DM, its DM gone as its side\'s next RPh ends; a SMOKE FFE does not', () => {
    const { engine, state } = bed({ pieces: broken });
    // 6 + 6 = 12 is a PTC: no effect on a broken unit, but enough FP for a NMC.
    const t = resolveWith(engine, state, 'yJ8', { yJ8: [6, 6] });
    expect(t.state.pieces['rb']!.tags['dm']).toBe(true);
    const smoke = resolveWith(engine, state, 'yJ8', {}, 'smoke');
    expect(smoke.state.pieces['rb']!.tags['dm']).toBeUndefined();
    expect(TAG_LIFECYCLE['dm']).toBeDefined();
  });

  it('a broken unit attacked on entry is DM too', () => {
    const { engine, state } = bed({ pieces: [...PIECES, { id: 'rb', def: 'ru.447', side: 'ru', hex: 'yA8', tags: { broken: true } }] });
    const s = resolveWith(engine, state, 'yJ8', {}).state;
    engine.forceDice(6, 6);
    const t = act(engine, s, { type: 'test.ffeEnter', units: ['rb'], from: 'yA8', to: 'yJ8', how: 'withdraw' } as unknown as Action);
    expect(t.state.pieces['rb']!.tags['dm']).toBe(true);
  });
});

describe('the rout and a FFE (A10.51, A10.5)', () => {
  it('a broken unit avoids every FFE Blast Area hex but its own, SMOKE too', () => {
    const { engine, state } = bed({ pieces: [...PIECES, { id: 'rb', def: 'ru.447', side: 'ru', hex: 'yJ8', tags: { broken: true } }] });
    for (const type of ['he', 'smoke'] as const) {
      const s = patch(engine, state, { access: true, tried: obaStamp(engine.env(state)), ffe: ffeOn(engine, state, 'yK8', type, 'C') }).state;
      const env = engine.env(s);
      const area = blastArea(env, posOf(env, 'yK8'), type);
      const avoid = env.query('rout.avoid', { unit: 'rb' }, [] as string[]);
      expect(new Set(avoid)).toEqual(new Set(area.filter((h) => h !== 'yJ8')));
    }
  });
});

describe('Infantry OVR and the Search Casualty dr (A4.151, A12.154)', () => {
  it('the slipping SMC is not put into a FFE while another hex is left', () => {
    const { engine, state } = bed({ phase: 'MPh', pieces: [...PIECES, { id: 'rL', def: 'ru.L91', side: 'ru', hex: 'yJ5' }] });
    const before = slipAwayHexes(engine.env(state), 'rL');
    const s = patch(engine, state, { access: true, tried: obaStamp(engine.env(state)), ffe: ffeOn(engine, state, 'yJ4', 'he', 'C') }).state;
    const env = engine.env(s);
    const after = slipAwayHexes(env, 'rL');
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((h) => ffeAtHex(env, h, 'any'))).toBe(false);
    expect(before.some((h) => ffeAtHex(env, h, 'any'))).toBe(true);
  });

  it('a HE FFE Blast Area entitles the DEFENDER to the Casualty dr; a SMOKE one does not', () => {
    const { engine, state } = bed();
    expect(casualtyEntitled(engine.env(state), ['yJ8'], 'ru')).toBe(false);
    const he = patch(engine, state, { access: true, tried: obaStamp(engine.env(state)), ffe: ffeOn(engine, state, 'yJ8', 'he', 'C') }).state;
    expect(casualtyEntitled(engine.env(he), ['yJ8'], 'ru')).toBe(true);
    const harass = patch(engine, state, { access: true, tried: obaStamp(engine.env(state)), ffe: ffeOn(engine, state, 'yJ8', 'harass', 'C') }).state;
    expect(casualtyEntitled(engine.env(harass), ['yJ8'], 'ru')).toBe(true);
    const smoke = patch(engine, state, { access: true, tried: obaStamp(engine.env(state)), ffe: ffeOn(engine, state, 'yJ8', 'smoke', 'C') }).state;
    expect(casualtyEntitled(engine.env(smoke), ['yJ8'], 'ru')).toBe(false);
  });
});

describe('the CCPh and the more vulnerable (C1.51)', () => {
  it('a Withdrawal or a Street Fighter\'s return into a Blast Area hex is attacked; one within the hex is not', () => {
    const { engine, state } = bed();
    const s = resolveWith(engine, state, 'yJ8', {}).state;
    engine.forceDice(6, 6, 6, 6);
    const w = act(engine, s, { type: 'test.ffeEnter', units: ['r2'], from: 'yA10', to: 'yJ8', how: 'withdraw' } as unknown as Action);
    expect(ofType(w.events, 'asl.oba.ffeEnter')).toEqual([expect.objectContaining({ hex: 'yJ8', how: 'withdraw', drm: 0 })]);
    const again = act(engine, w.state, { type: 'test.ffeEnter', units: ['r2'], from: 'yJ8', to: 'yJ8', how: 'street' } as unknown as Action);
    expect(ofType(again.events, 'asl.oba.ffeEnter')).toHaveLength(0);
  });

  it('claiming Wall Advantage in a building Location of a Blast Area hex is attacked; in the open it is not', () => {
    const { engine, state } = bed({ pieces: [...PIECES, { id: 'rh', def: 'ru.447', side: 'ru', hex: 'yH5' }, { id: 'ro', def: 'ru.447', side: 'ru', hex: 'yH6' }] });
    const s = resolveWith(engine, state, 'yH5', { yH5: [6, 6], yH6: [6, 6] }, 'he', [6, 6, 6, 6, 6, 6, 6, 6]).state;
    engine.forceDice(6, 6, 6, 6);
    const t = act(engine, s, { type: 'test.wa', unit: 'rh' } as unknown as Action);
    expect(ofType(t.events, 'asl.oba.ffeEnter')).toEqual([expect.objectContaining({ hex: 'yH5', how: 'change' })]);
    const o = act(engine, s, { type: 'test.wa', unit: 'ro' } as unknown as Action);
    expect(ofType(o.events, 'asl.oba.ffeEnter')).toHaveLength(0);
  });

  it('coming out from beneath a foxhole in the MPh is attacked, with FFMO/FFNAM (B27.4, C1.51)', () => {
    const pieces: PieceSpec[] = [...PIECES, { id: 'rf', def: 'ru.447', side: 'ru', hex: 'yJ8', pos: { ent: 'foxhole' } }];
    const { engine, state } = bed({ pieces });
    let s = place(engine, state, 'ru', [{ kind: 'foxhole', hex: 'yJ8', hidden: false, foxhole: { squads: 1 } } as unknown as FortPlacement]);
    s = resolveWith(engine, s, 'yJ8', {}, 'he', [1, 1, 1, 1]).state;
    let guard = 0;
    while (!(s.phase === 'MPh' && s.attacker === 'ru') && guard++ < 200) {
      const d = engine.currentDecision(s)!;
      const legal = engine.legalActions(s, d.owner);
      const pick = ['rout.volBreakDone', 'defPass', 'move.end', 'endPhase'].map((x) => legal.find((a) => a.type === x)).find(Boolean) ?? legal.find((a) => !a.type.startsWith('asl.oba.') && !a.type.startsWith('test.'))!;
      s = engine.submit(s, pick).state;
    }
    expect(s.pieces['rf']?.loc).toMatchObject({ hex: 'yJ8', pos: { ent: 'foxhole' } });
    s = act(engine, s, { type: 'move.start', units: ['rf'] }).state;
    engine.forceDice(6, 6, 6, 6, 6, 6);
    const out = act(engine, s, { type: 'move.entrenchment', beneath: false } as unknown as Action);
    expect(ofType(out.events, 'asl.oba.ffeEnter')).toEqual([expect.objectContaining({ hex: 'yJ8', how: 'move', drm: -2 })]);
  });
});

describe('turned back into a Blast Area (A12.15)', () => {
  it('a stack turned back by a hidden unit is attacked again as it re-enters the Blast Area Location it left', () => {
    const pieces: PieceSpec[] = [...PIECES, { id: 'gm', def: 'ge.467', side: 'ge', hex: 'yJ6' }, { id: 'rh', def: 'ru.447', side: 'ru', hex: 'yJ10', tags: { hip: true } }];
    const { engine, state } = bed({ pieces });
    let s = resolveWith(engine, state, 'yJ8', {}).state;
    s = act(engine, s, { type: 'endPhase' } as unknown as Action).state;
    expect(s.phase).toBe('MPh');
    s = act(engine, s, { type: 'move.start', units: ['gm'] }).state;
    // Each entry: the FFE's DR 12 with FFMO and FFNAM (-2), a 1MC passed on a 3 (no Original 2, so no Heat of Battle); the
    // Detection dr in J10 before the last.
    const entry = [6, 6, 1, 2];
    engine.forceDice(...entry, ...entry, ...entry, 6, ...entry);
    const hexes: unknown[] = [];
    for (const to of ['yJ7', 'yJ8', 'yJ9', 'yJ10']) {
      const r = act(engine, s, { type: 'move.step', to });
      s = r.state;
      hexes.push(...ofType(r.events, 'asl.oba.ffeEnter').map((e) => e['hex']));
    }
    expect(hexes).toEqual(['yJ7', 'yJ8', 'yJ9', 'yJ9']);
    expect(s.pieces['gm']?.loc).toMatchObject({ hex: 'yJ9' });
  });
});

describe('an AFV under OBA (C1.55, D.8B)', () => {
  it('the AF and OT DRM are the AFV\'s alone; its CE crew takes the CE DRM instead, unless on positive TEM', () => {
    const pieces: PieceSpec[] = [...PIECES, { id: 't', def: 'ge.pzivf2', side: 'ge', hex: 'yJ8', tags: { ce: true } }, { id: 'tw', def: 'ge.pzivf2', side: 'ge', hex: 'yN5', tags: { ce: true } }];
    const { engine, state } = bed({ pieces });
    const env = engine.env(state);
    const attack = (target: string) => ({ mode: 'final' as const, side: 'ge', target, parts: [], targets: [], hindrance: 0, ordnance: { targetType: 'ATT' as const, ch: false, column: 20, indirect: true, oba: true } });
    const trace = [{ id: 'sk3.drm.att-armor', before: 0, after: -1 }];
    // Open ground: +1 back (the AF ≤ 4 DRM is not the crew's), +2 CE.
    expect(env.query('vehicle.areaCrewDrm', { attack: attack('yJ8'), vehicle: 't', trace }, 0)).toBe(3);
    // Woods: the positive TEM, no CE DRM.
    expect(env.query('vehicle.areaCrewDrm', { attack: attack('yN5'), vehicle: 'tw', trace }, 0)).toBe(1);
    // A mortar's Area Target Type is not changed here.
    expect(env.query('vehicle.areaCrewDrm', { attack: { ...attack('yJ8'), ordnance: { ...attack('yJ8').ordnance, oba: false } }, vehicle: 't', trace }, 0)).toBe(0);
  });

  it('a concealed AFV loses its "?" to an OBA result of PTC or worse in a Good Order enemy\'s LOS (A12.2)', () => {
    const pieces: PieceSpec[] = [...PIECES, { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'yN5' }, { id: 'gs', def: 'ge.467', side: 'ge', hex: 'yJ3' }];
    const conceal = (b: ReturnType<typeof bed>) => act(b.engine, b.state, { type: 'test.tag', id: 't', tags: { concealed: true } } as unknown as Action).state;
    const big = bed({ pieces });
    const s = conceal(big);
    expect(s.pieces['t']!.tags['concealed']).toBe(true);
    // In woods (concealment terrain): 6 + 5 = 11, -1 Air Burst (B13.3; its side AF 6: no C1.55 DRM), a 1MC on the 20
    // column, no effect on a BU AFV but its "?".
    const t = resolveWith(big.engine, s, 'yN5', { yN5: [6, 5] });
    expect(ofType(t.events, 'sk3.areaHit').find((e) => e['vehicle'] === 't')?.['result']).toEqual({ kind: 'MC', n: 1 });
    expect(t.state.pieces['t']!.tags['concealed']).toBeUndefined();
    // No result, no loss: a 70mm battery's 12 on the 12 column.
    const small = bed({ pieces, batteries: [{ ...BATTERIES[0]!, caliber: 70 }] });
    const s2 = conceal(small);
    const none = resolveWith(small.engine, s2, 'yN5', { yN5: [6, 6] });
    expect(none.state.pieces['t']!.tags['concealed']).toBe(true);
  });
});

describe('unarmored vehicles and Open-Topped AFV in Air Bursts under a HE FFE (C1.55, A7.308, D5.311)', () => {
  const line = (events: LoggedEvent[], vid: string) => ofType(events, VEHICLE_LINE_EVENT).find((e) => e['vehicle'] === vid);
  it('a truck is attacked on the ★ Vehicle line, its crew by General Collateral', () => {
    const { engine, state } = bed({ pieces: [...PIECES, { id: 'tr', def: 'ge.truck', side: 'ru', hex: 'yJ8' }] });
    // 105mm: the 20 column, Kill 10; a Final DR of 10 Immobilizes it.
    const t = resolveWith(engine, state, 'yJ8', { yJ8: [5, 5] }, 'he', Array(10).fill(6));
    expect(line(t.events, 'tr')).toMatchObject({ kill: 10, dr: 10, effect: 'immobilized' });
    expect(ofType(t.events, 'sk3.areaHit').filter((e) => e['vehicle'] === 'tr')).toEqual([]);
    expect(ofType(t.events, COLLATERAL_EVENT).find((e) => e['vehicle'] === 'tr')).toMatchObject({ kind: 'general', dr: 10 });
  });

  it('a Buttoned Up Open-Topped AFV in woods is treated as unarmored with no Air Burst TEM; its crew takes the -1 and no CE DRM', () => {
    const fresh = () => bed({ pieces: [...PIECES, { id: 'ot', def: 'ge.otv', side: 'ru', hex: 'yN5' }] });
    let { engine, state } = fresh();
    // Original 9: the AFV's Final DR 9 (no -1 Air Burst, no -1 Open-Topped) is below Kill 10: eliminated.
    const kill = resolveWith(engine, state, 'yN5', { yN5: [4, 5] }, 'he', Array(10).fill(6));
    expect(line(kill.events, 'ot')).toMatchObject({ kill: 10, dr: 9, effect: 'wreck' });
    expect(kill.state.pieces['ot']!.tags[T3.wreck]).toBe(true);
    // Original 11: no effect on the AFV (Final DR 11); its crew, Buttoned Up, is attacked at 10 (the Air Burst -1).
    ({ engine, state } = fresh());
    const crew = resolveWith(engine, state, 'yN5', { yN5: [5, 6] }, 'he', Array(10).fill(6));
    expect(line(crew.events, 'ot')).toMatchObject({ dr: 11, effect: 'none' });
    expect(ofType(crew.events, COLLATERAL_EVENT).find((e) => e['vehicle'] === 'ot')).toMatchObject({ kind: 'general', dr: 10 });
  });

  it('in open ground the Open-Topped AFV keeps the AFV resolution (C1.55)', () => {
    const { engine, state } = bed({ pieces: [...PIECES, { id: 'ot', def: 'ge.otv', side: 'ru', hex: 'yJ8' }] });
    const t = resolveWith(engine, state, 'yJ8', { yJ8: [4, 5] }, 'he', Array(10).fill(6));
    expect(line(t.events, 'ot')).toBeUndefined();
    expect(ofType(t.events, 'sk3.areaHit').find((e) => e['vehicle'] === 'ot')).toBeDefined();
  });
});

describe('an AFV killed by a FFE (C1.55, C7.6, D5.5, D5.6)', () => {
  // A BU T-34 in open ground J8; the 20 column's K/# Final DR is 7, so a Final DR ≤ 3 burns the wreck (C1.55).
  const pieces: PieceSpec[] = [...PIECES, { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'yJ8' }];
  const counters = { 'ru.T34M43': { ...COUNTERS['ru.T34M43']!, cs: 5 } as CounterDef };
  const hit = (dr: [number, number], extra: number[] = []) => {
    const { engine, state } = bed({ pieces, counters });
    return resolveWith(engine, state, 'yJ8', { yJ8: dr }, 'he', extra);
  };

  it('a Final DR at most half the K/# DR leaves a burning wreck, and its crew dies with it: no Crew Survival DR', () => {
    const r = hit([1, 2]);
    expect(ofType(r.events, 'sk3.areaHit').find((e) => e['vehicle'] === 't')?.['effect']).toBe('kill');
    expect(r.state.pieces['t']!.tags[T3.wreck]).toBe(true);
    expect(r.state.pieces['t']!.tags[WRECK_BURNING_TAG]).toBe(true);
    expect(ofType(r.events, CREW_SURVIVAL_EVENT)).toEqual([]);
  });

  it('a KIA above that half is a plain wreck, and its crew rolls for Crew Survival', () => {
    const r = hit([3, 3], [1, 1]);
    expect(r.state.pieces['t']!.tags[T3.wreck]).toBe(true);
    expect(r.state.pieces['t']!.tags[WRECK_BURNING_TAG]).toBeUndefined();
    expect(ofType(r.events, CREW_SURVIVAL_EVENT)).toEqual([expect.objectContaining({ vehicle: 't', survived: true })]);
  });

  it('a hull hit one above the K/# Immobilizes it, and the crew takes the Immobilization TC', () => {
    const r = hit([3, 5], [6, 6]);
    expect(ofType(r.events, 'sk3.areaHit').find((e) => e['vehicle'] === 't')?.['effect']).toBe('immobilized');
    // The TC is taken within the FFE's resolution (12 against Morale 8: failed, the crew bails out and the AFV is Abandoned).
    expect(ofType(r.events, IMMOB_TC_EVENT)).toEqual([expect.objectContaining({ vehicle: 't', why: 'immobilized', passed: false })]);
    expect(r.state.pieces['t']!.tags[T3.abandoned]).toBe(true);
    expect(r.state.pieces['t']!.tags[IMMOB_TC_DUE]).toBeUndefined();
  });
});

describe('into the next Player Turn', () => {
  it('after a FFE removed Wire and lowered a minefield, play goes on; no tag of the FFE\'s is left unlisted', () => {
    const { engine, state } = bed({ pieces: [...PIECES, { id: 'rb', def: 'ru.447', side: 'ru', hex: 'yJ8', tags: { broken: true } }] });
    let s = place(engine, state, 'ru', [{ kind: 'wire', hex: 'yJ9', hidden: false }, { kind: 'mines', hex: 'yK8', hidden: true, mines: { ap: 12 } }]);
    s = resolveWith(engine, s, 'yJ8', { yJ8: [6, 6], yJ9: [3, 3], yK8: [4, 4] }, 'he', [6, 6, 6, 6]).state;
    expect(s.pieces['rb']?.tags['dm']).toBe(true);
    expect(counterAt(engine, s, 'yK8', 'mines')?.mines).toEqual({ ap: 8 });
    let guard = 0;
    while (!(s.phase === 'PFPh' && s.attacker === 'ge' && s.turn === 2) && guard++ < 400) {
      const d = engine.currentDecision(s)!;
      const legal = engine.legalActions(s, d.owner);
      const pick = ['rout.volBreakDone', 'defPass', 'move.end', 'endPhase'].map((x) => legal.find((a) => a.type === x)).find(Boolean) ?? legal.find((a) => !a.type.startsWith('asl.oba.') && !a.type.startsWith('test.') && a.type !== 'cc.declare')!;
      s = engine.submit(s, pick).state;
    }
    expect(s.turn).toBe(2);
    for (const p of Object.values(s.pieces)) for (const k of Object.keys(p.tags)) expect(TAG_LIFECYCLE[k] ?? `unlisted ${k}`).not.toMatch(/^unlisted/);
    expect(counterAt(engine, s, 'yJ9', 'wire')).toBeUndefined();
    // The German squad fires normally.
    expect(engine.env(s).query('fire.illegal', { decl: { units: ['g2'], sw: [], target: 'yA3' }, mode: 'prep', side: 'ge' }, null)).toBeNull();
  });
});
