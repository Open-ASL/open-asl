// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act as reactAct, createElement, createRef, type MutableRefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Action, Engine, GameState, HexId, LoggedEvent, SideId } from '@asl/engine';
import { ASL_TESTBED_BARRAGE_SCENARIO, ASL_TESTBED_NIGHT_SCENARIO, fixtureActions, newGame } from '@asl/content';
import { IR_MORTAR_ACTION, OBA_BEAT_MS, OBA_CONTACT_ACTION, OBA_CORRECT_ACTION, PLANE_EDGE_ACTION, PLANE_SIGHT_ACTION, batteryState, betterMistakeEdge, correctIllegal, mistakeCorrectionHexes, obaDirector, planeHex, planeSeesFrom, isObaRoll, nightExt, obaBattery, obaBeatKinds, planeEdgeHexes, redactState, statics, withinSight } from '@asl/rules';
import type { GameFx, ObaPlay } from '../src/fx/useGameFx';
import { useGameFx } from '../src/fx/useGameFx';
import { usePresentation } from '../src/game/presentation';
import { ObaLayer, type ObaLiveHooks } from '../src/fx/oba/ObaLayer';
import { NightLayer, darkHexes } from '../src/fx/night/NightLayer';
import { irMortarItems, obaContactItems, obaMissionItems, planeMoveItems, planeSightItems } from '../src/fx/oba/obaWheel';
import { describeEvents } from '../src/game/describe';
import { extraPickOpen, extraPickPrompt, extraPickStep, irMethodsAt, planeMoveGoals } from '../src/fx/oba/irPick';
import type { ObaPick } from '../src/fx/oba/ObaMission';
import type { WheelItem } from '../src/board/ActionWheel';

vi.mock('../src/audio/engine', () => ({ playSfx: () => {} }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * Night and the Observation Plane on screen (ASLRB E1, E7.6): the wheel entries that start an IR (a mortar's, an IR Fire
 * Mission's) and a Sighting TC, greyed with the rules' reasons; the picks on the map; the beats every seat plays alike; the
 * effects-Off toasts; and the darkness, drawn from the viewer's own position only.
 */

type Bed = { engine: Engine; state: GameState; log: LoggedEvent[] };
const cache = new Map<string, Bed>();
function position(sc: typeof ASL_TESTBED_NIGHT_SCENARIO, id: string, seed: string): Bed {
  const key = `${id}:${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const g = newGame(sc, seed);
  let s = g.state;
  const log: LoggedEvent[] = [];
  for (const a of fixtureActions(g.engine, s, id)) {
    const t = g.engine.submit(s, a);
    s = t.state;
    log.push(...t.events);
  }
  const bed = { engine: g.engine, state: s, log };
  cache.set(key, bed);
  return bed;
}
const mortarBed = () => position(ASL_TESTBED_NIGHT_SCENARIO, 'night-mortar-ir', 'night-web');
// A seed whose Access draw is black (E1.931: the IR Fire Mission goes on to its IR).
const obaBed = () => position(ASL_TESTBED_NIGHT_SCENARIO, 'night-oba-ir', 'a');
const planeBed = () => position(ASL_TESTBED_BARRAGE_SCENARIO, 'plane-sight', 'plane-web');

const submit = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.submit(s, { ...a, side: d.owner, decisionId: d.id } as Action);
};
const checker = (engine: Engine, s: GameState) => (a: Record<string, unknown>) => engine.validate(s, { ...a, side: engine.currentDecision(s)!.owner, decisionId: engine.currentDecision(s)!.id } as Action);
const flat = (items: WheelItem[]): [string, boolean, string][] => items.flatMap((i) => (i.kind === 'group' ? flat(i.children) : [[i.label, i.kind === 'action' && !!i.disabled, i.hint ?? ''] as [string, boolean, string]]));
const holderHex = (s: GameState, weapon: string) => {
  const w = s.pieces[weapon]!;
  const by = s.pieces[(w.loc as { by: string }).by]!;
  return (by.loc as { hex: HexId }).hex;
};
const mortarOf = (s: GameState) => Object.values(s.pieces).find((p) => p.side === 'ru' && p.loc.kind === 'held' && /MTR/.test(p.defId))!.id;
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
});
afterEach(() => {
  reactAct(() => root?.unmount());
  root = null;
  seen = null;
  vi.useRealTimers();
});

/** The beats `a` plays on `viewer`'s screen, from the events that seat is sent. */
function beatsOn(bed: Bed, a: Record<string, unknown>, viewer: SideId, level: 'full' | 'off' = 'full') {
  reactAct(() => root?.unmount());
  root = createRoot(document.createElement('div'));
  const { engine, state, log } = bed;
  reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer, level })));
  const t = submit(engine, state, a);
  const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
  reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level })));
  reactAct(() => vi.advanceTimersByTime(level === 'off' ? 100 : 60_000));
  return { t, plays: seen!.oba };
}

/** A layer as a seat's screen draws it, `plays` played. */
function draw(engine: Engine, s: GameState, mySide: SideId, plays: ObaPlay[] = [], level: 'full' | 'off' = 'full', ran: Record<string, unknown>[] = []) {
  const host = document.createElement('div');
  const r = createRoot(host);
  const pane = createRef<HTMLDivElement>();
  (pane as MutableRefObject<HTMLDivElement | null>).current = document.createElement('div');
  const hooks: MutableRefObject<ObaLiveHooks | null> = { current: null };
  const env = engine.env(redactState(engine, s, mySide));
  const toClient = toClientFor(engine, s);
  reactAct(() =>
    r.render(
      createElement('div', null, [
        createElement(NightLayer, { key: 'n', env, paneRef: pane, level, plays, viewer: mySide, toClient }),
        createElement(ObaLayer, { key: 'o', env, paneRef: pane, level, plays, mySide, toClient, hooks, check: checker(engine, s), run: (a) => ran.push(a) }),
      ]),
    ),
  );
  return { host, hooks, done: () => reactAct(() => r.unmount()) };
}

describe('the IR on the wheel (E1.931)', () => {
  it("the mortar's manning unit offers Fire IR; once tried this phase it is greyed with the reason", () => {
    const { engine, state } = mortarBed();
    const env = engine.env(state);
    const w = mortarOf(state);
    const hex = holderHex(state, w);
    const items = flat(irMortarItems(env, 'ru', hex, () => {}));
    expect(items).toHaveLength(1);
    expect(items[0]![0]).toMatch(/^Fire IR \(.*\)…$/);
    expect(items[0]![1]).toBe(false);
    expect(items[0]![2]).toMatch(/E1\.931/);
    // No entry on another hex, nor for the side without the mortar.
    expect(irMortarItems(env, 'ge', hex, () => {})).toEqual([]);
    const a = engine.legalActions(state, 'ru').find((x) => x.type === IR_MORTAR_ACTION)!;
    const after = submit(engine, state, a).state;
    const again = flat(irMortarItems(engine.env(after), 'ru', hex, () => {}));
    expect(again[0]![1]).toBe(true);
    expect(again[0]![2]).toMatch(/already/);
  });

  it('the IR Fire Mission is declared with the Contact attempt, a second entry beside it; greyed once the attempt is made', () => {
    const { engine, state } = obaBed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-81')!;
    const obs = obaContactItems(env, 'ge', 'vE8', checker(engine, state), () => {});
    const ir = flat(obs).find(([l]) => /^Contact for an IR Fire Mission/.test(l))!;
    expect(def.ir).toBe(true);
    expect(ir[1]).toBe(false);
    expect(ir[2]).toMatch(/E1\.931/);
    const after = submit(engine, state, { type: OBA_CONTACT_ACTION, battery: 'ge-81', ir: true }).state;
    const again = flat(obaContactItems(engine.env(after), 'ge', 'vE8', checker(engine, after), () => {})).find(([l]) => /^Contact for an IR Fire Mission/.test(l));
    if (again) expect(again[1]).toBe(true);
  });

  it('with Access, the battery offers Fire IR and its AR is greyed with the IR reason', () => {
    const { engine, state } = obaBed();
    const t = submit(engine, state, { type: OBA_CONTACT_ACTION, battery: 'ge-81', ir: true });
    const env = engine.env(t.state);
    const st = batteryState(env, 'ge-81');
    expect(st.ir).toBeDefined();
    expect(st.access).toBe(true);
    const items = flat(obaMissionItems(env, 'ge', 'vE8', checker(engine, t.state), () => {}, () => {}, null, () => {}));
    expect(items.find(([l]) => l === 'Fire IR…')![1]).toBe(false);
    const ar = items.find(([l]) => /^Place an AR/.test(l));
    if (ar) {
      expect(ar[1]).toBe(true);
      expect(ar[2]).toMatch(/IR Fire Mission/);
    }
  });
});

describe('the IR pick on the map (E1.932)', () => {
  it('a hex only one method reaches is fired at once; where both reach, the method is asked, method 2 first', () => {
    const { engine, state } = mortarBed();
    const env = engine.env(state);
    const w = mortarOf(state);
    const pick: ObaPick = { battery: w, mode: 'mortarIr' };
    // The rules list each hex once (method 2 where it may be used); the pick offers every method the rules accept there.
    const legal = engine.legalActions(state, 'ru').filter((x) => x.type === IR_MORTAR_ACTION && x['weapon'] === w);
    expect(legal.length).toBeGreaterThan(0);
    for (const a of legal) expect(irMethodsAt(env, pick, String(a['hex']))).toContain(Number(a['method']));
    const two = legal.find((a) => a['method'] === 2)!;
    const three = legal.find((a) => a['method'] === 3)!;
    for (const a of [two, three]) {
      const methods = irMethodsAt(env, pick, String(a['hex']));
      const step = extraPickStep(env, pick, String(a['hex']));
      if (methods.length === 1) expect(step.submit).toEqual({ type: IR_MORTAR_ACTION, weapon: w, hex: a['hex'], method: a['method'] });
      else expect(step.next).toEqual({ ...pick, hex: a['hex'] });
    }
    // The method asked on the prompt: one button per method allowed there, method 2 first; a click fires it.
    const ran: Record<string, unknown>[] = [];
    const { host, hooks, done } = draw(engine, state, 'ru', [], 'full', ran);
    reactAct(() => hooks.current!.pick({ ...pick, hex: String(two['hex']) }));
    const buttons = [...host.querySelectorAll('button.ir-method')].map((b) => b.textContent);
    expect(buttons[0]).toBe('Method 2');
    expect(buttons).toEqual(irMethodsAt(env, pick, String(two['hex'])).map((m) => `Method ${m}`));
    reactAct(() => (host.querySelector('button.ir-method') as HTMLButtonElement).click());
    expect(ran).toEqual([{ type: IR_MORTAR_ACTION, weapon: w, hex: two['hex'], method: 2 }]);
    done();
    // A click on the map with the pick on: a method-3-only hex is fired at once.
    const ran3: Record<string, unknown>[] = [];
    const d3 = draw(engine, state, 'ru', [], 'full', ran3);
    reactAct(() => d3.hooks.current!.pick(pick));
    reactAct(() => void d3.hooks.current!.click(String(three['hex'])));
    expect(ran3).toEqual(irMethodsAt(env, pick, String(three['hex'])).length === 1 ? [{ type: IR_MORTAR_ACTION, weapon: w, hex: three['hex'], method: 3 }] : []);
    d3.done();
    // A hex neither method reaches: nothing is fired, the rules' reason given.
    const map = statics(env).map;
    const listed = new Set(legal.map((a) => String(a['hex'])));
    const off = [...map.hexes()].map((h) => h.id).find((h) => !listed.has(h))!;
    expect(extraPickStep(env, pick, off).why).toMatch(/E1\.932|C2\.25/);
  });
});

describe('the Observation Plane on the wheel and the map (E7.61)', () => {
  it('Observation Plane… on any hex starts with the edge, from an edge hex with the target; greyed once its TC is made', () => {
    const { engine, state } = planeBed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-plane')!;
    const edge = planeEdgeHexes(env, def)[0]!;
    const picks: ObaPick[] = [];
    const anywhere = planeSightItems(env, 'ge', 'uK4', (p) => picks.push(p));
    const onEdge = planeSightItems(env, 'ge', edge, (p) => picks.push(p));
    expect(flat(anywhere)[0]![1]).toBe(false);
    for (const i of [...anywhere, ...onEdge]) if (i.kind === 'action') i.onSelect();
    expect(picks[0]).toEqual({ battery: 'ge-plane', mode: 'planeEdge' });
    expect(picks[1]).toEqual({ battery: 'ge-plane', mode: 'planeTarget', edge });
    // The plane's Contact is not offered before a target is sighted (it has no hex yet).
    expect(flat(obaContactItems(env, 'ge', edge, checker(engine, state), () => {})).filter(([l]) => /Observation Plane/.test(l))).toEqual([]);
    const a = engine.legalActions(state, 'ge').find((x) => x.type === PLANE_SIGHT_ACTION)!;
    expect(extraPickStep(env, { battery: 'ge-plane', mode: 'planeTarget', edge: String(a['edge']) }, String(a['hex'])).submit).toEqual({ type: PLANE_SIGHT_ACTION, battery: 'ge-plane', edge: a['edge'], hex: a['hex'] });
    const after = submit(engine, state, a).state;
    const again = flat(planeSightItems(engine.env(after), 'ge', String(a['edge']), () => {}));
    expect(again[0]![1]).toBe(true);
    expect(again[0]![2]).toMatch(/E7\.|C1\./);
  });
});

describe('the owner moves the plane at will (E7.61)', () => {
  const MOVE = /^Move the Observation Plane \(.*\)…$/;
  it('once a hex is named: on the plane\'s hex in any phase, on the edge hexes in his fire phases; a click submits it', () => {
    const { engine, state } = planeBed();
    const env0 = engine.env(state);
    const def = obaBattery(env0, 'ge-plane')!;
    // No hex yet: only the Sighting TC's entry.
    expect(planeEdgeHexes(env0, def).flatMap((h) => flat(planeMoveItems(env0, 'ge', h, () => {})))).toEqual([]);
    // A Sighting TC that is neither Recalled nor Mistaken names its hex.
    const a = engine.legalActions(state, 'ge').find((x) => x.type === PLANE_SIGHT_ACTION)!;
    engine.forceDice(2, 2);
    const s = submit(engine, state, a).state;
    const env = engine.env(s);
    const now = planeHex(env, def)!;
    expect(now).toBe(a['edge']);
    const other = planeEdgeHexes(env, def).find((h) => h !== now)!;
    for (const hex of [now, other]) {
      const picks: ObaPick[] = [];
      const items = planeMoveItems(env, 'ge', hex, (p) => picks.push(p));
      expect(flat(items)).toEqual([[expect.stringMatching(MOVE), false, expect.stringMatching(/E7\.61/)]]);
      for (const i of items) if (i.kind === 'action') i.onSelect();
      expect(picks).toEqual([{ battery: 'ge-plane', mode: 'planeMove' }]);
    }
    // Not on a hex off the edge; never for the opponent.
    expect(planeMoveItems(env, 'ge', 'uK4', () => {})).toEqual([]);
    expect(planeMoveItems(env, 'ru', now, () => {})).toEqual([]);
    const pick = { battery: 'ge-plane', mode: 'planeMove' as const };
    expect(extraPickOpen(env, pick)).toBe(true);
    expect(extraPickPrompt(env, pick).title).toBe('Observation Plane: move it');
    // The hexes ringed are the Known enemy units'.
    const enemy = new Set(Object.values(s.pieces).filter((p) => p.side === 'ru' && p.loc.kind === 'hex').map((p) => (p.loc as { hex: HexId }).hex));
    expect(planeMoveGoals(env, pick).length).toBeGreaterThan(0);
    for (const h of planeMoveGoals(env, pick)) expect(enemy.has(h)).toBe(true);
    expect(extraPickStep(env, pick, now).why).toMatch(/already observes/);
    const step = extraPickStep(env, pick, other);
    expect(step.submit).toEqual({ type: PLANE_EDGE_ACTION, battery: 'ge-plane', edge: other });
    expect(checker(engine, s)(step.submit!)).toBeNull();
    const t = submit(engine, s, step.submit!);
    expect(planeHex(engine.env(t.state), def)).toBe(other);
    expect(batteryState(engine.env(t.state), 'ge-plane').plane?.sighted?.hex).toBe(a['hex']);
    const log = describeEvents(engine.env(t.state), t.events.map((e, i) => ({ ...e, seq: i + 1 })) as LoggedEvent[]).map((l) => l.text);
    expect(log.join('\n')).toMatch(/the Observation Plane now observes from .*\(E7\.61\)/);
    // Out of his fire phases: on the plane's hex only.
    let m = t.state;
    for (let i = 0; i < 20 && m.phase === 'PFPh'; i++) m = submit(engine, m, engine.legalActions(m, 'ge').find((x) => x.type === 'endPhase')!).state;
    expect(m.phase).toBe('MPh');
    expect(flat(planeMoveItems(engine.env(m), 'ge', other, () => {}))).toHaveLength(1);
    expect(planeMoveItems(engine.env(m), 'ge', now, () => {})).toEqual([]);
  });
  it('during the opponent\'s Mistaken Attack: greyed with the E7.62 reason on the plane\'s hex', () => {
    const { engine, state } = position(ASL_TESTBED_BARRAGE_SCENARIO, 'plane-mistake-correct', 'plane-web');
    const env = engine.env(state);
    const rows = flat(planeMoveItems(env, 'ge', planeHex(env, obaBattery(env, 'ge-plane')!)!, () => {}));
    expect(rows).toEqual([[expect.stringMatching(MOVE), true, expect.stringMatching(/E7\.62/)]]);
  });
});

describe('the Mistaken Attack\'s Correction on the wheel and the map (E7.62)', () => {
  const bed = () => position(ASL_TESTBED_BARRAGE_SCENARIO, 'plane-mistake-correct', 'plane-web');
  it('the Russian, on the FFE: "Correct the Mistaken Attack FFE…" starts the pick; leave and Cancel greyed with E7.62', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-plane')!;
    expect(obaDirector(env, def)).toBe('ru');
    const hex = batteryState(env, 'ge-plane').ffe!.at.hex!;
    const picks: ObaPick[] = [];
    const items = obaMissionItems(env, 'ru', hex, checker(engine, state), () => {}, (p) => picks.push(p), null, () => {});
    const rows = flat(items);
    expect(rows.find(([l]) => l === 'Correct the Mistaken Attack FFE…')).toEqual(['Correct the Mistaken Attack FFE…', false, expect.stringMatching(/E7\.62/)]);
    expect(rows.find(([l]) => l === 'Leave the FFE')).toEqual(['Leave the FFE', true, expect.stringMatching(/E7\.62/)]);
    expect(rows.find(([l]) => l === 'Cancel the FFE')).toEqual(['Cancel the FFE', true, expect.stringMatching(/E7\.62/)]);
    const walk = (xs: WheelItem[]): void => xs.forEach((i) => (i.kind === 'group' ? walk(i.children) : i.kind === 'action' && i.label === 'Correct the Mistaken Attack FFE…' ? i.onSelect() : undefined));
    walk(items);
    expect(picks).toEqual([{ battery: 'ge-plane', mode: 'correct' }]);
    expect(correctIllegal(env, 'ru', 'ge-plane', null)).toBeNull();
  });
  it('the plane\'s owner sees it on his wheel, every entry greyed (the opponent directs it, in his phase)', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const hex = batteryState(env, 'ge-plane').ffe!.at.hex!;
    const rows = flat(obaMissionItems(env, 'ge', hex, (a) => engine.validate(state, { ...a, side: 'ge', decisionId: engine.currentDecision(state)!.id } as Action), () => {}, () => {}, null, () => {}));
    expect(rows.length).toBeGreaterThan(0);
    for (const [, disabled, hint] of rows) {
      expect(disabled).toBe(true);
      expect(hint).toMatch(/opponent directs|decision|E7\.62/);
    }
  });
});

describe('the Mistaken Attack\'s controller moves the plane on the map (E7.61, E7.62)', () => {
  const bed = () => position(ASL_TESTBED_BARRAGE_SCENARIO, 'plane-mistake-correct', 'plane-web');
  const MOVE = 'Move the Observation Plane…';
  it('the Russian: "Move the Observation Plane…" on the FFE and on the plane\'s hex starts the edge pick; a click submits it', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const def = obaBattery(env, 'ge-plane')!;
    const now = planeHex(env, def)!;
    for (const hex of [batteryState(env, 'ge-plane').ffe!.at.hex!, now]) {
      const picks: ObaPick[] = [];
      const items = obaMissionItems(env, 'ru', hex, checker(engine, state), () => {}, (p) => picks.push(p), null, () => {});
      expect(flat(items).find(([l]) => l === MOVE)).toEqual([MOVE, false, expect.stringMatching(/E7\.62/)]);
      const walk = (xs: WheelItem[]): void => xs.forEach((i) => (i.kind === 'group' ? walk(i.children) : i.kind === 'action' && i.label === MOVE ? i.onSelect() : undefined));
      walk(items);
      expect(picks).toEqual([{ battery: 'ge-plane', mode: 'planeMove' }]);
    }
    const pick = { battery: 'ge-plane', mode: 'planeMove' as const };
    expect(extraPickOpen(env, pick)).toBe(true);
    expect(extraPickStep(env, pick, now).why).toMatch(/already observes/);
    expect(extraPickStep(env, pick, batteryState(env, 'ge-plane').ffe!.at.hex!).why).toMatch(/Friendly Board Edge/);
    // From the owner's hex some hexes the Correction may go to are Blind; the best edge sees more of them.
    const goals = mistakeCorrectionHexes(env, def);
    const edge = betterMistakeEdge(env, def)!;
    const blind = goals.find((h) => !planeSeesFrom(env, now, h) && planeSeesFrom(env, edge, h))!;
    expect(blind).toBeDefined();
    const step = extraPickStep(env, pick, edge);
    expect(step.submit).toEqual({ type: PLANE_EDGE_ACTION, battery: 'ge-plane', edge });
    expect(checker(engine, state)(step.submit!)).toBeNull();
    const after = submit(engine, state, step.submit!).state;
    const e2 = engine.env(after);
    expect(planeHex(e2, def)).toBe(edge);
    // His Correction AR in that hex now has the plane's LOS.
    const t = submit(engine, after, { type: OBA_CORRECT_ACTION, battery: 'ge-plane', hex: blind });
    expect(t.events.find((x) => x.type === 'asl.oba.ar')?.payload).toMatchObject({ hex: blind, los: true, obsHex: edge });
  });
  it('the plane\'s owner: the entry is greyed with the E7.62 reason', () => {
    const { engine, state } = bed();
    const env = engine.env(state);
    const hex = batteryState(env, 'ge-plane').ffe!.at.hex!;
    const rows = flat(obaMissionItems(env, 'ge', hex, (a) => engine.validate(state, { ...a, side: 'ge', decisionId: engine.currentDecision(state)!.id } as Action), () => {}, () => {}, null, () => {}));
    expect(rows.find(([l]) => l === MOVE)).toEqual([MOVE, true, expect.stringMatching(/opponent directs|E7\.62/)]);
  });
});

describe('the beats of night and the plane', () => {
  it("a mortar's IR: the same beats on both seats, of the rules' lengths; its rolls are never dice toasts", () => {
    const bed = mortarBed();
    const a = bed.engine.legalActions(bed.state, 'ru').find((x) => x.type === IR_MORTAR_ACTION)!;
    const kinds = (['ru', 'ge'] as const).map((v) => JSON.stringify(beatsOn(bed, a, v).plays.map((p) => [p.kind, p.len])));
    expect(kinds[0]).toBe(kinds[1]);
    const k = (JSON.parse(kinds[0]!) as [string, number][]).map((x) => x[0]);
    expect(k[0]).toBe('irUsage');
    expect(JSON.parse(kinds[0]!)[0][1]).toBe(OBA_BEAT_MS.irUsage.full);
    const { t } = beatsOn(bed, a, 'ru');
    expect(k).toEqual(t.events.flatMap((e) => obaBeatKinds(e)));
    for (const e of t.events.filter((x) => x.type === 'dice.rolled')) expect(isObaRoll(String((e.payload as { label?: string }).label))).toBe(true);
  });

  it('the Sighting TC: the same beats on both seats', () => {
    const bed = planeBed();
    const a = bed.engine.legalActions(bed.state, 'ge').find((x) => x.type === PLANE_SIGHT_ACTION)!;
    const kinds = (['ge', 'ru'] as const).map((v) => JSON.stringify(beatsOn(bed, a, v).plays.map((p) => [p.kind, p.len])));
    expect(kinds[0]).toBe(kinds[1]);
    expect(kinds[0]).toContain('planeSight');
  });

  it('effects Off: the Usage dr, a malfunction, the IR placed and the Sighting TC are told as toasts', () => {
    const { engine, state } = mortarBed();
    const w = mortarOf(state);
    const base = { type: '', start: performance.now(), len: 0, off: true as const };
    const plays: ObaPlay[] = [
      { ...base, id: 1, kind: 'irUsage', type: 'asl.ir.usage', payload: { side: 'ru', weapon: w, from: 'uE1', dr: 3, need: 4, ok: true } },
      { ...base, id: 2, kind: 'irMalf', type: 'asl.ir.malf', payload: { side: 'ru', weapon: w, from: 'uE1', dice: [6, 6], b: 12 } },
      { ...base, id: 3, kind: 'irFlare', type: 'asl.ir.fired', payload: { side: 'ru', weapon: w, from: 'uE1', method: 3, initial: 'uE7', dice: [2, 4], dir: 4, extent: 2, path: [], at: { q: 0, r: 0, s: 0, hex: 'uE9' }, lit: [], range: 6 } },
      { ...base, id: 4, kind: 'planeSight', type: 'asl.plane.sight', payload: { battery: 'ge-81', side: 'ge', edge: 'uA1', hex: 'uE1', dice: [3, 2], drm: -2, labels: [], need: 8, final: 3, passed: true } },
    ];
    const { host, done } = draw(engine, state, 'ge', plays, 'off');
    const text = [...host.querySelectorAll('.oba-off-toast')].map((x) => x.textContent).join('\n');
    expect(text).toMatch(/IR Usage dr made.*Usage dr 3, need ≤ 4/);
    expect(text).toMatch(/Malfunction: no IR.*6\+6 ≥ B12/);
    expect(text).toMatch(/IR in .*E9.*Method 3: DR 2\+4: 2 hexes/);
    expect(text).toMatch(/Target sighted about .*Sighting TC DR 3\+2 -2 = 3, need ≤ 8/);
    // No beat drawn on the map with effects Off.
    expect(host.querySelector('.night-plane')).toBeNull();
    done();
  });
});

describe('the night on the map (E1.1, E1.8, E1.923)', () => {
  it("each seat's darkness is drawn from its own units only; the IR and its Gunflash are on both maps", () => {
    const bed = mortarBed();
    const { engine, state } = bed;
    for (const side of ['ru', 'ge'] as const) {
      const env = engine.env(redactState(engine, state, side));
      const dark = darkHexes(env, side);
      // Every hex lit for the seat is within sight of one of its own units, by its own position.
      const own = Object.values(env.state.pieces).filter((p) => p.side === side && p.loc.kind === 'hex').map((p) => (p.loc as { hex: HexId }).hex);
      expect(own.length).toBeGreaterThan(0);
      for (const h of own) expect(dark.has(h)).toBe(false);
      for (const h of [...statics(env).map.hexes()].map((x) => x.id)) if (!dark.has(h)) expect(own.some((o) => withinSight(env, o, h))).toBe(true);
    }
    const a = engine.legalActions(state, 'ru').find((x) => x.type === IR_MORTAR_ACTION)!;
    const after = submit(engine, state, a).state;
    for (const side of ['ru', 'ge'] as const) {
      const env = engine.env(redactState(engine, after, side));
      const ext = nightExt(env);
      const { host, done } = draw(engine, after, side);
      expect(host.querySelectorAll('.night-marker[data-art="Gunflash"]').length).toBe((ext.flash ?? []).length);
      expect(host.querySelectorAll('.night-marker[data-art="IRred"]').length).toBe((ext.illum ?? []).filter((i) => i.hex).length);
      expect(host.querySelector('.night-nvr')?.textContent).toMatch(/NVR 3/);
      done();
    }
  });
});
