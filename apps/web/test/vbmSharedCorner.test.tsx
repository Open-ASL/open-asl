// @vitest-environment jsdom
import { act as reactAct } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { Action, Engine, GameState } from '@asl/engine';
import { fixtureActions, newGame, scenarioById } from '@asl/content';
import { cornerOffset, type ScenarioDef } from '@asl/rules';
import type { Session } from '../src/game/session';
import { insetSharedCorners, SHARED_CORNER_INSET } from '../src/board/cornerHandles';

/*
 * ASLRB D2.3: a vehicle may bypass the obstacle of the hex it enters along a hexside of that hex. Where two hexes meet
 * at the corner that would be the CAFP, the VBM step into each (bypassing its own obstacle) has its handle on that one
 * map point. Both must be choosable. Each handle is drawn a little way in toward its own hex. The hover and confirmation
 * show the cost for a single route, keeping the neighbouring handles readable.
 */

type Control = { id: string; hex: string; corner?: number; tag?: string; glyph: string; inset?: number; hint?: string; onClick(): void };
const board: { overlay: { controls?: Control[] } | null } = { overlay: null };
vi.mock('../src/board/BoardView', () => ({
  BoardView: (props: { overlay: { controls?: Control[] } }) => {
    board.overlay = props.overlay;
    return <div />;
  },
}));
const { GameScreen } = await import('../src/GameScreen');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });

it('handles of two hexes on one corner are each drawn in toward their own hex; others stay on their corner', () => {
  const at = (hex: string, k: number) => (hex === 'a' ? [{ x: 0, y: 0 }, { x: 10, y: 0 }][k]! : [{ x: 0, y: 0 }, { x: 20, y: 0 }][k]!);
  const out = insetSharedCorners(
    [
      { id: '1', hex: 'a', corner: 0, glyph: 'B', tone: 'turret', onClick() {} },
      { id: '2', hex: 'b', corner: 0, glyph: 'B', tone: 'turret', onClick() {} },
      { id: '3', hex: 'a', corner: 1, glyph: 'B', tone: 'turret', onClick() {} },
    ] as never,
    at as never,
  );
  expect(out.map((c) => c.inset)).toEqual([SHARED_CORNER_INSET, SHARED_CORNER_INSET, undefined]);
});

async function showMove(scenario: ScenarioDef, engine: Engine, state: GameState) {
  const session: Session = {
    engine, state, log: [], undo: () => {}, canUndo: false, actionCount: 1, replayError: null,
    check: (a) => { const d = engine.currentDecision(state)!; return engine.validate(state, { ...a, side: d.owner, decisionId: d.id } as Action); },
    act: () => null,
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  cleanup = async () => { await reactAct(() => root.unmount()); host.remove(); };
  await reactAct(() => root.render(<GameScreen scenario={scenario} session={session} viewKey="bypass" onQuit={() => {}} />));
  return host;
}

it('shows numbered Infantry corners with the cost in the hint and the tap confirmation only', async () => {
  const scenario = scenarioById('asl-testbed-movement')!;
  const { engine, state } = newGame(scenario, 'corner-cost', { los: 'grid' });
  let s = state;
  for (const a of fixtureActions(engine, s, 'dash-bypass')) s = engine.submit(s, a).state;
  const unit = Object.values(s.pieces).find((p) => p.defId === 'ge.838')!;
  const d = engine.currentDecision(s)!;
  s = engine.submit(s, { type: 'move.start', units: [unit.id], side: d.owner, decisionId: d.id } as Action).state;
  const host = await showMove(scenario, engine, s);
  const corners = board.overlay!.controls!.filter((c) => c.id.startsWith('byp-'));
  expect(new Set(corners.map((c) => c.hex)).size).toBeGreaterThan(1);
  expect(corners.every((c) => !c.tag && /^\d+$/.test(c.glyph) && c.hint?.includes(' MF ('))).toBe(true);
  expect(host.querySelector('.bypass-confirm')).toBeNull();
  await reactAct(() => corners[0]!.onClick());
  const text = host.querySelector('.bypass-confirm span')!.textContent!;
  expect(text).toContain(' MF (');
  expect(corners[0]!.hint).toContain(text);
});

it('the KV-1 in uK1 may bypass vK10 or vJ10 round their shared corner: two handles, drawn apart', async () => {
  const scenario = scenarioById('asl-testbed-motion')!;
  const { engine, state: start } = newGame(scenario, 'vbm-shared-corner', { los: 'grid' });
  let s: GameState = start;
  for (const a of fixtureActions(engine, s, 'motion-russian')) s = engine.submit(s, a).state;
  const kv = Object.values(s.pieces).find((p) => p.defId === 'ru.KV1M41')!;
  expect(kv.loc).toMatchObject({ hex: 'uK1' });
  const d = engine.currentDecision(s)!;
  s = engine.submit(s, { type: 'vmove.start', vehicle: kv.id, side: d.owner, decisionId: d.id } as Action).state;
  for (let x = engine.currentDecision(s); x?.kind === 'firstFire'; x = engine.currentDecision(s)) s = engine.submit(s, { type: 'defPass', side: x.owner, decisionId: x.id } as Action).state;
  const legal = engine.legalActions(s, 'ru').filter((a) => a.type === 'move.step' && a['bypass']);
  expect(legal.map((a) => `${a['to']}/${(a['bypass'] as string[])[0]}`)).toEqual(expect.arrayContaining(['vK10/vJ10', 'vJ10/vK10']));
  await showMove(scenario, engine, s);
  const vbm = (board.overlay!.controls ?? []).filter((c) => c.id.startsWith('vbm-'));
  const k10 = vbm.find((c) => c.id.startsWith('vbm-vK10-'))!;
  const j10 = vbm.find((c) => c.id.startsWith('vbm-vJ10-'))!;
  expect(k10).toBeTruthy();
  expect(j10).toBeTruthy();
  expect(vbm.every((c) => !c.tag && c.hint?.includes(' MP ('))).toBe(true);
  // Named with the board letter (boards u and v): "Bypass vJ10 along vJ10-vK10, CAFP at the vJ10-…-vK10 corner".
  expect(j10.hint).toMatch(/^Bypass vJ10 along vJ10-vK10, CAFP at the vJ10-v[A-Z]+\d+-v[A-Z]+\d+ corner/);
  expect(k10.hint).toMatch(/^Bypass vK10 along vK10-vJ10, CAFP at the vK10-v[A-Z]+\d+-v[A-Z]+\d+ corner/);
  // The same map point, each drawn in toward its own hex: two different points on the screen.
  expect(k10.inset).toBe(SHARED_CORNER_INSET);
  expect(j10.inset).toBe(SHARED_CORNER_INSET);
  const ok = cornerOffset(k10.corner!);
  const oj = cornerOffset(j10.corner!);
  expect(Math.hypot(ok.x * SHARED_CORNER_INSET - oj.x * SHARED_CORNER_INSET, ok.y * SHARED_CORNER_INSET - oj.y * SHARED_CORNER_INSET)).toBeGreaterThan(5);
});
