import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, inCoveredArc, ordnanceLos, piecesModule, statics, turnModule, type HexTerrainSpec, type OrdnanceShot } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { RU_VS_GE, act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Vertex aiming for ordnance (ASLRB C.5, C.5A–C, A4.34). Board u with a wooden single-hex building in R3: a Russian squad
 * comes from Q4 and goes round it along its R3-R4 and R3-S4 hexsides. A German 75mm AT Gun fires Defensive First Fire at it.
 * Corners are named by the two other hexes meeting there (A2.2).
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const BUILDING: Record<string, HexTerrainSpec> = { uR3: { terrain: 'building-wood' } };
const far: PieceSpec[] = [
  { id: 'rfar', def: 'ru.447', side: 'ru', hex: 'uY10' },
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uA10' },
];

function bed(gunHex: string, opts: { ca?: number; asl?: boolean; dice?: number[] } = {}) {
  const pieces: PieceSpec[] = [
    { id: 'r', def: 'ru.447', side: 'ru', hex: 'uQ4' },
    { id: 'c', def: 'ge.228c', side: 'ge', hex: gunHex },
    { id: 'g', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: opts.ca ?? 0 } },
    ...far,
  ];
  return makeEngine({ board: 'u', terrain: BUILDING, scenario: { ...RU_VS_GE, firstSide: 'ru' }, modules: opts.asl === false ? SK : ASL, startPhase: 'MPh', pieces, dice: opts.dice ?? Array(40).fill(4) });
}
/** A Covered Arc from `from` that takes in `hex` (and, with `not`, leaves out that hex). */
function arc(engine: Engine, state: GameState, from: string, hex: string, not?: string): number {
  const map = statics(engine.env(state)).map;
  const cube = (h: string) => map.hex(h)!.cube;
  return [0, 1, 2, 3, 4, 5].find((c) => inCoveredArc(cube(from), c, cube(hex)) && (!not || !inCoveredArc(cube(from), c, cube(not))))!;
}
/** The Russian stack bypasses R3 along R3-R4 and R3-S4; the German has the First Fire decision. */
function bypassed(gunHex: string, opts: { asl?: boolean; dice?: number[] } = {}) {
  const probe = bed(gunHex, opts);
  const ca = arc(probe.engine, probe.state, gunHex, 'uR3');
  const { engine, state } = bed(gunHex, { ...opts, ca });
  let s = act(engine, state, { type: 'move.start', units: ['r'] }).state;
  s = act(engine, s, { type: 'move.step', to: 'uR3', bypass: ['uR4', 'uS4'] }).state;
  return { engine, s };
}
const itt = (extra: Partial<OrdnanceShot> = {}): OrdnanceShot => ({ weapon: 'g', target: 'uR3', targetType: 'ITT', ...extra });
const check = (engine: Engine, s: GameState, shot: OrdnanceShot) => engine.validate(s, { type: 'defFire.ordnance', shot, side: 'ge', decisionId: engine.currentDecision(s)!.id } as never);
const evs = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const labels = (r: { events: { type: string; payload: unknown }[] }) => ((evs(r, 'sk2.ordnance.shot')[0]?.['explain'] as { label?: string }[] | undefined) ?? []).map((n) => n.label ?? '');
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

describe('ordnance traced to a corner of a stack in Bypass (ASLRB C.5, A4.34)', () => {
  it('the Starter Kit refuses a corner: its fire is always traced to the hex centre', () => {
    const { engine, state } = bed('uR5', { asl: false });
    const s = act(engine, act(engine, state, { type: 'move.start', units: ['r'] }).state, { type: 'move.step', to: 'uQ3' }).state;
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ge' });
    const env = engine.env(s);
    expect(env.query('ordnance.illegal', { shot: { weapon: 'g', target: 'uQ3', targetType: 'ITT', at: ['uQ4', 'uR4'] }, mode: 'first', side: 'ge' }, null)).toMatch(/full ASL/);
  });

  it('from P2 the line to the centre crosses an unbypassed side of R3, a corner of R3-R4 is clear: the Gun is asked, and only the corner sees', () => {
    const { engine, s } = bypassed('uP2');
    // The defender is asked although no LOS reaches the centre (A6.11: whether he fires is his to decide).
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ge' });
    const env = engine.env(s);
    expect(ordnanceLos(env, 'uP2', itt()).clear).toBe(false);
    expect(ordnanceLos(env, 'uP2', itt()).blockedBy).toMatch(/A4.34/);
    expect(ordnanceLos(env, 'uP2', itt({ at: ['uQ4', 'uR4'] })).clear).toBe(true);
    // The centre shot is legal (a blocked shot is still a shot, A6.11) and has no LOS.
    expect(check(engine, s, itt())).toBeNull();
    const blind = act(engine, s, { type: 'defFire.ordnance', shot: itt() });
    expect(evs(blind, 'sk2.ordnance.noLos')).toHaveLength(1);
    // The corner shot is resolved, and records the corner.
    expect(check(engine, s, itt({ at: ['uQ4', 'uR4'] }))).toBeNull();
    const r = act(engine, s, { type: 'defFire.ordnance', shot: itt({ at: ['uQ4', 'uR4'] }) });
    expect(evs(r, 'sk2.ordnance.noLos')).toHaveLength(0);
    expect(evs(r, 'sk2.ordnance.shot')[0]).toMatchObject({ target: 'uR3', at: ['uQ4', 'uR4'] });
  });

  it('only corners of hexsides the stack went along; never with Canister; never at a stack that is not in Bypass', () => {
    const { engine, s } = bypassed('uR5');
    expect(check(engine, s, itt({ at: ['uQ3', 'uR2'] }))).toMatch(/A4.34/);
    expect(check(engine, s, itt({ at: ['uR4', 'uS4'] }))).toBeNull();
    expect(engine.env(s).query('ordnance.atIllegal', { shot: itt({ targetType: 'CAN', at: ['uR4', 'uS4'] }), side: 'ge' }, null)).toMatch(/C8.4/);
    // Into the building, not round it: no corner to aim at.
    const g = bed('uR5', { ca: arc(bed('uR5').engine, bed('uR5').state, 'uR5', 'uR3') });
    const inside = act(g.engine, act(g.engine, g.state, { type: 'move.start', units: ['r'] }).state, { type: 'move.step', to: 'uR3' }).state;
    expect(g.engine.currentDecision(inside)).toMatchObject({ kind: 'firstFire', owner: 'ge' });
    expect(check(g.engine, inside, itt({ at: ['uR4', 'uS4'] }))).toMatch(/Only fire at a stack in Bypass/);
  });

  it('C.5A, C.5B: range is to the target hex, and the whole target hex must be in the Covered Arc, not just the corner (C.5 EX)', () => {
    // From Q5 the corner R3-Q4-R4 is also a corner of Q4, a hex in the arc chosen here; R3 is not in it.
    const probe = bed('uQ5');
    const ca = arc(probe.engine, probe.state, 'uQ5', 'uQ4', 'uR3');
    expect(ca).toBeDefined();
    const { engine, state } = bed('uQ5', { ca });
    let s = act(engine, state, { type: 'move.start', units: ['r'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'uR3', bypass: ['uR4', 'uS4'] }).state;
    if (engine.currentDecision(s)?.owner !== 'ge') return expect.fail('the Gun is not asked');
    expect(check(engine, s, itt({ at: ['uQ4', 'uR4'] }))).toMatch(/outside the Covered Arc/);
    // Turned to take in R3 the shot is legal, its range that of R3 (2), not of Q4 (1).
    const turned = itt({ at: ['uQ4', 'uR4'], ca: arc(engine, s, 'uQ5', 'uR3') });
    expect(check(engine, s, turned)).toBeNull();
    const r = act(engine, s, { type: 'defFire.ordnance', shot: turned });
    expect(evs(r, 'sk2.ordnance.shot')[0]).toMatchObject({ target: 'uR3', range: 2 });
  });

  it('C.5C, B23.31: Case Q gives no building TEM to a stack in Bypass, and Case J4 FFMO applies in the open part (A4.34)', () => {
    const { engine, s } = bypassed('uR5');
    const r = act(engine, s, { type: 'defFire.ordnance', shot: itt({ at: ['uR4', 'uS4'] }) });
    const l = labels(r);
    expect(l.some((x) => /TEM \(/.test(x))).toBe(false);
    expect(l).toContain('Case J4: -1 FFMO: in Bypass, in the open');
    expect(l).toContain('Case J3: -1 FFNAM');
    // Traced to the centre it is the same: the units are in Bypass whatever point the LOS goes to.
    const c = labels(act(engine, s, { type: 'defFire.ordnance', shot: itt() }));
    expect(c.some((x) => /TEM \(/.test(x))).toBe(false);
    expect(c).toContain('Case J4: -1 FFMO: in Bypass, in the open');
    // The stack that went into the building takes its TEM, no FFMO.
    const g = bed('uR5', { ca: arc(bed('uR5').engine, bed('uR5').state, 'uR5', 'uR3') });
    const inside = act(g.engine, act(g.engine, g.state, { type: 'move.start', units: ['r'] }).state, { type: 'move.step', to: 'uR3' }).state;
    const l2 = labels(act(g.engine, inside, { type: 'defFire.ordnance', shot: itt() }));
    expect(l2.some((x) => /TEM \(/.test(x))).toBe(true);
    expect(l2).not.toContain('Case J4: -1 FFMO: in Bypass, in the open');
  });

  it('into the next Player Turn: the Gun\'s First Fire marker is gone, it fires normally, and the squad moves on', () => {
    // A hit (11 - 3), and an Effects DR of 12: the squad is untouched.
    const { engine, s } = bypassed('uP2', { dice: [6, 5, 6, 6, ...Array(60).fill(4)] });
    const r = act(engine, s, { type: 'defFire.ordnance', shot: itt({ at: ['uQ4', 'uR4'] }) });
    expect(evs(r, 'sk2.ordnance.shot')[0]).toMatchObject({ outcome: 'hit', at: ['uQ4', 'uR4'] });
    expect(r.state.pieces['g']!.tags['fire']).toBe('first');
    const next = advanceTo(engine, r.state, 'PFPh', 'ge');
    expect(next.pieces['g']!.tags['fire']).toBeUndefined();
    const env = engine.env(next);
    expect(next.pieces['r']!.loc).toEqual({ kind: 'hex', hex: 'uR3' });
    // Fired at in the PFPh with nothing moving: a corner is no longer offered, the centre is.
    expect(env.query('ordnance.illegal', { shot: itt({ at: ['uQ4', 'uR4'] }), mode: 'prep', side: 'ge' }, null)).toMatch(/Only fire at a stack in Bypass/);
    expect(env.query('ordnance.illegal', { shot: itt(), mode: 'prep', side: 'ge' }, null)).toBeNull();
    const ru = advanceTo(engine, next, 'MPh', 'ru');
    expect(engine.legalActions(ru, 'ru').some((a) => a.type === 'move.start' && (a['units'] as string[]).includes('r'))).toBe(true);
  });
});
