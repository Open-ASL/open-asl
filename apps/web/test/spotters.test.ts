import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState } from '@asl/engine';
import { ASL_TESTBED_ORDNANCE_SCENARIO, fixtureActions, newGame } from '@asl/content';
import { spottedShotOptions, spotterEntries, spotterHandles } from '../src/game/spotters';
import { directedShotOptions, shotOptions } from '../src/game/ordnance';
import { describeEvents } from '../src/game/describe';

/** The ordnance test bed's Spotter position: the 50mm mortar in O6, the 8-1 and a 4-6-7 beside it in P6 (ASLRB C9.3). */
function load() {
  const g = newGame(ASL_TESTBED_ORDNANCE_SCENARIO, 'spot-web');
  let state = g.state;
  for (const a of fixtureActions(g.engine, g.state, 'ord-spotter')) state = g.engine.submit(state, a).state;
  return { engine: g.engine, state };
}
const submit = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.submit(s, { ...a, side: d.owner, decisionId: d.id } as Action);
};
const at = (s: GameState, hex: string) => Object.values(s.pieces).filter((p) => p.loc.kind === 'hex' && p.loc.hex === hex);
const id = (s: GameState, defId: string) => Object.values(s.pieces).find((p) => p.defId === defId)!.id;

describe('Mortar Spotters in the app (ASLRB C9.3, C9.31)', () => {
  it('the mortar hex\'s wheel offers "Designate a Spotter…" with a map handle on each of the two candidates in P6', () => {
    const { engine, state } = load();
    const env = engine.env(state);
    const [e] = spotterEntries(env, at(state, 'uO6'), 'ge', state.phase);
    expect(e).toMatchObject({ label: 'Designate a Spotter for the 50* MTR…', disabled: false });
    expect(e!.candidates.map((c) => c.hex)).toEqual(['uP6', 'uP6']);
    const hs = spotterHandles(env, e!);
    expect(hs.length).toBe(2);
    expect(new Set(hs.map((h) => h.angle)).size).toBe(2);
    // The Americans have no mortar there; another phase shows nothing.
    expect(spotterEntries(env, at(state, 'uO6'), 'am', state.phase)).toEqual([]);
    expect(spotterEntries(env, at(state, 'uO6'), 'ge', 'APh')).toEqual([]);
  });

  it('once designated, the entry names the Spotter, greyed with the reason; each Area shot is listed again Spotted, directed shots too', () => {
    const { engine, state } = load();
    const mtr = id(state, 'ge.MTR');
    const leader = id(state, 'ge.L81');
    const r = submit(engine, state, { type: 'spotter.designate', mortar: mtr, spotter: leader });
    const env = engine.env(r.state);
    const [e] = spotterEntries(env, at(r.state, 'uO6'), 'ge', r.state.phase);
    expect(e).toMatchObject({ label: 'Spotter for the 50* MTR: 8-1 leader (Xavier)', disabled: true });
    expect(e!.hint).toMatch(/already has a Spotter/);
    const opts = directedShotOptions(env, mtr, spottedShotOptions(env, mtr, 'prep', shotOptions(env, mtr, 'prep')));
    const spotted = opts.filter((o) => o.spotter === leader);
    expect(spotted.length).toBeGreaterThan(0);
    expect(spotted.every((o) => / · spotted by 8-1 leader \(Xavier\) \(\+2\)/.test(o.label))).toBe(true);
    expect(spotted.some((o) => o.available && !o.director)).toBe(true);
    const lines = describeEvents(env, r.events as never, 'ge').map((l) => l.text);
    expect(lines.some((l) => /is the Spotter of/.test(l)), JSON.stringify(lines)).toBe(true);
  });

  it('the shot\'s log line names its Spotter', () => {
    const { engine, state } = load();
    const mtr = id(state, 'ge.MTR');
    const leader = id(state, 'ge.L81');
    const s1 = submit(engine, state, { type: 'spotter.designate', mortar: mtr, spotter: leader }).state;
    const r = submit(engine, s1, { type: 'fire.ordnance', shot: { weapon: mtr, target: 'uS4', targetType: 'ATT', spotter: leader } });
    const lines = describeEvents(engine.env(r.state), r.events as never, 'ge').map((l) => l.text);
    expect(lines.some((l) => /spotted by German 8-1 leader/.test(l)), JSON.stringify(lines)).toBe(true);
  });
});
