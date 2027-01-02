import { describe, expect, it } from 'vitest';
import type { Action, GameState } from '@asl/engine';
import {
  adjacentLocs,
  hasLos,
  horseOf,
  hobResults,
  noQuarterBy,
  locId,
  moveState,
  rowhouseVertices,
  batteryState,
  platoonMoveState,
  redactState,
  statics,
  terrainOf,
} from '@asl/rules';
import { slow } from '../../../testing/slow';
import { newGame, staticsFor } from '../src';
import { ACTION_PACK_1 } from '../src/scenarios/ap1';
import { AP1 } from '../src/scenarios/ap1/ap1';
import { AP2 } from '../src/scenarios/ap1/ap2';
import { AP3 } from '../src/scenarios/ap1/ap3';
import { AP4 } from '../src/scenarios/ap1/ap4';
import { AP5 } from '../src/scenarios/ap1/ap5';
import { AP6 } from '../src/scenarios/ap1/ap6';
import { AP7 } from '../src/scenarios/ap1/ap7';

describe('Action Pack #1', () => {
  it(
    'AP1 Group B sets up as Cavalry and brings its Horses onto the board with it',
    () => {
      const { engine, state } = newGame(AP1, 'group-b', { los: 'grid' });
      let s = engine.submit(state, {
        type: 'entryTurns.choose',
        side: 'ru',
        decisionId: engine.currentDecision(state)!.id,
        turns: { B: 1, D: 4, A: 7, C: 10 },
        edges: { A: 'W', B: 'S', C: 'W', D: 'E' },
      } as Action).state;
      const next = () =>
        engine.legalActions(s, engine.currentDecision(s)!.owner).find((a) => a.type !== 'concede')!;
      for (let i = 0; i < 100 && engine.currentDecision(s)?.kind !== 'offboardSetup'; i++)
        s = engine.submit(s, next()).state;
      const setup = next();
      expect(setup.type).toBe('setup.offboard');
      const placements = { ...(setup['placements'] as Record<string, string>) };
      const ids = Object.keys(placements);
      const rider = ids.find((id) => s.pieces[id]!.defId === 'ru.628')!;
      const horse = ids.find((id) => s.pieces[id]!.defId === 'x.horse3')!;
      const mounted = { [rider]: horse };
      const other = Object.values(placements).find((h) => h !== placements[rider])!;
      expect(
        engine.validate(s, { ...setup, mounted, placements: { ...placements, [horse]: other } }),
      ).toBeTruthy();
      placements[horse] = placements[rider]!;
      s = engine.submit(s, { ...setup, placements, mounted }).state;
      expect(horseOf(engine.env(s), rider)).toEqual(horse);
      for (
        let i = 0;
        i < 100 && (s.phase !== 'MPh' || engine.currentDecision(s)?.kind !== 'phase');
        i++
      )
        s = engine.submit(s, next()).state;
      s = engine.submit(s, {
        type: 'move.start',
        side: 'ru',
        decisionId: engine.currentDecision(s)!.id,
        units: [rider],
      } as Action).state;
      const enter = engine
        .legalActions(s, 'ru', ['move.step'])
        .find((a) => a.type === 'move.step' && statics(engine.env(s)).map.hex(String(a['to'])))!;
      s = engine.submit(s, enter).state;
      // Resolve the concealment response before the step is applied.
      for (let i = 0; i < 10 && engine.currentDecision(s)?.kind === 'asl.cz.window'; i++)
        s = engine.submit(s, next()).state;
      expect(s.pieces[rider]!.loc.kind).toBe('hex');
      expect(s.pieces[horse]!.loc).toEqual(s.pieces[rider]!.loc);
      expect(horseOf(engine.env(s), rider)).toEqual(horse);
    },
    slow(30000),
  );

  it(
    'keeps all eight cards free and has playable objectives and entry lanes',
    () => {
      expect(ACTION_PACK_1.map((s) => s.number)).toEqual([
        'AP1',
        'AP2',
        'AP3',
        'AP4',
        'AP5',
        'AP6',
        'AP7',
        'AP8',
      ]);
      for (const sc of ACTION_PACK_1) {
        expect(sc).toMatchObject({ product: 'asl-ap1', ruleset: 'full-asl' });
        const { map, counters } = staticsFor(sc, { los: 'grid' });
        for (const f of sc.forces) {
          if (f.setup.kind === 'enter')
            expect(
              (f.setup.hexes ?? map.edge(f.setup.edge)).length,
              sc.number + ' ' + f.id,
            ).toBeGreaterThan(0);
          for (const u of f.units)
            for (const id of [u.def, ...(u.withSw ?? [])]) expect(counters[id], id).toBeDefined();
        }
        for (const vc of sc.victory.flatMap((v) => (v.kind === 'all' ? v.of : [v]))) {
          if (vc.kind === 'controlBuildings')
            expect(vc.buildings.length, sc.number).toBeGreaterThanOrEqual(Math.max(1, vc.atLeast));
          if (vc.kind === 'exitVp' && vc.hexes)
            expect(vc.hexes.length, sc.number).toBeGreaterThan(0);
        }
      }
    },
    slow(20000),
  );
  it(
    'changes the same boards independently in different scenarios',
    () => {
      const gela = staticsFor(AP6).map;
      expect(gela.hex('10Q4')).toMatchObject({ terrain: 'building-stone', buildingId: '10-X14' });
      expect(gela.hex('33GG3')?.terrain).toBe('beach');
      expect(gela.hex('33GG2')?.terrain).toBe('ocean-shallow');
      expect(gela.hex('OCA1')?.terrain).toBe('ocean-shallow');
      expect(gela.hex('OCA2')?.terrain).toBe('ocean-deep');
      expect(gela.distance('33GG3', 'OCA1')).toBe(3);
      expect(gela.hex('10O7')?.buildingId).not.toBe(gela.hex('10O6')?.buildingId);
      expect(gela.hex('10P6')?.buildingId).not.toBe(gela.hex('10P5')?.buildingId);
      expect(gela.hex('10P6')?.building?.stairwell).toBe('inherent');
      expect(gela.los('10P6', '10P7').clear).toBe(false);
      expect(staticsFor(AP4).map.hex('42BB3')?.terrain).toBe('orchard');
      const grain = [...staticsFor(AP7).map.hexes()].find(
        (h) => h.board === '43' && h.terrain === 'grain',
      )!.id;
      expect(gela.hex(grain)?.terrain).toBe('open');
      expect(staticsFor(AP3).map.hex(grain)).toMatchObject({ terrain: 'open', elevation: 1 });
      expect(staticsFor(AP5).map.hex(grain)?.terrain).toBe('hemp');
    },
    slow(20000),
  );
  it('does not strand an unreleased AP2 squad halfway around the woods at the board seam', () => {
    const { engine, state } = newGame(AP2, 'seam');
    const u = state.pieces['ru.1.1.ru.458.1']!;
    const s: GameState = {
      ...state,
      phase: 'MPh',
      attacker: 'ru',
      decisions: [
        { id: 'd1', kind: 'phase', owner: 'ru', deadlineClass: 'turn', data: { phase: 'MPh' } },
      ],
      pieces: { [u.id]: { ...u, loc: { kind: 'hex', hex: '43L10' } } },
    };
    const start = engine.submit(s, {
      type: 'move.start',
      units: [u.id],
      side: 'ru',
      decisionId: 'd1',
    }).state;
    const ms = { ...moveState(engine.env(start))!, allowance: { [u.id]: 2 } };
    const step = { ms, to: '43K10', bypass: ['43L9'] };
    expect(engine.env(start).query('move.bypassIllegal', step, null)).toContain('AP2 SSR 4');
    const released = engine.env({
      ...start,
      ext: { ...start.ext, 'asl.forwardDefense.released': true },
    });
    expect(released.query('move.bypassIllegal', step, null)).toBeNull();
  });
  it('counts burning wreck smoke on the only affordable exit from bypass at 42I3', () => {
    const { engine, state } = newGame(AP3, 'corner');
    const u = Object.values(state.pieces).find((p) => p.defId === 'am.666')!;
    const tank = Object.values(state.pieces).find((p) => p.defId === 'ge.stuh42')!;
    const s: GameState = {
      ...state,
      phase: 'MPh',
      attacker: 'am',
      decisions: [
        { id: 'd1', kind: 'phase', owner: 'am', deadlineClass: 'turn', data: { phase: 'MPh' } },
      ],
      pieces: { [u.id]: { ...u, loc: { kind: 'hex', hex: '42I3' } } },
    };
    const start = engine.submit(s, {
      type: 'move.start',
      units: [u.id],
      side: 'am',
      decisionId: 'd1',
    }).state;
    const ms = {
      ...moveState(engine.env(start))!,
      allowance: { [u.id]: 1 },
      bypass: { hex: '42I3', sides: [4], at: 4, base: 1 },
    };
    const step = { ms, to: '42I3', bypass: ['42H2'] };
    const blocked = engine.env({
      ...start,
      pieces: {
        ...start.pieces,
        [tank.id]: {
          ...tank,
          loc: { kind: 'hex', hex: '42H3' },
          tags: { wreck: true, burning: true, burningSince: '1:ge' },
        },
      },
    });
    expect(engine.env(start).query('move.bypassIllegal', step, null)).toBeNull();
    expect(blocked.query('move.bypassIllegal', step, null)).toContain('A4.32');
  });
  it('applies the wading rules only seaward of the beach at Gela', () => {
    const { engine, state } = newGame(AP6, 'wading');
    const unit = Object.values(state.pieces).find((p) => p.defId === 'am.667')!;
    const position = (hex: string) =>
      engine.env({
        ...state,
        pieces: { ...state.pieces, [unit.id]: { ...unit, loc: { kind: 'hex', hex } } },
      });
    const sea = position('33GG2');
    expect(terrainOf(sea, '33GG2').mf).toBe(3);
    expect(sea.query('morale.exempt', { unit: unit.id, kind: 'ptc' }, false)).toBe(true);
    expect(sea.query('cc.mayAttack', { unit: unit.id }, true)).toBe(false);
    const land = position('33GG3');
    expect(terrainOf(land, '33GG3').mf).toBe(1);
    expect(land.query('morale.exempt', { unit: unit.id, kind: 'ptc' }, false)).toBe(false);
  });
  it('applies Japanese Heat of Battle, Disruption immunity and No Quarter at Davao', () => {
    const { engine, state } = newGame(AP5, 'morale');
    const env = engine.env(state);
    const squad = Object.values(state.pieces).find((p) => p.defId === 'ja.447')!;
    expect(hobResults(env, squad, 12)).toEqual(['berserk']);
    expect(env.query('unit.disruptionExempt', { unit: squad.id }, null)).toContain('G1.62');
    expect(noQuarterBy(env, 'ja')).toBe(true);
    expect(noQuarterBy(env, 'am')).toBe(true);
  });
  it('uses the card’s five exit points for the loaded supply truck', () => {
    const { engine, state } = newGame(AP5, 'convoy');
    const env = engine.env(state);
    const truck = Object.values(state.pieces).find((p) => p.defId === 'am.ton34')!;
    expect(env.query('vp.exit', { unit: truck.id }, 0)).toBe(5);
  });
  it(
    'resolves the opening naval concentration only after Axis setup, without consuming a chit',
    () => {
      const g = newGame(AP6, 'gela');
      const d = g.engine.currentDecision(g.state)!;
      const record = (hex: string) =>
        g.engine.submit(g.state, {
          type: 'asl.oba.preRegister',
          side: 'am',
          decisionId: d.id,
          hexes: { savannah: [hex] },
        } as Action);
      expect(() => record('43Q6')).toThrow();
      let s = record('43Q3').state;
      expect(
        batteryState(g.engine.env(redactState(g.engine, s, 'it')), 'savannah').preReg?.hexes ?? [],
      ).toEqual([]);
      let resolved = 0;
      for (let step = 0; s.phase === 'setup' && step < 500; step++) {
        const current = g.engine.currentDecision(s)!;
        const a = g.engine.legalActions(s, current.owner).find((x) => x.type !== 'concede')!;
        const t = g.engine.submit(s, a);
        for (const e of t.events)
          if (e.type === 'asl.oba.ffeFire') {
            const { area, hexes } = e.payload as {
              area: string[];
              hexes: { column: number; ch: boolean }[];
            };
            expect(area).toHaveLength(9);
            expect(area.every((h) => h.startsWith('43'))).toBe(true);
            expect(hexes.length).toBe(9);
            resolved++;
          }
        s = t.state;
      }
      expect(s.phase).not.toBe('setup');
      expect(resolved).toBe(1);
      expect(batteryState(g.engine.env(s), 'savannah')).toMatchObject({
        black: 5,
        red: 2,
        ffe: { stage: 'C' },
      });
    },
    slow(60000),
  );
  it(
    'resolves both ends of a rowhouse wall and only opens the breached floor',
    () => {
      const g = newGame(AP6, 'rowhouse');
      const engineer = Object.values(g.state.pieces).find((p) => p.defId === 'am.747.ae')!;
      const a = '10Q3',
        b = '10Q4';
      const s: GameState = {
        ...g.state,
        phase: 'MPh',
        attacker: 'am',
        decisions: [
          { id: 'd1', kind: 'phase', owner: 'am', deadlineClass: 'turn', data: { phase: 'MPh' } },
        ],
        pieces: { [engineer.id]: { ...engineer, loc: { kind: 'hex', hex: a }, tags: {} } },
      };
      const env = g.engine.env(s);
      const options = rowhouseVertices(env, a, b);
      expect(options).toHaveLength(2);
      expect(new Set(options.map((x) => x.via)).size).toBe(2);
      const up = locId(a, 1),
        next = locId(b, 1);
      expect(adjacentLocs(env, up)).not.toContain(next);
      expect(hasLos(env, a, b)).toBe(false);
      const opened = g.engine.env({
        ...s,
        ext: { ...s.ext, 'asl.breach': [{ loc: up, toward: b, by: 'dc' }] },
      });
      expect(adjacentLocs(opened, next)).toContain(up);
      expect(hasLos(opened, next, up)).toBe(true);
      expect(hasLos(opened, a, b)).toBe(false);
      for (const { vertex } of options) {
        const start = g.engine.submit(s, {
          type: 'move.start',
          units: [engineer.id],
          side: 'am',
          decisionId: 'd1',
        }).state;
        const end = g.engine.submit(start, {
          type: 'move.step',
          to: b,
          rowhouseVertex: vertex,
          side: 'am',
          decisionId: g.engine.currentDecision(start)!.id,
        }).state;
        expect(end.pieces[engineer.id]!.loc).toMatchObject({ hex: b });
        expect(moveState(g.engine.env(end))?.spent[engineer.id]).toBe(3);
      }
      const he = (critical: boolean) =>
        env.query('fire.heFpInto', { target: 'OCA1', fp: 12, kind: 'ordnance', critical }, 12);
      expect(he(false)).toBe(6);
      expect(he(true)).toBe(12);
    },
    slow(20000),
  );
  it(
    'keeps the middle tank and its platoon together when a hedge crossing costs two MP (B9.4, D14.31)',
    () => {
      const g = newGame(AP7, 'crossing', { los: 'pixel' });
      const members = ['ru.0.4.ru.BT7M37.1', 'ru.0.4.ru.BT7M37.2', 'ru.0.8.ru.T35.3'];
      let s: GameState = {
        ...g.state,
        turn: 6,
        phase: 'MPh',
        attacker: 'ru',
        decisions: [
          { id: 'd1', kind: 'phase', owner: 'ru', deadlineClass: 'turn', data: { phase: 'MPh' } },
        ],
        ext: {
          ...g.state.ext,
          'asl.approach': 'complete',
          'asl.platoons': { next: 3, list: { P2: { id: 'P2', side: 'ru', members } } },
        },
        pieces: Object.fromEntries(
          members.map((id, i) => [
            id,
            {
              ...g.state.pieces[id]!,
              loc: { kind: 'hex', hex: '16R' + (8 + i) },
              tags: { motion: true, movingTarget: true, ca: 0, vca: 0 },
            },
          ]),
        ),
      };
      const act = (type: string, fields: Record<string, unknown>) => {
        s = g.engine.submit(s, {
          type,
          ...fields,
          side: 'ru',
          decisionId: g.engine.currentDecision(s)!.id,
        } as Action).state;
      };
      act('platoon.move', { platoon: 'P2', members });
      act('platoon.act', { vehicle: members[0] });
      act('move.step', { to: '16R7' });
      act('platoon.act', { vehicle: members[1] });
      act('move.step', { to: '16R8' });
      const platoon = platoonMoveState(g.engine.env(s))!;
      expect(platoon.vms[members[1]!]!.hex).toBe('16R8');
      expect(platoon.spent[members[1]!]).toBe(2);
      act('platoon.act', { vehicle: members[2] });
      expect(g.engine.legalActions(s, 'ru')).toContainEqual(
        expect.objectContaining({ type: 'move.step', to: '16R9' }),
      );
    },
    slow(20000),
  );
  it(
    'puts both groups aboard before screened movement and hides the other side',
    () => {
      const g = newGame(AP7, 'screen');
      let s = g.state;
      for (let i = 0; i < 2; i++) {
        const d = g.engine.currentDecision(s)!;
        const mount = g.engine.legalActions(s, d.owner).find((a) => a.type === 'setup.offboard')!;
        expect(Object.keys(mount['aboard'] as object).length).toBeGreaterThan(0);
        expect(g.engine.validate(s, { ...mount, aboard: {} })).toBeTruthy();
        s = g.engine.submit(s, mount).state;
      }
      expect(s.phase).toBe('MPh');
      const { counters } = statics(g.engine.env(s));
      const troop = Object.values(s.pieces).filter((p) =>
        ['squad', 'leader'].includes(counters[p.defId]!.kind),
      );
      expect(troop).toHaveLength(12);
      expect(troop.every((p) => p.loc.kind === 'aboard')).toBe(true);
      const view = redactState(g.engine, s, 'ge');
      expect(
        Object.values(view.pieces).filter((p) => p.side === 'ru' && p.loc.kind === 'aboard'),
      ).toHaveLength(0);
    },
    slow(20000),
  );
});
