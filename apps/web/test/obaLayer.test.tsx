// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act as reactAct, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Action, Engine, GameState, LoggedEvent, SideId } from '@asl/engine';
import { ASL_TESTBED_ARTILLERY_SCENARIO, fixtureActions, newGame } from '@asl/content';
import { OBA_BEAT_MS, OBA_CONTACT_ACTION, batteryState, obaContactOptions, redactState } from '@asl/rules';
import type { GameFx } from '../src/fx/useGameFx';
import { useGameFx } from '../src/fx/useGameFx';
import { usePresentation } from '../src/game/presentation';
import { describeEvents } from '../src/game/describe';
import { ObaLayer } from '../src/fx/oba/ObaLayer';
import { obaContactItems } from '../src/fx/oba/obaWheel';

const played: string[] = [];
vi.mock('../src/audio/engine', () => ({ playSfx: (name: string) => played.push(name) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/*
 * Offboard Artillery in play (ASLRB C1.2, C1.21, C1.63): the wheel's Contact entries, the beats a Contact and a Battery
 * Access draw play on every seat (each of its kind's length, the rules' table), the battery card, the draw at Full and at
 * Fast, the toasts at Off, and the log's lines.
 */

const SC = ASL_TESTBED_ARTILLERY_SCENARIO;
/** The T27 position before the German PFPh's first attack, and every event so far. */
function position(id = 'oba-call') {
  const g = newGame(SC, 'oba-web');
  let s = g.state;
  const log: LoggedEvent[] = [...(g as unknown as { events?: LoggedEvent[] }).events ?? []];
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
const unit = (s: GameState, side: string, def: string) => Object.values(s.pieces).find((p) => p.side === side && p.defId === def)!;
const hexOf = (s: GameState, id: string) => (s.pieces[id]!.loc as { hex: string }).hex;

describe('the wheel: calling a battery', () => {
  it('the Observer\'s hex offers Radio Contact; the Field Phone hex Field Phone Contact; greyed with the reason once the start has passed', () => {
    const { engine, state } = position();
    const env = engine.env(state);
    const l92 = unit(state, 'ge', 'ge.L92');
    const l81 = unit(state, 'ge', 'ge.L81');
    const check = (a: Record<string, unknown>) => engine.validate(state, { ...a, side: 'ge', decisionId: engine.currentDecision(state)!.id } as Action);
    const radio = obaContactItems(env, 'ge', hexOf(state, l92.id), check, () => {});
    expect(radio.map((i) => [i.label, i.kind === 'action' && i.disabled])).toEqual([['Radio Contact (German 105mm battery)', false]]);
    expect(radio[0]!.hint).toMatch(/DR ≤ 8/);
    expect(radio[0]!.hint).toMatch(/nor move in the MPh/);
    const phone = obaContactItems(env, 'ge', hexOf(state, l81.id), check, () => {});
    expect(phone.map((i) => i.label)).toEqual(['Field Phone Contact (German 81mm mortar battery)']);
    // Elsewhere, nothing; and never for the side that is not calling.
    expect(obaContactItems(env, 'ge', 'vA1', check, () => {})).toEqual([]);
    // Once the battery has had its attempt, the entry stays, greyed with the reason.
    engine.forceDice(6, 6);
    const t = submit(engine, state, { type: OBA_CONTACT_ACTION, battery: 'ge-105' });
    const check2 = (a: Record<string, unknown>) => engine.validate(t.state, { ...a, side: 'ge', decisionId: engine.currentDecision(t.state)!.id } as Action);
    const after = obaContactItems(engine.env(t.state), 'ge', hexOf(t.state, l92.id), check2, () => {});
    expect(after.map((i) => [i.label, i.kind === 'action' && i.disabled, i.hint])).toEqual([['Radio Contact (German 105mm battery)', true, expect.stringMatching(/already had its Contact attempt this phase/)]]);
  });
  it('Maintenance with a FFE:1/2 onboard draws no Battery Access chit, and its hint says so (C1.21)', () => {
    const { engine, state } = position('oba-ffe2-waiting');
    const env = engine.env(state);
    const check = (a: Record<string, unknown>) => engine.validate(state, { ...a, side: 'ge', decisionId: engine.currentDecision(state)!.id } as Action);
    const o = obaContactOptions(env, 'ge').find((x) => batteryState(env, x.battery.id).ffe && x.hex)!;
    const items = obaContactItems(env, 'ge', o.hex!, check, () => {}).filter((i) => i.kind === 'action' && /Contact/.test(i.label));
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) {
      expect(i.hint).toMatch(/no Battery Access chit is drawn/);
      expect(i.hint).not.toMatch(/a Battery Access chit is drawn in front/);
    }
  });
  it('the Russians call the Offboard Observer\'s battery from its hex in the DFPh', () => {
    const { engine, state } = position('oba-offboard-observer');
    const env = engine.env(state);
    const check = (a: Record<string, unknown>) => engine.validate(state, { ...a, side: 'ru', decisionId: engine.currentDecision(state)!.id } as Action);
    const items = obaContactItems(env, 'ru', 'uGG5', check, () => {});
    expect(items.map((i) => [i.label, i.kind === 'action' && i.disabled])).toEqual([['Offboard Observer: call the Russian 76mm battery', false]]);
    expect(items[0]!.hint).toMatch(/automatic/);
  });
});

// ---------------------------------------------------------------- the beats

let seen: GameFx | null = null;
function Screen({ engine, state, log, viewer, level = 'full' }: { engine: Engine; state: GameState; log: LoggedEvent[]; viewer: SideId | null; level?: 'full' | 'fast' | 'off' }) {
  const present = usePresentation(engine, state, log, level === 'off', 0);
  const d = engine.currentDecision(present.state);
  seen = useGameFx(engine.env(state), log, d, level, viewer, present, 0);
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

/** The German 105mm battery called with `dice` (Contact DR, then the draw's two dice) and played on `viewer`'s screen. */
function call(viewer: SideId | null, level: 'full' | 'fast' | 'off', dice: number[], battery = 'ge-105', id = 'oba-call') {
  const { engine, state, log } = position(id);
  const seatLog = (l: LoggedEvent[]) => l.map((e) => ({ ...e }));
  reactAct(() => root!.render(createElement(Screen, { engine, state, log: seatLog(log), viewer, level })));
  engine.forceDice(...dice);
  const t = submit(engine, state, { type: OBA_CONTACT_ACTION, battery });
  const stream = engine.redactTransition(viewer, (x) => redactState(engine, x, viewer), state, t.events) as LoggedEvent[];
  reactAct(() => root!.render(createElement(Screen, { engine, state: t.state, log: [...log, ...stream], viewer, level })));
  return { engine, t, log: [...log, ...stream] };
}

describe('the beats of a Contact and a draw', () => {
  it('Full: the contact, the shuffle, the draw and the verdict, each of its kind\'s length; no dice toast; the radio and the chits heard', () => {
    call('ge', 'full', [3, 4, 1, 1]);
    reactAct(() => vi.advanceTimersByTime(20_000));
    expect(seen!.oba.map((p) => [p.kind, p.len])).toEqual([
      ['contact', OBA_BEAT_MS.contact.full],
      ['accessShuffle', OBA_BEAT_MS.accessShuffle.full],
      ['accessDraw', OBA_BEAT_MS.accessDraw.full],
      ['accessResult', OBA_BEAT_MS.accessResult.full],
    ]);
    // One after another on the presentation clock.
    const starts = seen!.oba.map((p) => p.start);
    for (let i = 1; i < starts.length; i++) expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(seen!.oba[i - 1]!.len - 1);
    expect(seen!.history.some((h) => /Radio Contact|Battery Access/.test(h.label))).toBe(false);
    expect(played).toEqual(expect.arrayContaining(['oba.radio', 'oba.chitShuffle', 'oba.chitDraw']));
  });
  it('Fast: the same beats at their Fast lengths', () => {
    call('ge', 'fast', [3, 4, 1, 1]);
    reactAct(() => vi.advanceTimersByTime(20_000));
    expect(seen!.oba.map((p) => p.len)).toEqual([OBA_BEAT_MS.contact.fast, OBA_BEAT_MS.accessShuffle.fast, OBA_BEAT_MS.accessDraw.fast, OBA_BEAT_MS.accessResult.fast]);
  });
  it('Off: told at once, marked for toasts', () => {
    call('ge', 'off', [3, 4, 1, 1]);
    reactAct(() => vi.advanceTimersByTime(100));
    expect(seen!.oba.every((p) => p.off)).toBe(true);
    expect(seen!.oba.map((p) => p.kind)).toEqual(['contact', 'accessShuffle', 'accessDraw', 'accessResult']);
  });
  it('every seat plays the same beats: the Russians see the German draw, the hidden phone Observer left out', () => {
    const kinds: string[] = [];
    for (const viewer of ['ge', 'ru', null] as const) {
      reactAct(() => root?.unmount());
      root = createRoot(document.createElement('div'));
      call(viewer, 'full', [3, 4, 2, 3], 'ge-81');
      reactAct(() => vi.advanceTimersByTime(20_000));
      kinds.push(JSON.stringify(seen!.oba.map((p) => [p.kind, p.len, p.payload['chit'] ?? null, p.payload['ok'] ?? null])));
      const observer = seen!.oba[0]!.payload['observer'];
      // The hidden Observer is told to his own side only: the opponent and a spectator see the draw, not who called it.
      if (viewer === 'ge') expect(observer).toBeTruthy();
      else expect(observer).toBeUndefined();
    }
    expect(new Set(kinds).size).toBe(1);
  });
});

describe('the battery card and the draw on screen', () => {
  it('Full: the card, then the Spotlight draw in the middle; Fast: the tray under the card; Off: a toast', () => {
    const { engine, state } = position();
    engine.forceDice(3, 4, 2, 3);
    const t = submit(engine, state, { type: OBA_CONTACT_ACTION, battery: 'ge-105' });
    const env = engine.env(t.state);
    const pane = createRef<HTMLDivElement>();
    const host = document.createElement('div');
    const r = createRoot(host);
    const plays = (level: 'full' | 'fast') => {
      let start = performance.now();
      return t.events
        .filter((e) => e.type === 'asl.oba.contact' || e.type === 'asl.oba.drawn')
        .flatMap((e) => (e.type === 'asl.oba.contact' ? (['contact'] as const) : (['accessShuffle', 'accessDraw', 'accessResult'] as const)).map((kind) => ({ e, kind })))
        .map(({ e, kind }, i) => {
          const len = OBA_BEAT_MS[kind][level];
          const p = { id: i, kind, type: e.type, payload: e.payload as Record<string, unknown>, start, len };
          start += len;
          return p;
        });
    };
    // Full, during the draw: the card and the Spotlight.
    const full = plays('full');
    reactAct(() => r.render(createElement(ObaLayer, { env, paneRef: pane, level: 'full', plays: full, mySide: 'ge' })));
    reactAct(() => vi.advanceTimersByTime(OBA_BEAT_MS.contact.full + OBA_BEAT_MS.accessShuffle.full + 300));
    expect(host.querySelector('.oba-card')).toBeTruthy();
    expect(host.querySelector('.oba-card .oc-name')!.textContent).toBe('German 105mm battery');
    expect(host.querySelector('.ocd-a')).toBeTruthy();
    // Fast: the tray.
    const fast = plays('fast');
    reactAct(() => r.render(createElement(ObaLayer, { env, paneRef: pane, level: 'fast', plays: fast, mySide: 'ge' })));
    reactAct(() => vi.advanceTimersByTime(OBA_BEAT_MS.contact.fast + OBA_BEAT_MS.accessShuffle.fast + 200));
    expect(host.querySelector('.ocd-a')).toBeNull();
    expect(host.querySelector('.ocd-tray')).toBeTruthy();
    // Off: a toast for the Contact and one for the chit, red here (no Access).
    const off = plays('fast').map((p) => ({ ...p, start: performance.now(), len: 0, off: true as const }));
    reactAct(() => r.render(createElement(ObaLayer, { env, paneRef: pane, level: 'off', plays: off, mySide: 'ru' })));
    const toasts = [...host.querySelectorAll('.oba-off-toast')].map((x) => x.textContent);
    expect(toasts).toHaveLength(2);
    expect(toasts[0]).toMatch(/CONTACT/);
    expect(toasts[1]).toMatch(/NO ACCESS/);
    reactAct(() => r.unmount());
  });
  it('a beat that names no Observer (a SR or FFE) shows the one holding Contact on his own side\'s card (C1.2)', () => {
    const { engine, state } = position();
    engine.forceDice(3, 4, 2, 3);
    const t = submit(engine, state, { type: OBA_CONTACT_ACTION, battery: 'ge-105' });
    const env = engine.env(t.state);
    const holder = batteryState(env, 'ge-105').observer;
    expect(holder).toBeTruthy();
    const contact = t.events.find((e) => e.type === 'asl.oba.contact')!;
    const named = { ...(contact.payload as Record<string, unknown>) };
    const bare = { battery: 'ge-105' };
    const host = document.createElement('div');
    const r = createRoot(host);
    const shown = (payload: Record<string, unknown>) => {
      const play = { id: 1, kind: 'contact' as const, type: contact.type, payload, start: performance.now(), len: OBA_BEAT_MS.contact.full };
      reactAct(() => r.render(createElement(ObaLayer, { env, paneRef: createRef<HTMLDivElement>(), level: 'full', plays: [play], mySide: 'ge' })));
      reactAct(() => vi.advanceTimersByTime(300));
      return [host.querySelector('.oc-obs-name')?.textContent, host.querySelector('.oc-obs-hex')?.textContent];
    };
    const withObserver = shown(named);
    expect(withObserver[0]).not.toBe('unseen');
    expect(shown(bare)).toEqual(withObserver);
    reactAct(() => r.unmount());
  });
});

describe('the log', () => {
  it('tells the Contact DR, the chit drawn and a voluntary loss, without the draw\'s dice', () => {
    const { engine, state } = position();
    engine.forceDice(3, 4, 1, 1);
    const t = submit(engine, state, { type: OBA_CONTACT_ACTION, battery: 'ge-105' });
    const lines = describeEvents(engine.env(t.state), t.events.map((e, k) => ({ ...e, seq: k + 1 })) as LoggedEvent[]).map((l) => l.text);
    expect(lines).toEqual(expect.arrayContaining([expect.stringMatching(/^German 105mm battery: .* makes a Radio Contact DR 7, need ≤ 8: Contact$/), 'German 105mm battery: Battery Access chit drawn: black, Access (C1.21)']));
    expect(lines.some((l) => /Battery Access draw/.test(l))).toBe(false);
  });
  it('names one hex in the singular, a Creeping Barrage\'s one-die error, a SR left unconverted and a Mistaken Attack (C1.31, C1.332, E1.932, E7.62, E12.74)', () => {
    const { engine, state } = position();
    const env = engine.env(state);
    const b = 'ge-105';
    const at = { hex: 'yM5' };
    const ev = (type: string, payload: Record<string, unknown>, seq = 1) => ({ seq, type, payload }) as unknown as LoggedEvent;
    const line = (e: LoggedEvent) => describeEvents(env, [e]).map((l) => l.text).join(' | ');
    expect(line(ev('asl.oba.error', { battery: b, dice: [1, 4], extent: 1, to: at }))).toMatch(/: 1 hex toward hexside 4, to y?M5 \(C1\.31\)$/);
    expect(line(ev('asl.oba.error', { battery: b, dice: [3, 4], extent: 3, to: at }))).toMatch(/: 3 hexes toward hexside 4/);
    const creep = line(ev('asl.oba.error', { battery: b, dice: [5], extent: 1, to: at }));
    expect(creep).toMatch(/Error dr 5: one hex toward hexside 5, to y?M5 \(E12\.74\)$/);
    expect(creep).not.toMatch(/undefined/);
    expect(line(ev('asl.oba.sr', { battery: b, at, convert: true, mission: 'he', convertBarred: true }))).toMatch(/stays a SR.*\(C1\.332, C1\.333\)$/);
    expect(line(ev('asl.oba.sr', { battery: b, at, convert: true, mission: 'he' }))).toMatch(/the SR lands in y?M5$/);
    expect(line(ev('asl.oba.ffe', { battery: b, at, from: 'direct', type: 'he', stage: 1, mistaken: true }))).toMatch(/a Mistaken Attack with no SR \(E7\.62\)$/);
    expect(line(ev('asl.oba.ffe', { battery: b, at, from: 'direct', type: 'he', stage: 1 }))).toMatch(/Pre-Registered/);
    expect(line(ev('asl.oba.removed', { battery: b, off: [], why: 'mistaken' }))).toMatch(/Mistaken Attack's FFE:C is removed.*\(E7\.62\)$/);
    expect(line(ev('asl.ir.fired', { battery: b, method: 2, initial: 'yM5', dice: [2, 3], extent: 1, at: { hex: 'yM6' } }))).toMatch(/: 1 hex to y?M6 \(E1\.932\)$/);
    expect(line(ev('asl.ir.fired', { battery: b, method: 2, initial: 'yM5', dice: [2, 3], extent: 2, at: { hex: 'yM7' } }))).toMatch(/: 2 hexes to y?M7/);
  });
});
