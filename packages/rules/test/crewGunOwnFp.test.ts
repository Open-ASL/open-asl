import { beforeEach, describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import type { RuleModule } from '@asl/engine';
import { aslCoreModules, piecesModule, turnModule } from '../src';
import { sk1CoreModules } from '../src/sk1';
import { sk2CoreModules } from '../src/sk2';
import { sk3CoreModules } from '../src/sk3';
import { RU_VS_GE, act, makeEngine } from './fixtures';

/*
 * A crew that fires its Gun "loses its inherent FP until attacked/attacking in CC or the end of that Player Turn" (ASLRB
 * A7.352; SK4 4.0: a HS or crew fires one Weapon "but forfeits its own FP for the current and any remaining fire phases"),
 * except that "Subsequent First Fire (8.3), FPF (8.31), and Final Fire (8.4) vs adjacent units retain halved inherent FP"
 * (A7.353; SK1 4.0). A German 2-2-8 crew manning a 75L AT Gun in zK5 (Covered Arc toward zJ4).
 */
const dice = () => Array.from({ length: 80 }, (_, i) => (i % 2 ? 5 : 6));
const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules];
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
let modules = SK;
function setup(startPhase: string, firstSide?: string) {
  return makeEngine({
    modules,
    board: 'z',
    scenario: firstSide ? { ...RU_VS_GE, firstSide } : RU_VS_GE,
    startPhase,
    dice: dice(),
    pieces: [
      { id: 'r1', def: 'ru.447', side: 'ru', hex: 'zI4' },
      { id: 'c', def: 'ge.228c', side: 'ge', hex: 'zK5' },
      { id: 'gun', def: 'ge.AT75L', side: 'ge', heldBy: 'c', tags: { ca: 5 } },
    ],
  });
}
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => engine.validate(s, { ...a, side: 'ge', decisionId: engine.currentDecision(s)!.id } as never);
const crewFireOffered = (engine: Engine, s: GameState, type: string) =>
  (engine.legalActions(s, 'ge').filter((a) => a.type === type) as unknown as { decl: { units: string[] } }[]).some((a) => a.decl.units.includes('c'));

describe.each([
  ['Starter Kit', SK],
  ['full ASL', ASL],
])('%s: a crew whose Gun fired: its own FP only as Subsequent First Fire, FPF or adjacent Final Fire (A7.352-.353)', (_name, mods) => {
  beforeEach(() => {
    modules = mods;
  });
  it('in Defensive First Fire: as Subsequent First Fire at the adjacent mover, halved; clear next Player Turn', () => {
    const { engine, state } = setup('MPh');
    let s = act(engine, state, { type: 'move.start', units: ['r1'] }).state;
    s = act(engine, s, { type: 'move.step', to: 'zJ4' }).state;
    // TH 6+5 misses; ROF lost.
    s = act(engine, s, { type: 'defFire.ordnance', shot: { weapon: 'gun', target: 'zJ4', targetType: 'ITT' } }).state;
    expect(s.pieces['c']!.tags['ownFpForfeit']).toBe(true);
    if (engine.currentDecision(s)!.kind === 'firstFire') s = act(engine, s, { type: 'defPass' }).state;
    s = act(engine, s, { type: 'move.step', to: 'zK4' }).state;
    expect(engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ge' });
    expect(check(engine, s, { type: 'defFire', decl: { units: ['c'], sw: [], target: 'zK4' } })).toBeNull();
    expect(crewFireOffered(engine, s, 'defFire')).toBe(true);
    const r = act(engine, s, { type: 'defFire', decl: { units: ['c'], sw: [], target: 'zK4' } });
    const atk = r.events.find((e) => e.type === 'sk1.fire.attack')!.payload as { attack: { mode: string }; fp: number };
    expect(atk.attack.mode).toBe('subsequentFirst');
    // 2 FP, x2 Point Blank Fire, halved.
    expect(atk.fp).toBe(2);
    s = r.state;
    for (let i = 0; i < 60 && !(s.attacker === 'ge' && s.phase === 'PFPh'); i++) {
      const l = engine.legalActions(s, engine.currentDecision(s)!.owner);
      s = engine.submit(s, l.find((a) => a.type === 'defPass') ?? l.find((a) => a.type === 'move.end') ?? l.find((a) => a.type === 'endPhase') ?? l[0]!).state;
    }
    expect([s.attacker, s.phase]).toEqual(['ge', 'PFPh']);
    expect(s.pieces['c']!.tags['ownFpForfeit']).toBeUndefined();
    if (s.pieces['r1']!.loc.kind === 'hex') expect(check(engine, s, { type: 'fire', decl: { units: ['c'], sw: [], target: (s.pieces['r1']!.loc as { hex: string }).hex } })).toBeNull();
  });

  it('in Prep Fire: after the Gun\'s shot its own FP is refused and not offered', () => {
    const { engine, state } = setup('PFPh', 'ge');
    expect(check(engine, state, { type: 'fire', decl: { units: ['c'], sw: [], target: 'zI4' } })).toBeNull();
    const s = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'gun', target: 'zI4', targetType: 'ITT' } }).state;
    expect(check(engine, s, { type: 'fire', decl: { units: ['c'], sw: [], target: 'zI4' } })).toMatch(/forfeited its own FP/);
    expect(crewFireOffered(engine, s, 'fire')).toBe(false);
  });
});
