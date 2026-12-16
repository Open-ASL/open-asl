import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { SHELLHOLES_OPEN_EVENT, aslCoreModules, buildAttack, dashIllegal, dashOptions, firstFireTargets, moveState, movingInfo, piecesModule, turnModule, type HexTerrainSpec } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Shellholes in full ASL (ASLRB B2.3, B2.4). Board u with D7 made a shellhole hex: a German 4-6-7 in D8 beside it, a
 * Russian 4-4-7 two hexes off in D5 with a clear LOS to D7.
 * - B2.4: Infantry enter at two MF (in the shellholes: the +1 TEM, no FFMO) or at one MF (not in them for the rest of the
 *   MPh: no TEM, FFMO, until pinned). The Starter Kit has the two-MF entry only (S35 SSR 1).
 * - Only the TEM and the FFMO change: the hex is never Open Ground, which is what concealment loss asks (`hex.openGround`).
 * - Along a road into the hex the road rate is the one-MF entry; the shellholes may be taken at their own rate instead.
 * - A stack pushing a Gun chooses too: twice the rate, the +1 on the Manhandling DR only at the shellholes' own.
 * - B2.3: no shellhole TEM for Infantry Manhandling a Gun, at either rate.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const GE_RU = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] };
const GROUND: Record<string, HexTerrainSpec> = { uD7: { terrain: 'shellholes' } };
function game(pieces: PieceSpec[], opts: { asl?: boolean; dice?: number[]; terrain?: Record<string, HexTerrainSpec>; roadHexsides?: [string, string][] } = {}) {
  return makeEngine({ board: 'u', terrain: opts.terrain ?? GROUND, ...(opts.roadHexsides ? { roadHexsides: opts.roadHexsides } : {}), scenario: GE_RU, modules: opts.asl === false ? SK : ASL, startPhase: 'MPh', pieces, dice: opts.dice ?? [] });
}
const german: PieceSpec = { id: 'g', def: 'ge.467', side: 'ge', hex: 'uD8' };
const russian: PieceSpec = { id: 'r', def: 'ru.447', side: 'ru', hex: 'uD5' };
const stepsTo = (engine: Engine, s: GameState, to: string) => engine.legalActions(s, 'ge').filter((a) => a.type === 'move.step' && (a as { to?: string }).to === to).map(({ side: _s, decisionId: _d, ...a }) => a);
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
const ev = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const drmIds = (r: { events: { type: string; payload: unknown }[] }) => (ev(r, 'sk1.fire.attack')[0]!['explain'] as { id: string }[]).map((x) => x.id);
const ground = (engine: Engine, s: GameState, hex = 'uD7') => {
  const env = engine.env(s);
  return { open: env.query('hex.openGround', { hex }, false), tem: env.query('hex.tem', { hex }, 0) };
};
const defFire = { type: 'defFire', decl: { units: ['r'], sw: [], target: 'uD7' } };

describe('B2.4: the rate at which Infantry enter a shellhole hex', () => {
  it('the Starter Kit has the two-MF entry only (S35 SSR 1)', () => {
    const { engine, state } = game([german, russian], { asl: false });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(stepsTo(engine, s, 'uD7')).toEqual([{ type: 'move.step', to: 'uD7' }]);
    s = act(engine, s, { type: 'move.step', to: 'uD7' }).state;
    expect(moveState(engine.env(s))).toMatchObject({ hex: 'uD7', spent: { g: 2 } });
    expect(ground(engine, s)).toEqual({ open: false, tem: 1 });
  });

  it('at two MF the stack is in the shellholes: First Fire takes the +1 TEM and FFNAM, no FFMO', () => {
    // 4 FP, DR 5+4 = 9, +1 TEM -1 FFNAM: no effect.
    const { engine, state } = game([german, russian], { dice: [5, 4] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(stepsTo(engine, s, 'uD7')).toEqual([{ type: 'move.step', to: 'uD7' }, { type: 'move.step', to: 'uD7', declared: 1 }]);
    const step = act(engine, s, { type: 'move.step', to: 'uD7' });
    expect(ev(step, SHELLHOLES_OPEN_EVENT)).toEqual([]);
    s = step.state;
    expect(moveState(engine.env(s))).toMatchObject({ hex: 'uD7', spent: { g: 2 } });
    expect(moveState(engine.env(s))!.shellholeOpen).toBeUndefined();
    expect(ground(engine, s)).toEqual({ open: false, tem: 1 });
    const fire = act(engine, s, defFire);
    expect(drmIds(fire).sort()).toEqual(['sk1.drm.ffnam', 'sk1.drm.tem']);
    expect(ev(fire, 'sk1.fire.result')[0]).toMatchObject({ unit: 'g', finalDr: 9 });
    // The Russian passes his other chances; the mover has the decision again, with two MF left.
    s = fire.state;
    while (engine.currentDecision(s)?.kind === 'firstFire') s = act(engine, s, { type: 'defPass' }).state;
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'phase', owner: 'ge' });
    expect(moveState(engine.env(s))).toMatchObject({ allowance: { g: 4 }, spent: { g: 2 } });
  });

  it('at one MF it is not in them for the rest of the MPh: no TEM and FFMO, the hex still not Open Ground; once the move is over it is in the shellholes', () => {
    // 4 FP, DR 5+4 = 9, -1 FFNAM -1 FFMO = 7: no effect.
    const { engine, state } = game([german, russian], { dice: [5, 4] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    const step = act(engine, s, { type: 'move.step', to: 'uD7', declared: 1 });
    expect(ev(step, SHELLHOLES_OPEN_EVENT)).toEqual([{ units: ['g'], hex: 'uD7' }]);
    s = step.state;
    expect(moveState(engine.env(s))).toMatchObject({ hex: 'uD7', spent: { g: 1 }, shellholeOpen: 'uD7' });
    expect(ground(engine, s)).toEqual({ open: false, tem: 0 });
    const fire = act(engine, s, defFire);
    expect(drmIds(fire).sort()).toEqual(['asl.shellholes.ffmo', 'sk1.drm.ffnam']);
    expect(ev(fire, 'sk1.fire.result')[0]).toMatchObject({ unit: 'g', finalDr: 7 });
    // Still out of the shellholes while its move goes on; the move ended, the marker is gone and the hex is what it was.
    s = fire.state;
    expect(ground(engine, s)).toEqual({ open: false, tem: 0 });
    s = act(engine, s, { type: 'move.end' }).state;
    expect(moveState(engine.env(s))).toBeUndefined();
    expect(ground(engine, s)).toEqual({ open: false, tem: 1 });
    // Fire at it later takes the TEM: the Russian squad's Final Fire in the DFPh.
    const env = engine.env(s);
    const later = buildAttack(env, { units: ['r'], sw: [], target: 'uD7' }, 'final', 'ru');
    expect(env.explain('fire.drm', { attack: later }, 0).trace.filter((t) => !t.suppressedBy).map((t) => t.id)).toEqual(['sk1.drm.tem']);
  });

  it('until pinned: pinned by First Fire, it is in the shellholes', () => {
    // DR 4+4 cowers to the 2 column: 8 -2 = 6, a PTC; the squad rolls 12 and is pinned.
    const { engine, state } = game([german, russian], { dice: [4, 4, 6, 6] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'uD7', declared: 1 }).state;
    const fire = act(engine, s, defFire);
    expect(drmIds(fire)).toContain('asl.shellholes.ffmo');
    expect(ev(fire, 'sk1.check')[0]).toMatchObject({ unit: 'g', kind: 'PTC', outcome: 'pinned' });
    expect(fire.state.pieces['g']!.tags['pinned']).toBe(true);
    expect(ground(engine, fire.state)).toEqual({ open: false, tem: 1 });
  });

  it('a unit pinned there is in the shellholes while the rest of its stack is not', () => {
    // DR 4+4 cowers to the 2 column: a PTC for both squads; g rolls 12 and is pinned, g2 rolls 2 and is not.
    const { engine, state } = game([german, { ...german, id: 'g2' }, russian], { dice: [4, 4, 6, 6, 1, 1] });
    let s = act(engine, state, { type: 'move.start', units: ['g', 'g2'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'uD7', declared: 1 }).state;
    s = act(engine, s, defFire).state;
    expect([s.pieces['g']!.tags['pinned'], s.pieces['g2']!.tags['pinned']]).toEqual([true, undefined]);
    // The next First Fire at them: still no TEM and FFMO for the attack; the pinned squad gets both back, and the FFNAM.
    const env = engine.env(s);
    const ms = moveState(env)!;
    expect(ground(engine, s)).toEqual({ open: false, tem: 0 });
    const next = buildAttack(env, { units: ['r'], sw: [], target: 'uD7' }, 'first', 'ru', firstFireTargets(env, ms), movingInfo(env, ms));
    expect(env.explain('fire.drm', { attack: next }, 0).trace.filter((t) => !t.suppressedBy).map((t) => t.id).sort()).toEqual(['asl.shellholes.ffmo', 'sk1.drm.ffnam']);
    expect(env.explain('fire.unitDrm', { attack: next, unit: 'g' }, 0)).toMatchObject({ value: 3, trace: expect.arrayContaining([expect.objectContaining({ id: 'asl.shellholes.pinned', label: 'pinned: in the shellholes' })]) });
    expect(env.query('fire.unitDrm', { attack: next, unit: 'g2' }, 0)).toBe(0);
  });

  it('the rate is the shellhole hex\'s alone: one MF or two, by Infantry, into shellholes', () => {
    const { engine, state } = game([german, russian]);
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(check(engine, s, { type: 'move.step', to: 'uD7', declared: 2 })).toMatch(/one MF or at two \(ASLRB B2\.4\)/);
    expect(check(engine, s, { type: 'move.step', to: 'uC8', declared: 1 })).toMatch(/shellhole hex.*\(ASLRB B2\.4\)/);
    expect(check(engine, s, { type: 'move.step', to: 'uD7', declared: 1 })).toBeNull();
  });
});

describe('B2.4: a road through a shellhole hex', () => {
  const ROAD: Record<string, HexTerrainSpec> = { uD7: { terrain: 'shellholes', features: ['road:dirt'] }, uD8: { terrain: 'open', features: ['road:dirt'] } };
  const roadGame = () => game([german, russian], { terrain: ROAD, roadHexsides: [['uD8', 'uD7']] });
  it('along the road the road rate is the one-MF entry; the shellholes may be taken at their own rate, giving up the road', () => {
    const { engine, state } = roadGame();
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(stepsTo(engine, s, 'uD7')).toEqual([{ type: 'move.step', to: 'uD7' }, { type: 'move.step', to: 'uD7', woods: true }]);
    expect(check(engine, s, { type: 'move.step', to: 'uD7', declared: 1 })).toMatch(/not along a road/);
    const road = act(engine, s, { type: 'move.step', to: 'uD7' });
    expect(ev(road, SHELLHOLES_OPEN_EVENT)).toEqual([{ units: ['g'], hex: 'uD7' }]);
    expect(moveState(engine.env(road.state))).toMatchObject({ spent: { g: 1 }, viaRoad: true, roadOnly: true, shellholeOpen: 'uD7' });
    expect(ground(engine, road.state)).toEqual({ open: false, tem: 0 });
    const holes = act(engine, s, { type: 'move.step', to: 'uD7', woods: true });
    expect(ev(holes, SHELLHOLES_OPEN_EVENT)).toEqual([]);
    expect(moveState(engine.env(holes.state))).toMatchObject({ spent: { g: 2 }, viaRoad: false, roadOnly: false });
    expect(moveState(engine.env(holes.state))!.shellholeOpen).toBeUndefined();
    expect(ground(engine, holes.state)).toEqual({ open: false, tem: 1 });
  });
  it('the Starter Kit enters along the road at the road rate with no choice, as before', () => {
    const { engine, state } = game([german, russian], { asl: false, terrain: ROAD, roadHexsides: [['uD8', 'uD7']] });
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(stepsTo(engine, s, 'uD7')).toEqual([{ type: 'move.step', to: 'uD7' }]);
  });
});

describe('A4.63, B2.4: a Dash across a shellhole road hex', () => {
  // The road runs uP4-uP5-uP6 through the shellholes of uP5; uO5 and uQ5 are woods on either side of it. The Russian
  // squad in uP9 looks straight up the road.
  const DASH: Record<string, HexTerrainSpec> = { uP4: { terrain: 'open', features: ['road:dirt'] }, uP5: { terrain: 'shellholes', features: ['road:dirt'] }, uP6: { terrain: 'open', features: ['road:dirt'] }, uO5: { terrain: 'woods' }, uQ5: { terrain: 'woods' } };
  const dashGame = (dice: number[] = []) => game([{ ...german, hex: 'uO5' }, { ...russian, hex: 'uP9' }], { terrain: DASH, roadHexsides: [['uP4', 'uP5'], ['uP5', 'uP6']], dice });
  it('the road hex is entered at one MF with no choice: no TEM and FFMO there, and the two-hex cost counts one MF', () => {
    // 4 FP halved for the Dash, DR 5+4 = 9, -1 FFNAM -1 FFMO = 7: no effect.
    const { engine, state } = dashGame([5, 4]);
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    // A plain step across the same hexside still has both rates.
    expect(stepsTo(engine, s, 'uP5')).toEqual([{ type: 'move.step', to: 'uP5' }, { type: 'move.step', to: 'uP5', declared: 1 }]);
    expect(dashOptions(engine.env(s)).filter((o) => o.road === 'uP5' && o.to === 'uQ5')).toEqual([{ road: 'uP5', to: 'uQ5', cost: 3, openGround: false }]);
    const dash = act(engine, s, { type: 'move.dash', road: 'uP5', to: 'uQ5' });
    expect(ev(dash, SHELLHOLES_OPEN_EVENT)).toEqual([{ units: ['g'], hex: 'uP5' }]);
    s = dash.state;
    expect(moveState(engine.env(s))).toMatchObject({ hex: 'uP5', spent: { g: 1 }, shellholeOpen: 'uP5' });
    expect(ground(engine, s, 'uP5')).toEqual({ open: false, tem: 0 });
    const fire = act(engine, s, { type: 'defFire', decl: { units: ['r'], sw: [], target: 'uP5' } });
    expect(drmIds(fire).sort()).toEqual(['asl.shellholes.ffmo', 'sk1.drm.ffnam']);
    expect(ev(fire, 'sk1.fire.attack')[0]).toMatchObject({ fp: 2 });
    expect(ev(fire, 'sk1.fire.result')[0]).toMatchObject({ unit: 'g', finalDr: 7 });
    // On into the woods it Dashed to, where its MPh is over (A4.63): three MF in all, and the shellholes are what they were.
    s = fire.state;
    for (let i = 0; i < 10 && engine.currentDecision(s)?.owner === 'ru' && engine.currentDecision(s)?.kind !== 'phase'; i++) s = act(engine, s, { type: 'defPass' }).state;
    const on = act(engine, s, { type: 'move.step', to: 'uQ5' });
    expect(ev(on, 'sk1.move.state').map((p) => p['state'] as { hex?: string; spent?: Record<string, number> } | undefined).find((m) => m?.hex === 'uQ5')).toMatchObject({ spent: { g: 3 } });
    s = on.state;
    for (let i = 0; i < 10 && engine.currentDecision(s)?.owner === 'ru' && engine.currentDecision(s)?.kind !== 'phase'; i++) s = act(engine, s, { type: 'defPass' }).state;
    expect(moveState(engine.env(s))).toBeUndefined();
    expect(s.pieces['g']!.loc).toMatchObject({ hex: 'uQ5' });
    expect(ground(engine, s, 'uP5')).toEqual({ open: false, tem: 1 });
  });

  it('the Location Dashed to, when it is a shellhole hex, is entered at one MF with no choice too', () => {
    // The road hex uP5 is plain Open Ground here and uQ5 beyond it is shellholes: 1 MF for the road, 1 MF for uQ5.
    const END: Record<string, HexTerrainSpec> = { ...DASH, uP5: { terrain: 'open', features: ['road:dirt'] }, uQ5: { terrain: 'shellholes' } };
    const { engine, state } = game([{ ...german, hex: 'uO5' }, { ...russian, hex: 'uP9' }], { terrain: END, roadHexsides: [['uP4', 'uP5'], ['uP5', 'uP6']] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(dashOptions(engine.env(s)).filter((o) => o.road === 'uP5' && o.to === 'uQ5')).toEqual([{ road: 'uP5', to: 'uQ5', cost: 2, openGround: false }]);
    s = act(engine, s, { type: 'move.dash', road: 'uP5', to: 'uQ5' }).state;
    for (let i = 0; i < 10 && engine.currentDecision(s)?.owner === 'ru' && engine.currentDecision(s)?.kind !== 'phase'; i++) s = act(engine, s, { type: 'defPass' }).state;
    // In the road: one way on, at one MF; the rate is not the stack's to declare.
    expect(stepsTo(engine, s, 'uQ5')).toEqual([{ type: 'move.step', to: 'uQ5' }]);
    expect(check(engine, s, { type: 'move.step', to: 'uQ5', declared: 1 })).toMatch(/one MF with no choice \(ASLRB A4\.63, B2\.4\)/);
    const on = act(engine, s, { type: 'move.step', to: 'uQ5' });
    expect(ev(on, SHELLHOLES_OPEN_EVENT)).toEqual([{ units: ['g'], hex: 'uQ5' }]);
    expect(ev(on, 'sk1.move.state').map((p) => p['state'] as { hex?: string; spent?: Record<string, number> } | undefined).find((m) => m?.hex === 'uQ5')).toMatchObject({ spent: { g: 2 }, shellholeOpen: 'uQ5' });
    // Its MPh over there (A4.63), it is in the shellholes like any other unit.
    s = on.state;
    for (let i = 0; i < 10 && engine.currentDecision(s)?.owner === 'ru' && engine.currentDecision(s)?.kind !== 'phase'; i++) s = act(engine, s, { type: 'defPass' }).state;
    expect(moveState(engine.env(s))).toBeUndefined();
    expect(s.pieces['g']!.loc).toMatchObject({ hex: 'uQ5' });
    expect(ground(engine, s, 'uQ5')).toEqual({ open: false, tem: 1 });
  });

  it('a squad with three MF left can Dash where the shellholes\' own rate would leave it short', () => {
    // CX from the start costs nothing here; the check is the declaration's arithmetic: 1 + 2 fits in 3, 2 + 2 would not.
    const { engine, state } = dashGame();
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    const env = engine.env(s);
    const ms = moveState(env)!;
    expect(env.query('move.stepCost', { ms, to: 'uP5' }, 1)).toBe(2);
    expect(env.query('move.stepCost', { ms: { ...ms, dash: { from: 'uO5', road: 'uP5', to: 'uQ5' } }, to: 'uP5' }, 1)).toBe(1);
    expect(dashIllegal(env, 'uP5', 'uQ5')).toBeNull();
  });
});

describe('B2.4, B2.3: a stack pushing a Gun into a shellhole hex', () => {
  const pushers: PieceSpec[] = [
    { id: 'c', def: 'ge.228c', side: 'ge', hex: 'uD8' },
    { id: 'gun', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 1 } },
    { id: 'g', def: 'ge.467', side: 'ge', hex: 'uD8' },
    russian,
  ];
  const pushesTo = (engine: Engine, s: GameState, to: string) => engine.legalActions(s, 'ge').filter((a) => a.type === 'move.manhandle' && (a as { to?: string }).to === to).map(({ side: _s, decisionId: _d, ...a }) => a);
  const pushed = (r: { events: { type: string; payload: unknown }[] }) => ev(r, 'sk2.gun.manhandle')[0] as { outcome: string; drm: number; explain: { label: string }[] };
  const firstFire = (engine: Engine, s: GameState) => {
    const env = engine.env(s);
    const ms = moveState(env)!;
    const attack = buildAttack(env, { units: ['r'], sw: [], target: 'uD7' }, 'first', 'ru', firstFireTargets(env, ms), movingInfo(env, ms));
    return env.explain('fire.drm', { attack }, 0).trace.filter((t) => !t.suppressedBy).map((t) => t.id);
  };
  const finish = (engine: Engine, s0: GameState) => {
    let s = s0;
    for (let i = 0; i < 10 && moveState(engine.env(s)); i++) s = act(engine, s, { type: engine.currentDecision(s)?.kind === 'firstFire' ? 'defPass' : 'move.end' }).state;
    return s;
  };

  it('at the shellholes\' rate: 2 MF doubled, the +1 on the Manhandling DR, no FFMO, and no TEM while Manhandling (B2.3); the TEM once the move is over', () => {
    // Manhandling DR 2+2 = 4, +1 TEM +4 MF -2 for the squad pushing = 7: moved.
    const { engine, state } = game(pushers, { dice: [2, 2] });
    let s = act(engine, state, { type: 'move.start', units: ['c', 'g'], manhandle: 'gun' }).state;
    expect(stepsTo(engine, s, 'uD7')).toEqual([]);
    expect(pushesTo(engine, s, 'uD7')).toEqual([{ type: 'move.manhandle', to: 'uD7' }, { type: 'move.manhandle', to: 'uD7', declared: 1 }]);
    const push = act(engine, s, { type: 'move.manhandle', to: 'uD7' });
    expect(pushed(push)).toMatchObject({ outcome: 'moved', drm: 3 });
    expect(pushed(push).explain.map((n) => n.label)).toEqual(['+1 TEM of Shellholes', '+4 MF to enter', '-2 extra units pushing']);
    s = push.state;
    expect(moveState(engine.env(s))).toMatchObject({ hex: 'uD7', spent: { c: 4, g: 4 } });
    expect(engine.env(s).explain('hex.tem', { hex: 'uD7' }, 0)).toMatchObject({ value: 0, trace: expect.arrayContaining([expect.objectContaining({ id: 'asl.shellholes.manhandling' })]) });
    expect(firstFire(engine, s)).not.toContain('asl.shellholes.ffmo');
    expect(ground(engine, finish(engine, s))).toEqual({ open: false, tem: 1 });
  });

  it('at one MF: 1 MF doubled, no +1 on the Manhandling DR, no TEM and FFMO; the TEM once the move is over', () => {
    // Manhandling DR 2+2 = 4, +2 MF -2 for the squad pushing = 4: moved.
    const { engine, state } = game(pushers, { dice: [2, 2] });
    let s = act(engine, state, { type: 'move.start', units: ['c', 'g'], manhandle: 'gun' }).state;
    const push = act(engine, s, { type: 'move.manhandle', to: 'uD7', declared: 1 });
    expect(pushed(push)).toMatchObject({ outcome: 'moved', drm: 0 });
    expect(pushed(push).explain.map((n) => n.label)).toEqual(['+2 MF to enter', '-2 extra units pushing']);
    s = push.state;
    expect(moveState(engine.env(s))).toMatchObject({ hex: 'uD7', spent: { c: 2, g: 2 }, manhandle: { gun: 'gun', declared: 1 } });
    expect(ground(engine, s)).toEqual({ open: false, tem: 0 });
    expect(firstFire(engine, s)).toContain('asl.shellholes.ffmo');
    expect(ground(engine, finish(engine, s))).toEqual({ open: false, tem: 1 });
  });

  it('the Starter Kit pushes into shellholes at their rate only', () => {
    const { engine, state } = game(pushers, { asl: false });
    const s = act(engine, state, { type: 'move.start', units: ['c', 'g'], manhandle: 'gun' }).state;
    expect(pushesTo(engine, s, 'uD7')).toEqual([{ type: 'move.manhandle', to: 'uD7' }]);
    expect(check(engine, s, { type: 'move.manhandle', to: 'uD7', declared: 1 })).toMatch(/may not be declared/);
  });
});

describe("B9.33: a firer's elevation advantage against the shellholes' TEM", () => {
  // D7 the shellholes, at level 0. The Russian fires from a hill: the TEM is lost when his height above D7 exceeds the range.
  const drm = (firerHex: string, terrain: Record<string, HexTerrainSpec>) => {
    const { engine, state } = game([{ ...german, hex: 'uD7' }, { ...russian, hex: firerHex }], { terrain: { ...GROUND, ...terrain } });
    const env = engine.env(state);
    const attack = buildAttack(env, { units: ['r'], sw: [], target: 'uD7' }, 'prep', 'ru');
    const a = env.explain('fire.drm', { attack }, 0);
    const u = env.explain('fire.unitDrm', { attack, unit: 'g' }, 0);
    return { total: a.value + u.value, ids: [...a.trace, ...u.trace].filter((t) => !t.suppressedBy && t.before !== t.after).map((t) => t.id) };
  };

  it('from level 2 in the next hex the TEM is lost; from level 1 there, or from level 2 two hexes off, it stands', () => {
    const lost = drm('uD6', { uD6: { terrain: 'open', elevation: 2 } });
    expect(lost.total).toBe(0);
    expect(lost.ids).toContain('asl.shellholes.elevation');
    const level1 = drm('uD6', { uD6: { terrain: 'open', elevation: 1 } });
    expect(level1.total).toBe(1);
    expect(level1.ids).not.toContain('asl.shellholes.elevation');
    const twoOff = drm('uD5', { uD5: { terrain: 'open', elevation: 2 } });
    expect(twoOff.total).toBe(1);
    expect(twoOff.ids).not.toContain('asl.shellholes.elevation');
  });

  it('a stack entering at two MF under that fire has no TEM and takes FFMO as in Open Ground; then it ends its move', () => {
    // 4 FP, DR 6+5 = 11: +1 TEM lost to the elevation, -1 FFNAM, -1 FFMO: Final DR 9.
    const { engine, state } = game([german, { ...russian, hex: 'uD6' }], { terrain: { ...GROUND, uD6: { terrain: 'open', elevation: 2 } }, dice: [6, 5] });
    let s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'uD7' }).state;
    const r = act(engine, s, { type: 'defFire', decl: { units: ['r'], sw: [], target: 'uD7' } });
    const res = ev(r, 'sk1.fire.result').find((x) => x['unit'] === 'g')!;
    expect(res['finalDr']).toBe(9);
    expect((res['explain'] as { id: string }[]).map((x) => x.id)).toEqual(expect.arrayContaining(['asl.shellholes.elevation', 'asl.shellholes.elevation.ffmo']));
    s = r.state;
    for (let i = 0; i < 6 && engine.currentDecision(s)!.kind !== 'phase'; i++) s = act(engine, s, { type: 'defPass' }).state;
    expect(s.pieces['g']!.loc).toMatchObject({ kind: 'hex', hex: 'uD7' });
  });
});
