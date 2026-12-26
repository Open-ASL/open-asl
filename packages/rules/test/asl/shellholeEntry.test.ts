import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, PieceId, RuleModule, TraceEntry } from '@asl/engine';
import { aslCoreModules, buildAttack, moveState, piecesModule, shotContext, turnModule, type HexTerrainSpec } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { GE_VS_BR, act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Shellholes (ASLRB B2.3, B2.4, B1.13). Board u, column O: uO4 Open Ground, uO5 a shellhole hex, uO6-uO7 Open Ground,
 * the British 4-5-7 in uO8 watching straight down the column. B2.4: "Infantry may enter a shellhole hex at a cost of one
 * or two MF. If it expends one MF to enter a shellhole hex it may be subject to FFMO ... in that hex during that MPh until
 * pinned. If it expends two MF in entering the hex, or starts the phase therein, it is considered in a shellhole". B1.13:
 * "Shellholes are treated as Open Ground only during Defensive First Fire and the RtPh, and only if the unit moving into
 * them paid Open Ground entry costs". B2.3: "The conditional TEM of a shellhole is +1. It applies only to Infantry who are
 * not Manhandling a Gun/Boat".
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const open: HexTerrainSpec = { terrain: 'open' };
const GROUND: Record<string, HexTerrainSpec> = { uO3: open, uO4: open, uO5: { terrain: 'shellholes' }, uO6: open, uO7: open, uO8: open };

const testModule: RuleModule = {
  id: 'test.shellholes',
  install(r) {
    r.action<Action & { id: string; tags: Record<string, unknown> }>({
      type: 'test.tag',
      decisionKinds: ['phase', 'firstFire'],
      resolve(ctx, a) {
        ctx.emit('piece.tagged', { id: a.id, tags: a.tags as Record<string, never> });
      },
    });
  },
};

function game(pieces: PieceSpec[], opts: { asl?: boolean; dice?: number[]; terrain?: Record<string, HexTerrainSpec>; startPhase?: string } = {}) {
  return makeEngine({ board: 'u', terrain: { ...GROUND, ...opts.terrain }, scenario: GE_VS_BR, modules: opts.asl === false ? SK : ASL, extra: [testModule], startPhase: (opts.startPhase ?? 'MPh') as never, pieces: [...pieces, { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' }], dice: opts.dice ?? [] });
}
const squad: PieceSpec = { id: 'g', def: 'ge.467', side: 'ge', hex: 'uO4' };
const watcher: PieceSpec = { id: 'b', def: 'br.457', side: 'br', hex: 'uO8' };
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
const passAll = (engine: Engine, s0: GameState) => {
  let s = s0;
  for (let i = 0; i < 20 && engine.currentDecision(s)?.owner === 'br' && engine.currentDecision(s)?.kind !== 'phase'; i++) {
    const legal = engine.legalActions(s, 'br');
    s = act(engine, s, legal.find((a) => a.type === 'defPass') ?? legal[0]!).state;
  }
  return s;
};
type Ev = { type: string; payload: unknown }[];
const attackOf = (events: Ev) => events.find((e) => e.type === 'sk1.fire.attack')?.payload as { drm: number; explain: { id?: string; label?: string }[] };
const fireB = { type: 'defFire', decl: { units: ['b'], sw: [], target: 'uO5' } };
const into = (engine: Engine, state: GameState, og: boolean) => act(engine, act(engine, state, { type: 'move.start', units: ['g'] }).state, { type: 'move.step', to: 'uO5', ...(og ? { openGround: true } : {}) }).state;

describe('B2.4: a shellhole hex entered for one MF as Open Ground', () => {
  it('the step is offered beside the normal one; one MF against two', () => {
    const { engine, state } = game([squad, watcher]);
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    const steps = engine.legalActions(s, 'ge').filter((a) => a.type === 'move.step' && a['to'] === 'uO5');
    expect(steps).toEqual(expect.arrayContaining([expect.objectContaining({ to: 'uO5' }), expect.objectContaining({ to: 'uO5', openGround: true })]));
    expect(engine.legalActions(s, 'ge').some((a) => a.type === 'move.step' && a['to'] === 'uO6' && a['openGround'])).toBe(false);
    expect(check(engine, s, { type: 'move.step', to: 'uO3', openGround: true })).toMatch(/Only a shellhole hex/);
    expect(moveState(engine.env(into(engine, state, true)))).toMatchObject({ hex: 'uO5', spent: { g: 1 }, shellholeOg: true });
    expect(moveState(engine.env(into(engine, state, false)))).toMatchObject({ hex: 'uO5', spent: { g: 2 } });
    expect(moveState(engine.env(into(engine, state, false)))?.shellholeOg).toBeUndefined();
  });

  it('up a Crest Line only the Open Ground COT doubles: two MF as Open Ground, three into the shellhole (A4.133, B2.4)', () => {
    const { engine, state } = game([squad, watcher], { terrain: { uO5: { terrain: 'shellholes', elevation: 1 } } });
    expect(moveState(engine.env(into(engine, state, true)))!.spent).toEqual({ g: 2 });
    expect(moveState(engine.env(into(engine, state, false)))!.spent).toEqual({ g: 3 });
  });

  it('Defensive First Fire there: FFMO and FFNAM, no shellhole TEM (-2); entered for two MF: +1 TEM and FFNAM (0)', () => {
    const og = game([squad, watcher], { dice: [6, 6] });
    const a = attackOf(act(og.engine, into(og.engine, og.state, true), fireB).events);
    expect(a.drm).toBe(-2);
    expect(a.explain.map((e) => e.label)).toEqual(expect.arrayContaining(['-1 FFMO', '-1 FFNAM']));
    const two = game([squad, watcher], { dice: [6, 6] });
    expect(attackOf(act(two.engine, into(two.engine, two.state, false), fireB).events).drm).toBe(0);
  });

  it('"until pinned": a pinned mover takes no FFMO (nor FFNAM), and still no shellhole TEM', () => {
    const { engine, state } = game([squad, watcher], { dice: [6, 6] });
    let s = into(engine, state, true);
    s = act(engine, s, { type: 'test.tag', id: 'g', tags: { pinned: true } }).state;
    const env = engine.env(s);
    const attack = buildAttack(env, { units: ['b'], sw: [], target: 'uO5' }, 'first', 'br', ['g' as PieceId], { assault: false, viaRoadIntoWoodsRoad: false, openGround: true, from: 'uO4' });
    const drm = env.query('fire.drm', { attack }, 0) + env.query('fire.unitDrm', { attack, unit: 'g' as PieceId }, 0);
    expect(drm).toBe(0);
  });

  it('across turns: in the DFPh the squad is in the shellhole (+1), and in its next MPh it moves on normally', () => {
    const { engine, state } = game([squad, watcher], { dice: [6, 6, 6, 6, 6, 6] });
    let s = passAll(engine, into(engine, state, true));
    s = passAll(engine, act(engine, s, { type: 'move.end' }).state);
    for (let i = 0; i < 10 && s.phase !== 'DFPh'; i++) s = passAll(engine, act(engine, s, { type: 'endPhase' }).state);
    expect(s.phase).toBe('DFPh');
    const r = act(engine, s, { type: 'fire', decl: { units: ['b'], sw: [], target: 'uO5' } });
    expect(attackOf(r.events).drm).toBe(1);
    s = r.state;
    for (let i = 0; i < 80 && !(s.attacker === 'ge' && s.phase === 'MPh'); i++) {
      const d = engine.currentDecision(s)!;
      const legal = engine.legalActions(s, d.owner);
      const pick = d.kind === 'phase' ? (legal.find((x) => x.type === 'endPhase') ?? legal.find((x) => x.type === 'move.end')) : legal.find((x) => x.type === 'defPass');
      s = act(engine, s, pick ?? legal[0]!).state;
    }
    expect(s.attacker).toBe('ge');
    s = act(engine, s, { type: 'move.start', units: ['g'] }).state;
    expect(moveState(engine.env(s))!.shellholeOg).toBeUndefined();
    s = passAll(engine, act(engine, s, { type: 'move.step', to: 'uO6' }).state);
    expect(s.pieces['g']!.loc).toMatchObject({ hex: 'uO6' });
    expect(moveState(engine.env(s))!.spent).toEqual({ g: 1 });
  });

  it('the Starter Kit has no such step', () => {
    const { engine, state } = game([squad, watcher], { asl: false });
    const s = act(engine, state, { type: 'move.start', units: ['g'] }).state;
    expect(engine.legalActions(s, 'ge').some((a) => a['openGround'])).toBe(false);
    expect(check(engine, s, { type: 'move.step', to: 'uO5', openGround: true })).toMatch(/Starter Kit/);
  });
});

describe('B2.3: the shellhole TEM is for Infantry only', () => {
  const ids = (t: readonly TraceEntry[]) => t.filter((x) => !x.suppressedBy && x.before !== x.after).map((x) => x.id);

  it('an IFT attack on the hex: the squad keeps +1, a CE AFV gets none and takes its CE DRM, a Passenger none', () => {
    const OPEL = { id: 'ge.opel', nationality: 'ge', name: 'Opel 6700', kind: 'vehicle', tracked: false, movementType: 'truck', mp: 28, groundPressure: 'normal', unarmored: true, af: { hull: { front: 0, side: 0, rear: 0 }, turret: { front: 0, side: 0, rear: 0 } }, turret: 'NT', targetSize: 'normal', mg: {}, ceDrm: 0, crewMorale: 7, cvp: 0, pp: 21, tow: 7 };
    const { engine, state } = makeEngine({
      board: 'u',
      terrain: GROUND,
      scenario: GE_VS_BR,
      modules: ASL,
      counters: { 'ge.opel': OPEL as never },
      startPhase: 'PFPh',
      pieces: [
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'uO5' },
        { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uO5', tags: { vca: 0, tca: 0, ce: true } },
        { id: 'tr', def: 'ge.opel', side: 'ge', hex: 'uO5', tags: { vca: 0 } },
        { id: 'p', def: 'ge.467', side: 'ge', aboard: 'tr' },
        { id: 'b', def: 'br.457', side: 'br', hex: 'uO8' },
        { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' },
      ],
    });
    const env = engine.env(state);
    const attack = buildAttack(env, { units: ['b'], sw: [], target: 'uO5' }, 'prep', 'br');
    expect(ids(env.explain('fire.drm', { attack }, 0).trace)).toContain('sk1.drm.tem');
    const unit = (u: string) => env.explain('fire.unitDrm', { attack, unit: u as PieceId }, 0);
    expect(unit('g').value).toBe(0);
    expect(ids(unit('pz').trace)).toEqual(expect.arrayContaining(['asl.shellholes.notInfantry', 'asl.shellholes.ce']));
    // On top of the +1 shellhole TEM on the attack: -1 withheld, +2 CE DRM in its place (D5.31), +2 in all.
    expect(unit('pz').value).toBe(1);
    expect(ids(unit('p').trace)).toContain('asl.shellholes.notInfantry');
    expect(ids(unit('tr').trace)).toContain('asl.shellholes.notInfantry');
  });

  it('no Case Q for the shellhole on a Vehicle Target Type shot; an Infantry Target Type shot at the squad keeps it', () => {
    const { engine, state } = makeEngine({
      board: 'u',
      terrain: GROUND,
      scenario: GE_VS_BR,
      modules: ASL,
      startPhase: 'PFPh',
      pieces: [
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'uO5' },
        { id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'uO5', tags: { vca: 0, tca: 0 } },
        { id: 't', def: 'ru.T34M43', side: 'br', hex: 'uO8', tags: { vca: 3, ca: 3, tca: 3 } },
        { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' },
      ],
    });
    const env = engine.env(state);
    const th = (targetType: 'VTT' | 'ITT') => env.explain('ordnance.thDrm', shotContext(env, { weapon: 't', target: 'uO5', targetType, ...(targetType === 'VTT' ? { targetVehicle: 'pz' } : {}) } as never, 'prep', 'br'), 0).trace;
    expect(th('VTT').find((x) => x.id === 'sk2.th.tem')?.suppressedBy).toBe('asl.shellholes.noCaseQ');
    expect(ids(th('ITT'))).toContain('sk2.th.tem');
  });

  it('a stack Manhandling a Gun out of the shellhole hex takes no shellhole TEM while it moves', () => {
    const { engine, state } = makeEngine({
      board: 'u',
      terrain: GROUND,
      scenario: GE_VS_BR,
      modules: ASL,
      startPhase: 'MPh',
      pieces: [
        { id: 'crew', def: 'ge.228c', side: 'ge', hex: 'uO5' },
        { id: 'gun', def: 'ge.AT75L', side: 'ge', heldBy: 'crew' },
        { id: 'b', def: 'br.457', side: 'br', hex: 'uO8' },
        { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' },
      ],
    });
    const s = act(engine, state, { type: 'move.start', units: ['crew'], manhandle: 'gun' }).state;
    const env = engine.env(s);
    expect(moveState(env)?.manhandle).toBeTruthy();
    const attack = buildAttack(env, { units: ['b'], sw: [], target: 'uO5' }, 'first', 'br', ['crew' as PieceId], { assault: false, viaRoadIntoWoodsRoad: false, from: null });
    expect(ids(env.explain('fire.unitDrm', { attack, unit: 'crew' as PieceId }, 0).trace)).toContain('asl.shellholes.notInfantry');
    const env0 = engine.env(state);
    const still = buildAttack(env0, { units: ['b'], sw: [], target: 'uO5' }, 'prep', 'br');
    expect(ids(env0.explain('fire.unitDrm', { attack: still, unit: 'crew' as PieceId }, 0).trace)).not.toContain('asl.shellholes.notInfantry');
  });
});
