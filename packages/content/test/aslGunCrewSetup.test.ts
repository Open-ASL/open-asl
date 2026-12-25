import { expect, it } from 'vitest';
import type { Action } from '@asl/engine';
import { defaultSwAssignment, gunHipIllegal, isEmplaced, isHidden, piecesToPlace, type SetupAction } from '@asl/rules';
import { ASL_TESTBED_CONCEALMENT_SCENARIO, newSk1Game } from '../src';

/*
 * C11.2 and A12.34 at a real full ASL setup (the concealment test bed, board u): a Gun is Emplaced only when "set up manned
 * by a crew", and only an Emplaced Gun and its manning crew may set up hidden. A 4-4-7 squad or a 2-2-6 half-squad handed
 * the Russian 45L AT Gun at setup sets it up in the open and not Emplaced; its crew keeps both.
 */
const pass = (legal: Action[]) =>
  legal.find((x) => x.type === 'defPass') ??
  legal.find((x) => x.type === 'cz.window') ??
  legal.find((x) => x.type === 'move.end') ??
  legal.find((x) => x.type.endsWith('Done') || x.type === 'wa.done') ??
  legal.find((x) => x.type === 'endPhase') ??
  legal[0]!;

it.each(['ru.447', 'ru.426'])('C11.2, A12.34: a Russian %s handed the Gun at setup sets it up neither Emplaced nor hidden', (def) => {
  const { engine, state } = newSk1Game(ASL_TESTBED_CONCEALMENT_SCENARIO, 'gun-crew', { los: 'grid' });
  const env = engine.env(state);
  const d = engine.currentDecision(state)!;
  const units = piecesToPlace(env, d);
  const base = engine.legalActions(state, 'ru').find((a) => a.type === 'setup.place') as SetupAction;
  const gun = Object.keys(base.guns!).find((id) => base.guns![id]!.hip)!;
  expect(gun).toBeDefined();
  const assigned = defaultSwAssignment(env, units, {});
  const crew = assigned[gun]!;
  const unit = units.find((p) => p.defId === def && !Object.values(assigned).includes(p.id))!.id;
  const placements = { ...base.placements, [unit]: base.placements[crew]!, [crew]: base.placements[unit]! };
  const draft = { ...base, placements, sw: { ...assigned, [gun]: unit } };
  // Offered: HIP is greyed with the full ASL reason, and the engine refuses it.
  expect(gunHipIllegal(env, gun, placements[unit]!, draft.sw)).toMatch(/A12\.34, C11\.2/);
  expect(env.query('hip.allowed', { gun, hex: placements[unit]!, holder: unit }, false)).toBe(false);
  expect(env.query('hip.allowed', { gun, hex: placements[unit]!, holder: crew }, false)).toBe(true);
  expect(engine.validate(state, draft)).toMatch(/crew.*A12\.34/);
  const open = { ...draft, guns: { ...base.guns, [gun]: { ca: base.guns![gun]!.ca } } };
  expect(engine.validate(state, open)).toBeNull();
  const after = engine.submit(state, open).state;
  expect(after.pieces[gun]!.loc).toEqual({ kind: 'held', by: unit });
  expect(isEmplaced(after.pieces[gun]!)).toBe(false);
  expect(isHidden(after.pieces[gun]!)).toBe(false);
  expect(isHidden(after.pieces[unit]!)).toBe(false);

  // Into play: the German sets up and the first Player Turn runs to its MPh; the Gun never becomes Emplaced.
  let play = after;
  for (let i = 0; i < 80 && !(play.turn === 1 && play.phase === 'MPh'); i++) {
    const owner = engine.currentDecision(play)!.owner;
    play = engine.submit(play, pass(engine.legalActions(play, owner))).state;
  }
  expect(play.phase).toBe('MPh');
  expect(isEmplaced(play.pieces[gun]!)).toBe(false);

  // The crew itself, as the card gives it: Emplaced and hidden.
  const original = engine.submit(state, base).state;
  expect(isEmplaced(original.pieces[gun]!)).toBe(true);
  expect(isHidden(original.pieces[gun]!)).toBe(true);
  expect(isHidden(original.pieces[crew]!)).toBe(true);
});
