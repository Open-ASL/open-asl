import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import { aslConcealmentModules, aslCoreModules, c3BasicTh, c4Mods, chartThOutcome, piecesModule, shotContext, shotOutlook, toHitNumber, turnModule, type GunDef, type HexTerrainSpec, type OrdnanceShot } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * The C3 To Hit Table and its C4 modifications (ASLRB C3.3, C4.1–C4.5), Case L on the Infantry Target Type (C6.3), Critical
 * and Improbable Hits (C3.6, C3.7, C3.9), Multiple Hits (C3.8) and Heavy Payload (C.7) in full ASL, against the Starter Kit.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
const SCENARIO = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], forces: [] };
const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' },
  { id: 'rfar', def: 'ru.447', side: 'ru', hex: 'uA10' },
];

const testModule: RuleModule = {
  id: 'test.toHitTable',
  install(r) {
    r.action<Action & { id: string; tags: Record<string, unknown> }>({
      type: 'test.tag',
      decisionKinds: ['phase', 'firstFire'],
      resolve: (ctx, a) => ctx.emit('piece.tagged', { id: a.id, tags: a.tags }),
    });
  },
};

function bed(pieces: PieceSpec[], opts: { asl?: boolean; dice?: number[]; terrain?: Record<string, HexTerrainSpec>; phase?: string } = {}) {
  const g = makeEngine({ board: 'u', terrain: opts.terrain ?? {}, scenario: SCENARIO, modules: opts.asl === false ? SK : ASL, extra: [testModule], pieces: [...pieces, ...far], startPhase: opts.phase ?? 'PFPh', dice: opts.dice ?? [] });
  return { engine: g.engine, state: g.state };
}
const shots = (engine: Engine, s: GameState, weapon: string, target: string) =>
  engine
    .legalActions(s, engine.currentDecision(s)!.owner)
    .filter((a) => a.type === 'fire.ordnance' && (a['shot'] as OrdnanceShot).weapon === weapon && (a['shot'] as OrdnanceShot).target === target)
    .map((a) => a['shot'] as OrdnanceShot);
const shotOf = (engine: Engine, s: GameState, weapon: string, target: string, tt: OrdnanceShot['targetType']) => {
  const x = shots(engine, s, weapon, target).find((sh) => sh.targetType === tt && !sh.ammo && !sh.intensive && !sh.deliberateImmobilization);
  if (!x) throw new Error(`no ${tt} shot by ${weapon} at ${target}`);
  return x;
};
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const fire = (engine: Engine, s: GameState, shot: OrdnanceShot) => act(engine, s, { type: 'fire.ordnance', shot });
const labels = (r: { events: { type: string; payload: unknown }[] }) =>
  r.events.flatMap((e) => ((e.payload as { explain?: { label?: string }[] })?.explain ?? []).map((x) => x.label ?? ''));

describe('the C3 To Hit Table and the C4 modifications (ASLRB C3.3, C4.1-C4.5)', () => {
  it('the C4.5 EX: a German 40LL firing APCR at 25 hexes has a Basic TH# of 6 and a Modified TH# of 3', () => {
    const def = { id: 'x', nationality: 'ge', kind: 'gun', type: 'AT', caliber: 40, barrel: 'LL' } as GunDef;
    const mods = c4Mods({ def, ammo: 'APCR', range: 25 });
    expect(c3BasicTh('VTT', 25, false)).toBe(6);
    expect(mods.map((m) => m.value).sort()).toEqual([-2, -2, -1, 2].sort());
    expect(c3BasicTh('VTT', 25, false) + mods.reduce((a, m) => a + m.value, 0)).toBe(3);
    // C4.3: the German 28LL and 40LL take the APCR modification even firing HE.
    expect(c4Mods({ def, ammo: 'HE', range: 25 }).some((m) => m.id === 'c4.apcr')).toBe(true);
    expect(c4Mods({ def: { ...def, nationality: 'br' }, ammo: 'HE', range: 25 }).some((m) => m.id === 'c4.apcr')).toBe(false);
  });

  it('each C4 row by range: barrel, small caliber per 12 hexes or fraction, APCR, Smoke only at 12 hexes or less', () => {
    const gun = (caliber: number, barrel?: GunDef['barrel']) => ({ id: 'x', nationality: 'am', kind: 'gun', type: 'AT', caliber, ...(barrel ? { barrel } : {}) }) as GunDef;
    const sum = (def: GunDef, ammo: string, range: number) => c4Mods({ def, ammo: ammo as never, range }).reduce((a, m) => a + m.value, 0);
    expect(sum(gun(75, '*'), 'HE', 12)).toBe(0);
    expect(sum(gun(75, '*'), 'HE', 13)).toBe(-1);
    expect(sum(gun(76, 'L'), 'HE', 30)).toBe(1);
    expect(sum(gun(88, 'LL'), 'HE', 24)).toBe(1);
    expect(sum(gun(88, 'LL'), 'HE', 25)).toBe(2);
    expect(sum(gun(57), 'HE', 13)).toBe(-1);
    expect(sum(gun(57), 'HE', 25)).toBe(-2);
    expect(sum(gun(57), 'HE', 37)).toBe(-3);
    expect(sum(gun(37), 'HE', 13)).toBe(-2);
    expect(sum(gun(37), 'HE', 37)).toBe(-4);
    expect(sum(gun(76, 'L'), 'APCR', 25)).toBe(-1);
    expect(sum(gun(75), 'SMOKE', 12)).toBe(2);
    expect(sum(gun(75), 'WP', 3)).toBe(2);
    expect(sum(gun(75), 'SMOKE', 13)).toBe(0);
  });

  it('beyond 24 hexes full ASL fires HE and AP on the C3 table (AP with its Case D To Kill number, C7.24); the Starter Kit has no number', () => {
    const pieces: PieceSpec[] = [
      { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uA5' },
      { id: 'at', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
      { id: 'r', def: 'ru.447', side: 'ru', hex: 'uEE5' },
    ];
    for (const asl of [true, false]) {
      const { engine, state } = bed(pieces, { asl });
      const env = engine.env(state);
      const sc = shotContext(env, { weapon: 'at', target: 'uEE5', targetType: 'ITT' }, 'prep', 'ge');
      expect(sc.range).toBe(30);
      const th = toHitNumber(env, sc);
      if (!asl) {
        expect(th).toBeNull();
        continue;
      }
      // Infantry 25-30 black 4, L +1 beyond 12 hexes: 5; a Critical Hit below half of it (C3.7).
      expect(th).toMatchObject({ th: 5, basic: 4, ch: 2 });
      const vtt = shotContext(env, { weapon: 'at', target: 'uEE5', targetType: 'VTT', ammo: 'AP' }, 'prep', 'ge');
      // The Case D range chart gives a 75L's AP a number to 30 hexes and beyond (-4 at 25-30): no refusal.
      expect(env.query('ordnance.ammoRangeIllegal', vtt, null)).toBeNull();
      expect(env.query('ordnance.ammoRangeIllegal', { ...vtt, range: 24 }, null)).toBeNull();
    }
  });

  it('an ATR uses the black C3 Vehicle numbers with no barrel modification: 9 at 7-12 hexes (ASLRB C13.2)', () => {
    const { engine, state } = bed([
      { id: 'r', def: 'ru.447', side: 'ru', hex: 'uA5' },
      { id: 'atr', def: 'ru.ATR', side: 'ru', heldBy: 'r' },
      { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uJ5', tags: { vca: 3, ca: 3 } },
    ]);
    const env = engine.env(state);
    const sc = shotContext(env, { weapon: 'atr', target: 'uJ5', targetType: 'VTT' }, 'prep', 'ru');
    expect(sc.range).toBe(9);
    expect(toHitNumber(env, sc)).toMatchObject({ th: 9, red: false, basic: 9 });
  });

  it('Smoke and APCR move from the To Hit DRM into the Modified TH# in full ASL; the Starter Kit keeps its DRM', () => {
    const pieces: PieceSpec[] = [
      { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uA5' },
      { id: 'at', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
      { id: 'r', def: 'ru.447', side: 'ru', hex: 'uF5' },
    ];
    for (const asl of [true, false]) {
      const { engine, state } = bed(pieces, { asl });
      const env = engine.env(state);
      const sc = shotContext(env, { weapon: 'at', target: 'uF5', targetType: 'ATT', ammo: 'SMOKE' }, 'prep', 'ge');
      const drm = env.explain('ordnance.thDrm', sc, 0);
      const live = drm.trace.filter((t) => !t.suppressedBy && t.before !== t.after).map((t) => t.id);
      const th = toHitNumber(env, sc)!;
      if (asl) {
        expect(live).not.toContain('sk2.th.smoke');
        expect(th.th).toBe(9);
        expect(th.mods?.map((m) => m.id)).toEqual(['c4.smoke']);
      } else {
        expect(live).toContain('sk2.th.smoke');
        expect(th.th).toBe(7);
      }
    }
  });
});

describe('Case L on the Infantry Target Type (ASLRB C6.3)', () => {
  it('-2 at one hex, -1 at two, on the C3 Basic TH# of 8; the Starter Kit folds it into its chart (10, 9)', () => {
    for (const [hex, drm] of [['uN8', -2], ['uN7', -1], ['uN6', 0]] as const) {
      for (const asl of [true, false]) {
        const { engine, state } = bed([
          { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' },
          { id: 'at', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
          { id: 'r', def: 'ru.447', side: 'ru', hex },
        ], { asl });
        const shot = shotOf(engine, state, 'at', hex, 'ITT');
        const env = engine.env(state);
        const o = shotOutlook(env, shot, 'prep', 'ge');
        if (asl) {
          expect(o.th).toBe(8);
          expect(o.parts.some((p) => p.startsWith('Case L'))).toBe(drm !== 0);
          expect(o.hitOn).toBe(8 - drm);
        } else {
          expect(o.th).toBe(8 - drm);
          expect(o.parts.some((p) => /Point Blank/.test(p))).toBe(false);
        }
      }
    }
  });
});

describe('Critical and Improbable Hits (ASLRB C3.6, C3.7)', () => {
  const gunAt = (target: PieceSpec, gun = 'ge.AT75L', tags: PieceSpec['tags'] = { ca: 0 }): PieceSpec[] => [
    { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN9' },
    { id: 'g', def: gun, side: 'ge', heldBy: 'c', tags },
    target,
  ];
  const outcome = (asl: boolean, pieces: PieceSpec[], tt: OrdnanceShot['targetType'], target: string, final: number, dr?: number) => {
    const { engine, state } = bed(pieces, { asl });
    const env = engine.env(state);
    const sc = shotContext(env, { weapon: 'g', target, targetType: tt }, 'prep', 'ge');
    const th = toHitNumber(env, sc)!;
    return { th, o: env.query('ordnance.thOutcome', { sc, original: 2, final, th: th.th, ch: th.ch, ...(dr !== undefined ? { dr } : {}) }, chartThOutcome(sc, 2, final, th.th, th.ch)) };
  };
  const inf: PieceSpec = { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN5' };
  const tank: PieceSpec = { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'uN5', tags: { vca: 3, ca: 3 } };

  it('Infantry Target Type: a CH on a Final DR below half the Modified TH# (8: 3 or less); the C3.7 EX', () => {
    const { engine, state } = bed(gunAt(inf));
    const env = engine.env(state);
    expect(toHitNumber(env, shotContext(env, { weapon: 'g', target: 'uN5', targetType: 'ITT' }, 'prep', 'ge'))).toMatchObject({ th: 8, ch: 3 });
  });

  it('Infantry Target Type: an Original 2 short of a CH asks a subsequent dr: 1 or at most half the Modified TH# is a CH', () => {
    // Final 4 on the Original 2 (a +2 DRM): a hit, not a CH; the dr decides.
    expect(outcome(true, gunAt(inf), 'ITT', 'uN5', 4).o).toEqual({ hit: true, ch: false, needsDr: true });
    expect(outcome(true, gunAt(inf), 'ITT', 'uN5', 4, 4).o).toEqual({ hit: true, ch: true });
    expect(outcome(true, gunAt(inf), 'ITT', 'uN5', 4, 5).o).toEqual({ hit: true, ch: false });
    // The Starter Kit never asks.
    expect(outcome(false, gunAt(inf), 'ITT', 'uN5', 4).o.needsDr).toBeUndefined();
  });

  it('Vehicle Target Type: an Original 2 is a CH, but where only the lowest Final DR hits only on a dr 1, else a hull hit', () => {
    const { th } = outcome(true, gunAt(tank), 'VTT', 'uN5', 2);
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', th.th - 1).o.ch).toBe(true);
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', th.th).o).toEqual({ hit: true, ch: false, needsDr: true });
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', th.th, 1).o).toEqual({ hit: true, ch: true });
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', th.th, 2).o).toEqual({ hit: true, ch: false, location: 'hull' });
    // The Starter Kit: an Original 2 is always a CH.
    const sk = outcome(false, gunAt(tank), 'VTT', 'uN5', 2);
    expect(outcome(false, gunAt(tank), 'VTT', 'uN5', sk.th.th).o.needsDr).toBeUndefined();
  });

  it('Improbable Hits: where no Final DR can hit, an Original 2 hits on a dr 1 (CH), 2 (turret), 3 (hull); 4-6 miss', () => {
    const { th } = outcome(true, gunAt(tank), 'VTT', 'uN5', 2);
    const f = th.th + 2;
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', f).o).toEqual({ hit: false, ch: false, needsDr: true });
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', f, 1).o).toEqual({ hit: true, ch: true, improbable: true });
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', f, 2).o).toEqual({ hit: true, ch: false, improbable: true, location: 'turret' });
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', f, 3).o).toEqual({ hit: true, ch: false, improbable: true, location: 'hull' });
    expect(outcome(true, gunAt(tank), 'VTT', 'uN5', f, 4).o).toEqual({ hit: false, ch: false, improbable: true });
    // Against Infantry the dr 2 and 3 are plain hits.
    expect(outcome(true, gunAt(inf), 'ITT', 'uN5', 12, 2).o).toEqual({ hit: true, ch: false, improbable: true });
    expect(outcome(false, gunAt(tank), 'VTT', 'uN5', f).o).toEqual({ hit: false, ch: false });
  });

  it('a shot needing the subsequent dr rolls it after the To Hit DR, logs it, and the preview warns of it', () => {
    // Case A: the T-34 behind the Gun's Covered Arc; the Original 2 then needs Final ≤ TH.
    const pieces: PieceSpec[] = [
      { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uN5' },
      { id: 'g', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 0 } },
      { ...tank, hex: 'uN7' },
    ];
    const { engine, state } = bed(pieces, { dice: [1, 1, 1, 6, 6] });
    const shot = shotOf(engine, state, 'g', 'uN7', 'VTT');
    const o = shotOutlook(engine.env(state), shot, 'prep', 'ge');
    expect(o.drm).toBeGreaterThan(0);
    const r = fire(engine, state, shot);
    const ev = evs(r, 'sk2.ordnance.shot')[0]!;
    if (2 + o.drm > o.th!) {
      expect(o.originalTwo?.kind).toBe('improbable');
      expect(ev).toMatchObject({ subDr: 1, outcome: 'ch', improbable: true });
    } else if (2 + o.drm === o.th) {
      expect(o.originalTwo?.kind).toBe('lowestOnly');
      expect(ev).toMatchObject({ subDr: 1, outcome: 'ch' });
    } else {
      expect(o.originalTwo).toBeUndefined();
      expect(ev['subDr']).toBeUndefined();
    }
  });

  it('a MG\'s To Hit and Deliberate Immobilization have no CH: an Original 2 is a plain hit', () => {
    const { engine, state } = bed(gunAt(tank));
    const env = engine.env(state);
    const sc = shotContext(env, { weapon: 'g', target: 'uN5', targetType: 'VTT', deliberateImmobilization: true }, 'prep', 'ge');
    const th = toHitNumber(env, sc)!;
    expect(env.query('ordnance.thOutcome', { sc, original: 2, final: th.th, th: th.th, ch: th.ch }, chartThOutcome(sc, 2, th.th, th.th, th.ch)).needsDr).toBeUndefined();
  });
});

describe('a vehicle in Motion on the Infantry Target Type at 1-2 hexes (ASLRB C6.3, C5.35)', () => {
  it('full ASL: no Case L and nothing to cancel it; the Starter Kit cancels its folded Point Blank with +2', () => {
    for (const asl of [true, false]) {
      const { engine, state } = bed([
        { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0, motion: true } },
        { id: 'r', def: 'ru.447', side: 'ru', hex: 'uN8' },
      ], { asl });
      const sc = shotContext(engine.env(state), { weapon: 'pz', target: 'uN8', targetType: 'ITT' }, 'prep', 'ge');
      const env = engine.env(state);
      const live = env.explain('ordnance.thDrm', sc, 0).trace.filter((t) => !t.suppressedBy && t.before !== t.after).map((t) => t.id);
      expect(live).not.toContain('asl.th.caseL.itt');
      expect(live.includes('sk3.th.motionFire')).toBe(!asl);
      expect(toHitNumber(env, sc)!.th).toBe(asl ? 8 : 10);
    }
  });
});
