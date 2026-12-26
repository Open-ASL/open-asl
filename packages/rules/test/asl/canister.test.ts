import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { aslConcealmentModules, aslCoreModules, aslNightModule, canisterAdjacent, canisterAims, canisterCluster, canisterFp, canisterOutlook, piecesModule, statics, turnModule, type CounterDef, type OrdnanceShot } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Canister (ASLRB C8.4–C8.42): no To Hit DR; the IFT DR serves for Depletion, breakdown and ROF; fired at a vertex two
 * hexsides away (five per Covered Arc, C8.4 EX), it attacks every Location there on the IFT with its own LOS and TEM, enemy
 * units only, HIP/"?" units at half FP, and at the firer's own level the hex adjacent to the firer along the line at half FP
 * (C8.41). No Residual FP, and the Gun's acquisition is lost (C6.5).
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules, ...aslConcealmentModules];
const GUN = { kind: 'gun', m: 12, targetSize: 'small', mount: 'NT', qsu: true, gunshield: true, repair: 1, removeOnRepair6: true } as const;
/** The U.S. 37LL AT Gun: Canister 7 (from August 1942, U.S. Multi-Applicable Vehicle Note C). */
const AT37LL = { ...GUN, id: 'am.AT37LL', nationality: 'am', type: 'AT', caliber: 37, barrel: 'LL', rof: 3, ammo: { he: true, ap: true }, specialAmmo: [{ kind: 'CANISTER', steps: [{ n: 7, from: { year: 1942, month: 8 } }] }] } as CounterDef;
const COUNTERS = { 'am.AT37LL': AT37LL };
const SIDES = [
  { side: 'am', name: 'American', nationality: 'am', elr: 3 },
  { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
];
const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uA1' },
  { id: 'afar', def: 'am.536', side: 'am', hex: 'uY1' },
];
function bed(pieces: PieceSpec[], opts: { asl?: boolean; dice?: number[]; startPhase?: string; date?: string; month?: number; firstSide?: string; terrain?: Record<string, { terrain: string }> } = {}) {
  const scenario = { firstSide: opts.firstSide ?? 'am', sides: SIDES, forces: [], date: opts.date ?? 'July 1944', month: opts.month ?? 7 };
  return makeEngine({ board: 'u', scenario, modules: opts.asl === false ? SK : ASL, pieces: [...pieces, ...far], counters: COUNTERS, startPhase: opts.startPhase ?? 'PFPh', dice: opts.dice ?? [], ...(opts.terrain ? { terrain: opts.terrain } : {}) });
}
const gunAt = (hex = 'uN9', ca = 0): PieceSpec[] => [
  { id: 'c', def: 'am.228c', side: 'am', hex },
  { id: 'g', def: 'am.AT37LL', side: 'am', heldBy: 'c', tags: { ca } },
];
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
/** Plays on, passing every fire and ending every phase, until `attacker`'s `phase` of the next Game Turn is open. */
function advanceTo(engine: Engine, s0: GameState, phase: string, attacker: string, turn = s0.turn + 1): GameState {
  let s = s0;
  for (let i = 0; i < 800 && !(s.turn === turn && s.phase === phase && s.attacker === attacker && engine.currentDecision(s)?.kind === 'phase'); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const x = legal.find((y) => y.type === 'defPass') ?? legal.find((y) => y.type === 'move.end' || y.type === 'vmove.end') ?? legal.find((y) => y.type === 'endPhase') ?? legal.find((y) => y.type === 'wa.done') ?? legal[0]!;
    s = act(engine, s, x).state;
  }
  return s;
}
const illegal = (engine: Engine, s: GameState, shot: OrdnanceShot, mode = 'prep', side = 'am') => engine.env(s).query('ordnance.illegal', { shot, mode, side } as never, null);

describe('C8.4 Canister FP and vertices', () => {
  it('FP by Gun size from the chart: 37mm 12, 57mm 16, 75mm 20, 105mm 24', () => {
    expect([37, 47, 57, 75, 76, 105].map(canisterFp)).toEqual([12, 12, 16, 20, 20, 24]);
  });
  it('five vertices in the Covered Arc (C8.4 EX); others only by turning the Gun', () => {
    const { engine, state } = bed(gunAt());
    const aims = canisterAims(engine.env(state), 'g', 'prep', 'am');
    const inArc = aims.filter((a) => a.shot.ca === undefined && a.why === null);
    expect(inArc).toHaveLength(5);
    // Every vertex's nearest hex is two hexes away.
    const map = statics(engine.env(state)).map;
    for (const a of aims) expect(Math.min(...a.hexes.map((h) => map.distance('uN9', h)))).toBe(2);
    expect(aims.filter((a) => a.shot.ca !== undefined && a.why === null).length).toBeGreaterThan(0);
  });
});

/** The vertex N7-O7-O8 two hexsides from the Gun in N9, inside its Covered Arc; N8 lies between. */
const vertex: OrdnanceShot = { weapon: 'g', target: 'uN7', targetType: 'CAN', ammo: 'CANISTER', canister: { corner: 0 } };

describe('C8.4 firing Canister', () => {
  it('one IFT DR: every Location of the vertex attacked at 12 FP with its own TEM, friendly units untouched; no To Hit DR, no Residual FP', () => {
    const pieces = [...gunAt(), { id: 'e1', def: 'ge.467', side: 'ge', hex: 'uN7' }, { id: 'e2', def: 'ge.467', side: 'ge', hex: 'uO8' }, { id: 'f1', def: 'am.536', side: 'am', hex: 'uO7' }] as PieceSpec[];
    const { engine, state } = bed(pieces, { dice: [6, 1, 3, 3, 3, 3, 3, 3, 3, 3] });
    expect(illegal(engine, state, vertex)).toBeNull();
    const r = act(engine, state, { type: 'fire.ordnance', shot: vertex });
    expect(evs(r, 'sk2.ordnance.shot')).toHaveLength(0);
    expect(evs(r, 'sk2.ordnance.canister')[0]).toMatchObject({ weapon: 'g', target: 'uN7', corner: 0, dr: [6, 1] });
    const attacks = evs(r, 'sk1.fire.attack');
    // Every Location in LOS is reported, the empty adjacent N8 at half FP (C8.41), so the log tells nothing of hidden units.
    expect(attacks.map((a) => [(a.attack as { target: string }).target, a.fp]).sort()).toEqual([['uN7', 12], ['uN8', 6], ['uO7', 12], ['uO8', 12]]);
    // A7.4: the American squad in O7 is not attacked.
    expect(r.events.some((e) => e.type === 'sk1.fire.result' && (e.payload as { unit: string }).unit === 'f1')).toBe(false);
    expect(evs(r, 'sk2.ordnance.ammo')[0]).toMatchObject({ ammo: 'CANISTER', depletion: 7, dr: 7, result: 'last' });
    expect(r.state.pieces.g!.tags['ammoOut']).toBe('CANISTER');
    expect(Object.values(r.state.hexMarkers).some((m) => (m as Record<string, unknown>)['residualFp'] !== undefined)).toBe(false);
    // ROF: the colored 1 is within ROF 3.
    expect(evs(r, 'sk2.ordnance.rof')[0]).toMatchObject({ kept: true });
  });
  it('above the Depletion Number: no Canister, the Gun has not fired (ASLRB C8.9)', () => {
    const pieces = [...gunAt(), { id: 'e1', def: 'ge.467', side: 'ge', hex: 'uN7' }] as PieceSpec[];
    const { engine, state } = bed(pieces, { dice: [6, 2] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: vertex });
    expect(evs(r, 'sk2.ordnance.canister')[0]).toMatchObject({ noAmmo: true });
    expect(evs(r, 'sk1.fire.attack')).toHaveLength(0);
    expect(r.state.pieces.g!.tags['fire']).toBeUndefined();
    expect(illegal(engine, r.state, vertex)).toBe('Out of Canister');
  });
  it('HIP/"?" units at half FP; at the firer\'s level the adjacent hex is attacked as Area Fire (C8.41)', () => {
    const pieces = [...gunAt(), { id: 'e1', def: 'ge.467', side: 'ge', hex: 'uN7', tags: { concealed: true } }, { id: 'e2', def: 'ge.467', side: 'ge', hex: 'uO8' }, { id: 'e3', def: 'ge.467', side: 'ge', hex: 'uN8' }] as PieceSpec[];
    const { engine, state } = bed(pieces, { dice: [6, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: vertex });
    const at = (loc: string) => evs(r, 'sk1.fire.attack').find((a) => (a.attack as { target: string }).target === loc)!;
    expect(at('uN7')).toMatchObject({ fp: 6, column: 6 });
    expect(at('uO8')).toMatchObject({ fp: 12 });
    expect(at('uN8')).toMatchObject({ fp: 6 });
  });
  it('the Starter Kit has no Canister', () => {
    const { engine, state } = bed(gunAt(), { asl: false });
    expect(illegal(engine, state, vertex)).toBe('Canister is a full ASL rule (ASLRB C8.4)');
  });
  it('not before August 1942 (U.S. Note C), and no leader directs it', () => {
    const july = bed(gunAt(), { date: 'July 1942', month: 7 });
    expect(illegal(july.engine, july.state, vertex)).toMatch(/Canister/);
    const { engine, state } = bed([...gunAt(), { id: 'L', def: 'am.L102', side: 'am', hex: 'uN9' }]);
    expect(illegal(engine, state, { ...vertex, director: 'L' })).toMatch(/leader/i);
  });
  it('a vertex outside the CA is refused unless the Gun turns; the outlook names each Location', () => {
    const { engine, state } = bed(gunAt());
    const away: OrdnanceShot = { weapon: 'g', target: 'uL8', targetType: 'CAN', ammo: 'CANISTER', canister: { corner: 2 } };
    expect(illegal(engine, state, away)).toMatch(/Covered Arc/);
    expect(illegal(engine, state, { ...away, ca: 4 })).toBeNull();
    const o = canisterOutlook(engine.env(state), vertex, 'prep', 'am');
    expect(o.illegal).toBeNull();
    expect(o.locs.map((l) => [l.loc, l.fp]).sort()).toEqual([['uN7', 12], ['uN8', 6], ['uO7', 12], ['uO8', 12]]);
  });
  it('the outlook halves a Location holding only "?" units and never counts a hidden unit (C8.4, A12.13)', () => {
    const pieces = [...gunAt(), { id: 'e1', def: 'ge.467', side: 'ge', hex: 'uN7', tags: { concealed: true } }, { id: 'e2', def: 'ge.467', side: 'ge', hex: 'uO8', tags: { hip: true } }] as PieceSpec[];
    const { engine, state } = bed(pieces);
    const o = canisterOutlook(engine.env(state), vertex, 'prep', 'am');
    const at = (loc: string) => o.locs.find((l) => l.loc === loc)!;
    expect(at('uN7')).toMatchObject({ fp: 6, column: 6 });
    expect(at('uN7').note).toMatch(/"\?"/);
    expect(at('uO8').fp).toBe(12);
    expect(at('uO8').note).toBeUndefined();
  });
  it('loses the Gun\'s acquisition (C6.5); next Player Turn the Gun fires again and its markers are gone', () => {
    const pieces = [...gunAt(), { id: 'e1', def: 'ge.467', side: 'ge', hex: 'uN7' }] as PieceSpec[];
    pieces[1] = { ...pieces[1]!, tags: { ca: 0, acq: 'ITT', acqHex: 'uN7', acqUnits: 'e1', acqLevel: 1 } };
    const { engine, state } = bed(pieces, { dice: [2, 4, 6, 6, 6, 6, 6, 6, 6, 6] });
    const r = act(engine, state, { type: 'fire.ordnance', shot: vertex });
    expect(r.state.pieces.g!.tags['acq']).toBeUndefined();
    expect(r.state.pieces.g!.tags['fire']).toBe('prep');
    expect(illegal(engine, r.state, vertex)).toMatch(/already fired/);
    const next = advanceTo(engine, r.state, 'PFPh', 'am');
    expect(next.pieces.g!.tags['fire']).toBeUndefined();
    expect(illegal(engine, next, vertex)).toBeNull();
    expect(illegal(engine, next, { weapon: 'g', target: 'uN7', targetType: 'ATT' })).toBeNull();
  });
  it('a hidden Gun above the Depletion Number stays hidden (C8.9, A12.34)', () => {
    const pieces: PieceSpec[] = [
      { id: 'c', def: 'am.228c', side: 'am', hex: 'uN9', tags: { hip: true } },
      { id: 'g', def: 'am.AT37LL', side: 'am', heldBy: 'c', tags: { ca: 0, hip: true } },
      { id: 'e1', def: 'ge.467', side: 'ge', hex: 'uN7' },
    ];
    const { engine, state } = bed(pieces, { dice: [6, 5], terrain: { uN9: { terrain: 'woods' } } });
    expect(state.pieces.g!.tags['hip']).toBe(true);
    const r = act(engine, state, { type: 'fire.ordnance', shot: vertex });
    expect(evs(r, 'sk2.ordnance.canister')[0]).toMatchObject({ noAmmo: true });
    expect(r.state.pieces.g!.tags['hip']).toBe(true);
  });
  it('Defensive First Fire attacks only the moving units', () => {
    const pieces = [...gunAt(), { id: 'm', def: 'ge.467', side: 'ge', hex: 'uN6' }, { id: 'sit', def: 'ge.467', side: 'ge', hex: 'uO8' }] as PieceSpec[];
    const { engine, state } = bed(pieces, { startPhase: 'MPh', firstSide: 'ge' });
    let s = act(engine, state, { type: 'move.start', units: ['m'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'uN7' }).state;
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'am' });
    engine.forceDice(2, 4, 4, 4, 4, 4);
    const r = act(engine, s, { type: 'defFire.ordnance', shot: vertex });
    const attacks = evs(r, 'sk1.fire.attack');
    expect(attacks.map((a) => (a.attack as { target: string }).target)).toEqual(['uN7']);
    expect(r.events.some((e) => e.type === 'sk1.fire.result' && (e.payload as { unit: string }).unit === 'sit')).toBe(false);
    expect(r.state.pieces.g!.tags['fire']).toBe('first');
  });
});

describe('C8.4 at night and vs a pillbox', () => {
  const nightBed = (pieces: PieceSpec[], dice: number[] = []) => {
    const scenario = { firstSide: 'am', sides: SIDES, forces: [], date: 'July 1944', month: 7, ssr: [{ module: 'night', params: { baseNvr: 2 }, text: '' }] };
    return makeEngine({ board: 'u', scenario: scenario as never, modules: ASL, extra: [aslNightModule], pieces: [...pieces, ...far], counters: COUNTERS, startPhase: 'PFPh', dice });
  };
  it('a Location of the vertex beyond the NVR is attacked at half FP when a Known enemy unit is seen in another; else not at all', () => {
    // NVR 2: N7 and O8 are 2 hexes from the Gun, O7 is 3.
    const seen = nightBed([...gunAt(), { id: 'e1', def: 'ge.467', side: 'ge', hex: 'uN7' }, { id: 'e3', def: 'ge.467', side: 'ge', hex: 'uO7' }]);
    const o7 = canisterOutlook(seen.engine.env(seen.state), vertex, 'prep', 'am').locs.find((l) => l.loc === 'uO7')!;
    expect(o7).toMatchObject({ los: true, fp: 6 });
    expect(o7.note).toMatch(/NVR/);
    seen.engine.forceDice(6, 1, ...Array(20).fill(3));
    const r = act(seen.engine, seen.state, { type: 'fire.ordnance', shot: vertex });
    expect(evs(r, 'sk1.fire.attack').find((a) => (a['attack'] as { target: string }).target === 'uO7')).toMatchObject({ fp: 6 });
    // No Known enemy unit in the vertex's Locations in sight: O7 is not attacked.
    const unseen = nightBed([...gunAt(), { id: 'e3', def: 'ge.467', side: 'ge', hex: 'uO7' }]);
    expect(canisterOutlook(unseen.engine.env(unseen.state), vertex, 'prep', 'am').locs.find((l) => l.loc === 'uO7')).toMatchObject({ los: false });
  });
});
