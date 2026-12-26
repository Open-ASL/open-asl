import { expect, it } from 'vitest';
import type { Action } from '@asl/engine';
import { isEmplaced, isHidden, type SetupAction } from '@asl/rules';
import { ASL_TESTBED_CONCEALMENT_SCENARIO, newSk1Game } from '../src';

/*
 * C11.3: "A Gun need not set up Emplaced even if it qualifies", and A12.34: only an Emplaced Gun and its manning crew may set
 * up hidden. At a real full ASL setup (the concealment test bed, board u) the Russian 45L AT Gun's crew may set it up in the
 * open, not Emplaced; it stays so into play.
 */
const pass = (legal: Action[]) =>
  legal.find((x) => x.type === 'defPass') ??
  legal.find((x) => x.type === 'cz.window') ??
  legal.find((x) => x.type === 'move.end') ??
  legal.find((x) => x.type.endsWith('Done') || x.type === 'wa.done') ??
  legal.find((x) => x.type === 'endPhase') ??
  legal[0]!;

it('C11.3, A12.34: a Gun set up non-Emplaced is neither Emplaced nor hidden, into the first Player Turn', () => {
  const { engine, state } = newSk1Game(ASL_TESTBED_CONCEALMENT_SCENARIO, 'gun-open', { los: 'grid' });
  const base = engine.legalActions(state, 'ru').find((a) => a.type === 'setup.place') as SetupAction;
  const gun = Object.keys(base.guns!).find((id) => base.guns![id]!.hip)!;
  expect(gun).toBeDefined();
  const ca = base.guns![gun]!.ca;
  // Hidden and non-Emplaced together: refused.
  expect(engine.validate(state, { ...base, guns: { ...base.guns, [gun]: { ca, hip: true, notEmplaced: true } } })).toMatch(/non-Emplaced may not use HIP \(ASLRB A12\.34\)/);
  const open = { ...base, guns: { ...base.guns, [gun]: { ca, notEmplaced: true } } };
  expect(engine.validate(state, open)).toBeNull();
  const after = engine.submit(state, open).state;
  expect(isEmplaced(after.pieces[gun]!)).toBe(false);
  expect(isHidden(after.pieces[gun]!)).toBe(false);
  let play = after;
  for (let i = 0; i < 80 && !(play.turn === 1 && play.phase === 'MPh'); i++) {
    const owner = engine.currentDecision(play)!.owner;
    play = engine.submit(play, pass(engine.legalActions(play, owner))).state;
  }
  expect(play.phase).toBe('MPh');
  expect(isEmplaced(play.pieces[gun]!)).toBe(false);
  // Without the choice, as before: Emplaced.
  const emplaced = engine.submit(state, { ...base, guns: { ...base.guns, [gun]: { ca } } }).state;
  expect(isEmplaced(emplaced.pieces[gun]!)).toBe(true);
});
