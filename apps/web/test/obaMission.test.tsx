// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act as reactAct, createElement, createRef, type MutableRefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Action, Engine, GameState, HexId, LoggedEvent, SideId } from '@asl/engine';
import { ASL_TESTBED_ARTILLERY_SCENARIO, fixtureActions, newGame } from '@asl/content';
import { OBA_AR_ACTION, OBA_BEAT_MS, batteryState, currentObserver, obaBattery, obaStep, redactState, statics } from '@asl/rules';
import type { GameFx, ObaPlay } from '../src/fx/useGameFx';
import { useGameFx } from '../src/fx/useGameFx';
import { usePresentation } from '../src/game/presentation';
import { describeEvents } from '../src/game/describe';
import { ObaLayer, type ObaLiveHooks } from '../src/fx/oba/ObaLayer';
import { missionsShown } from '../src/fx/oba/ObaMission';
import { obaMissionItems } from '../src/fx/oba/obaWheel';
import type { WheelItem } from '../src/board/ActionWheel';

const played: string[] = [];
vi.mock('../src/audio/engine', () => ({ playSfx: (name: string) => played.push(name) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * The Offboard Artillery request sequence in play (ASLRB C1.3-C1.4, C1.33): the wheel's entries on the Observer and the
 * SR, the hex picked on the map, the beats of an AR (the Accuracy dr, the Error, the SR landing) on every seat, the SR
 * standing on the map, and the log.
 */

const SC = ASL_TESTBED_ARTILLERY_SCENARIO;
function position(id: string, seed = 'oba-web') {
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
const checker = (engine: Engine, s: GameState) => (a: Record<string, unknown>) => engine.validate(s, { ...a, side: 'ge', decisionId: engine.currentDecision(s)!.id } as Action);
/** The German battery in `step`, and its Observer's hex. */
function battery(engine: Engine, s: GameState, step: string) {
  const env = engine.env(s);
  const id = ['ge-105', 'ge-81'].find((x) => obaStep(env, x) === step)!;
  const obs = currentObserver(env, obaBattery(env, id)!)!;
  return { id, obsHex: (obs.loc as { hex: HexId }).hex };
}
const flat = (items: WheelItem[]): [string, boolean][] => items.flatMap((i) => (i.kind === 'group' ? flat(i.children) : [[i.label, i.kind === 'action' && !!i.disabled] as [string, boolean]]));

describe('the wheel: the request sequence', () => {
  it('with Access, the Observer offers "Place an AR…", which starts a pick; elsewhere nothing', () => {
    const { engine, state } = position('oba-contact-made');
    const b = battery(engine, state, 'ar');
    const picks: unknown[] = [];
    const items = obaMissionItems(engine.env(state), 'ge', b.obsHex, checker(engine, state), () => {}, (p) => picks.push(p), null, () => {});
    // The 81mm battery has a Pre-Registered hex (C1.731): its FFE:1 entries, one per Fire Mission it may fire.
    expect(flat(items)).toEqual(b.id === 'ge-81' ? [['Place an AR…', false], ['HE Concentration…', false], ['Harassing Fire…', false], ['SMOKE Concentration…', false], ['WP Concentration…', true]] : [['Place an AR…', false]]);
    const ar = items[0]!.kind === 'group' ? items[0]!.children[0]! : null;
    if (ar?.kind === 'action') ar.onSelect();
    expect(picks).toEqual([{ battery: b.id, mode: 'ar' }]);
    expect(obaMissionItems(engine.env(state), 'ge', 'vA1', checker(engine, state), () => {}, () => {}, null, () => {})).toEqual([]);
  });
  it('a SR from an earlier phase: leave, Correct, Correct then Convert, Convert and Cancel, on the Observer and on the SR, greyed with reasons', () => {
    const { engine, state } = position('oba-sr-options');
    const b = battery(engine, state, 'options');
    const env = engine.env(state);
    const items = obaMissionItems(env, 'ge', b.obsHex, checker(engine, state), () => {}, () => {}, null, () => {});
    const labels = flat(items).map(([l]) => l);
    // C1.7: each Conversion names its Fire Mission; WP is greyed for a battery without it.
    const types = ['HE Concentration', 'Harassing Fire', 'SMOKE Concentration', 'WP Concentration'];
    expect(labels).toEqual(['Leave the SR', 'Correct the SR…', ...types.map((x) => `${x}…`), ...types, 'Cancel the SR']);
    expect(flat(items).find(([l]) => l === 'WP Concentration')![1]).toBe(!obaBattery(env, b.id)!.wp);
    const groups = (items[0]!.kind === 'group' ? items[0]!.children : []).filter((i) => i.kind === 'group').map((i) => i.label);
    expect(groups).toEqual(['Correct, then Convert…', 'Convert to FFE:1']);
    const sr = batteryState(env, b.id).sr!;
    if (sr.hex) expect(flat(obaMissionItems(env, 'ge', sr.hex, checker(engine, state), () => {}, () => {}, null, () => {})).map(([l]) => l)).toEqual(labels);
    // A disabled entry carries the rule's reason.
    for (const i of items[0]!.kind === 'group' ? items[0]!.children : []) if (i.kind === 'action' && i.disabled) expect(i.hint).toMatch(/\(ASLRB C1\./);
  });
  it('once the SR is placed, the battery says it is done for the phase', () => {
    const { engine, state } = position('oba-ar-placed');
    const b = battery(engine, state, 'done');
    expect(flat(obaMissionItems(engine.env(state), 'ge', b.obsHex, checker(engine, state), () => {}, () => {}, null, () => {}))).toEqual([['Done for this phase', true]]);
  });
});

// ---------------------------------------------------------------- the beats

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

/** The AR placed on `hex` with `dice` (Accuracy dr, then the Error DR's white and coloured), played on `viewer`'s screen. */
function placeAr(viewer: SideId | null, level: 'full' | 'fast' | 'off', dice: number[], hex?: HexId) {
  const { engine, state, log } = position('oba-contact-made');
  const b = battery(engine, state, 'ar');
  const map = statics(engine.env(state)).map;
  const target = hex ?? [...map.hexes()].map((h) => h.id).find((h) => map.distance(b.obsHex, h) === 3 && engine.env(state).query('los.trace', { from: b.obsHex, to: h }, { clear: false }).clear)!;
  reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer, level })));
  engine.forceDice(...dice);
  const t = submit(engine, state, { type: OBA_AR_ACTION, battery: b.id, hex: target });
  const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
  reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level })));
  return { engine, t, b, target };
}

describe('the beats of an AR', () => {
  it('Accurate: the AR set down, the Accuracy dr, the SR landing, each of its kind\'s length; no dice toast', () => {
    placeAr('ge', 'full', [1]);
    reactAct(() => vi.advanceTimersByTime(20_000));
    expect(seen!.oba.map((p) => [p.kind, p.len])).toEqual([
      ['arPlace', OBA_BEAT_MS.arPlace.full],
      ['accuracy', OBA_BEAT_MS.accuracy.full],
      ['srLand', OBA_BEAT_MS.srLand.full],
    ]);
    expect(seen!.history.some((h) => /Accuracy|Error/.test(h.label))).toBe(false);
    expect(played).toEqual(expect.arrayContaining(['oba.incoming', 'oba.impact']));
  });
  it('inaccurate: the compass, then a beat for each hex the round drifts; every seat the same', () => {
    const kinds: string[] = [];
    for (const viewer of ['ge', 'ru', null] as const) {
      reactAct(() => root?.unmount());
      root = createRoot(document.createElement('div'));
      placeAr(viewer, 'fast', [6, 2, 4]);
      reactAct(() => vi.advanceTimersByTime(20_000));
      kinds.push(JSON.stringify(seen!.oba.map((p) => [p.kind, p.len])));
    }
    expect(new Set(kinds).size).toBe(1);
    expect(JSON.parse(kinds[0]!).map((x: [string]) => x[0])).toEqual(['arPlace', 'accuracy', 'errorDirection', 'errorStep', 'errorStep', 'srLand']);
  });
  it('the SR is not on the map before its beat lands, and stands there after', () => {
    const { engine, t, b } = placeAr('ge', 'full', [1]);
    const env = engine.env(t.state);
    reactAct(() => vi.advanceTimersByTime(OBA_BEAT_MS.arPlace.full + 10));
    expect(missionsShown(env, seen!.oba, performance.now())[b.id]).toBeUndefined();
    reactAct(() => vi.advanceTimersByTime(20_000));
    expect(missionsShown(env, seen!.oba, performance.now())[b.id]?.sr).toBeDefined();
  });
});

describe('the map: the SR standing, the AR picked', () => {
  /** A board mapping hexes to pixels by their cube coordinates (the game screen passes the board's own). */
  const toClientFor = (engine: Engine, s: GameState) => {
    const map = statics(engine.env(s)).map;
    return { current: (id: HexId) => {
      const c = map.hex(id)?.cube;
      return c ? { x: 100 + c.q * 45, y: 100 + (c.r + c.q / 2) * 52 } : null;
    } };
  };
  it('the SR counter stands on its hex; Place an AR then a click on the map submits it', () => {
    const { engine, state } = position('oba-contact-made');
    const b = battery(engine, state, 'ar');
    const host = document.createElement('div');
    const r = createRoot(host);
    const pane = createRef<HTMLDivElement>();
    const hooks: MutableRefObject<ObaLiveHooks | null> = { current: null };
    const ran: Record<string, unknown>[] = [];
    const paneEl = document.createElement('div');
    (pane as MutableRefObject<HTMLDivElement | null>).current = paneEl;
    const props = (s: GameState, plays: ObaPlay[] = []) => ({ env: engine.env(s), paneRef: pane, level: 'full' as const, plays, mySide: 'ge', toClient: toClientFor(engine, s), hooks, check: checker(engine, s), run: (a: Record<string, unknown>) => ran.push(a) });
    reactAct(() => r.render(createElement(ObaLayer, props(state))));
    expect(host.querySelector('.your-call')).toBeNull();
    reactAct(() => hooks.current!.pick({ battery: b.id, mode: 'ar' }));
    expect(host.querySelector('.your-call')!.textContent).toMatch(/Place the Artillery Request/);
    reactAct(() => {
      hooks.current!.hover('vA1');
    });
    // The hovered hex shows the AR ghost and what it would be, with nothing of his LOS (A6.11).
    expect(host.querySelector('.oba-counter.ghost')).toBeTruthy();
    expect(host.querySelector('.oba-note')!.textContent).toMatch(/checked once the AR is down/);
    reactAct(() => {
      hooks.current!.click('vA1');
    });
    expect(ran).toEqual([{ type: OBA_AR_ACTION, battery: b.id, hex: 'vA1' }]);
    expect(host.querySelector('.your-call')).toBeNull();
    // A SR placed: its counter on the map once its beats are over.
    const map = statics(engine.env(state)).map;
    const seenHex = [...map.hexes()].map((h) => h.id).find((h) => map.distance(b.obsHex, h) === 3 && engine.env(state).query('los.trace', { from: b.obsHex, to: h }, { clear: false }).clear)!;
    engine.forceDice(1);
    const t = submit(engine, state, { type: OBA_AR_ACTION, battery: b.id, hex: seenHex });
    expect(batteryState(engine.env(t.state), b.id).sr).toMatchObject({ hex: seenHex });
    reactAct(() => r.render(createElement(ObaLayer, props(t.state))));
    reactAct(() => vi.advanceTimersByTime(50));
    expect(host.querySelectorAll('.oba-static .oba-counter').length).toBe(1);
    reactAct(() => r.unmount());
  });
});

describe('the log', () => {
  it('tells the AR, the Accuracy dr, the Error and where the SR lands', () => {
    const { engine, state } = position('oba-contact-made');
    const b = battery(engine, state, 'ar');
    engine.forceDice(5, 2, 4);
    const t = submit(engine, state, { type: OBA_AR_ACTION, battery: b.id, hex: 'vA1' });
    const lines = describeEvents(engine.env(t.state), t.events.map((e, k) => ({ ...e, seq: k + 1 })) as LoggedEvent[]).map((l) => l.text);
    if (t.events.some((e) => e.type === 'asl.oba.noLos')) expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(/no LOS to/)]));
    else expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(/AR placed in/), expect.stringMatching(/Accuracy dr 5|cannot be Accurate/), expect.stringMatching(/Error DR coloured 4, white 2/), expect.stringMatching(/the SR lands in/)]));
  });
});

describe('the FFE (C1.5-C1.51)', () => {
  /** The German FFE:2 waiting on its Contact attempt; `ffeNow` fired on `viewer`'s screen. */
  function fire(viewer: SideId | null, level: 'full' | 'fast' | 'off') {
    const { engine, state, log } = position('oba-ffe2-waiting');
    const id = ['ge-105', 'ge-81'].find((x) => batteryState(engine.env(state), x).ffe)!;
    reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer, level })));
    const t = submit(engine, state, { type: 'asl.oba.ffeNow', battery: id });
    const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
    reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level })));
    return { engine, state, t, id };
  }
  it('the FFE waiting on Contact: "Fire the FFE without Contact" on the FFE and the Observer, with its reason', () => {
    const { engine, state } = position('oba-ffe2-waiting');
    const env = engine.env(state);
    const id = ['ge-105', 'ge-81'].find((x) => batteryState(env, x).ffe)!;
    const at = batteryState(env, id).ffe!.at.hex!;
    const items = flat(obaMissionItems(env, 'ge', at, checker(engine, state), () => {}, () => {}, null, () => {}));
    expect(items).toEqual(expect.arrayContaining([['Fire the FFE without Contact', false]]));
  });
  it('the whistle, a round on each Blast Area hex, the dust, the results, the flip: the same beats on every seat', () => {
    const kinds: string[] = [];
    for (const viewer of ['ge', 'ru', null] as const) {
      reactAct(() => root?.unmount());
      root = createRoot(document.createElement('div'));
      fire(viewer, 'full');
      reactAct(() => vi.advanceTimersByTime(30_000));
      kinds.push(JSON.stringify(seen!.oba.map((p) => [p.kind, p.len])));
    }
    expect(new Set(kinds).size).toBe(1);
    const k = JSON.parse(kinds[0]!).map((x: [string]) => x[0]) as string[];
    expect(k[0]).toBe('ffeIncoming');
    expect(k.slice(-3)).toEqual(['ffeSettle', 'ffeResult', 'ffeFlip']);
    expect(k.filter((x) => x === 'ffeImpact').length).toBeGreaterThan(0);
    expect(played).toEqual(expect.arrayContaining(['oba.incoming', 'oba.impact', 'oba.barrage']));
    // The FFE's DRs are on the map, not dice toasts.
    expect(seen!.history.some((h) => /FFE DR/.test(h.label))).toBe(false);
  });
  it('the log tells each hex rolled and the flip', () => {
    const { engine, state } = position('oba-ffe2-waiting');
    const id = ['ge-105', 'ge-81'].find((x) => batteryState(engine.env(state), x).ffe)!;
    const t = submit(engine, state, { type: 'asl.oba.ffeNow', battery: id });
    const lines = describeEvents(engine.env(t.state), t.events.map((e, k) => ({ ...e, seq: k + 1 })) as LoggedEvent[]).map((l) => l.text);
    expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(/FFE:2 in .* resolved/), expect.stringMatching(/becomes FFE:C/)]));
  });
});

describe('the Fire Missions (C1.7-C1.733)', () => {
  /** `oba-convert-ready` Converted to `mission` on `viewer`'s screen. */
  function convert(viewer: SideId | null, mission: string) {
    // The first seed whose weather allows the mission (no SMOKE in Heavy Winds, C1.71).
    let pos = position('oba-convert-ready');
    for (let i = 0; checker(pos.engine, pos.state)({ type: 'asl.oba.convert', battery: battery(pos.engine, pos.state, 'options').id, mission }) && i < 20; i++) pos = position('oba-convert-ready', `oba-web${i}`);
    const { engine, state, log } = pos;
    const b = battery(engine, state, 'options');
    reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer, level: 'full' })));
    const t = submit(engine, state, { type: 'asl.oba.convert', battery: b.id, mission });
    const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
    reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level: 'full' })));
    reactAct(() => vi.advanceTimersByTime(30_000));
    return { engine, t, b, kinds: seen!.oba.map((p) => p.kind), fire: t.events.find((e) => e.type === 'asl.oba.ffeFire')?.payload as Record<string, unknown> | undefined };
  }
  it('SMOKE: the whistle, then the SMOKE blooms over the hexes it goes in, no rounds and no results; the log names the hexes', () => {
    const { engine, t, kinds, fire } = convert('ru', 'smoke');
    if (!fire) return;
    expect(kinds).toEqual(expect.arrayContaining(['ffeIncoming', 'smokeBloom', 'ffeFlip']));
    expect(kinds).not.toContain('ffeImpact');
    expect(kinds).not.toContain('ffeResult');
    const lines = describeEvents(engine.env(t.state), t.events.map((e, k) => ({ ...e, seq: k + 1 })) as LoggedEvent[]).map((l) => l.text);
    expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(/FFE:1 \(SMOKE Concentration\)/), expect.stringMatching(/resolved: SMOKE in/)]));
  });
  it('Harassing Fire: a round on each of its onboard hexes, more than a HE Concentration\'s seven', () => {
    const { kinds, fire } = convert('ge', 'harass');
    if (!fire) return;
    expect(kinds.filter((k) => k === 'ffeImpact')).toHaveLength((fire['area'] as unknown[]).length);
    expect((fire['area'] as unknown[]).length).toBeGreaterThan(7);
  });
  it('a pick for a FFE:1 on a Pre-Registered hex submits the AR with its Fire Mission', () => {
    // The first seed whose Field Phone call gives the 81mm battery Contact and Access.
    let pos: ReturnType<typeof position> | null = null;
    for (let i = 0; !pos && i < 30; i++) {
      const g = newGame(SC, `prereg${i}`);
      let s = g.state;
      for (const a of fixtureActions(g.engine, s, 'oba-prereg')) s = g.engine.submit(s, a).state;
      s = submit(g.engine, s, { type: 'asl.oba.contact', battery: 'ge-81' }).state;
      const st = batteryState(g.engine.env(s), 'ge-81');
      if (st.contact && st.access) pos = { engine: g.engine, state: s, log: [] };
    }
    const { engine, state } = pos!;
    const env = engine.env(state);
    const obsHex = (currentObserver(env, obaBattery(env, 'ge-81')!)!.loc as { hex: HexId }).hex;
    const items = obaMissionItems(env, 'ge', obsHex, checker(engine, state), () => {}, () => {}, null, () => {});
    expect(flat(items).map(([l]) => l)).toEqual(expect.arrayContaining(['HE Concentration…', 'SMOKE Concentration…']));
    const host = document.createElement('div');
    const r = createRoot(host);
    const pane = createRef<HTMLDivElement>();
    (pane as MutableRefObject<HTMLDivElement | null>).current = document.createElement('div');
    const hooks: MutableRefObject<ObaLiveHooks | null> = { current: null };
    const ran: Record<string, unknown>[] = [];
    const map = statics(env).map;
    const toClient = { current: (id: HexId) => {
      const c = map.hex(id)?.cube;
      return c ? { x: 100 + c.q * 45, y: 100 + (c.r + c.q / 2) * 52 } : null;
    } };
    reactAct(() => r.render(createElement(ObaLayer, { env, paneRef: pane, level: 'full', plays: [], mySide: 'ge', toClient, hooks, check: checker(engine, state), run: (a: Record<string, unknown>) => ran.push(a) })));
    reactAct(() => hooks.current!.pick({ battery: 'ge-81', mode: 'ar', mission: 'smoke' }));
    expect(host.querySelector('.your-call')!.textContent).toMatch(/Pre-Registered/);
    // Over the Pre-Registered hex: Accurate on an Original dr ≤ 4, with no Hindrance drm (C1.732, C1.62 EXC).
    reactAct(() => {
      hooks.current!.hover('uG2');
    });
    reactAct(() => vi.advanceTimersByTime(100));
    const note = host.querySelector('.oba-note')!.textContent!;
    expect(note).toMatch(/Original dr ≤ 4: no drm, no Hindrances/);
    expect(note).not.toMatch(/plus the Hindrances/);
    // Another hex is refused with its reason; the Pre-Registered one is taken.
    reactAct(() => {
      hooks.current!.click('vA1');
    });
    expect(ran).toEqual([]);
    reactAct(() => {
      hooks.current!.click('uG2');
    });
    expect(ran).toEqual([{ type: OBA_AR_ACTION, battery: 'ge-81', hex: 'uG2', direct: 'smoke' }]);
    reactAct(() => r.unmount());
  });
});

describe('the look of a large FFE and the card during its beats', () => {
  /** Hexes 52 px apart along a column at `zoom` 1 (a hex radius of 30 px, about the map's default). */
  const toClientFor = (engine: Engine, s: GameState, zoom: number) => {
    const map = statics(engine.env(s)).map;
    return { current: (id: HexId) => {
      const c = map.hex(id)?.cube;
      return c ? { x: 100 + c.q * 45 * zoom, y: 100 + (c.r + c.q / 2) * 52 * zoom } : null;
    } };
  };
  /** The German battery's Harassing Fire (or `mission`), its beats as the screen plays them, shifted so `kind`'s is half over. */
  function beatsAt(mission: string, kind: string, zoom = 1, direct = false) {
    let pos = position(direct ? 'oba-prereg-access' : 'oba-convert-ready');
    if (!direct) for (let i = 0; checker(pos.engine, pos.state)({ type: 'asl.oba.convert', battery: battery(pos.engine, pos.state, 'options').id, mission }) && i < 20; i++) pos = position('oba-convert-ready', `oba-web${i}`);
    const { engine, state, log } = pos;
    reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer: 'ru', level: 'full' })));
    // A FFE:1 straight onto the 81mm battery's Pre-Registered hex (C1.731), or the battery's SR Converted.
    const t = direct
      ? submit(engine, state, { type: 'asl.oba.ar', battery: 'ge-81', hex: 'uG2', direct: mission })
      : submit(engine, state, { type: 'asl.oba.convert', battery: battery(engine, state, 'options').id, mission });
    const stream = engine.redactTransition('ru', (x) => redactState(engine, x, 'ru'), state, t.events) as LoggedEvent[];
    reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer: 'ru', level: 'full' })));
    reactAct(() => vi.advanceTimersByTime(30_000));
    const plays = seen!.oba;
    const at = plays.find((p) => p.kind === kind);
    if (!at) return null;
    const shift = performance.now() - (at.start + at.len / 2);
    const host = document.createElement('div');
    const r = createRoot(host);
    const pane = createRef<HTMLDivElement>();
    (pane as MutableRefObject<HTMLDivElement | null>).current = document.createElement('div');
    const hooks: MutableRefObject<ObaLiveHooks | null> = { current: null };
    // The direct case as the screen has it while the beats play: the state before the FFE is on the map.
    reactAct(() => r.render(createElement(ObaLayer, { env: engine.env(direct ? state : t.state), paneRef: pane, level: 'full', plays: plays.map((p) => ({ ...p, start: p.start + shift })), mySide: 'ru', toClient: toClientFor(engine, t.state, zoom), hooks, check: checker(engine, t.state), run: () => {} })));
    return { host, r, kinds: plays.map((p) => p.kind), fire: t.events.find((e) => e.type === 'asl.oba.ffeFire')?.payload as { area: HexId[]; hexes: { hex: HexId }[] } | undefined };
  }
  it('Harassing Fire\'s results: a compact badge on each rolled hex and one note, no stacked labels', () => {
    const { host, r, fire } = beatsAt('harass', 'ffeResult')!;
    expect(fire).toBeTruthy();
    if (!fire) return reactAct(() => r.unmount());
    expect(host.querySelectorAll('.oba-hex-badge').length).toBe(fire.hexes.length);
    expect(host.querySelectorAll('.oba-hex-result').length).toBe(0);
    expect(host.querySelector('.oba-note')!.textContent).toMatch(/resolved/);
    // Every badge fits within its hex's spacing (1.4 × 0.8 hex radii at most).
    for (const el of host.querySelectorAll<HTMLElement>('.oba-hex-badge')) {
      expect(parseFloat(el.style.width)).toBeLessThan(1.4 * 52 / Math.sqrt(3));
      expect(parseFloat(el.style.height)).toBeLessThan(0.8 * 52 / Math.sqrt(3));
    }
    reactAct(() => r.unmount());
  });
  it('a HE Concentration: its seven full labels when zoomed in enough for them to stand apart, badges when not', () => {
    for (const [zoom, labels] of [[4, true], [1, false]] as const) {
      const { host, r, fire } = beatsAt('he', 'ffeResult', zoom)!;
      expect(fire).toBeTruthy();
      if (!fire) {
        reactAct(() => r.unmount());
        continue;
      }
      expect(host.querySelectorAll('.oba-hex-badge').length).toBe(labels ? 0 : fire.hexes.length);
      expect(host.querySelectorAll('.oba-hex-result').length).toBe(labels ? fire.hexes.length : 0);
      reactAct(() => r.unmount());
    }
  });
  it('a WP Concentration at the usual zoom: a WP badge on each hex, never the stacked full labels', () => {
    const { host, r, fire } = beatsAt('wp', 'ffeResult')!;
    expect(fire).toBeTruthy();
    if (!fire) return reactAct(() => r.unmount());
    const badges = [...host.querySelectorAll<HTMLElement>('.oba-hex-badge')];
    expect(badges.length).toBe(fire.hexes.length);
    expect(badges.every((b) => /WP/.test(b.textContent!))).toBe(true);
    expect(host.querySelectorAll('.oba-hex-result').length).toBe(0);
    reactAct(() => r.unmount());
  });
  it('the Blast Area is drawn within the board only', () => {
    const { host, r, fire } = beatsAt('harass', 'ffeIncoming')!;
    expect(fire).toBeTruthy();
    if (!fire) return reactAct(() => r.unmount());
    const clip = host.querySelector('.oba-live clipPath rect');
    expect(clip).toBeTruthy();
    expect(host.querySelector('.oba-live g[clip-path]')).toBeTruthy();
    reactAct(() => r.unmount());
  });
  it('the battery card names the FFE from its first beat, never "No Fire Mission"', () => {
    for (const kind of ['ffeIncoming', 'ffeImpact', 'ffeResult', 'ffeFlip']) {
      const { host, r, fire } = beatsAt('he', kind)!;
      if (!fire) {
        reactAct(() => r.unmount());
        continue;
      }
      const card = host.querySelector('.oba-live:not(.oba-static)')!.textContent!;
      expect(card).not.toMatch(/No Fire Mission/);
      expect(card).toMatch(/FFE:/);
      reactAct(() => r.unmount());
    }
  });
  it('a direct FFE:1 on a Pre-Registered hex: the card names its Fire Mission on every beat of it, from the AR set down', () => {
    // C1.7, C1.731: the Fire Mission is announced with the FFE:1, before its Accuracy dr; the AR in his LOS shows the hex.
    const ar = /HE Concentration · AR on (u)?G2/;
    const want: Record<string, RegExp> = { arPlace: ar, preRegReveal: ar, accessShuffle: ar, accessDraw: ar, accuracy: ar, errorDirection: ar, errorStep: ar, ffeLand: /HE Concentration · FFE:1/, ffeImpact: /HE Concentration · FFE:1/ };
    const seenKinds = new Set<string>();
    for (const [kind, re] of Object.entries(want)) {
      const got = beatsAt('he', kind, 1, true);
      if (!got) continue;
      seenKinds.add(kind);
      const { host, r } = got;
      const card = host.querySelector('.oba-live:not(.oba-static)')!.textContent!;
      expect(card).not.toMatch(/No Fire Mission/);
      expect(card).toMatch(re);
      reactAct(() => r.unmount());
    }
    for (const k of ['arPlace', 'preRegReveal', 'accuracy', 'ffeLand', 'ffeImpact']) expect(seenKinds.has(k)).toBe(true);
  });
});
