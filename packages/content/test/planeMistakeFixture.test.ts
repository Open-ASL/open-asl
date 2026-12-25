import { describe, expect, it } from 'vitest';
import { ASL_TESTBED_BARRAGE_SCENARIO, fixtureActions, newGame } from '../src';
import { OBA_CORRECT_ACTION, batteryState, pendingObaChoices } from '@asl/rules';
import { slow } from '../../../testing/slow';

// E7.62: the dev position of a Mistaken Attack's FFE waiting for the Russian's Correction, whatever the match seed.
describe('plane-mistake-correct fixture', () => {
  it.each(['plane-web', 'a', 'b', 'c', 'd'])('seed %s: the Russian\'s Correction is pending at the start of his fire phase', (seed) => {
    const g = newGame(ASL_TESTBED_BARRAGE_SCENARIO, seed);
    let state = g.state;
    for (const a of fixtureActions(g.engine, state, 'plane-mistake-correct')) state = g.engine.submit(state, a).state;
    const env = g.engine.env(state);
    expect(pendingObaChoices(env, 'ru').map((b) => b.id)).toEqual(['ge-plane']);
    expect(batteryState(env, 'ge-plane').ffe).toMatchObject({ stage: 2, mistaken: { by: 'ru', correct: true } });
    expect(g.engine.legalActions(state, 'ru').some((a) => a.type === OBA_CORRECT_ACTION)).toBe(true);
  }, slow(120_000));
});
