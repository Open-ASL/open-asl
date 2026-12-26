import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, piecesModule, porteeGunOf, setupTowIllegal, towedGunOf, turnModule, type CounterDef, type ScenarioDef, type SetupAction } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine } from '../fixtures';

/*
 * A Gun set up hooked up or en portee (ASLRB C10.1, C10.5, C11.3): "If a Gun ... starts a scenario hooked up ... it loses the
 * 'Emplaced' To Hit DRM"; Guns "may be loaded onto a vehicle (during setup/play)". A German crew with a 7.5cm INF Gun
 * (non-QSU, M10) or a 3.7cm PaK (QSU, portee by the Opel truck 1941-8/43) and an Opel truck (T7) set up on board u.
 */
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const truckDef = (id: string, tow: number) =>
  ({ id, nationality: 'ge', name: id, kind: 'vehicle', tracked: false, movementType: 'truck', mp: 28, groundPressure: 'normal', unarmored: true, af: { hull: { front: 0, side: 0, rear: 0 }, turret: { front: 0, side: 0, rear: 0 } }, turret: 'NT', targetSize: 'normal', mg: {}, cs: 6, csPassengersOnly: true, ceDrm: 2, crewMorale: 8, cvp: 0, pp: 21, tow }) as CounterDef;
const COUNTERS: Record<string, CounterDef> = {
  'ge.opel': truckDef('ge.opel', 7),
  'ge.heavy': truckDef('ge.heavy', 11),
  'ge.INF75': { id: 'ge.INF75', nationality: 'ge', kind: 'gun', type: 'INF', caliber: 75, barrel: '*', rof: 2, m: 10, targetSize: 'small', mount: 'NT', qsu: false, gunshield: true, ammo: { he: true, ap: false }, repair: 1, removeOnRepair6: true } as CounterDef,
  'ge.AT37L': { id: 'ge.AT37L', nationality: 'ge', kind: 'gun', type: 'AT', caliber: 37, barrel: 'L', rof: 3, m: 12, targetSize: 'small', mount: 'NT', qsu: true, gunshield: true, ammo: { he: true, ap: true }, repair: 1, removeOnRepair6: true, portee: { vehicles: ['ge.opel'], from: { year: 1941 }, to: { year: 1943, month: 8 }, fire: true } } as CounterDef,
};
const AREA = ['uQ5', 'uQ6', 'uK5'];
const bed = (gunDef: string, truck = 'ge.opel', date = 'June 1942', ruleset = 'full-asl') =>
  makeEngine({
    board: 'u',
    terrain: { uK5: { terrain: 'building-stone' } },
    scenario: {
      firstSide: 'ge',
      date,
      month: 6,
      ruleset,
      sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }],
      forces: [{ id: 'ge', side: 'ge', units: [{ def: 'ge.228c', count: 1, withSw: [gunDef] }, { def: truck, count: 1 }], setup: { kind: 'area', description: 'test', hexes: AREA } }],
    } as Partial<ScenarioDef> as never,
    modules: ASL,
    startPhase: 'setup',
    counters: COUNTERS,
    pieces: [{ id: 'r', def: 'ru.447', side: 'ru', hex: 'uA1' }],
  }) as { engine: Engine; state: GameState };
const idOf = (s: GameState, def: string) => Object.values(s.pieces).find((p) => p.defId === def)!.id;
const setup = (s: GameState, gunDef: string, truck: string, spec: Record<string, unknown>, truckHex = 'uQ5', gunHex = truckHex): SetupAction => {
  // The crew holds the Gun (its force's `withSw`); the Gun sets up in the crew's hex.
  const [c, g, v] = [idOf(s, 'ge.228c'), idOf(s, gunDef), idOf(s, truck)];
  return { type: 'setup.place', placements: { [c]: gunHex, [v]: truckHex }, guns: { [g]: { ca: 0, ...spec } }, vehicles: { [v]: { vca: 0 } } } as SetupAction;
};
const why = (engine: Engine, s: GameState, a: SetupAction) => engine.env(s).query('setup.illegal', { side: 'ge', todo: Object.keys(a.placements), action: a }, null);

describe('D5.3: a truck sets up with no CE status', () => {
  it('a CE asked for at setup is ignored: the truck carries no CE tag, and on its first move it is never offered CE', () => {
    const { engine, state } = bed('ge.INF75');
    const v = idOf(state, 'ge.opel');
    const a = setup(state, 'ge.INF75', 'ge.opel', {});
    const s = act(engine, state, { ...a, vehicles: { [v]: { vca: 0, ce: true } } } as never).state;
    expect(s.pieces[v]!.loc).toMatchObject({ kind: 'hex', hex: 'uQ5' });
    expect(s.pieces[v]!.tags['ce']).toBeUndefined();
    expect(engine.env(s).query('vehicle.cannotCe', { vehicle: v }, null)).toMatch(/D5\.3/);
  });
});

describe('C10.1, C11.3: a Gun set up in tow', () => {
  it('placed in its vehicle, hooked up, limbered (non-QSU), never Emplaced; the truck then tows it in its MPh', () => {
    const { engine, state } = bed('ge.INF75');
    const g = idOf(state, 'ge.INF75');
    const v = idOf(state, 'ge.opel');
    const a = setup(state, 'ge.INF75', 'ge.opel', { tow: v });
    expect(why(engine, state, a)).toBeNull();
    let s = act(engine, state, a as never).state;
    expect(s.pieces[g]!.loc).toEqual({ kind: 'aboard', by: v });
    expect(s.pieces[g]!.tags).toMatchObject({ inTow: true, limbered: true });
    expect(s.pieces[g]!.tags['emplaced']).toBeUndefined();
    expect(towedGunOf(engine.env(s), v)?.id).toBe(g);
    // On to the German MPh: the truck moves off with the Gun in tow (one extra MP a hex, C10.1).
    for (let i = 0; i < 200 && !(s.phase === 'MPh' && s.attacker === 'ge' && engine.currentDecision(s)?.kind === 'phase'); i++) {
      const d = engine.currentDecision(s)!;
      const l = engine.legalActions(s, d.owner);
      s = act(engine, s, l.find((x) => x.type === 'setup.place') ?? l.find((x) => x.type === 'defPass') ?? l.find((x) => x.type === 'endPhase') ?? l[0]!).state;
    }
    expect(s.phase).toBe('MPh');
    s = act(engine, s, { type: 'vmove.start', vehicle: v }).state;
    while (engine.currentDecision(s)?.owner === 'ru') s = act(engine, s, { type: 'defPass' }).state;
    s = act(engine, s, { type: 'move.step', to: 'uQ4' }).state;
    expect(s.pieces[v]!.loc).toMatchObject({ hex: 'uQ4' });
    expect(s.pieces[g]!.loc).toEqual({ kind: 'aboard', by: v });
  });

  it('refused: a vehicle whose T# exceeds the Gun\'s M#, a vehicle in a building, a HIP Gun, both tow and portee', () => {
    const heavy = bed('ge.INF75', 'ge.heavy');
    expect(why(heavy.engine, heavy.state, setup(heavy.state, 'ge.INF75', 'ge.heavy', { tow: idOf(heavy.state, 'ge.heavy') }))).toMatch(/T11 is more than the Gun's M10/);
    const { engine, state } = bed('ge.INF75');
    const v = idOf(state, 'ge.opel');
    expect(why(engine, state, setup(state, 'ge.INF75', 'ge.opel', { tow: v }, 'uK5'))).toMatch(/building or rubble/);
    expect(why(engine, state, setup(state, 'ge.INF75', 'ge.opel', { tow: v, hip: true }))).toMatch(/not hidden/);
    expect(why(engine, state, setup(state, 'ge.INF75', 'ge.opel', { tow: v }, 'uQ6', 'uQ5'))).toMatch(/hex of the vehicle/);
    expect(setupTowIllegal(engine.env(state), 'ge', setup(state, 'ge.INF75', 'ge.opel', { tow: v, portee: v }), idOf(state, 'ge.INF75'))).toMatch(/C10\.5/);
  });
});

describe('the Starter Kit', () => {
  it('has no towing: a Gun never sets up in tow or en portee there', () => {
    const { engine, state } = bed('ge.AT37L', 'ge.opel', 'June 1942', 'sk');
    const v = idOf(state, 'ge.opel');
    expect(why(engine, state, setup(state, 'ge.AT37L', 'ge.opel', { tow: v }))).toMatch(/Starter Kit/);
    expect(why(engine, state, setup(state, 'ge.AT37L', 'ge.opel', { portee: v }))).toMatch(/Starter Kit/);
    expect(why(engine, state, setup(state, 'ge.AT37L', 'ge.opel', {}))).toBeNull();
  });
});

describe('C10.5: a Gun set up en portee', () => {
  it('on a vehicle its Note names, in period: aboard, its CA the vehicle\'s rear VCA when asked', () => {
    const { engine, state } = bed('ge.AT37L');
    const g = idOf(state, 'ge.AT37L');
    const v = idOf(state, 'ge.opel');
    const a = setup(state, 'ge.AT37L', 'ge.opel', { portee: v, rear: true });
    expect(why(engine, state, a)).toBeNull();
    const s = act(engine, state, a as never).state;
    expect(s.pieces[g]!.loc).toEqual({ kind: 'aboard', by: v });
    expect(s.pieces[g]!.tags).toMatchObject({ portee: v, porteeRear: true, ca: 3 });
    expect(porteeGunOf(engine.env(s), v)?.id).toBe(g);
  });

  it('refused out of the Note\'s period or on a vehicle it does not name', () => {
    const late = bed('ge.AT37L', 'ge.opel', 'June 1944');
    expect(why(late.engine, late.state, setup(late.state, 'ge.AT37L', 'ge.opel', { portee: idOf(late.state, 'ge.opel') }))).toMatch(/period/);
    const { engine, state } = bed('ge.INF75');
    expect(why(engine, state, setup(state, 'ge.INF75', 'ge.opel', { portee: idOf(state, 'ge.opel') }))).toMatch(/may not carry this Gun en portee/);
  });
});
