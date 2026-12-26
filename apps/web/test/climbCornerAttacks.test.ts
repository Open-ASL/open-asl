import { describe, expect, it } from 'vitest';
import type { Action, Engine, GameState } from '@asl/engine';
import { ASL_TESTBED_BOARD3_SCENARIO, fixtureActions, newGame } from '@asl/content';
import { climbFace, hexNamer, isClimbing, type FireDeclaration } from '@asl/rules';
import { dcThrowEntries } from '../src/game/demolition';
import { describeEvents } from '../src/game/describe';
import { sprayEntries } from '../src/game/sprayingFire';

/*
 * The wheel's entries for the other attacks at a corner of a cliff face (ASLRB B11.42), on T25's position
 * `board3-cliff-fire`: a German 4-4-7 on the face of C4, the American picket's Gun in B6, MMG in C6 and DC in D4.
 */
function load() {
  const g = newGame(ASL_TESTBED_BOARD3_SCENARIO, 'corner-web');
  let state = g.state;
  for (const a of fixtureActions(g.engine, g.state, 'board3-cliff-fire')) state = g.engine.submit(state, a).state;
  const climber = Object.values(state.pieces).find((p) => isClimbing(p))!;
  const heldIn = (def: string, hex: string) => Object.values(state.pieces).find((p) => p.defId === def && p.loc.kind === 'held' && (state.pieces[p.loc.by]!.loc as { hex?: string }).hex === hex)!;
  return { engine: g.engine, state, corner: climbFace(climber)!.corner, heldIn };
}
const check = (engine: Engine, s: GameState) => (decl: FireDeclaration) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { type: 'fire', decl, side: d.owner, decisionId: d.id } as Action);
};

describe('Attacks at a corner of a cliff face in the app (ASLRB B11.42)', () => {
  it('Spraying Fire: the corner of the second hex is an entry of its own beside the hex, and the corner may be the first target', () => {
    const { engine, state, corner, heldIn } = load();
    const env = engine.env(state);
    const mmg = heldIn('am.MMG', '3C6').id;
    const corners = (l: string) => (l === '3C4' ? [{ corner, name: 'the corner of the cliff in C4', who: '4-4-7 (level 1)' }] : []);
    const fromC5 = sprayEntries(env, { units: [], sw: [mmg], target: '3C5' }, hexNamer(env), () => '', check(engine, state), { corners });
    const atCorner = fromC5.find((e) => e.spray === '3C4' && e.sprayFace === corner)!;
    expect(atCorner).toMatchObject({ label: 'Spray C5 and the corner of the cliff in C4: 4-4-7 (level 1)', disabled: false });
    expect(fromC5.find((e) => e.spray === '3C4' && e.sprayFace === undefined)).toMatchObject({ disabled: false });
    const cornerFirst = sprayEntries(env, { units: [], sw: [mmg], target: '3C4', face: corner }, hexNamer(env), () => '', check(engine, state), { targetName: 'the corner of the cliff in C4' });
    expect(cornerFirst.find((e) => e.spray === '3C5')).toMatchObject({ label: 'Spray the corner of the cliff in C4 and C5', disabled: false });
  });

  it('a Thrown DC: one entry for the corner, live for the thrower in D4', () => {
    const { engine, state, corner, heldIn } = load();
    const env = engine.env(state);
    const dc = heldIn('am.DC', '3D4');
    const entries = dcThrowEntries(env, '3C4', 'prep', 'am', check(engine, state), (id) => id, { face: { corner, label: 'D4', units: '4-4-7 (level 1)' } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ label: 'Throw DC at the D4 corner of the cliff: 4-4-7 (level 1)', disabled: false });
    expect(entries[0]!.live.map((x) => x.decl)).toEqual([{ units: [], sw: [dc.id], target: '3C4', dcThrow: (dc.loc as { by: string }).by, face: corner }]);
    expect(entries[0]!.hint).toMatch(/units Climbing at this corner.*ASLRB B11\.42, A23\.6/);
    // A23.6 EXC: D4 is not two levels above the unit on the face, so the thrower's own Location is attacked too.
    expect(entries[0]!.live[0]).toMatchObject({ spared: false });
    expect(entries[0]!.hint).toMatch(/his own Location D4 is attacked too/);
  });

  it("the log marks a Gun's shot at a corner, and the game goes on", () => {
    const { engine, state, corner, heldIn } = load();
    const gun = heldIn('am.AR75', '3B6').id;
    const d = engine.currentDecision(state)!;
    const shot = engine.legalActions(state, 'am').map((a) => a as unknown as { type: string; shot?: { weapon: string; target: string; face?: number; targetType: string; ammo?: string; intensive?: boolean } }).find((a) => a.type === 'fire.ordnance' && a.shot!.weapon === gun && a.shot!.target === '3C4' && a.shot!.face === corner && a.shot!.targetType === 'ITT' && !a.shot!.ammo && !a.shot!.intensive)!;
    const t = engine.submit(state, { ...shot, side: d.owner, decisionId: d.id } as unknown as Action);
    const lines = describeEvents(engine.env(t.state), t.events).map((l) => l.text);
    expect(lines.some((l) => /C4 \(at a corner of the cliff face\)/.test(l))).toBe(true);
    expect(engine.currentDecision(t.state)).toBeTruthy();
  });
});
