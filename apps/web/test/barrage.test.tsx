// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act as reactAct, createElement, createRef, type MutableRefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Action, Engine, GameState, HexId, LoggedEvent, SideId } from '@asl/engine';
import { ASL_TESTBED_BARRAGE_SCENARIO, fixtureActions, newGame } from '@asl/content';
import { OBA_AR_ACTION, OBA_BEAT_MS, barrageEnds, batteryState, currentObserver, defaultCreepRecord, obaBattery, redactState, statics } from '@asl/rules';
import type { GameFx, ObaPlay } from '../src/fx/useGameFx';
import { useGameFx } from '../src/fx/useGameFx';
import { usePresentation } from '../src/game/presentation';
import { ObaLayer, type ObaLiveHooks } from '../src/fx/oba/ObaLayer';
import { obaMissionItems } from '../src/fx/oba/obaWheel';
import { barrageClick, barrageOf, creepClick, nearestAim, preRegRecordIllegal } from '../src/fx/oba/obaRecord';
import type { WheelItem } from '../src/board/ActionWheel';

const played: string[] = [];
vi.mock('../src/audio/engine', () => ({ playSfx: (name: string) => played.push(name) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * Barrage and Creeping Barrage on screen (ASLRB E12): the Barrage line with a Barrage counter at each end, its rounds
 * walking down the line on every seat alike, the effects-Off toasts, the Creeping Barrage's Aiming Hex seen by its owner
 * only, and the records made on the map before setup (E12.2, E12.71).
 */

const SC = ASL_TESTBED_BARRAGE_SCENARIO;
function position(id: string, seed = 'barrage-web') {
  const g = newGame(SC, seed);
  let s = g.state;
  const log: LoggedEvent[] = [];
  for (const a of fixtureActions(g.engine, s, id)) {
    const t = g.engine.submit(s, a);
    s = t.state;
    log.push(...t.events);
  }
  return { engine: g.engine, state: s, log };
}
const submit = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.submit(s, { ...a, side: d.owner, decisionId: d.id } as Action);
};
const flat = (items: WheelItem[]): [string, boolean, string][] => items.flatMap((i) => (i.kind === 'group' ? flat(i.children) : [[i.label, i.kind === 'action' && !!i.disabled, i.hint ?? ''] as [string, boolean, string]]));
const toClientFor = (engine: Engine, s: GameState) => {
  const map = statics(engine.env(s)).map;
  return {
    current: (id: HexId) => {
      const c = map.hex(id)?.cube;
      return c ? { x: 100 + c.q * 45, y: 100 + (c.r + c.q / 2) * 52 } : null;
    },
  };
};

let seen: GameFx | null = null;
function Screen({ engine, state, log, viewer, level = 'full' }: { engine: Engine; state: GameState; log: LoggedEvent[]; viewer: SideId | null; level?: 'full' | 'fast' | 'off' }) {
  const present = usePresentation(engine, state, log, level === 'off', 0);
  seen = useGameFx(engine.env(state), log, engine.currentDecision(present.state), level, viewer, present, 0);
  return null;
}
let root: Root | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  root = createRoot(document.createElement('div'));
  played.length = 0;
});
afterEach(() => {
  reactAct(() => root?.unmount());
  root = null;
  seen = null;
  vi.useRealTimers();
});

/** The ObaLayer as a seat's screen draws it, `plays` played (none: the map as it stands). */
function layer(engine: Engine, s: GameState, mySide: SideId, plays: ObaPlay[] = [], level: 'full' | 'off' = 'full') {
  const host = document.createElement('div');
  const r = createRoot(host);
  const pane = createRef<HTMLDivElement>();
  (pane as MutableRefObject<HTMLDivElement | null>).current = document.createElement('div');
  const hooks: MutableRefObject<ObaLiveHooks | null> = { current: null };
  const env = engine.env(redactState(engine, s, mySide));
  reactAct(() => r.render(createElement(ObaLayer, { env, paneRef: pane, level, plays, mySide, toClient: toClientFor(engine, s), hooks, run: () => {} })));
  return { host, done: () => reactAct(() => r.unmount()) };
}

/** The 9-2's direct Barrage AR on a Barrage-capable hex, played on `viewer`'s screen. */
function barrage(viewer: SideId, level: 'full' | 'off') {
  const { engine, state, log } = position('barrage-access');
  const a = engine.legalActions(state, 'ge').find((x) => x.type === OBA_AR_ACTION && x['direct'] === 'barrage')!;
  reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer, level })));
  const t = submit(engine, state, { type: OBA_AR_ACTION, battery: 'ge-105', hex: a['hex'], direct: 'barrage' });
  const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
  reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level })));
  return { engine, t };
}

describe('the Barrage on the wheel (E12.3)', () => {
  it('the 9-2 offers a direct Barrage on a Barrage-capable Pre-Registered hex', () => {
    const { engine, state } = position('barrage-access');
    const env = engine.env(state);
    const obs = (currentObserver(env, obaBattery(env, 'ge-105')!)!.loc as { hex: HexId }).hex;
    const check = (a: Record<string, unknown>) => engine.validate(state, { ...a, side: 'ge', decisionId: engine.currentDecision(state)!.id } as Action);
    const items = flat(obaMissionItems(env, 'ge', obs, check, () => {}, () => {}, null, () => {}));
    const bar = items.find(([l]) => l === 'Barrage…')!;
    expect(bar[1]).toBe(false);
    expect(bar[2]).toMatch(/E12\.1/);
    // SMOKE and WP Barrage (E12.6): the battery has SMOKE and WP (C1.71).
    expect(items.find(([l]) => l === 'WP Barrage…')![1]).toBe(false);
    expect(items.find(([l]) => l === 'SMOKE Barrage…')![1]).toBe(false);
  });
});

describe('the Barrage on the map (E12.11, E12.5)', () => {
  it('its rounds walk down the line, one beat a hex, the same beats on both seats', () => {
    const kinds: string[] = [];
    let area: HexId[] = [];
    for (const viewer of ['ge', 'ru'] as const) {
      reactAct(() => root?.unmount());
      root = createRoot(document.createElement('div'));
      const { t } = barrage(viewer, 'full');
      reactAct(() => vi.advanceTimersByTime(60_000));
      kinds.push(JSON.stringify(seen!.oba.map((p) => [p.kind, p.len])));
      area = (t.events.find((e) => e.type === 'asl.oba.ffeFire')?.payload as { area?: HexId[] } | undefined)?.area ?? [];
    }
    expect(new Set(kinds).size).toBe(1);
    const k = (JSON.parse(kinds[0]!) as [string, number][]).map((x) => x[0]);
    expect(area.length).toBeGreaterThan(4);
    expect(k.filter((x) => x === 'barrageImpact').length).toBe(area.length);
    expect(k).not.toContain('ffeImpact');
    expect((JSON.parse(kinds[0]!) as [string, number][]).find((x) => x[0] === 'barrageImpact')![1]).toBe(OBA_BEAT_MS.barrageImpact.full);
    expect(played).toEqual(expect.arrayContaining(['oba.barrage', 'oba.impact']));
  });

  it('the FFE stands with its nine-hex line and a Barrage counter at each end on the map', () => {
    const { engine, state } = position('barrage-ffe');
    const env = engine.env(state);
    const ffe = batteryState(env, 'ge-105').ffe!;
    expect(ffe.type).toBe('barrage');
    // The Creeping Barrage's FFE stands too, with its own two Barrage counters.
    const creep = batteryState(env, 'ge-cb').ffe;
    const onMap = [ffe, ...(creep ? [creep] : [])].reduce((n, f) => n + barrageEnds(env, f).filter((e) => e.hex).length, 0);
    for (const side of ['ge', 'ru'] as const) {
      const { host, done } = layer(engine, state, side);
      expect(host.querySelectorAll('.oba-static .oba-counter.bar').length).toBe(onMap);
      done();
    }
  });

  it('effects Off: no beat per hex is kept, the FFE is told as a toast naming it', () => {
    const { engine, t } = barrage('ge', 'off');
    reactAct(() => vi.advanceTimersByTime(100));
    expect(seen!.oba.some((p) => p.kind === 'barrageImpact')).toBe(false);
    const { host, done } = layer(engine, t.state, 'ge', seen!.oba, 'off');
    const text = [...host.querySelectorAll('.oba-off-toast')].map((x) => x.textContent).join('\n');
    expect(text).toMatch(/FFE:1 on .* resolved|FFE:1 in /);
    done();
  });
});

describe('the Creeping Barrage on screen (E12.7-E12.76)', () => {
  it('its Aiming Hex is shown to its owner only; its line and Barrage counters to both', () => {
    const { engine, state } = position('creep-turn1');
    expect(batteryState(engine.env(state), 'ge-cb').ffe?.creeping).toBe(true);
    const own = layer(engine, state, 'ge');
    const opp = layer(engine, state, 'ru');
    expect(own.host.querySelectorAll('.oba-prereg-tag.aim').length).toBe(1);
    expect(opp.host.querySelectorAll('.oba-prereg-tag.aim').length).toBe(0);
    expect(opp.host.querySelectorAll('.oba-counter.bar').length).toBe(own.host.querySelectorAll('.oba-counter.bar').length);
    own.done();
    opp.done();
  });

  it('from the record to the Turn 1 PFPh: the same beats on both seats, the Access draw first', () => {
    const kinds: string[] = [];
    for (const viewer of ['ge', 'ru'] as const) {
      reactAct(() => root?.unmount());
      root = createRoot(document.createElement('div'));
      const g = newGame(SC, 'barrage-web');
      const all = fixtureActions(g.engine, g.state, 'creep-turn1');
      // The record (the first action) as the screen first sees the game; the rest played onto it.
      let s = g.engine.submit(g.state, all[0]!).state;
      reactAct(() => root!.render(createElement(Screen, { engine: g.engine, state: s, log: [], viewer, level: 'full' })));
      const stream: LoggedEvent[] = [];
      const kept: string[] = [];
      for (const a of all.slice(1)) {
        const t = g.engine.submit(s, a);
        stream.push(...(g.engine.redactTransition(viewer, (x) => redactState(g.engine, x, viewer), s, t.events) as LoggedEvent[]));
        s = t.state;
        reactAct(() => root!.render(createElement(Screen, { engine: g.engine, state: s, log: [...stream], viewer, level: 'full' })));
        reactAct(() => vi.advanceTimersByTime(60_000));
        for (const p of seen!.oba) if (!kept.some((k) => k === `${p.id}`)) kept.push(`${p.id}`);
        kept.push(...seen!.oba.map((p) => `k:${p.id}:${p.kind}`));
      }
      kinds.push(JSON.stringify([...new Set(kept.filter((k) => k.startsWith('k:')))].map((k) => k.split(':')[2])));
    }
    expect(new Set(kinds).size).toBe(1);
    const k = JSON.parse(kinds[0]!) as string[];
    expect(k).toContain('accessResult');
    expect(k).toContain('ffeLand');
    expect(k).toContain('barrageImpact');
  });

  /** The last of `plays` half played, as the owner's screen draws it. */
  function drawBeat(engine: Engine, s: GameState, plays: ObaPlay[]) {
    const { host, done } = layer(engine, s, 'ge', plays);
    const text = host.textContent ?? '';
    done();
    return { text };
  }
  it('the Lift: a note where its counters came off; a pre-Game Turn: its note on the FFE', () => {
    const { engine, state } = position('creep-turn1');
    const at = batteryState(engine.env(state), 'ge-cb').ffe!.at;
    const base = { id: 1, type: '', start: performance.now() - 500, len: 1000 };
    const off: ObaPlay = { ...base, kind: 'counterOff', type: 'asl.oba.removed', payload: { battery: 'ge-cb', off: [{ what: 'ffe', at, stage: 'C' }], why: 'lifted' } };
    const lift: ObaPlay = { ...base, id: 2, kind: 'creepLift', type: 'asl.creeping.lift', payload: { battery: 'ge-cb', why: 'turns', used: 3 } };
    expect(drawBeat(engine, state, [off, lift]).text).toMatch(/Creeping Barrage Lifts.*recorded Game Turns are used \(3\)/);
    const pre: ObaPlay = { ...base, id: 3, kind: 'creepAdvance', type: 'asl.creeping.preGame', payload: { battery: 'ge-cb', turn: 2, phase: 'DFPh' } };
    expect(drawBeat(engine, state, [pre]).text).toMatch(/Pre-Game Turn 2.*as in a DFPh/);
  });

  it('effects Off: the Timing dr, a pre-Game Turn and the Lift are told as toasts', () => {
    const { engine, state } = position('creep-turn1');
    const base = { type: '', start: performance.now(), len: 0, off: true as const };
    const plays: ObaPlay[] = [
      { ...base, id: 1, kind: 'timing', type: 'asl.creeping.timing', payload: { battery: 'ge-cb', dr: 3, pre: 2 } },
      { ...base, id: 2, kind: 'creepAdvance', type: 'asl.creeping.preGame', payload: { battery: 'ge-cb', turn: 1, phase: 'PFPh' } },
      { ...base, id: 3, kind: 'creepLift', type: 'asl.creeping.lift', payload: { battery: 'ge-cb', why: 'noCorrection', used: 1 } },
    ];
    const { host, done } = layer(engine, state, 'ru', plays, 'off');
    const text = [...host.querySelectorAll('.oba-off-toast')].map((x) => x.textContent).join('\n');
    expect(text).toMatch(/Timing dr 3: 2 pre-Game Turns/);
    expect(text).toMatch(/Pre-Game Turn 1, PFPh/);
    expect(text).toMatch(/No hex two hexes closer/);
    done();
  });
});

describe('the records made on the map before setup (C1.73, E12.2, E12.71)', () => {
  it('Barrage hexes: adjacent to the Pre-Registered hex, not to each other; the rules check the recording', () => {
    const { engine, state } = position('barrage-prereg');
    const env = engine.env(state);
    const map = statics(env).map;
    const near = (h: HexId) => [...map.hexes()].map((x) => x.id).filter((x) => map.distance(h, x) === 1);
    const hex = 'uM3';
    expect(barrageClick(env, {}, 'ge-105', hex, 'uM6').why).toMatch(/adjacent to the Pre-Registered hex/);
    // Two neighbours side by side are refused (E12.2); one more apart is taken.
    const one = barrageClick(env, {}, 'ge-105', hex, near(hex)[0]!);
    expect(one.why).toBeNull();
    const nextTo = near(hex).find((x) => x !== near(hex)[0] && map.distance(x, near(hex)[0]!) === 1)!;
    expect(barrageClick(env, one.picks, 'ge-105', hex, nextTo).why).toMatch(/not be adjacent to each other/);
    const apart = near(hex).find((x) => map.distance(x, near(hex)[0]!) >= 2)!;
    const two = barrageClick(env, one.picks, 'ge-105', hex, apart);
    expect(two.why).toBeNull();
    expect(Object.values(barrageOf(two.picks)['ge-105'] ?? {})).toHaveLength(1);
    // Half picked: not yet; picked: the rules' own check passes for two hexes, the second without Barrage.
    expect(preRegRecordIllegal(env, 'ge', { 'ge-105': [hex, 'uN4'] }, one.picks)).toMatch(/second Barrage hex/);
    expect(preRegRecordIllegal(env, 'ge', { 'ge-105': [hex, 'uN4'] }, two.picks)).toBeNull();
  });

  it('the Creeping Barrage record: a new hex brings its nearest Aiming Hex; an Aiming Hex off the far edge is refused', () => {
    const g = newGame(SC, 'barrage-web');
    const env = g.engine.env(g.state);
    const def = obaBattery(env, 'ge-cb')!;
    const rec = defaultCreepRecord(env, def)!;
    const moved = creepClick(env, def, rec, 'hex', [], 'vJ9');
    expect(moved.why).toBeNull();
    expect(moved.rec.hex).toBe('vJ9');
    expect(moved.rec.aim).toBe(nearestAim(env, def, 'vJ9'));
    expect(creepClick(env, def, moved.rec, 'aim', [], 'uJ5').why).toMatch(/opposite the Friendly Board Edge/);
    // A Barrage alignment across the entry edge is refused (E12.71).
    const map = statics(env).map;
    const across = [...map.hexes()].map((x) => x.id).filter((x) => map.distance('vJ9', x) === 1 && x.slice(1, 2) === 'J');
    const first = creepClick(env, def, moved.rec, 'grain', [], across[0]!);
    expect(first.grainPick).toHaveLength(1);
    expect(creepClick(env, def, moved.rec, 'grain', first.grainPick, across[1]!).why).toMatch(/parallel/);
  });
});
