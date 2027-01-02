import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import { BORE_SIGHT_SET_EVENT, CASE_M_IFT, CZ5_DEF, CZ5_DEF_ID, redactState, CZ_DEF, CZ_DEF_ID, aslConcealmentModules, inCoveredArc, isKnownTo, statics, aslCoreModules, deliberateImmobilizationIllegal, piecesModule, shotContext, shotOutlook, turnModule, type BoreSightRecord, type FireAttackCtx, type HexTerrainSpec, type OrdnanceShot } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * The lettered To Hit Cases of ASLRB C5 and C6 in full ASL, against the Starter Kit's numbered chart cases: the Case
 * letters (C5, C6), Case C from woods (C5.2, C5.3), Case E within the hex (C5.5, C3.33), Case G Deliberate Immobilization
 * (C5.7-C5.72), Case M Bore Sighting (C6.4-C6.44) and the Case N limits (C6.51, C6.52, C6.57).
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
const GROUND: Record<string, HexTerrainSpec> = { uL4: { terrain: 'woods' }, uP4: { terrain: 'woods' } };

const testModule: RuleModule = {
  id: 'test.toHitCases',
  install(r) {
    r.action<Action & { id: string; hex: string }>({
      type: 'test.teleport',
      decisionKinds: ['phase', 'firstFire'],
      resolve: (ctx, a) => ctx.emit('piece.moved', { id: a.id, loc: { kind: 'hex', hex: a.hex } }),
    });
    r.action<Action & { id: string; by: string }>({
      type: 'test.aboard',
      decisionKinds: ['phase', 'firstFire'],
      resolve: (ctx, a) => ctx.emit('piece.moved', { id: a.id, loc: { kind: 'aboard', by: a.by } }),
    });
    r.action<Action & { record: BoreSightRecord }>({
      type: 'test.boreSight',
      decisionKinds: ['phase', 'firstFire'],
      resolve: (ctx, a) => ctx.emit(BORE_SIGHT_SET_EVENT, { record: a.record }),
    });
    r.action<Action & { id: string; tags: Record<string, unknown> }>({
      type: 'test.tag',
      decisionKinds: ['phase', 'firstFire'],
      resolve: (ctx, a) => ctx.emit('piece.tagged', { id: a.id, tags: a.tags }),
    });
  },
};

const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' },
  { id: 'rfar', def: 'ru.447', side: 'ru', hex: 'uA1' },
];
const SCENARIO = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], forces: [] };

function bed(opts: { asl?: boolean; pieces?: PieceSpec[]; phase?: string; dice?: number[] } = {}) {
  const pieces = opts.pieces ?? [
    { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0 } },
    { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uN8', tags: { vca: 3, ca: 3 } },
  ];
  const g = makeEngine({ board: 'u', terrain: GROUND, scenario: SCENARIO, modules: opts.asl === false ? SK : ASL, extra: [testModule], pieces: [...pieces, ...far], counters: { [CZ_DEF_ID]: CZ_DEF, [CZ5_DEF_ID]: CZ5_DEF }, startPhase: opts.phase ?? 'PFPh', dice: opts.dice ?? [] });
  return { engine: g.engine, state: g.state };
}

const shots = (engine: Engine, s: GameState, weapon: string, target: string) =>
  engine
    .legalActions(s, engine.currentDecision(s)!.owner)
    .filter((a) => a.type === 'fire.ordnance' && (a['shot'] as OrdnanceShot).weapon === weapon && (a['shot'] as OrdnanceShot).target === target)
    .map((a) => a['shot'] as OrdnanceShot);
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const fire = (engine: Engine, s: GameState, shot: OrdnanceShot) => act(engine, s, { type: 'fire.ordnance', shot });
const vtt = (engine: Engine, s: GameState, weapon = 'pz', target = 'uN8', di = false) => {
  const x = shots(engine, s, weapon, target).find((sh) => sh.targetType === 'VTT' && !sh.ammo && !sh.intensive && !!sh.deliberateImmobilization === di);
  if (!x) throw new Error(`no VTT shot by ${weapon} at ${target}${di ? ' (Deliberate Immobilization)' : ''}`);
  return x;
};

describe('the Case letters (ASLRB C5, C6)', () => {
  it('full ASL names each To Hit DRM by its Case in the preview and the log; the Starter Kit keeps its own labels', () => {
    for (const asl of [true, false]) {
      const { engine, state } = bed({ asl, pieces: [{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0 } }, { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uL4', tags: { vca: 3, ca: 3 } }], dice: [6, 6, 6, 6] });
      const shot = vtt(engine, state, 'pz', 'uL4');
      const env = engine.env(state);
      const parts = shotOutlook(env, shot, 'prep', 'ge').parts;
      expect(parts.some((p) => p.includes('TEM'))).toBe(true);
      const log = evs(fire(engine, state, shot), 'sk2.ordnance.shot')[0]!['explain'] as { label?: string }[];
      if (asl) {
        expect(parts.every((p) => p.startsWith('Case '))).toBe(true);
        expect(parts.find((p) => p.includes('TEM'))).toMatch(/^Case Q: /);
        expect(log.filter((n) => n.label).every((n) => n.label!.startsWith('Case '))).toBe(true);
      } else {
        expect(parts.some((p) => p.startsWith('Case '))).toBe(false);
        expect(log.some((n) => n.label?.startsWith('Case '))).toBe(false);
      }
    }
  });
});

describe('Case C from woods (ASLRB C5.2, C5.3)', () => {
  it('a vehicle that moved fires in the AFPh from woods at one more than from open ground; the Starter Kit keeps its flat value', () => {
    const outlook = (asl: boolean, hex: string) => {
      // Facing the T-34, so no Case A.
      const ca = hex === 'uP4' ? 3 : 0;
      const { engine, state } = bed({ asl, phase: 'AFPh', pieces: [{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex, tags: { vca: ca, ca, moved: true } }, { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uP6', tags: { vca: 3, ca: 3 } }] });
      return shotOutlook(engine.env(state), vtt(engine, state, 'pz', 'uP6'), 'advancing', 'ge');
    };
    const open = outlook(true, 'uP8');
    const woods = outlook(true, 'uP4');
    expect(woods.drm - open.drm).toBe(1);
    expect(woods.parts.some((p) => p.startsWith('Case C: +1 Case B from woods'))).toBe(true);
    expect(open.parts.some((p) => p.includes('Case B from woods'))).toBe(false);
    expect(outlook(false, 'uP4').drm - outlook(false, 'uP8').drm).toBe(0);
  });
});

describe('Case E: firing within the hex (ASLRB C5.5, C3.33)', () => {
  const pieces: PieceSpec[] = [
    { id: 'gc', def: 'ge.228c', side: 'ge', hex: 'uN8' },
    { id: 'gg', def: 'ge.AT75L', side: 'ge', heldBy: 'gc', tags: { ca: 0 } },
    { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uN8', tags: { vca: 3, ca: 3 } },
  ];
  it('a Gun fires the Vehicle Target Type at a tank in its own hex, at Case E +2, on the chart\'s 0-6 hex band; the Starter Kit shot has no Case E (SK4 3.2.4)', () => {
    const a = bed({ pieces });
    const shot = vtt(a.engine, a.state, 'gg', 'uN8');
    const o = shotOutlook(a.engine.env(a.state), shot, 'prep', 'ge');
    expect(o.illegal).toBeNull();
    expect(o.th).toBe(10);
    expect(o.parts).toContain('Case E: +2 fire within the hex');
    const sk = bed({ asl: false, pieces });
    const skShot = shots(sk.engine, sk.state, 'gg', 'uN8').find((x) => x.targetType === 'VTT');
    expect(skShot).toBeDefined();
    expect(shotOutlook(sk.engine.env(sk.state), skShot!, 'prep', 'ge').parts).not.toContain('Case E: +2 fire within the hex');
  });
  it('a wreck/AFV other than firer and target, and SMOKE, in the hex add to the Case R Hindrance; the firer and target themselves do not', () => {
    const outlook = (extra: PieceSpec[], markers?: Record<string, Record<string, unknown>>, asl = true, dfph = false) => {
      const g = makeEngine({ board: 'u', terrain: GROUND, scenario: dfph ? { ...SCENARIO, firstSide: 'ru' } : SCENARIO, modules: asl ? ASL : SK, extra: [testModule], pieces: [...pieces, ...extra, ...far], counters: { [CZ_DEF_ID]: CZ_DEF, [CZ5_DEF_ID]: CZ5_DEF }, startPhase: dfph ? 'DFPh' : 'PFPh', ...(markers ? { hexMarkers: markers } : {}) });
      return shotOutlook(g.engine.env(g.state), { weapon: 'gg', target: 'uN8', targetType: 'VTT', targetUnit: 't34' }, dfph ? 'final' : 'prep', 'ge').parts.filter((p) => p.startsWith('Case R'));
    };
    expect(outlook([])).toEqual([]);
    const wreck: PieceSpec = { id: 'w', def: 'ru.T34M43', side: 'ru', hex: 'uN8', tags: { vca: 3, wreck: true } };
    const afv: PieceSpec = { id: 'a2', def: 'ru.T34M43', side: 'ru', hex: 'uN8', tags: { vca: 3, ca: 3 } };
    expect(outlook([wreck])).toEqual(['Case R: +1 Hindrance within the hex (wreck)']);
    // One or more: +1 (D9.4).
    expect(outlook([wreck, afv])).toEqual(['Case R: +1 Hindrance within the hex (wreck)']);
    expect(outlook([afv])).toEqual(['Case R: +1 Hindrance within the hex (AFV)']);
    // A burning wreck, or an AFV that is a Moving Target, hinders nothing (D9.4).
    expect(outlook([{ ...wreck, tags: { ...wreck.tags, burning: true } }])).toEqual([]);
    // (The Russian Player Turn's DFPh: a T-34 that moved this Player Turn.)
    expect(outlook([{ ...afv, tags: { ...afv.tags, movingTarget: true } }], undefined, true, true)).toEqual([]);
    expect(outlook([afv], undefined, true, true)).toEqual(['Case R: +1 Hindrance within the hex (AFV)']);
    expect(outlook([], { uN8: { smoke58: 'smoke@ru' } })).toEqual(['Case R: +3 Hindrance within the hex (SMOKE)']);
    // The Starter Kit has no such shot.
    expect(outlook([wreck], undefined, false)).toEqual([]);
  });
  it('a Gun may take the Infantry Target Type in its own hex, never the Area Target Type; a SW keeps the Vehicle Target Type alone', () => {
    const a = bed({ pieces });
    const env = a.engine.env(a.state);
    expect(env.query('ordnance.ownHex', { weapon: 'gg', targetType: 'ITT' }, 'no')).toBeNull();
    expect(env.query('ordnance.ownHex', { weapon: 'gg', targetType: 'ATT' }, null)).toMatch(/C3\.33/);
    const sk = bed({ asl: false, pieces });
    expect(sk.engine.env(sk.state).query('ordnance.ownHex', { weapon: 'gg', targetType: 'ITT' }, 'Cannot fire into own hex')).toBe('Cannot fire into own hex');
  });
  it('the Infantry Target Type within the hex reads the 3-6 hex cell (the C3 0-6 band) and takes no FFNAM/FFMO', () => {
    const a = bed({ pieces });
    const env = a.engine.env(a.state);
    const sc = shotContext(env, { weapon: 'gg', target: 'uN8', targetType: 'ITT' }, 'prep', 'ge');
    expect(env.query('ordnance.thRange', sc, sc.range)).toBe(3);
    const vsc = shotContext(env, { weapon: 'gg', target: 'uN8', targetType: 'VTT' }, 'prep', 'ge');
    expect(env.query('ordnance.thRange', vsc, vsc.range)).toBe(1);
  });
});

describe('Case E in Defensive First Fire: the Covered Arc takes in the hexside the mover came in by (ASLRB C5.51)', () => {
  it('a tank driving into the Gun\'s hex from outside its Covered Arc is fired on with the Gun turned (Case A and Case E); outside DFF no turn', () => {
    const probe = bed({ pieces: [{ id: 'gc', def: 'ge.228c', side: 'ge', hex: 'uN8' }, { id: 'gg', def: 'ge.AT75L', side: 'ge', heldBy: 'gc', tags: { ca: 0 } }] });
    const map = statics(probe.engine.env(probe.state)).map;
    const cube = (h: string) => map.hex(h)!.cube;
    // A Covered Arc that leaves out M8, the hex the T-34 drives in from.
    const ca = [0, 1, 2, 3, 4, 5].find((c) => !inCoveredArc(cube('uN8'), c, cube('uM8')))!;
    const g = makeEngine({
      board: 'u',
      scenario: { ...SCENARIO, firstSide: 'ru' },
      modules: ASL,
      extra: [testModule],
      startPhase: 'MPh',
      pieces: [{ id: 'gc', def: 'ge.228c', side: 'ge', hex: 'uN8' }, { id: 'gg', def: 'ge.AT75L', side: 'ge', heldBy: 'gc', tags: { ca } }, { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uM8', tags: { vca: 0, ca: 0 } }, ...far],
      counters: { [CZ_DEF_ID]: CZ_DEF, [CZ5_DEF_ID]: CZ5_DEF },
      dice: Array(40).fill(4),
    });
    const engine = g.engine;
    const passFirst = (s: GameState) => {
      for (let i = 0; i < 20 && engine.currentDecision(s)?.owner === 'ge'; i++) s = act(engine, s, { type: 'defPass' }).state;
      return s;
    };
    let s = passFirst(act(engine, g.state, { type: 'vmove.start', vehicle: 't34' }).state);
    const ok = (st: GameState, a: Record<string, unknown>) => !engine.validate(st, { ...a, side: 'ru', decisionId: engine.currentDecision(st)!.id } as Action);
    if (!ok(s, { type: 'move.step', to: 'uN8' })) {
      const vca = [0, 1, 2, 3, 4, 5].find((v) => ok(s, { type: 'vmove.turn', vca: v }) && ok(passFirst(act(engine, s, { type: 'vmove.turn', vca: v }).state), { type: 'move.step', to: 'uN8' }))!;
      s = passFirst(act(engine, s, { type: 'vmove.turn', vca }).state);
    }
    s = act(engine, s, { type: 'move.step', to: 'uN8' }).state;
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ge' });
    const dff = engine.legalActions(s, 'ge').filter((a) => a.type === 'defFire.ordnance' && (a['shot'] as OrdnanceShot).weapon === 'gg' && (a['shot'] as OrdnanceShot).targetType === 'VTT' && !(a['shot'] as OrdnanceShot).deliberateImmobilization && !(a['shot'] as OrdnanceShot).ammo && !(a['shot'] as OrdnanceShot).intensive);
    expect(dff).toHaveLength(1);
    const shot = dff[0]!['shot'] as OrdnanceShot;
    expect(shot.target).toBe('uN8');
    expect(shot.ca).toBeDefined();
    expect(inCoveredArc(cube('uN8'), shot.ca!, cube('uM8'))).toBe(true);
    const parts = shotOutlook(engine.env(s), shot, 'first', 'ge', ['t34']).parts;
    expect(parts.some((p) => p.startsWith('Case A: '))).toBe(true);
    expect(parts).toContain('Case E: +2 fire within the hex');
  });
});

describe('Case G: Deliberate Immobilization (ASLRB C5.7-C5.72)', () => {
  it('is offered beside the normal shot in full ASL, never in the Starter Kit', () => {
    const a = bed();
    expect(shots(a.engine, a.state, 'pz', 'uN8').some((x) => x.deliberateImmobilization)).toBe(true);
    const sk = bed({ asl: false });
    expect(shots(sk.engine, sk.state, 'pz', 'uN8').some((x) => x.deliberateImmobilization)).toBe(false);
    expect(sk.engine.validate(sk.state, { type: 'fire.ordnance', shot: { ...vtt(sk.engine, sk.state), deliberateImmobilization: true }, side: 'ge', decisionId: sk.engine.currentDecision(sk.state)!.id } as Action)).toMatch(/full ASL/);
  });
  it('adds +5, takes no Acquisition DRM, and a hull hit Immobilizes with no To Kill DR', () => {
    // White 1, colored 2: the colored die not below the white, a hull hit (C3.9); an Original 3, no Critical Hit.
    const a = bed({ dice: [1, 2] });
    let s = act(a.engine, a.state, { type: 'test.tag', id: 'pz', tags: { acq: 'ITT', acqHex: 'uN8', acqUnits: 't34', acqLevel: 2 } }).state;
    const shot = vtt(a.engine, s, 'pz', 'uN8', true);
    const o = shotOutlook(a.engine.env(s), shot, 'prep', 'ge');
    expect(o.parts).toContain('Case G: +5 Deliberate Immobilization');
    expect(o.parts.some((p) => p.startsWith('Case N'))).toBe(false);
    expect(shotOutlook(a.engine.env(s), vtt(a.engine, s), 'prep', 'ge').parts.some((p) => p.startsWith('Case N'))).toBe(true);
    const r = fire(a.engine, s, shot);
    expect(evs(r, 'asl.caseG.hit')).toEqual([{ weapon: 'pz', target: 't34', location: 'hull', immobilized: true }]);
    expect(evs(r, 'sk3.toKill')).toEqual([]);
    expect(evs(r, 'sk3.collateral')).toEqual([]);
    s = r.state;
    expect(s.pieces['t34']!.tags['immob']).toBe(true);
    expect(s.pieces['t34']!.tags['wreck']).toBeUndefined();
    // The shot still gains Acquisition for a later normal shot (C5.71).
    expect(s.pieces['pz']!.tags['acqHex']).toBe('uN8');
  });
  it('a turret hit has no effect at all', () => {
    // White 2, colored 1: the colored die below the white, a turret hit.
    const a = bed({ dice: [2, 1] });
    const r = fire(a.engine, a.state, vtt(a.engine, a.state, 'pz', 'uN8', true));
    expect(evs(r, 'asl.caseG.hit')).toEqual([{ weapon: 'pz', target: 't34', location: 'turret', immobilized: false }]);
    expect(evs(r, 'sk3.toKill')).toEqual([]);
    expect(r.state.pieces['t34']!.tags['immob']).toBeUndefined();
  });
  it('is refused past six hexes, against an Immobilized target, with Smoke, or when the Basic TK# does not exceed the lowest hull AF', () => {
    const far7 = bed({ pieces: [{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0 } }, { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uN2', tags: { vca: 3, ca: 3 } }] });
    const env7 = far7.engine.env(far7.state);
    expect(deliberateImmobilizationIllegal(env7, shotContext(env7, { weapon: 'pz', target: 'uN2', targetType: 'VTT', deliberateImmobilization: true }, 'prep', 'ge'))).toMatch(/six hexes/);
    expect(shots(far7.engine, far7.state, 'pz', 'uN2').some((x) => x.deliberateImmobilization)).toBe(false);
    const a = bed();
    const s = act(a.engine, a.state, { type: 'test.tag', id: 't34', tags: { immob: true } }).state;
    const env = a.engine.env(s);
    expect(deliberateImmobilizationIllegal(env, shotContext(env, { weapon: 'pz', target: 'uN8', targetType: 'VTT', deliberateImmobilization: true }, 'prep', 'ge'))).toMatch(/Immobilized/);
    const env0 = a.engine.env(a.state);
    expect(deliberateImmobilizationIllegal(env0, shotContext(env0, { weapon: 'pz', target: 'uN8', targetType: 'VTT', ammo: 'SMOKE', deliberateImmobilization: true }, 'prep', 'ge'))).toMatch(/no To Kill/);
    // A 37mm Gun's HE Basic TK# 4 against the T-34's side and rear hull AF of 6.
    const heavy = bed({ pieces: [{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0 } }, { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uN8', tags: { vca: 3, ca: 3 } }] });
    const envH = heavy.engine.env(heavy.state);
    const sc = shotContext(envH, { weapon: 'pz', target: 'uN8', targetType: 'VTT', deliberateImmobilization: true }, 'prep', 'ge');
    expect(deliberateImmobilizationIllegal(envH, { ...sc, ammo: 'HE', def: { ...sc.def, caliber: 37 } })).toMatch(/Basic TK# \(4\) must exceed the target's lowest hull AF \(6\)/);
  });
});

describe('Case M: Bore Sighting (ASLRB C6.4-C6.44)', () => {
  const record = (over: Partial<BoreSightRecord> = {}): BoreSightRecord => ({ weapon: 'pz', side: 'ge', loc: 'uN8', possessor: 'pz', setupLoc: 'uN9', vca: 0, ...over });
  it('a shot at the Bore Sighted Location by its original crew takes -2, Case N set aside; elsewhere or by another crew it does not', () => {
    const a = bed({ dice: [6, 6] });
    let s = act(a.engine, a.state, { type: 'test.boreSight', record: record() }).state;
    s = act(a.engine, s, { type: 'test.tag', id: 'pz', tags: { acq: 'ITT', acqHex: 'uN8', acqUnits: 't34', acqLevel: 1 } }).state;
    const o = shotOutlook(a.engine.env(s), vtt(a.engine, s), 'prep', 'ge');
    expect(o.parts).toContain('Case M: -2 Bore Sighted Location');
    expect(o.parts.some((p) => p.startsWith('Case N'))).toBe(false);
    const other = act(a.engine, a.state, { type: 'test.boreSight', record: record({ possessor: 'someoneElse' }) }).state;
    expect(shotOutlook(a.engine.env(other), vtt(a.engine, other), 'prep', 'ge').parts.some((p) => p.startsWith('Case M'))).toBe(false);
    const elsewhere = act(a.engine, a.state, { type: 'test.boreSight', record: record({ loc: 'uN7' }) }).state;
    expect(shotOutlook(a.engine.env(elsewhere), vtt(a.engine, elsewhere), 'prep', 'ge').parts.some((p) => p.startsWith('Case M'))).toBe(false);
    // Claimed in a shot, the record is known to both sides.
    const r = fire(a.engine, s, vtt(a.engine, s));
    expect(evs(r, 'asl.boreSight.revealed')).toHaveLength(1);
  });
  it('is lost for good when the weapon leaves its setup Location or its vehicle changes VCA (C6.43)', () => {
    const a = bed();
    let s = act(a.engine, a.state, { type: 'test.boreSight', record: record() }).state;
    const moved = act(a.engine, s, { type: 'test.teleport', id: 'pz', hex: 'uO9' });
    expect(evs(moved, 'asl.boreSight.lost')).toHaveLength(1);
    s = act(a.engine, moved.state, { type: 'test.teleport', id: 'pz', hex: 'uN9' }).state;
    expect(shotOutlook(a.engine.env(s), vtt(a.engine, s), 'prep', 'ge').parts.some((p) => p.startsWith('Case M'))).toBe(false);
    const turned = act(a.engine, act(a.engine, a.state, { type: 'test.boreSight', record: record() }).state, { type: 'test.tag', id: 'pz', tags: { vca: 1 } });
    expect(evs(turned, 'asl.boreSight.lost')).toHaveLength(1);
  });
  it('is lost for good when the weapon (un)limbers, is hooked up, or changes its Entrenched position (C6.43)', () => {
    const gunAt: PieceSpec[] = [
      { id: 'gc', def: 'ge.228c', side: 'ge', hex: 'uN9' },
      { id: 'gg', def: 'ge.AT75L', side: 'ge', heldBy: 'gc', tags: { ca: 0 } },
    ];
    const rec: BoreSightRecord = { weapon: 'gg', side: 'ge', loc: 'uN8', possessor: 'gc', setupLoc: 'uN9' };
    const a = bed({ pieces: gunAt });
    const s = act(a.engine, a.state, { type: 'test.boreSight', record: rec }).state;
    const lost = (tags: Record<string, unknown>, id = 'gg') => evs(act(a.engine, s, { type: 'test.tag', id, tags }), 'asl.boreSight.lost').map((e) => e['reason']);
    expect(lost({ limbered: true })).toEqual(['the Gun was limbered']);
    // A Gun set up limbered loses it when unlimbered.
    const lim = act(a.engine, act(a.engine, a.state, { type: 'test.tag', id: 'gg', tags: { limbered: true } }).state, { type: 'test.boreSight', record: { ...rec, limbered: true } }).state;
    expect(evs(act(a.engine, lim, { type: 'test.tag', id: 'gg', tags: { limbered: null } }), 'asl.boreSight.lost').map((e) => e['reason'])).toEqual(['the Gun was unlimbered']);
    // Its crew climbing out of the foxhole it set up in is a change of Entrenched position; the Gun is the crew's.
    const dug = bed({ pieces: [{ ...gunAt[0]!, pos: { ent: 'foxhole' } } as PieceSpec, gunAt[1]!] });
    const d0 = act(dug.engine, dug.state, { type: 'test.boreSight', record: { ...rec, ent: true } }).state;
    const out = dug.engine.submit(d0, { type: 'test.teleport', id: 'gc', hex: 'uN9', side: 'ge', decisionId: dug.engine.currentDecision(d0)!.id } as never);
    expect(out.events.filter((e) => e.type === 'asl.boreSight.lost').map((e) => (e.payload as { reason: string }).reason)).toEqual(['the weapon changed its Entrenched position']);
    // Hooked up (or loaded en portee): the Gun lies aboard its vehicle in the same Location (C10.1, C10.5); here aboard
    // its crew's counter, which stands in for the vehicle.
    expect(evs(act(a.engine, s, { type: 'test.aboard', id: 'gg', by: 'gc' }), 'asl.boreSight.lost').map((e) => e['reason'])).toEqual(['the Gun was hooked up or loaded en portee']);
    // Nothing changed: kept.
    expect(lost({ ca: 0 })).toEqual([]);
  });
  it('a MG attack at the Location takes -2 on the IFT only when every part Bore Sighted it, vs Infantry only as Defensive First Fire (C6.44)', () => {
    const pieces: PieceSpec[] = [
      { id: 'g1', def: 'ge.467', side: 'ge', hex: 'uN9' },
      { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g1' },
      { id: 'r1', def: 'ru.447', side: 'ru', hex: 'uN5' },
    ];
    const a = bed({ pieces });
    const s = act(a.engine, a.state, { type: 'test.boreSight', record: { weapon: 'mmg', side: 'ge', loc: 'uN5', possessor: 'g1', setupLoc: 'uN9' } }).state;
    const env = a.engine.env(s);
    const attack = (mode: FireAttackCtx['mode'], withSquad = false): FireAttackCtx => ({
      mode,
      side: 'ge',
      target: 'uN5',
      targets: ['r1'],
      hindrance: 0,
      parts: [{ piece: 'mmg', firer: 'g1', kind: 'sw', hex: 'uN9', range: 12, dist: 4 }, ...(withSquad ? [{ piece: 'g1', firer: 'g1', kind: 'inherent' as const, hex: 'uN9', range: 6, dist: 4 }] : [])],
    });
    const has = (x: FireAttackCtx) => env.explain('fire.drm', { attack: x }, 0).trace.some((t) => t.id === CASE_M_IFT && !t.suppressedBy);
    expect(has(attack('first'))).toBe(true);
    expect(has(attack('prep'))).toBe(false);
    expect(has(attack('first', true))).toBe(false);
    expect(has({ ...attack('first'), snap: ['uN6', 'uN5'] })).toBe(false);
    expect(has({ ...attack('first'), residual: true })).toBe(false);
  });
});

describe('Case N limits (ASLRB C6.51, C6.52, C6.57)', () => {
  it('shows the firer the choices when an acquired stack scatters under concealment', () => {
    const { engine, state } = bed({ pieces: [
      { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0, acq: 'ITT', acqHex: 'uN8', acqUnits: 'red1,red2', acqLevel: 1 } },
      { id: 'red1', def: 'ru.447', side: 'ru', hex: 'uN8', tags: { concealed: true } },
      { id: 'red2', def: 'ru.447', side: 'ru', hex: 'uN7', tags: { concealed: true } },
      { id: 'q1', def: CZ_DEF_ID, side: 'ru', hex: 'uN8' },
      { id: 'q2', def: CZ_DEF_ID, side: 'ru', hex: 'uN7' },
    ] });
    const view = redactState(engine, state, 'ge');
    expect(engine.currentDecision(view)?.kind).toBe('acqChoice');
    expect(view.pieces['pz']!.tags['acqUnits']).toBeUndefined();
    expect(JSON.stringify(engine.currentDecision(view))).not.toContain('red');
    expect(engine.currentDecision(redactState(engine, state, 'ru'))?.data?.['hexes']).toBeUndefined();
    const legal = engine.legalActions(view, 'ge');
    expect(legal.map(a => a['hex'])).toEqual(['uN7', 'uN8']);
    for (const a of legal) {
      expect(engine.validate(view, a)).toBeNull();
      expect(engine.validate(state, a)).toBeNull();
    }
  });

  it('an Acquired counter gives nothing on the Vehicle/Infantry Target Type against a Location with no Known enemy unit', () => {
    const acquired = (concealed: boolean) => {
      const t34: PieceSpec = { id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'uL4', tags: { vca: 3, ca: 3, ...(concealed ? { concealed: true } : {}) } };
      const a = bed({ pieces: [{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uN9', tags: { vca: 0, ca: 0, acq: 'ATT', acqHex: 'uL4', acqUnits: '', acqLevel: 1 } }, t34, ...(concealed ? [{ id: 'rq', def: CZ5_DEF_ID, side: 'ru', hex: 'uL4' }] : [])] });
      const env = a.engine.env(a.state);
      expect(isKnownTo(env, a.state.pieces['t34']!, 'ge')).toBe(!concealed);
      return env.explain('ordnance.thDrm', shotContext(env, { weapon: 'pz', target: 'uL4', targetType: 'VTT' }, 'prep', 'ge'), 0).trace.find((t) => t.id === 'sk2.th.acquired');
    };
    expect(acquired(false)?.suppressedBy).toBeUndefined();
    expect(acquired(true)?.suppressedBy).toBe('asl.th.caseN.concealed');
  });
});
