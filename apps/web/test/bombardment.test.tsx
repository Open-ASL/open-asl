// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act as reactAct, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Action, Engine, GameState, HexId, LoggedEvent, SideId } from '@asl/engine';
import { ASL_TESTBED_BOMBARDMENT_SCENARIO, fixtureActions, newGame } from '@asl/content';
import { BOMBARD_ACTION, OBA_AR_ACTION, OBA_BEAT_MS, currentObserver, obaBattery, redactState, statics } from '@asl/rules';
import type { GameFx } from '../src/fx/useGameFx';
import { useGameFx } from '../src/fx/useGameFx';
import { usePresentation } from '../src/game/presentation';
import { describeEvents } from '../src/game/describe';
import { obaMissionItems } from '../src/fx/oba/obaWheel';
import { ObaLayer } from '../src/fx/oba/ObaLayer';
import { bombardAreaName } from '../src/fx/oba/obaLabels';
import type { WheelItem } from '../src/board/ActionWheel';

const played: string[] = [];
vi.mock('../src/audio/engine', () => ({ playSfx: (name: string) => played.push(name) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * A Bombardment before play (ASLRB C1.8-C1.823) and Rocket OBA (C1.9) on screen: the beats every seat plays alike, the
 * barrage's bursts, the log, and the Rocket OBA battery's wheel entries.
 */

const SC = ASL_TESTBED_BOMBARDMENT_SCENARIO;
function position(id: string, seed = 'bombard-web') {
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

/** The toasts an effects-Off screen shows for `plays`. */
function offToasts(env: ReturnType<Engine['env']>, plays: GameFx['oba'], mySide: SideId): string[] {
  const host = document.createElement('div');
  const r = createRoot(host);
  reactAct(() => r.render(createElement(ObaLayer, { env, paneRef: createRef<HTMLDivElement>(), level: 'off', plays, mySide })));
  const out = [...host.querySelectorAll('.oba-off-toast')].map((x) => x.textContent ?? '');
  reactAct(() => r.unmount());
  return out;
}

/** Board u bombarded, played on `viewer`'s screen. */
function bombard(viewer: SideId | null, level: 'full' | 'fast' | 'off') {
  const { engine, state, log } = position('bombard-area');
  reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer, level })));
  const t = submit(engine, state, { type: BOMBARD_ACTION, area: 'u' });
  const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
  reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level })));
  return { engine, t, stream };
}

describe('the Bombardment on screen (C1.8-C1.823)', () => {
  it('the area, the six dr, the whistle, the barrage, the results: the same beats, as long, on every seat', () => {
    const kinds: string[] = [];
    for (const viewer of ['ge', 'ru', null] as const) {
      reactAct(() => root?.unmount());
      root = createRoot(document.createElement('div'));
      bombard(viewer, 'full');
      reactAct(() => vi.advanceTimersByTime(60_000));
      kinds.push(JSON.stringify(seen!.oba.map((p) => [p.kind, p.len])));
    }
    expect(new Set(kinds).size).toBe(1);
    expect(JSON.parse(kinds[0]!)).toEqual([
      ['bombardArea', OBA_BEAT_MS.bombardArea.full],
      ['bombardSpared', OBA_BEAT_MS.bombardSpared.full],
      ['bombardIncoming', OBA_BEAT_MS.bombardIncoming.full],
      ['bombardImpact', OBA_BEAT_MS.bombardImpact.full],
      ['bombardResult', OBA_BEAT_MS.bombardResult.full],
    ]);
    expect(played).toEqual(expect.arrayContaining(['oba.incoming', 'oba.barrage', 'oba.impact']));
    // Its dr are on the plate over the board, never dice toasts.
    expect(seen!.history.some((h) => /Bombardment/.test(h.label))).toBe(false);
  });

  it('the barrage bursts over the bombarded hexes only, never a spared one; none with effects Off', () => {
    const { t } = bombard('ge', 'full');
    reactAct(() => vi.advanceTimersByTime(60_000));
    const spared = t.events.find((e) => e.type === 'asl.bombard.spared')!.payload as { spared: HexId[]; attacked: HexId[] };
    const impact = seen!.oba.find((p) => p.kind === 'bombardImpact')!;
    expect(impact.payload['attacked']).toEqual(spared.attacked);
    const results = seen!.oba.find((p) => p.kind === 'bombardResult')!.payload['results'] as { hex: HexId }[];
    for (const r of results) expect(spared.spared).not.toContain(r.hex);
  });

  it('effects Off: the area, the six dr with the rows spared and the hexes hit are told as toasts', () => {
    const { engine, t } = bombard('ge', 'off');
    reactAct(() => vi.advanceTimersByTime(100));
    const plays = seen!.oba;
    expect(plays.every((p) => p.off)).toBe(true);
    const toasts = offToasts(engine.env(t.state), plays, 'ge');
    expect(toasts).toHaveLength(3);
    expect(toasts[0]).toMatch(new RegExp(`German Bombardment.*${bombardAreaName('u')}`));
    expect(toasts[1]).toMatch(/Rows .* spared.*Final dr( \d+){6}/);
    expect(toasts[2]).toMatch(/hexes hit/);
  });

  it('the log names the area, the dr and the rows spared, and each check this seat may see', () => {
    const { engine, t, stream } = bombard('ge', 'off');
    const text = describeEvents(engine.env(t.state), stream).map((l) => l.text).join('\n');
    expect(text).toMatch(new RegExp(`Bombardment by the German.*: ${bombardAreaName('u')} designated`));
    expect(text).toMatch(/Bombardment: the six dr are .*rows .* spared/);
    expect(text).toMatch(/Bombardment over: play begins/);
  });
});

describe('Rocket OBA on the wheel (C1.9)', () => {
  it('the Observer offers "Rocket FFE…"; the other Fire Missions greyed with the rule', () => {
    const { engine, state } = position('rocket-ar');
    const env = engine.env(state);
    const obs = currentObserver(env, obaBattery(env, 'ru-rkt')!)!;
    const hex = (obs.loc as { hex: HexId }).hex;
    const check = (a: Record<string, unknown>) => engine.validate(state, { ...a, side: 'ru', decisionId: engine.currentDecision(state)!.id } as Action);
    const items = flat(obaMissionItems(env, 'ru', hex, check, () => {}, () => {}, null, () => {}));
    expect(items.map(([l, d]) => [l, d])).toEqual([
      ['Rocket FFE…', false],
      ['Harassing Fire', true],
      ['SMOKE Concentration', true],
      ['WP Concentration', true],
    ]);
    for (const [, d, hint] of items.slice(1)) if (d) expect(hint).toMatch(/C1\.9/);
  });

  it('the AR becomes its FFE:1 at once: a rocket burst on each of 19 hexes, every seat alike', () => {
    const kinds: string[] = [];
    let logText = '';
    for (const viewer of ['ge', 'ru'] as const) {
      reactAct(() => root?.unmount());
      root = createRoot(document.createElement('div'));
      const { engine, state, log } = position('rocket-ar');
      const env = engine.env(state);
      const obs = (currentObserver(env, obaBattery(env, 'ru-rkt')!)!.loc as { hex: HexId }).hex;
      const map = statics(env).map;
      // A hex the Observer sees: without LOS the AR is removed (C1.3) and nothing is fired.
      const target = [...map.hexes()].map((h) => h.id).find((h) => map.distance(obs, h) === 4 && env.query('los.trace', { from: obs, to: h }, { clear: false }).clear && engine.validate(state, { type: OBA_AR_ACTION, battery: 'ru-rkt', hex: h, side: 'ru', decisionId: engine.currentDecision(state)!.id } as Action) === null)!;
      reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer, level: 'full' })));
      const t = submit(engine, state, { type: OBA_AR_ACTION, battery: 'ru-rkt', hex: target });
      const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
      reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level: 'full' })));
      reactAct(() => vi.advanceTimersByTime(60_000));
      kinds.push(JSON.stringify(seen!.oba.map((p) => [p.kind, p.len])));
      logText = describeEvents(engine.env(t.state), stream).map((l) => l.text).join('\n');
    }
    expect(new Set(kinds).size).toBe(1);
    // The log says why there is no Accuracy dr and no SR (C1.9).
    expect(logText).toMatch(/Rocket OBA has no Accuracy dr/);
    expect(logText).toMatch(/Rocket OBA places no SR/);
    const k = (JSON.parse(kinds[0]!) as [string][]).map((x) => x[0]);
    expect(k).not.toContain('srLand');
    expect(k).not.toContain('ffeImpact');
    expect(k.filter((x) => x === 'rocketImpact').length).toBeGreaterThan(7);
  });

  it('effects Off: the AR, the automatic Error and the rocket FFE are told as toasts', () => {
    const { engine, state, log } = position('rocket-ar');
    const env = engine.env(state);
    const obs = (currentObserver(env, obaBattery(env, 'ru-rkt')!)!.loc as { hex: HexId }).hex;
    const map = statics(env).map;
    const target = [...map.hexes()].map((h) => h.id).find((h) => map.distance(obs, h) === 4 && env.query('los.trace', { from: obs, to: h }, { clear: false }).clear && engine.validate(state, { type: OBA_AR_ACTION, battery: 'ru-rkt', hex: h, side: 'ru', decisionId: engine.currentDecision(state)!.id } as Action) === null)!;
    reactAct(() => root!.render(createElement(Screen, { engine, state, log, viewer: 'ru', level: 'off' })));
    const t = submit(engine, state, { type: OBA_AR_ACTION, battery: 'ru-rkt', hex: target });
    const stream = engine.redactTransition('ru', (x) => redactState(engine, x, 'ru'), state, t.events) as LoggedEvent[];
    reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer: 'ru', level: 'off' })));
    reactAct(() => vi.advanceTimersByTime(100));
    const text = offToasts(engine.env(t.state), seen!.oba, 'ru').join('\n');
    expect(text).toMatch(/Rocket OBA: no Accuracy dr, the Error DR always \(C1\.9\)/);
    expect(text).toMatch(/Rocket FFE:1 on .* resolved/);
  });
});
