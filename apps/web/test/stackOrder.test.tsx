// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act as reactAct, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { newGame, scenarioById } from '@asl/content';
import { CZ_DEF, CZ_DEF_ID } from '@asl/rules';
import { personnelStack } from '../src/board/stacking';
import { GE_VS_BR, RU_VS_GE, makeEngine } from '../../../packages/rules/test/fixtures';
import { StackPeek, stackIn } from '../src/board/StackPeek';
import { StackInspector } from '../src/panels/StackInspector';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The names of the counters a view lists, in the order it lists them. */
function rows(el: ReturnType<typeof createElement>, sel: string): string[] {
  const host = document.createElement('div');
  const root = createRoot(host);
  reactAct(() => root.render(el));
  const out = [...host.querySelectorAll(sel)].map((e) => e.textContent ?? '');
  reactAct(() => root.unmount());
  return out;
}

describe('stack views of a mixed stack (A12.11)', () => {
  it('keeps exposed broken units above a real concealment counter on the board and in the inspector (A12.11)', () => {
    const { engine, state } = makeEngine({
      scenario: RU_VS_GE,
      counters: { [CZ_DEF_ID]: CZ_DEF },
      pieces: [
        { id: 'a', def: 'ru.447', side: 'ru', hex: 'yK5', tags: { broken: true, dm: true } },
        { id: 'c', def: 'ru.L91', side: 'ru', hex: 'yK5', tags: { concealed: true } },
        { id: 'q', def: CZ_DEF_ID, side: 'ru', hex: 'yK5' },
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'yK8' },
      ],
    });
    const env = engine.env(state);
    const here = Object.values(state.pieces).filter((p) => p.loc.kind === 'hex' && p.loc.hex === 'yK5');
    expect(personnelStack(env, here).map((p) => p.id)).toEqual(['c', 'q', 'a']);
    expect(stackIn(env, 'yK5').map(({ piece }) => piece.id)).toEqual(['a', 'q', 'c']);
    const list = rows(createElement(StackInspector, { env, hex: 'yK5', selected: new Set(), onToggle: () => {} }), '.pieces > li');
    expect(list).toHaveLength(3);
    expect(list[0]).toMatch(/broken/i);
    expect(list[1]).toContain('?');
    expect(list[2]).toMatch(/9-1/);
  });
});

/*
 * SW were once listed under the unit carrying them. A SW belongs to the unit beneath it
 * (ASLRB A4.43), so every view of a stack reads from the top down with each SW above its holder.
 */
describe('stack views list a SW above the unit carrying it', () => {
  const { engine, state } = makeEngine({
    scenario: GE_VS_BR,
    pieces: [
      { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yK5' },
      { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'g1' },
      { id: 'g2', def: 'ge.467', side: 'ge', hex: 'yK5' },
      { id: 'mmg', def: 'ge.MMG', side: 'ge', heldBy: 'g2' },
    ],
  });
  const env = engine.env(state);
  const order = (names: string[]) => names.map((n) => (/LMG/.test(n) ? 'LMG' : /MMG/.test(n) ? 'MMG' : /-6-7/.test(n) ? '467' : '?'));

  it('in the Stack panel', () => {
    const list = order(rows(createElement(StackInspector, { env, hex: 'yK5', selected: new Set(), onToggle: () => {} }), '.pieces > li'));
    expect(list).toHaveLength(4);
    for (const sw of ['LMG', 'MMG']) expect(list[list.indexOf(sw) + 1]).toBe('467');
    expect(list[list.length - 1]).toBe('467');
  });

  it('in the hover card', () => {
    const list = order(rows(createElement(StackPeek, { env, hex: 'yK5', at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 } }), '.peek-row'));
    expect(list).toHaveLength(4);
    for (const sw of ['LMG', 'MMG']) expect(list[list.indexOf(sw) + 1]).toBe('467');
    expect(list[list.length - 1]).toBe('467');
  });
});

/*
 * A Gun Recovered by one of two leaders (ASLRB A4.43, A21.13): listed above its holder, the 9-1, and named as his, so the
 * 8-1 above it is not read as its holder.
 */
describe('a SMC-held Gun in a stack of two leaders', () => {
  const { engine, state } = makeEngine({
    scenario: GE_VS_BR,
    pieces: [
      { id: 'l9', def: 'ge.L91', side: 'ge', hex: 'yK5' },
      { id: 'l8', def: 'ge.L81', side: 'ge', hex: 'yK5' },
      { id: 'gun', def: 'ge.AT75L', side: 'ge', heldBy: 'l9', tags: { ca: 0 } },
    ],
  });
  const env = engine.env(state);

  it('in the Stack panel: the Gun directly above the 9-1 and named as held by him', () => {
    const list = rows(createElement(StackInspector, { env, hex: 'yK5', selected: new Set(), onToggle: () => {} }), '.pieces > li');
    const at = list.findIndex((n) => /75L AT Gun/.test(n));
    expect(list[at + 1]).toMatch(/9-1 leader/);
    expect(list[at]).toMatch(/held by the 9-1 leader.* below/);
  });

  it('in the hover card: the Gun\'s row names the SMC holding it (A21.13)', () => {
    const list = rows(createElement(StackPeek, { env, hex: 'yK5', at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 } }), '.peek-row');
    const at = list.findIndex((n) => /75L AT Gun/.test(n));
    expect(list[at]).toMatch(/held by German 9-1 leader.*\(A21\.13\)/);
    expect(list[at + 1]).toMatch(/9-1 leader/);
  });

  it('a lone holder needs no name', () => {
    const one = makeEngine({ scenario: GE_VS_BR, pieces: [{ id: 'g1', def: 'ge.467', side: 'ge', hex: 'yK5' }, { id: 'lmg', def: 'ge.LMG', side: 'ge', heldBy: 'g1' }] });
    const list = rows(createElement(StackInspector, { env: one.engine.env(one.state), hex: 'yK5', selected: new Set(), onToggle: () => {} }), '.pieces > li');
    expect(list.some((n) => /held by/.test(n))).toBe(false);
  });
});

it('distinguishes the bridge deck from the stream below it in both stack views (B6.4)', () => {
  const { engine, state } = newGame(scenarioById('asl-classic-t2')!, 'bridge');
  const hex = '22K2';
  const car = Object.values(state.pieces).find((p) => p.defId === 'ge.psw2342')!;
  const tank = Object.values(state.pieces).find((p) => p.defId === 'ru.T70')!;
  const env = engine.env({ ...state, pieces: { ...state.pieces,
    [car.id]: { ...car, loc: { kind: 'hex', hex } },
    [tank.id]: { ...tank, loc: { kind: 'hex', hex, sub: 'beneath' } },
  } });
  const panel = createElement(StackInspector, { env, hex, selected: new Set(), onToggle: () => {} });
  expect(rows(panel, 'h3').join()).not.toMatch(/story/i);
  expect(rows(panel, '.loc-head')).toEqual(['On the bridge', 'Beneath the bridge']);
  const peek = createElement(StackPeek, { env, hex, at: { x: 10, y: 10 }, bounds: { w: 800, h: 600 } });
  expect(rows(peek, '.loc-head')).toEqual(['On the bridge', 'Beneath the bridge']);
});
