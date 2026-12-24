import { describe, expect, it } from 'vitest';
import type { RuleModule } from '@asl/engine';
import { aslConcealmentModules, aslCoreModules, germanSquadEquivalents, panzerfaustModule, pfCap, pfCheckDrm, pfMaxRange, pfUnitIllegal, piecesModule, turnModule, type CounterDef, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * The Panzerfaust in full ASL (ASLRB C13.3, C13.31, C13.32, C13.34): no enemy AFV needed; the shots from the German
 * squad-equivalents of the OB (A5.5), x1.5 (FRD) in 1944; the PFk by SSR from August 1943 (+1 check drm Aug-Sep 1943, one
 * hex); a berserk unit may check, and an already pinned berserk or heroic one that rolls an Original 6 is Casualty Reduced; an
 * unarmed unit has no PF; the unit hit at Infantry is the firer's choice only when Known and manning a SW or Gun, else A.9
 * Random Selection with ties.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, panzerfaustModule];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
const COUNTERS: Record<string, CounterDef> = {
  'ge.PFk': { id: 'ge.PFk', nationality: 'ge', kind: 'sw', type: 'PF', fp: 12, range: 1, latw: { th: [10, 8], tk: 22 } } as CounterDef,
};
const scenario = (date: string, month: number, units: { def: string; count: number }[], ruUnits: { def: string; count: number }[] = [{ def: 'ru.447', count: 1 }], ssr: ScenarioDef['ssr'] = []): Partial<ScenarioDef> => ({
  firstSide: 'ge',
  date,
  month,
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
    { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
  ],
  forces: [
    { id: 'ge', group: 'G', side: 'ge', units, setup: { kind: 'area', description: '', hexes: [] } },
    { id: 'ru', group: 'R', side: 'ru', units: ruUnits, setup: { kind: 'area', description: '', hexes: [] } },
  ],
  ssr,
});
const g = (sc: Partial<ScenarioDef>, pieces: PieceSpec[] = [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yK5' }], modules = ASL, dice: number[] = []) => {
  const e = makeEngine({ scenario: sc, modules, startPhase: 'PFPh', pieces, counters: COUNTERS, dice });
  return { ...e, env: e.engine.env(e.state) };
};
const ev = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

describe('C13.3, C13.31 how many Panzerfausts', () => {
  it('the squad-equivalents of the OB, x1.5 (FRD) in 1944, with no enemy AFV needed; the Starter Kit counts squads and needs one', () => {
    const ob = [{ def: 'ge.467', count: 3 }, { def: 'ge.247', count: 1 }, { def: 'ge.L91', count: 5 }];
    const a = g(scenario('10 October 1944', 10, ob));
    // 3 + ½ + ½ (five SMC) = 4 → 6 in 1944.
    expect(germanSquadEquivalents(a.env, 'ge')).toBe(4);
    expect(pfCap(a.env, 'ge')).toBe(6);
    const odd = g(scenario('10 October 1944', 10, [{ def: 'ge.467', count: 3 }, { def: 'ge.247', count: 1 }]));
    // 3½ x 1.5 = 5.25 → 5.
    expect(pfCap(odd.env, 'ge')).toBe(5);
    const sk = g(scenario('10 October 1944', 10, ob), undefined, SK);
    expect(pfCap(sk.env, 'ge')).toBeNull();
    const skAfv = g(scenario('10 October 1944', 10, ob, [{ def: 'ru.T34M43', count: 1 }]), undefined, SK);
    expect(pfCap(skAfv.env, 'ge')).toBe(4);
  });

  it('the PFk by SSR from August 1943: one hex, +1 to the check in Aug-Sep 1943; without it none before October 1943', () => {
    const ob = [{ def: 'ge.467', count: 2 }];
    const pfk = g(scenario('20 August 1943', 8, ob, undefined, [{ module: 'panzerfaust', params: { side: 'ge', pfk: true } }]));
    expect(pfCap(pfk.env, 'ge')).toBe(2);
    expect(pfMaxRange(pfk.env, 'ge')).toBe(1);
    expect(pfCheckDrm(pfk.env, 'g', true).notes).toContain('+1 Aug-Sep 1943');
    const plain = g(scenario('20 August 1943', 8, ob));
    expect(pfCap(plain.env, 'ge')).toBeNull();
    const late = g(scenario('10 October 1944', 10, ob, undefined, [{ module: 'panzerfaust', params: { side: 'ge', pfk: true } }]));
    expect(pfMaxRange(late.env, 'ge')).toBe(1);
    const sk = g(scenario('20 August 1943', 8, ob, [{ def: 'ru.T34M43', count: 1 }], [{ module: 'panzerfaust', params: { side: 'ge', pfk: true } }]), undefined, SK);
    expect(pfCap(sk.env, 'ge')).toBeNull();
  });

  it('a PFk check that finds one fires the PFk: TH 8 at one hex, TK 22', () => {
    const sc = scenario('20 August 1943', 8, [{ def: 'ge.467', count: 2 }], undefined, [{ module: 'panzerfaust', params: { side: 'ge', pfk: true } }]);
    const { engine, state } = g(sc, [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yK5' }, { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'yK6', tags: { vca: 0, ca: 0 } }], ASL, [1, 1, 2, 3, 3, 6, 6, 6, 6]);
    const r = act(engine, state, { type: 'fire.pf', pf: { unit: 'g', target: 'yK6', targetType: 'VTT' } });
    expect(ev(r, 'sk3.pf.check')[0]).toMatchObject({ dr: 1, drm: 1, result: 'pf' });
    expect(ev(r, 'sk2.ordnance.shot')[0]).toMatchObject({ th: 8, range: 1 });
    expect(ev(r, 'sk3.toKill')[0]).toMatchObject({ tk: 22 });
  });
});

describe('C13.31 who may check', () => {
  const sc = scenario('10 October 1944', 10, [{ def: 'ge.467', count: 2 }]);
  it('a berserk unit may; an unarmed one may not', () => {
    const b = g(sc, [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yK5', tags: { berserk: true } }]);
    expect(pfUnitIllegal(b.env, 'ge', 'g', 'prep')).toBeNull();
    const u = g(sc, [{ id: 'g', def: 'x.unarmed', side: 'ge', hex: 'yK5' }]);
    expect(pfUnitIllegal(u.env, 'ge', 'g', 'prep')).not.toBeNull();
  });

  it('a pinned berserk unit rolling an Original 6 is Casualty Reduced, not broken; in the Starter Kit a pinned unit breaks', () => {
    const pieces: PieceSpec[] = [{ id: 'g', def: 'ge.467', side: 'ge', hex: 'yK5', tags: { berserk: true, pinned: true } }, { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'yK6', tags: { vca: 0, ca: 0 } }];
    const a = g(sc, pieces, ASL, [6]);
    const r = act(a.engine, a.state, { type: 'fire.pf', pf: { unit: 'g', target: 'yK6', targetType: 'VTT' } });
    expect(ev(r, 'sk3.pf.check')[0]).toMatchObject({ dr: 6, result: 'reduced' });
    expect(r.state.pieces['g']?.defId).toBe('ge.247');
  });
});

describe('C13.31 the unit hit at Infantry', () => {
  it('the firer names it only when Known and manning a SW; otherwise Random Selection with ties', () => {
    const sc = scenario('10 October 1944', 10, [{ def: 'ge.467', count: 2 }]);
    const pieces: PieceSpec[] = [
      { id: 'g', def: 'ge.467', side: 'ge', hex: 'yK5' },
      { id: 'a', def: 'ru.447', side: 'ru', hex: 'yK6' },
      { id: 'm', def: 'ru.MMG', side: 'ru', heldBy: 'a' },
      { id: 'c', def: 'ru.447', side: 'ru', hex: 'yK6', tags: { concealed: true } },
      { id: 'm2', def: 'ru.MMG', side: 'ru', heldBy: 'c' },
    ];
    const a = g(sc, pieces);
    expect(a.env.query('pf.namedTarget', { side: 'ge', unit: 'a' }, false)).toBe(true);
    expect(a.env.query('pf.namedTarget', { side: 'ge', unit: 'c' }, true)).toBe(false);
    expect(a.env.query('pf.randomTies', {}, false)).toBe(true);
    const sk = g(sc, pieces, SK);
    expect(sk.env.query('pf.randomTies', {}, false)).toBe(false);
  });
});
