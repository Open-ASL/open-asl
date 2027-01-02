import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, lendsLeadershipTo, piecesModule, turnModule, type CounterDef, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Passenger Rally and leadership (ASLRB D6.651, A10.6): "A leader who is a Passenger can only affect the Rally/MC/TC of
 * other Passengers in the same vehicle"; "a non-Passenger leader may only affect Passengers of a non-moving (C.8) vehicle,
 * but regardless of whether they are CE". A broken Passenger may Self-Rally as any unit may.
 */
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const GE_RU: Partial<ScenarioDef> = { firstSide: 'ge', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] };
const OPEL = { id: 'ge.opel', nationality: 'ge', name: 'Opel 6700', kind: 'vehicle', tracked: false, movementType: 'truck', mp: 28, groundPressure: 'normal', unarmored: true, af: { hull: { front: 0, side: 0, rear: 0 }, turret: { front: 0, side: 0, rear: 0 } }, turret: 'NT', targetSize: 'normal', mg: {}, ceDrm: 0, crewMorale: 7, cvp: 0, pp: 21, tow: 7 } as CounterDef;

const truck = (id: string, hex: string, tags: Record<string, unknown> = {}): PieceSpec => ({ id, def: 'ge.opel', side: 'ge', hex, tags: { vca: 0, ...tags } });
const bed = (pieces: PieceSpec[], terrain?: Record<string, { terrain: string }>) =>
  makeEngine({ board: 'u', scenario: GE_RU, modules: ASL, counters: { 'ge.opel': OPEL }, startPhase: 'RPh', seed: 'pass-rally', ...(terrain ? { terrain } : {}), pieces: [...pieces, { id: 'r', def: 'ru.447', side: 'ru', hex: 'uA1' }] });
const legal = (engine: Engine, s: GameState) => engine.legalActions(s, 'ge');
const rallies = (engine: Engine, s: GameState) =>
  legal(engine, s)
    .filter((a) => a.type === 'rally.rally' || a.type === 'rally.selfRally')
    .map((a) => (a.type === 'rally.rally' ? `${a['leader']}>${a['unit']}` : `self:${a['unit']}`));
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
const play = (engine: Engine, state: GameState, a: Omit<Action, 'decisionId' | 'side'>) => act(engine, state, a);
const brokenSquad = (id: string, at: { hex?: string; aboard?: string }): PieceSpec => ({ id, def: 'ge.467', side: 'ge', ...at, tags: { broken: true, dm: true } });

describe('D6.651: a Passenger leader rallies only the Passengers of his own vehicle', () => {
  it('keeps an exited Passenger in the vehicle ledger and out of the next Rally Phase', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), brokenSquad('p', { aboard: 'tr' })]);
    const exited: GameState = {
      ...state,
      pieces: { ...state.pieces, tr: { ...state.pieces['tr']!, loc: { kind: 'offboard', edge: 'exited' } } },
    };
    expect(engine.env(exited).query('rally.aboard', { unit: 'p' }, false)).toBe(false);
    expect(rallies(engine, exited)).toEqual([]);
    expect(exited.pieces['p']!.loc).toEqual({ kind: 'aboard', by: 'tr' });
  });

  it('a broken squad aboard with a Passenger 8-1: offered his rally, not Self-Rally; a broken squad in the hex is not his', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), { id: 'l', def: 'ge.L81', side: 'ge', aboard: 'tr' }, brokenSquad('p', { aboard: 'tr' }), brokenSquad('h', { hex: 'uQ5' })]);
    const r = rallies(engine, state);
    expect(r).toContain('l>p');
    expect(r).not.toContain('l>h');
    expect(r).not.toContain('self:p');
    expect(check(engine, state, { type: 'rally.rally', leader: 'l', unit: 'h' })).toMatch(/D6\.651/);
  });

  it('the rally DR takes his -1: DR 4, +4 DM, -1 = 7 rallies the 7 broken Morale squad', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), { id: 'l', def: 'ge.L81', side: 'ge', aboard: 'tr' }, brokenSquad('p', { aboard: 'tr' })]);
    engine.forceDice(1, 3);
    const t = play(engine, state, { type: 'rally.rally', leader: 'l', unit: 'p' });
    expect(t.state.pieces['p']!.tags['broken']).toBeUndefined();
    expect(t.state.pieces['p']!.loc).toEqual({ kind: 'aboard', by: 'tr' });
  });

  it('another truck\'s Passenger leader in the same hex cannot rally them', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), truck('tr2', 'uQ5'), { id: 'l', def: 'ge.L81', side: 'ge', aboard: 'tr2' }, brokenSquad('p', { aboard: 'tr' })]);
    expect(rallies(engine, state)).toEqual(['self:p']);
  });
});

describe('D6.651: a leader outside the vehicle affects its Passengers only while it is non-moving (C.8)', () => {
  it('a stopped truck: the leader beside it rallies its Passenger; one in Motion or marked moving: only Self-Rally', () => {
    const a = bed([truck('tr', 'uQ5'), { id: 'l', def: 'ge.L81', side: 'ge', hex: 'uQ5' }, brokenSquad('p', { aboard: 'tr' })]);
    expect(rallies(a.engine, a.state)).toEqual(['l>p']);
    const b = bed([truck('tr', 'uQ5', { motion: true }), { id: 'l', def: 'ge.L81', side: 'ge', hex: 'uQ5' }, brokenSquad('p', { aboard: 'tr' })]);
    expect(rallies(b.engine, b.state)).toEqual(['self:p']);
    expect(check(b.engine, b.state, { type: 'rally.rally', leader: 'l', unit: 'p' })).toMatch(/moving vehicle/);
  });

  it('MC/TC leadership: the same bar (a Passenger leader to his own vehicle\'s Passengers only)', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), truck('tr2', 'uQ5', { motion: true }), { id: 'l', def: 'ge.L81', side: 'ge', aboard: 'tr' }, { id: 'p', def: 'ge.467', side: 'ge', aboard: 'tr' }, { id: 'q', def: 'ge.467', side: 'ge', aboard: 'tr2' }, { id: 'h', def: 'ge.467', side: 'ge', hex: 'uQ5' }, { id: 'm', def: 'ge.L91', side: 'ge', hex: 'uQ5' }]);
    const env = engine.env(state);
    const P = (id: string) => state.pieces[id]!;
    expect(lendsLeadershipTo(env, P('l'), P('p'))).toBe(true);
    expect(lendsLeadershipTo(env, P('l'), P('h'))).toBe(false);
    expect(lendsLeadershipTo(env, P('l'), P('q'))).toBe(false);
    expect(lendsLeadershipTo(env, P('m'), P('p'))).toBe(true);
    expect(lendsLeadershipTo(env, P('m'), P('q'))).toBe(false);
    expect(lendsLeadershipTo(env, P('m'), P('h'))).toBe(true);
  });
});

describe('A10.6 for Passengers: Self-Rally and DM', () => {
  it('a broken Passenger alone Self-Rallies aboard (the ATTACKER\'s one MMC)', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), brokenSquad('p', { aboard: 'tr' })]);
    engine.forceDice(1, 1);
    expect(rallies(engine, state)).toEqual(['self:p']);
    const t = play(engine, state, { type: 'rally.selfRally', unit: 'p' });
    expect(t.state.pieces['p']!.tags['broken']).toBeUndefined();
  });

  it('a Passenger still broken loses its DM at the end of the RPh; the next Player Turn it may rally again', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), brokenSquad('p', { aboard: 'tr' })]);
    engine.forceDice(6, 6);
    let s = play(engine, state, { type: 'rally.selfRally', unit: 'p' }).state;
    expect(s.pieces['p']!.tags['broken']).toBe(true);
    expect(rallies(engine, s)).toEqual([]);
    for (let i = 0; i < 400 && !(s.turn === 2 && s.phase === 'RPh' && s.attacker === 'ge' && engine.currentDecision(s)?.owner === 'ge'); i++) {
      const d = engine.currentDecision(s)!;
      const l = engine.legalActions(s, d.owner);
      const a = l.find((x) => x.type === 'defPass') ?? l.find((x) => x.type === 'move.end' || x.type === 'vmove.end') ?? l.find((x) => x.type === 'endPhase') ?? l[0]!;
      s = act(engine, s, a).state;
      if (s.phase === 'PFPh' && s.turn === 1) expect(s.pieces['p']!.tags['dm']).toBeUndefined();
    }
    expect(s.pieces['p']!.tags['dm']).toBeUndefined();
    expect(s.pieces['p']!.loc).toEqual({ kind: 'aboard', by: 'tr' });
    expect(rallies(engine, s)).toEqual(['self:p']);
  });
});

describe('D6.31: Recovery of a SW lying in a vehicle', () => {
  const pieces = (): PieceSpec[] => [
    truck('tr', 'uQ5'),
    { id: 'p', def: 'ge.467', side: 'ge', aboard: 'tr' },
    { id: 'lmg', def: 'ge.LMG', side: 'ge', aboard: 'tr' },
    { id: 'h', def: 'ge.467', side: 'ge', hex: 'uQ5' },
    { id: 'mmg', def: 'ge.MMG', side: 'ge', hex: 'uQ5' },
  ];
  const recoveries = (engine: Engine, s: GameState) => legal(engine, s).filter((a) => a.type === 'rally.recover').map((a) => `${a['unit']}>${a['sw']}`);

  it('only a Passenger of that vehicle may Recover it; a Passenger may not Recover a SW outside', () => {
    const { engine, state } = bed(pieces());
    expect(recoveries(engine, state)).toEqual(['h>mmg', 'p>lmg']);
    expect(check(engine, state, { type: 'rally.recover', unit: 'p', sw: 'mmg' })).toMatch(/D6\.31/);
    expect(check(engine, state, { type: 'rally.recover', unit: 'h', sw: 'lmg' })).not.toBeNull();
  });

  it('a dr < 6 Recovers it; the next Player Turn the Passenger unloads holding it', () => {
    const { engine, state } = bed(pieces());
    engine.forceDice(2);
    let s = play(engine, state, { type: 'rally.recover', unit: 'p', sw: 'lmg' }).state;
    expect(s.pieces['lmg']!.loc).toEqual({ kind: 'held', by: 'p' });
    for (let i = 0; i < 400 && !(s.turn === 2 && s.phase === 'MPh' && s.attacker === 'ge' && engine.currentDecision(s)?.kind === 'phase'); i++) {
      const d = engine.currentDecision(s)!;
      const l = engine.legalActions(s, d.owner);
      const a = l.find((x) => x.type === 'defPass') ?? l.find((x) => x.type === 'move.end' || x.type === 'vmove.end') ?? l.find((x) => x.type === 'endPhase') ?? l[0]!;
      s = act(engine, s, a).state;
    }
    expect(s.pieces['p']!.tags['rphAction']).toBeUndefined();
    s = play(engine, s, { type: 'vmove.begin', vehicle: 'tr' }).state;
    while (engine.currentDecision(s)?.owner === 'ru') s = play(engine, s, { type: 'defPass' }).state;
    s = play(engine, s, { type: 'pass.unload', vehicle: 'tr', units: ['p'] }).state;
    expect(s.pieces['p']!.loc).toEqual({ kind: 'hex', hex: 'uQ5' });
    expect(s.pieces['lmg']!.loc).toEqual({ kind: 'held', by: 'p' });
  });
});

describe('A10.61 for Passengers: no Rally terrain DRM aboard', () => {
  const rallyDrm = (engine: Engine, state: GameState, unit: string) => engine.env(state).explain('rally.drm', { unit, leader: null, self: true }, 0);
  it('in a woods hex a Passenger Self-Rallies without the -1; a broken squad on foot in the same hex keeps it', () => {
    const { engine, state } = bed([truck('tr', 'uQ5'), brokenSquad('p', { aboard: 'tr' }), brokenSquad('h', { hex: 'uQ5' })], { uQ5: { terrain: 'woods' } });
    const aboard = rallyDrm(engine, state, 'p');
    const onFoot = rallyDrm(engine, state, 'h');
    expect(onFoot.value).toBe(4 + 1 - 1);
    expect(aboard.value).toBe(4 + 1);
    expect(onFoot.trace.some((t) => t.id === 'sk1.rally.cover' && !t.suppressedBy)).toBe(true);
    expect(aboard.trace.find((t) => t.id === 'sk1.rally.cover')?.suppressedBy).toBe('asl.passengers.noRallyTerrain');
  });

  it('the Rally DR follows: DR 3 with +4 DM, +1 self and no woods -1 (8) fails the 7 broken Morale Passenger, the squad on foot rallies on the same DR', () => {
    const a = bed([truck('tr', 'uQ5'), brokenSquad('p', { aboard: 'tr' })], { uQ5: { terrain: 'woods' } });
    a.engine.forceDice(1, 2);
    expect(play(a.engine, a.state, { type: 'rally.selfRally', unit: 'p' }).state.pieces['p']!.tags['broken']).toBe(true);
    const b = bed([truck('tr', 'uQ5'), brokenSquad('h', { hex: 'uQ5' })], { uQ5: { terrain: 'woods' } });
    b.engine.forceDice(1, 2);
    expect(play(b.engine, b.state, { type: 'rally.selfRally', unit: 'h' }).state.pieces['h']!.tags['broken']).toBeUndefined();
  });
});
