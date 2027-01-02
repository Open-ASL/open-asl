// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { fixtureActions, newGame, scenarioById } from '@asl/content';
import type { Action } from '@asl/engine';
import type { BoardOverlay } from '../src/board/BoardView';
import type { Session } from '../src/game/session';
import { surrenderClick, surrenderHover, surrenderView } from '../src/game/prisoners';

let overlay: BoardOverlay;
vi.mock('../src/board/BoardView', () => ({
  BoardView: (props: { overlay: BoardOverlay }) => {
    overlay = props.overlay;
    return <div />;
  },
}));
const { GameScreen } = await import('../src/GameScreen');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const host = document.createElement('div');
afterEach(() => {
  host.remove();
  localStorage.removeItem('asl.sideCollapsed');
});

// Two eligible guards in the same hex. Choosing a particular counter matters (A20.51).
async function showSurrender() {
  const scenario = scenarioById('asl-testbed-prisoners')!;
  const { engine, state: start } = newGame(scenario, 'fixture-test', { los: 'grid' });
  let state = start;
  for (const a of fixtureActions(engine, start, 'pw-rout-surrender'))
    state = engine.submit(state, a).state;
  const leader = Object.values(state.pieces).find((p) => p.defId === 'ge.L80')!;
  state = {
    ...state,
    pieces: {
      ...state.pieces,
      [leader.id]: { ...leader, loc: { kind: 'hex', hex: 'uQ10' }, tags: {} },
    },
  };
  const decision = engine.currentDecision(state)!;
  const check: Session['check'] = (a) =>
    engine.validate(state, { ...a, side: decision.owner, decisionId: decision.id } as Action);
  const submit = vi.fn(check);
  const session: Session = {
    engine,
    state,
    log: [],
    undo: () => {},
    canUndo: false,
    actionCount: 1,
    replayError: null,
    check,
    act: submit,
  };
  localStorage.setItem('asl.sideCollapsed', '1');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(() =>
    root.render(
      <GameScreen scenario={scenario} session={session} viewKey="surrender" onQuit={() => {}} />,
    ),
  );
  return { root, submit, leader, view: surrenderView(engine.env(state), decision)! };
}

it('highlights the two hexes without badges and lets the player choose either guard in Orders', async () => {
  const { root, submit, leader, view } = await showSurrender();
  try {
    for (const hex of ['uP10', 'uQ10']) {
      expect(overlay.highlights?.has(hex)).toBe(true);
      expect(overlay.badges?.filter((b) => b.hex === hex)).toEqual([]);
    }
    expect(surrenderClick(view, 'uQ10')).toBeNull();
    expect(surrenderHover(view, 'uQ10')?.text).toMatch(/choose a guard/i);
    expect(host.querySelector('.side.collapsed')).toBeNull();
    const panel = host.querySelector('.surrender-panel')!;
    expect(panel.textContent).toContain('Russian 4-4-7 in P10');
    expect(panel.textContent).not.toMatch(/US#|Free as/);
    const guards = [...panel.querySelectorAll<HTMLButtonElement>('.surrender-guard')];
    expect(guards).toHaveLength(2);
    expect(guards.every((g) => g.textContent?.includes('Q10'))).toBe(true);
    await act(() => guards.find((g) => g.textContent?.includes('8-0'))!.click());
    expect(submit).toHaveBeenCalledWith({
      type: 'surrender.accept',
      to: leader.id,
      units: view.units,
    });
    expect(submit).toHaveReturnedWith(null);
  } finally {
    await act(() => root.unmount());
  }
});

it('explains No Quarter and allows cancellation before refusing', async () => {
  const { root, submit } = await showSurrender();
  try {
    const refuse = host.querySelector<HTMLButtonElement>('.surrender-refuse')!;
    await act(() => refuse.click());
    const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog().textContent).toMatch(/eliminat.*No Quarter/i);
    await act(() =>
      [...dialog().querySelectorAll('button')].find((b) => b.textContent === 'Cancel')!.click(),
    );
    expect(submit).not.toHaveBeenCalled();
    await act(() => refuse.click());
    await act(() => dialog().querySelector<HTMLButtonElement>('button.danger')!.click());
    expect(submit).toHaveBeenCalledWith({ type: 'surrender.refuse' });
  } finally {
    await act(() => root.unmount());
  }
});
