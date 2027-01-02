import { describe, expect, it } from 'vitest';
import type { GameState } from '@asl/engine';
import {
  achieved,
  batteryState,
  czWindowData,
  defaultFortPlacement,
  exitHexes,
  fortPlaceIllegal,
  redactState,
  statics,
  terrainOf,
  vehicle,
} from '@asl/rules';
import { cowerExempt } from '../../rules/src/asl/cowering';
import { exitScore } from '../../rules/src/sk1/scenario';
import { slow } from '../../../testing/slow';
import { newGame } from '../src';
import { PROVENCE_PACK } from '../src/scenarios/provence';

const game = (n: number) => newGame(PROVENCE_PACK[n - 1]!, 'provence-' + n, { los: 'grid' });
// The first turn of each scenario includes card-specific setup decisions.
function open(n: number, stop?: (s: GameState) => boolean) {
  const { engine: e, state } = game(n);
  let s = state;
  for (let i = 0; i < 155 && !s.result && !(stop?.(s) ?? s.phase === 'PFPh'); i++) {
    const d = e.currentDecision(s)!;
    const a = e.legalActions(s, d.owner).filter((x) => x.type !== 'concede');
    const pick =
      a.find(
        (x) =>
          ['endPhase', 'setup.place', 'setup.offboard'].includes(x.type) ||
          x.type.endsWith('.done'),
      ) ?? a[0]!;
    s = e.submit(s, pick).state;
  }
  return { e, s };
}
function finishTurn(s: GameState, turn: number, owner: string): GameState {
  return {
    ...s,
    turn,
    attacker: owner,
    phase: 'CCPh',
    decisions: [
      { kind: 'phase', deadlineClass: 'turn', id: 'last', owner, data: { phase: 'CCPh' } },
    ],
  };
}
describe('Provence Pack', () => {
  it('applies Free French cowering, Assault Fire and WP rules to the British counters', () => {
    const { engine, state } = game(5);
    const env = engine.env(state);
    const unit = (def: string) => Object.values(state.pieces).find((p) => p.defId === def)!.id;
    for (const def of ['br.458', 'br.457']) {
      const id = unit(def);
      expect(cowerExempt(env, id)).toBe(false);
      expect(env.query('unit.assaultFire', { unit: id }, false)).toBe(true);
      expect(env.query('unit.wpExponent', { unit: id }, 0)).toBe(1);
    }
    expect(env.query('unit.assaultFire', { unit: unit('br.228c') }, false)).toBe(false);
  });
  it(
    'keeps the initial M5 armament restriction on exactly two halftracks',
    () => {
      const { s } = open(1);
      expect(
        Object.values(s.pieces)
          .filter((p) => p.tags['noAamg'])
          .map((p) => p.defId),
      ).toEqual(['br.m5', 'br.m5']);
    },
    slow(20000),
  );
  it('uses distinct 1S foxholes and keeps the heavy company allocation on board 15', () => {
    const { engine: e, state: s } = game(2),
      env = e.env(s);
    const holes = defaultFortPlacement(env, 'br').filter((c) => c.kind === 'foxhole');
    expect(holes).toHaveLength(5);
    expect(holes.every((c) => c.capacity === 1)).toBe(true);
    expect(holes.filter((c) => c.hex.startsWith('15')).length).toBeGreaterThanOrEqual(2);
    expect(fortPlaceIllegal(env, 'br', [{ ...holes[0]!, capacity: 2 }])).toMatch(/1S/);
    expect(statics(env).counters['br.LMGf']).toMatchObject({ fp: 2, range: 6, b: 11 });
  });
  it(
    'settles a failed American withdrawal at the end of turn five',
    () => {
      const { e, s } = open(3);
      const t = e.submit(finishTurn(s, 5, 'br'), {
        type: 'endPhase',
        decisionId: 'last',
        side: 'br',
      }).state;
      expect(t.result?.winner).toBe('ge');
      expect(t.turn).toBe(5);
    },
    slow(20000),
  );
  it(
    'withdraws US-issued weapons but leaves the relief column’s mortars in play',
    () => {
      const { e, s } = open(3);
      const pieces = { ...s.pieces };
      const exited = [];
      const mortars = [];
      for (const p of Object.values(pieces)) {
        if (p.tags['force'] === 2) {
          pieces[p.id] = { ...p, loc: { kind: 'offboard', edge: 'exited' } };
          exited.push({ unit: p.id, side: 'br', vp: 2, from: '15A1', turn: 5, attacker: 'br' });
        }
        if (p.defId === 'am.MTR' && p.loc.kind === 'held') {
          mortars.push({ id: p.id, american: s.pieces[p.loc.by]!.tags['force'] === 2 });
          pieces[p.id] = { ...p, loc: { kind: 'hex', hex: '15C3' } };
        }
      }
      const end = finishTurn({ ...s, pieces, ext: { ...s.ext, 'sk1.exited': exited } }, 5, 'br');
      let t = e.submit(end, { type: 'endPhase', decisionId: 'last', side: 'br' }).state;
      // Hidden observers may decline to reveal themselves before the turn ends.
      for (let i = 0; i < 20 && t.phase === 'CCPh'; i++) {
        const d = e.currentDecision(t)!;
        if (d.kind !== 'asl.cz.window') break;
        t = e.submit(t, {
          type: 'cz.window',
          choice: czWindowData(d).fallback,
          decisionId: d.id,
          side: d.owner,
        }).state;
      }
      expect(t.turn).toBe(6);
      expect(t.result).toBeFalsy();
      expect(mortars).toHaveLength(4);
      for (const m of mortars)
        expect(t.pieces[m.id]!.loc.kind).toBe(m.american ? 'offboard' : 'hex');
    },
    slow(20000),
  );
  it(
    'stages both formations at the shared PP4 entry without stacking vehicles',
    () => {
      const { e, s } = open(4, (s) => s.decisions.at(-1)?.kind === 'offboardSetup');
      const a = e.legalActions(s, 'br').find((a) => a.type === 'setup.offboard')!;
      expect(e.validate(s, a)).toBeNull();
      const placements = a['placements'] as Record<string, string>;
      const hexes = Object.values(s.pieces)
        .filter((p) => p.side === 'br' && vehicle(e.env(s), p))
        .map((p) => placements[p.id]);
      expect(hexes).toHaveLength(7);
      expect(new Set(hexes.filter(Boolean)).size).toBe(7);
    },
    slow(20000),
  );
  it('keeps observer and tunnel records private, including the pending list of exits', () => {
    const { e, s } = open(4, (t) => t.decisions.at(-1)?.data?.['order'] === 'exit');
    expect(s.ext['asl.hotel.observer']).toBeTruthy();
    expect(redactState(e, s, 'ge').ext['asl.hotel.observer']).toBeUndefined();
    const br = redactState(e, s, 'br');
    expect(br.ext['asl.tunnel.entrance']).toBeUndefined();
    expect(br.decisions.at(-1)?.data?.['options']).toBeUndefined();
    const a = e.legalActions(s, 'ge').find((a) => a.type === 'asl.scenarioChoice')!;
    const t = e.submit(s, a).state;
    expect(t.ext['asl.tunnel.exit']).toBe(a['value']);
    expect(redactState(e, t, 'br').ext['asl.tunnel.exit']).toBeUndefined();
    expect(statics(e).map.hex('6M5')?.buildingId).toBeTruthy();
  });
  it('counts an immobilized and recalled AFV once, and ignores a disabled MA alone', () => {
    const { engine: e, state: s } = game(5);
    const goal = statics(e).scenario.victory[0]!;
    if (goal.kind !== 'exitVp') throw Error('Missing exit goal');
    const tank = Object.values(s.pieces).find((p) => p.defId === 'br.M5A1')!;
    const score = (tags: Record<string, boolean>) =>
      exitScore(
        e.env({
          ...s,
          pieces: { ...s.pieces, [tank.id]: { ...tank, tags: { ...tank.tags, ...tags } } },
        }),
        goal,
      );
    expect(score({ maDisabled: true })).toBe(0);
    expect(score({ immob: true })).toBe(1);
    expect(score({ immob: true, recall: true })).toBe(1);
  });
  it(
    'resumes rally after the first turn-three artillery attack and clears the mission at turn end',
    () => {
      const { e, s } = open(6);
      let t = e.submit(finishTurn(s, 2, 'br'), {
        type: 'endPhase',
        decisionId: 'last',
        side: 'br',
      }).state;
      expect(t.turn).toBe(3);
      const choice = e.legalActions(t, 'ge').filter((a) => a.type === 'asl.oba.sporadic');
      expect(choice).toHaveLength(6);
      t = e.submit(t, choice[0]!).state;
      expect(t.phase).toBe('RPh');
      expect(e.currentDecision(t)?.kind).toBe('phase');
      expect(batteryState(e.env(t), 'harass-ge').ffe?.stage).toBe(2);
      t = e.submit(finishTurn(t, 3, 'ge'), {
        type: 'endPhase',
        decisionId: 'last',
        side: 'ge',
      }).state;
      expect(batteryState(e.env(t), 'harass-ge').ffe).toBeUndefined();
      expect(e.currentDecision(t)?.owner).toBe('br');
    },
    slow(20000),
  );
  it('keeps the armored exit corridor and the mountain objective on their respective maps', () => {
    const { engine: e, state: s } = game(7);
    expect(exitHexes(e.env(s), 'br')).toEqual(
      new Set(['43GG1', '43GG2', '43GG3', '43GG4', '43GG5', '43GG6']),
    );
    const { engine: h } = game(8);
    const summit = statics(h).scenario.victory[0]!;
    if (summit.kind !== 'controlHexes') throw Error('No summit');
    expect(summit.hexes.length).toBeGreaterThan(0);
    expect(summit.hexes.every((x) => statics(h).map.hex(x)?.elevation === 3)).toBe(true);
  });
  it(
    'draws without replacement, removes activated markers and conceals unplaced commandos',
    () => {
      const { e, s } = open(9);
      const deck = JSON.parse(String(s.ext['asl.deck.secret'])) as {
        drawn: { card: number; loc: string }[];
        remaining: number[];
        groups: string[][];
      };
      const markers = JSON.parse(String(s.ext['asl.deck.markers'])) as string[];
      expect(deck.groups).toHaveLength(13);
      expect(new Set([...deck.remaining, ...deck.drawn.map((d) => d.card)]).size).toBe(52);
      expect(deck.remaining.length).toBe(markers.length);
      expect(
        new Set(
          [...markers, ...deck.drawn.map((d) => d.loc)].map(
            (h) => statics(e).map.hex(h.split(':')[0]!)!.buildingId,
          ),
        ).size,
      ).toBe(52);
      const ge = redactState(e, s, 'ge');
      expect(ge.ext['asl.deck.markers']).toEqual(s.ext['asl.deck.markers']);
      expect(ge.ext['asl.deck.secret']).toBeUndefined();
      expect(deck.groups.flat().some((id) => !!ge.pieces[id])).toBe(false);
      expect(terrainOf(e.env(s), '21N5').id).toBe('runway');
    },
    slow(30000),
  );
  it(
    'starts the city assault with two unsatisfied goals and prohibits infantry shuttle exits',
    () => {
      const { e, s } = open(10);
      const env = e.env(s);
      expect(statics(e).scenario.victory.map((vc) => achieved(env, vc))).toEqual([false, false]);
      const infantry = Object.values(s.pieces).find((p) => p.defId === 'br.458')!;
      expect(env.query('exit.fromIllegal', { unit: infantry.id, hex: '20A5' }, null)).toMatch(
        /vehicles/,
      );
    },
    slow(20000),
  );
});
