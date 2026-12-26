import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import {
  CZ_DEF,
  CZ_DEF_ID,
  OBA_CANCEL_ACTION,
  OBA_CORRECT_ACTION,
  OBA_LEAVE_ACTION,
  PLANE_EDGE_ACTION,
  PLANE_SIGHT_ACTION,
  aslConcealmentModules,
  aslCoreModules,
  aslObaModule,
  batteryState,
  cancelIllegal,
  correctIllegal,
  leaveIllegal,
  mistakenGoals,
  obaContactIllegal,
  obaMissionViews,
  pendingObaChoices,
  piecesModule,
  planeEdgeIllegal,
  planeHex,
  planeSightIllegal,
  obaBattery,
  turnModule,
  type CounterDef,
  type HexTerrainSpec,
  type ObaBatteryDef,
  type ScenarioDef,
} from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';
import { seatView, testFire } from './helpers';

/*
 * E7.62: "If the initial FFE is not accurately placed (C1.3), it must be Corrected toward either that unit or the original
 * AR in its next PFPh or DFPh (whichever comes first)." The German 105mm battery observed from the air (board y, the west
 * edge); the Sighting TC vs the Russians in the K8 building rolls 6+5 +2 = 13, a Mistaken Attack on the German squad in J8,
 * the only German unit closest to K8. The Russian draws Battery Access (dr 1,1: the first chit, black), then the Accuracy
 * dr: 6 misses (Accuracy ≤ 1), and the Error takes it three hexes away. Its FFE:1 attacks in the German PFPh; in the Russian
 * DFPh that follows he must Correct its FFE:2 toward J8 before it attacks; its FFE:C comes off at the end of the next RPh.
 */
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules];
const COUNTERS: Record<string, CounterDef> = { [CZ_DEF_ID]: CZ_DEF };
const BATTERIES: ObaBatteryDef[] = [{ id: 'ge-plane', side: 'ge', caliber: 105, plane: { contact: 8, edges: ['W'] } }];
const TERRAIN: Record<string, HexTerrainSpec> = { yK8: { terrain: 'building-stone' } };
const PIECES: PieceSpec[] = [
  { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yC5' },
  { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yJ8' },
  { id: 'r1', def: 'ru.447', side: 'ru', hex: 'yK5' },
  { id: 'r2', def: 'ru.447', side: 'ru', hex: 'yK8' },
];
const tagModule: RuleModule = {
  id: 'test.tag',
  install(r) {
    r.action<Action & { id: string; tags: Record<string, unknown> }>({
      type: 'test.tag',
      decisionKinds: ['phase'],
      resolve(ctx, a) {
        ctx.emit('piece.tagged', { id: a.id, tags: a.tags as Record<string, never> });
      },
    });
  },
};
const SIXES = new Array(14).fill(6);
function bed(accuracy: number, edge = 'yA5') {
  const scenario: Partial<ScenarioDef> = {
    date: '20 June 1944',
    month: 6,
    firstSide: 'ge',
    sides: [
      { side: 'ge', name: 'German', nationality: 'ge', elr: 3 },
      { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 },
    ],
    ssr: [{ module: 'oba', params: { batteries: BATTERIES } as unknown as Record<string, unknown>, text: '' }],
  };
  // Sighting TC 6+5; Access draw 1,1; Accuracy dr; Error (white 3, coloured 1) only on a miss; the FFE:1's seven DR all 6+6.
  const dice = [6, 5, 1, 1, accuracy, ...(accuracy > 1 ? [3, 1] : []), ...SIXES];
  const { engine, state } = makeEngine({ pieces: PIECES, scenario, modules: ASL, extra: [aslObaModule, testFire, tagModule], startPhase: 'PFPh', counters: COUNTERS, terrain: TERRAIN, seed: 'plane', dice });
  const s = act(engine, state, { type: PLANE_SIGHT_ACTION, battery: 'ge-plane', edge, hex: 'yK8' } as never).state;
  return { engine, s };
}
const env = (engine: Engine, s: GameState) => engine.env(s);
const ffe = (engine: Engine, s: GameState) => batteryState(env(engine, s), 'ge-plane').ffe;

/** Pass everything until `phase` of the `attacker`'s Player Turn has begun. */
function until(engine: Engine, s0: GameState, phase: string, attacker: string): GameState {
  let s = s0;
  for (let i = 0; i < 200 && !(s.phase === phase && s.attacker === attacker); i++) {
    const d = engine.currentDecision(s)!;
    const legal = engine.legalActions(s, d.owner);
    const pick = legal.find((a) => a.type === 'endPhase') ?? legal.find((a) => a.type === 'defPass') ?? legal.find((a) => a.type === 'move.end') ?? legal.find((a) => /pass|decline|skip/i.test(a.type)) ?? legal[0];
    if (!pick) throw new Error(`stuck in ${s.phase} on ${d.kind}`);
    s = act(engine, s, pick).state;
  }
  expect(s.phase).toBe(phase);
  return s;
}

describe('E7.62: the Mistaken Attack\'s FFE, Corrected by the opponent in his next PFPh/DFPh', () => {
  it('not Accurate: the FFE:1 attacks; the Fire Mission is the Russian\'s; the German may not use the plane', () => {
    const { engine, s } = bed(6);
    const f = ffe(engine, s)!;
    expect(f).toMatchObject({ stage: 2, mistaken: { by: 'ru', unit: 'g2', ar: 'yJ8', correct: true } });
    expect(f.at.hex).not.toBe('yJ8');
    const e = env(engine, s);
    expect(planeSightIllegal(e, 'ge', 'ge-plane', null, null)).toMatch(/E7\.62/);
    expect(obaContactIllegal(e, 'ge', 'ge-plane')).toMatch(/E7\.62/);
    expect(correctIllegal(e, 'ge', 'ge-plane', null)).toMatch(/opponent directs/);
    expect(correctIllegal(e, 'ru', 'ge-plane', null)).toMatch(/Not your fire phase/);
    // The German card still shows it; the Russian's too.
    expect(obaMissionViews(e, 'ge').map((v) => v.battery.id)).toEqual(['ge-plane']);
    expect(obaMissionViews(e, 'ru').map((v) => v.battery.id)).toEqual(['ge-plane']);
  });

  it('in the Russian DFPh: a mandatory Correction toward J8 (or the unit), up to three hexes; no leave, no Cancel; then the FFE:2 attacks', () => {
    const { engine, s: s0 } = bed(6);
    const was = ffe(engine, s0)!.at.hex!;
    let s = until(engine, s0, 'DFPh', 'ge');
    const e = env(engine, s);
    expect(pendingObaChoices(e, 'ru').map((b) => b.id)).toEqual(['ge-plane']);
    expect(engine.validate(s, { type: 'endPhase', side: 'ru', decisionId: engine.currentDecision(s)!.id } as Action)).toMatch(/Mistaken Attack/);
    expect(leaveIllegal(e, 'ru', 'ge-plane')).toMatch(/E7\.62/);
    expect(cancelIllegal(e, 'ru', 'ge-plane')).toMatch(/E7\.62/);
    expect(correctIllegal(e, 'ru', 'ge-plane', null)).toBeNull();
    expect(mistakenGoals(e, 'ge-plane')).toEqual(['yJ8']);
    const map = (e.statics as { map: { distance(a: string, b: string): number } }).map;
    const offered = engine.legalActions(s, 'ru').filter((a) => a.type === OBA_CORRECT_ACTION).map((a) => String(a['hex']));
    expect(offered.length).toBeGreaterThan(0);
    // Every hex offered is within three hexes and nearer J8 than the FFE is; none farther.
    for (const h of offered) {
      expect(map.distance(was, h)).toBeLessThanOrEqual(3);
      expect(map.distance(h, 'yJ8')).toBeLessThan(map.distance(was, 'yJ8'));
    }
    expect(offered).toContain('yJ8');
    expect(engine.legalActions(s, 'ru').some((a) => a.type === OBA_LEAVE_ACTION || a.type === OBA_CANCEL_ACTION)).toBe(false);
    const away = [...(e.statics as { map: { hexes(): Iterable<{ id: string }> } }).map.hexes()].map((h) => h.id).find((h) => map.distance(was, h) === 1 && map.distance(h, 'yJ8') > map.distance(was, 'yJ8'))!;
    expect(correctIllegal(e, 'ru', 'ge-plane', away)).toMatch(/toward the unit attacked or the original AR/);
    // The Accuracy dr 1: Accurate; the FFE moves to J8 and attacks.
    engine.forceDice(1, ...SIXES);
    const t = act(engine, s, { type: OBA_CORRECT_ACTION, battery: 'ge-plane', hex: 'yJ8' } as never);
    s = t.state;
    expect(t.events.find((x) => x.type === 'asl.oba.ar')?.payload).toMatchObject({ hex: 'yJ8', purpose: 'correct', by: 'ru' });
    expect(t.events.some((x) => x.type === 'asl.oba.ffeFire')).toBe(true);
    expect(ffe(engine, s)).toMatchObject({ stage: 'C', at: { hex: 'yJ8' }, mistaken: { by: 'ru' } });
    expect(ffe(engine, s)!.mistaken!.correct).toBeUndefined();
    expect(pendingObaChoices(env(engine, s), 'ru')).toEqual([]);
  });

  it('across turns: the FFE:C comes off at the end of the next RPh, and in his next PFPh the German may sight again', () => {
    const { engine, s: s0 } = bed(6);
    let s = until(engine, s0, 'DFPh', 'ge');
    engine.forceDice(1, ...SIXES);
    s = act(engine, s, { type: OBA_CORRECT_ACTION, battery: 'ge-plane', hex: 'yJ8' } as never).state;
    s = until(engine, s, 'PFPh', 'ru');
    expect(ffe(engine, s)).toBeUndefined();
    expect(batteryState(env(engine, s), 'ge-plane').step?.kind).not.toBe('options');
    s = until(engine, s, 'PFPh', 'ge');
    expect(ffe(engine, s)).toBeUndefined();
    expect(planeSightIllegal(env(engine, s), 'ge', 'ge-plane', null, null) ?? '').not.toMatch(/E7\.62/);
    expect(engine.legalActions(s, 'ge').some((a) => a.type === PLANE_SIGHT_ACTION)).toBe(true);
    // The squad it fell on fires and moves as ever.
    expect(s.pieces['g2']!.loc).toMatchObject({ kind: 'hex' });
  });

  it('Accurate: no Correction; its FFE:2 attacks at the start of the Russian DFPh', () => {
    const { engine, s: s0 } = bed(1);
    expect(ffe(engine, s0)).toMatchObject({ stage: 2, at: { hex: 'yJ8' }, mistaken: { by: 'ru', unit: 'g2' } });
    expect(ffe(engine, s0)!.mistaken!.correct).toBeUndefined();
    engine.forceDice(...SIXES);
    const s = until(engine, s0, 'DFPh', 'ge');
    expect(pendingObaChoices(env(engine, s), 'ru')).toEqual([]);
    expect(ffe(engine, s)).toMatchObject({ stage: 'C', at: { hex: 'yJ8' } });
  });

  it('the unit it fell on is not named to a viewer it is hidden from', () => {
    const { engine, s: s0 } = bed(6);
    expect(seatView(engine, s0, 'ru')).toContain('"unit":"g2"');
    const s = act(engine, s0, { type: 'test.tag', id: 'g2', tags: { hip: true } } as never).state;
    expect(seatView(engine, s, 'ge')).toContain('"unit":"g2"');
    expect(seatView(engine, s, 'ru')).not.toContain('"unit":"g2"');
    expect(mistakenGoals(env(engine, s), 'ge-plane')).toEqual(['yJ8']);
  });
});

/*
 * E7.61: the plane makes its Aerial LOS Checks "from any Friendly Board Edge hex of the owner's choice. The owner may change
 * the Observation Plane's hex at will". E7.62: "The opponent's control of the plane and its OBA is limited to one Fire
 * Mission": while he directs it, he chooses which of the owner's edge hexes it observes from. Here the German sighted from
 * A9, from which L7 (behind the K8 building) is a Blind Hex; from A5 it is seen.
 */
describe('E7.61, E7.62: the Mistaken Attack\'s controller chooses the plane\'s edge hex', () => {
  const def = (engine: Engine, s: GameState) => obaBattery(env(engine, s), 'ge-plane')!;

  it('the Russian chooses it at the start of his fire phase; the German may not while the Fire Mission lasts', () => {
    const { engine, s: s0 } = bed(6, 'yA9');
    expect(planeHex(env(engine, s0), def(engine, s0))).toBe('yA9');
    // Not before his own fire phase; never the German.
    expect(planeEdgeIllegal(env(engine, s0), 'ru', 'ge-plane', 'yA5')).toMatch(/Not your fire phase/);
    expect(planeEdgeIllegal(env(engine, s0), 'ge', 'ge-plane', 'yA5')).toMatch(/opponent controls the plane/);
    const s = until(engine, s0, 'DFPh', 'ge');
    const e = env(engine, s);
    expect(planeEdgeIllegal(e, 'ge', 'ge-plane', 'yA5')).toMatch(/E7\.62/);
    expect(planeSightIllegal(e, 'ge', 'ge-plane', 'yA5', null)).toMatch(/E7\.62/);
    expect(planeEdgeIllegal(e, 'ru', 'ge-plane', null)).toBeNull();
    expect(planeEdgeIllegal(e, 'ru', 'ge-plane', 'yA5')).toBeNull();
    expect(planeEdgeIllegal(e, 'ru', 'ge-plane', 'yA9')).toMatch(/already observes/);
    expect(planeEdgeIllegal(e, 'ru', 'ge-plane', 'yB5')).toMatch(/Friendly Board Edge/);
    // Offered (to the computer opponent too) where it sees more of the hexes the Correction may go to.
    const offered = engine.legalActions(s, 'ru').filter((a) => a.type === PLANE_EDGE_ACTION);
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({ battery: 'ge-plane' });
    expect(['yA9', 'yA8', 'yA10']).not.toContain(offered[0]!['edge']);
    const t = act(engine, s, { type: PLANE_EDGE_ACTION, battery: 'ge-plane', edge: 'yA5' } as never);
    expect(t.events.find((x) => x.type === 'asl.plane.edge')?.payload).toMatchObject({ battery: 'ge-plane', by: 'ru', edge: 'yA5', was: 'yA9' });
    const e2 = env(engine, t.state);
    expect(planeHex(e2, def(engine, t.state))).toBe('yA5');
    // The owner's own choice is kept for when the Fire Mission ends; nothing more to gain, so no further move is offered.
    expect(batteryState(e2, 'ge-plane').plane?.hex).toBe('yA9');
    expect(engine.legalActions(t.state, 'ru').some((a) => a.type === PLANE_EDGE_ACTION)).toBe(false);
    // Both seats see where the plane is.
    expect(seatView(engine, t.state, 'ge')).toContain('"edge":"yA5"');
    expect(seatView(engine, t.state, 'ru')).toContain('"edge":"yA5"');
  });

  it('his Correction AR in L7 has no LOS from the owner\'s A9, and has one from his chosen A5', () => {
    const { engine, s: s0 } = bed(6, 'yA9');
    const s = until(engine, s0, 'DFPh', 'ge');
    expect(correctIllegal(env(engine, s), 'ru', 'ge-plane', 'yL7')).toBeNull();
    const blind = act(engine, s, { type: OBA_CORRECT_ACTION, battery: 'ge-plane', hex: 'yL7' } as never);
    expect(blind.events.find((x) => x.type === 'asl.oba.ar')?.payload).toMatchObject({ hex: 'yL7', los: false, obsHex: 'yA9', by: 'ru' });
    expect(blind.events.some((x) => x.type === 'asl.oba.noLos')).toBe(true);
    const moved = act(engine, s, { type: PLANE_EDGE_ACTION, battery: 'ge-plane', edge: 'yA5' } as never).state;
    engine.forceDice(1, ...SIXES);
    const t = act(engine, moved, { type: OBA_CORRECT_ACTION, battery: 'ge-plane', hex: 'yL7' } as never);
    expect(t.events.find((x) => x.type === 'asl.oba.ar')?.payload).toMatchObject({ hex: 'yL7', los: true, obsHex: 'yA5', by: 'ru' });
    expect(t.events.some((x) => x.type === 'asl.oba.noLos')).toBe(false);
    expect(ffe(engine, t.state)).toMatchObject({ stage: 'C', at: { hex: 'yL7' }, mistaken: { by: 'ru', edge: 'yA5' } });
  });

  it('into the next Player Turns: the controller\'s hex goes with the Fire Mission; the owner\'s returns, and he sights again', () => {
    const { engine, s: s0 } = bed(6, 'yA9');
    let s = until(engine, s0, 'DFPh', 'ge');
    s = act(engine, s, { type: PLANE_EDGE_ACTION, battery: 'ge-plane', edge: 'yA5' } as never).state;
    engine.forceDice(1, ...SIXES);
    s = act(engine, s, { type: OBA_CORRECT_ACTION, battery: 'ge-plane', hex: 'yL7' } as never).state;
    s = until(engine, s, 'PFPh', 'ru');
    expect(ffe(engine, s)).toBeUndefined();
    expect(planeHex(env(engine, s), def(engine, s))).toBe('yA9');
    expect(planeEdgeIllegal(env(engine, s), 'ru', 'ge-plane', 'yA5')).toBe('Not one of your Observation Planes');
    expect(engine.legalActions(s, 'ru').some((a) => a.type === PLANE_EDGE_ACTION)).toBe(false);
    s = until(engine, s, 'PFPh', 'ge');
    const e = env(engine, s);
    // E7.61: his own hex again, which he may change at will.
    expect(planeEdgeIllegal(e, 'ge', 'ge-plane', 'yA5')).toBeNull();
    expect(engine.legalActions(s, 'ge').some((a) => a.type === PLANE_EDGE_ACTION)).toBe(false);
    expect(engine.legalActions(s, 'ge').some((a) => a.type === PLANE_SIGHT_ACTION)).toBe(true);
    expect(s.pieces['g2']!.loc).toMatchObject({ kind: 'hex' });
  });
});
