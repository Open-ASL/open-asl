// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { newGame, SK_S7 } from '@asl/content';
import { piecesToPlace, swHeldBy } from '@asl/rules';
import type { Session } from '../src/game/session';

interface Board {
  onHexContextMenu(hex: string, at: { x: number; y: number }): void;
  onHexHover(hex: string, at: { x: number; y: number }): void;
  overlay: { selectedPieces: Set<string>; controls?: { id: string; onClick(): void }[] };
  onHexClick(hex: string, event: { shift: boolean; ctrl: boolean }): void;
  onDropPiece(hex: string, id: string): void;
}
let board: Board;
vi.mock('../src/board/BoardView', () => ({
  BoardView: (props: Board) => { board = props; return null; },
}));
const { GameScreen } = await import('../src/GameScreen');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

async function mountSetup(scenario = SK_S7) {
  const { engine, state } = newGame(scenario, 'inspect');
  const units = piecesToPlace(engine.env(state), engine.currentDecision(state)!);
  const sendFocus = vi.fn();
  const session: Session = {
    engine, state, mySide: units[0]!.side, sendFocus, log: [], actionCount: 0, replayError: null,
    undo: () => {}, canUndo: false, act: () => null, check: () => null,
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(() => root.unmount());
    host.remove();
  });
  await act(() => root.render(<GameScreen scenario={scenario} session={session} viewKey="inspect" onQuit={() => {}} />));
  const click = (hex: string) => act(() => board.onHexClick(hex, { shift: false, ctrl: false }));
  const drop = (hex: string, id: string) => act(() => board.onDropPiece(hex, id));
  return { host, units, state, sendFocus, click, drop };
}

it('S7 keeps the inspected hex in sync with setup clicks, tray picks and drops without sharing focus', async () => {
  const { host, units, state, sendFocus, click, drop } = await mountSetup();
  const squad = units.find(p => swHeldBy(state, p.id).length)!;
  const lmg = swHeldBy(state, squad.id)[0]!;
  const inspected = () => host.querySelector('.inspector h3')?.textContent;
  click('zN7');
  expect(inspected()).toContain('N7');
  // A rejected LMG drop on an empty hex leaves the previous inspection alone.
  drop('zM7', lmg.id);
  expect(inspected()).toContain('N7');
  drop('zM7', squad.id);
  expect(inspected()).toContain('M7');
  click('zN7');
  drop('zM7', lmg.id);
  expect(inspected()).toContain('M7');
  click('zN7');
  expect(inspected()).toContain('N7');
  click('zM7');
  expect(inspected()).toContain('M7');
  expect(board.overlay.selectedPieces).toEqual(new Set([squad.id, lmg.id]));
  click('zM7'); // Cycle to the LMG, then clear the pickup.
  expect(board.overlay.selectedPieces).toEqual(new Set([lmg.id]));
  click('zM7');
  expect(board.overlay.selectedPieces.size).toBe(0);
  expect(inspected()).toContain('M7');
  click('zN7');
  expect(inspected()).toContain('N7');
  act(() => host.querySelector<HTMLButtonElement>('.tray-counter.placed')!.click());
  expect(inspected()).toContain('M7');
  click('zN7');
  expect(inspected()).toContain('N7');
  expect(sendFocus).toHaveBeenCalledWith(null);
  expect(sendFocus.mock.calls.every(([hex]) => hex === null)).toBe(true);
});

it('clears the setup vehicle highlight on Escape or when switching to another counter', async () => {
  const scenario = {
    ...SK_S7,
    forces: SK_S7.forces.map(f => f.side === 'ge' ? { ...f, units: [{ def: 'ge.pzivh', count: 1 }, { def: 'ge.468', count: 1 }] } : f),
  };
  const { host, units, click, drop } = await mountSetup(scenario);
  const tank = units.find(p => p.defId === 'ge.pzivh')!;
  const squad = units.find(p => p.defId === 'ge.468')!;
  for (const hex of ['zM7', 'zN7']) {
    drop(hex, tank.id);
    expect(board.overlay.selectedPieces.has(tank.id)).toBe(true);
    const face = board.overlay.controls!.find(c => c.id === 'face-2')!;
    expect(face).toBeDefined();
    if (hex === 'zN7') act(() => face.onClick());
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(board.overlay.selectedPieces.size).toBe(0);
    expect(board.overlay.controls?.some(c => c.id.startsWith('face-'))).toBeFalsy();
    expect(host.querySelector('.tray-counter.placed')).toBeTruthy();
  }
  // Continue setup without pressing Escape between the tank and the squad.
  drop('zM7', tank.id);
  act(() => board.overlay.controls!.find(c => c.id === 'face-2')!.onClick());
  act(() => host.querySelector<HTMLButtonElement>('.tray-counter:not(.placed)')!.click());
  expect(board.overlay.selectedPieces).toEqual(new Set([squad.id]));
  click('zN7');
  expect(board.overlay.selectedPieces.size).toBe(0);
  click('zM7');
  expect(board.overlay.selectedPieces).toEqual(new Set([tank.id]));
  click('zM6');
  click('zN7');
  expect(board.overlay.selectedPieces).toEqual(new Set([squad.id]));
  drop('zM7', tank.id);
  drop('zN6', squad.id);
  expect(board.overlay.selectedPieces.size).toBe(0);
});

it.each([false, true])('Escape dismisses the setup wheel and stack card before releasing the counter (pinned %s)', async (pinned) => {
  const { host, units, drop, click } = await mountSetup();
  const id = units.find(p => p.defId === 'ge.468')?.id ?? units[0]!.id;
  drop('zM7', id);
  click('zM7');
  const escape = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  const at = { x: 300, y: 300 };
  act(() => board.onHexContextMenu('zM7', at));
  expect(document.querySelector('.aw-backdrop')).toBeTruthy();
  escape();
  expect(document.querySelector('.aw-backdrop')).toBeNull();
  expect(board.overlay.selectedPieces.has(id)).toBe(true);
  vi.useFakeTimers();
  try {
    act(() => board.onHexHover('zM7', at));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(host.querySelector('.stack-peek')).toBeTruthy();
    if (pinned) {
      act(() => { host.querySelector('.stack-peek li button')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
      expect(document.querySelector('.aw-backdrop')).toBeTruthy();
    }
    escape();
    expect(host.querySelector('.stack-peek')).toBeNull();
    expect(board.overlay.selectedPieces.has(id)).toBe(true);
    escape();
    expect(board.overlay.selectedPieces.size).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
