import { describe, expect, it } from 'vitest';
import type { Action } from '@asl/engine';
import { ASL_TESTBED_ORDNANCE_SCENARIO, fixtureActions, newGame } from '../src';

describe('latw-atmm fixture (ASLRB C13.7)', () => {
  it('the M4A3 stands beside the German 4-6-7 in the American MPh; entering its hex the Germans are offered CC Reaction Fire with an ATMM', () => {
    const g = newGame(ASL_TESTBED_ORDNANCE_SCENARIO, 'fixture-test');
    const engine = g.engine;
    let state = g.state;
    for (const a of fixtureActions(engine, state, 'latw-atmm')) state = engine.submit(state, a).state;
    expect(state.phase).toBe('MPh');
    const m4 = Object.values(state.pieces).find((p) => p.defId === 'am.M4A3')!;
    expect(m4.loc).toMatchObject({ hex: 'uQ8' });
    const sq = Object.values(state.pieces).find((p) => p.defId === 'ge.467' && p.loc.kind === 'hex' && p.loc.hex === 'uP8')!;
    expect(sq).toBeDefined();
    const step = (a: Omit<Action, 'side' | 'decisionId'>) => {
      const d = engine.currentDecision(state)!;
      state = engine.submit(state, { ...a, side: d.owner, decisionId: d.id } as Action).state;
    };
    step({ type: 'vmove.start', vehicle: m4.id });
    while (engine.currentDecision(state)?.kind === 'firstFire') step({ type: 'defPass' });
    step({ type: 'move.step', to: 'uP8' });
    // Any Concealment window the entry opens is answered first (A12.15).
    for (let i = 0; i < 6 && engine.currentDecision(state)?.kind !== 'firstFire'; i++) {
      const d = engine.currentDecision(state)!;
      const l = engine.legalActions(state, d.owner);
      const { side: _s, decisionId: _d, ...a } = l.find((x) => /pass|done|skip/i.test(x.type)) ?? l[0]!;
      step(a as Omit<Action, 'side' | 'decisionId'>);
    }
    expect(engine.currentDecision(state)).toMatchObject({ kind: 'firstFire', owner: 'ge' });
    expect(engine.legalActions(state, 'ge')).toContainEqual(expect.objectContaining({ type: 'reactionFire', unit: sq.id, atmm: [sq.id] }));
  });
});
