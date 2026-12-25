import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { activeRout } from '@asl/rules';
import { act, makeEngine } from '../../../packages/rules/test/fixtures';
import { routWaitHint } from '../src/game/routWait';

const stepTo = (engine: Engine, s: GameState, unit: string, to: string) =>
  engine.legalActions(s, 'am').find((a) => a.type === 'rout.step' && a['unit'] === unit && a['to'] === to && !a['lowCrawl']);

/*
 * Routs are walked one at a time. A router that stops short of its ROUT END (in Open Ground on the way) is still routing, and the other broken units wait for it: their wheel says so, naming the router and the
 * hex it must still reach (SK1 3.6), rather than offering nothing.
 */
describe('a broken unit waiting for another rout to end', () => {
  // Board y. N5 is open, in the LOS of the German squad in P5; M5 and M6 are open too, and the woods L5 are the nearest
  // shelter, two hexes off. The first router steps into M5 on its way there (its Interdiction NMC passed) and is still
  // routing.
  const setup = () =>
    makeEngine({
      startPhase: 'RtPh',
      dice: [1, 1, 1, 1, 1, 1],
      terrain: { yM5: { terrain: 'open' }, yM6: { terrain: 'open' }, yL5: { terrain: 'woods' } },
      pieces: [
        { id: 'r', def: 'am.747', side: 'am', hex: 'yN5', tags: { broken: true, dm: true } },
        { id: 'b', def: 'am.747', side: 'am', hex: 'yN5', tags: { broken: true, dm: true } },
        { id: 'g', def: 'ge.467', side: 'ge', hex: 'yP5' },
      ],
    });

  it('names the router, where it stands and the ROUT END it must still reach', () => {
    const { engine, state } = setup();
    expect(routWaitHint(engine.env(state), 'b')).toBeNull();
    const midway = act(engine, state, stepTo(engine, state, 'r', 'yM5')!).state;
    const env = engine.env(midway);
    expect(activeRout(env)?.unit).toBe('r');
    // The engine refuses the other unit's rout until this one is over.
    expect(engine.legalActions(midway, 'am').some((a) => a.type === 'rout.step' && a['unit'] === 'b')).toBe(false);
    expect(routWaitHint(env, 'b')).toMatch(/^The American 7.*-4-7 in M5 is still routing: it must go on into L5 \(ROUT END\) before another unit may rout$/);
    // Not for the router itself: its own panel says where to go.
    expect(routWaitHint(env, 'r')).toBeNull();
  });

  it('is gone once the router reaches its ROUT END, and the other unit may rout', () => {
    const { engine, state } = setup();
    const midway = act(engine, state, stepTo(engine, state, 'r', 'yM5')!).state;
    let there = act(engine, midway, stepTo(engine, midway, 'r', 'yL5')!).state;
    const stop = engine.legalActions(there, 'am').find((a) => a.type === 'rout.stop');
    if (stop) there = act(engine, there, stop).state;
    expect(there.pieces['r']!.loc).toEqual({ kind: 'hex', hex: 'yL5' });
    expect(routWaitHint(engine.env(there), 'b')).toBeNull();
    expect(engine.legalActions(there, 'am').some((a) => a.type === 'rout.step' && a['unit'] === 'b')).toBe(true);
  });
});
