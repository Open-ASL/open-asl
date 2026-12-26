import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { CZ_DEF, CZ_DEF_ID, aslConcealmentModules, aslCoreModules, piecesModule, shotOutlook, turnModule, type HexTerrainSpec } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Chapter C rules whose code was already in place, each settled by a test here:
 * - C.3: "no TEM/Hindrance affects both the To Hit DR and the Effects DR" (but for a CH): the Infantry Target Type takes the
 *   TEM on its To Hit DR alone, the Area Target Type on its IFT DR alone.
 * - C5.6: no Intensive Fire by a pinned crew; a Shocked or Stunned AFV may not fire at all (D5.34), its MA neither.
 * - C2.241: a Gun with Multiple ROF that is not marked keeps firing in Final Fire as in Prep Fire.
 * - C5.31, C5.32: Restricted (2½–3 MP) and Limited (≤ 2 MP) Aim are Case C +1 and +2; not in the AFPh.
 * - C.4: "any shot affected by any provision of Area Fire" takes a To Hit DRM: Case B in the AFPh, Case K at a concealed
 *   target, Case D for a pinned firer; never a halving.
 * - C3.331: the Area Target Type takes none of Cases C1–C4, E, G, L (nor Q, the TEM).
 */

const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules, ...aslConcealmentModules];
const scenario = (first: string) => ({ firstSide: first, sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], forces: [] });
const WOODS: Record<string, HexTerrainSpec> = { yN5: { terrain: 'woods' } };
const far: PieceSpec[] = [
  { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'yY1' },
  { id: 'rfar', def: 'ru.447', side: 'ru', hex: 'yA10' },
];
const bed = (pieces: PieceSpec[], opts: { first?: string; phase?: string; dice?: number[] } = {}) =>
  makeEngine({ board: 'y', terrain: WOODS, scenario: scenario(opts.first ?? 'ge') as never, modules: ASL, pieces: [...pieces, ...far], counters: { [CZ_DEF_ID]: CZ_DEF }, startPhase: opts.phase ?? 'PFPh', dice: opts.dice ?? [] });
const ev = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);
const check = (engine: Engine, s: GameState, a: Record<string, unknown>) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { side: d.owner, decisionId: d.id, ...a } as never);
};
/** `state` with Gun `weapon` turned so its Covered Arc takes in `target`. */
function aimed(engine: Engine, state: GameState, weapon: string, target: string, targetType = 'ITT') {
  for (const ca of [0, 1, 2, 3, 4, 5]) {
    const s = { ...state, pieces: { ...state.pieces, [weapon]: { ...state.pieces[weapon]!, tags: { ...state.pieces[weapon]!.tags, ca } } } };
    if (!check(engine, s, { type: 'fire.ordnance', shot: { weapon, target, targetType } })) return s;
  }
  return state;
}
const gun: PieceSpec[] = [
  { id: 'gc', def: 'ge.228c', side: 'ge', hex: 'yK5' },
  { id: 'gg', def: 'ge.AT75L', side: 'ge', heldBy: 'gc', tags: { ca: 0 } },
];

describe('C.3: a TEM reaches the To Hit DR or the Effects DR, never both', () => {
  const pieces = [...gun, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yN5' }];
  it('the Infantry Target Type: the woods TEM on the To Hit DR, none on the IFT DR', () => {
    const { engine, state } = bed(pieces);
    const s = aimed(engine, state, 'gg', 'yN5');
    expect(shotOutlook(engine.env(s), { weapon: 'gg', target: 'yN5', targetType: 'ITT' }, 'prep', 'ge').parts.some((p) => /woods|TEM/i.test(p))).toBe(true);
    engine.forceDice(2, 1, 4, 4, ...Array(10).fill(6));
    const r = act(engine, s, { type: 'fire.ordnance', shot: { weapon: 'gg', target: 'yN5', targetType: 'ITT' } });
    const attack = ev(r, 'sk1.fire.attack')[0]!;
    expect(JSON.stringify(attack['explain'] ?? [])).not.toMatch(/woods|TEM/i);
  });
  it('the Area Target Type: no TEM on the To Hit DR, the woods TEM on the IFT DR', () => {
    const { engine, state } = bed(pieces);
    const s = aimed(engine, state, 'gg', 'yN5', 'ATT');
    expect(shotOutlook(engine.env(s), { weapon: 'gg', target: 'yN5', targetType: 'ATT' }, 'prep', 'ge').parts.some((p) => /woods|TEM/i.test(p))).toBe(false);
    engine.forceDice(2, 1, 4, 4, ...Array(10).fill(6));
    const r = act(engine, s, { type: 'fire.ordnance', shot: { weapon: 'gg', target: 'yN5', targetType: 'ATT' } });
    const attack = ev(r, 'sk1.fire.attack')[0]!;
    expect(attack['drm']).toBe(1);
  });
});

describe('C5.6: who may not use Intensive Fire', () => {
  it('a Gun whose crew is pinned may not; a Shocked or Stunned AFV may not fire its MA at all (D5.34); its +1 Stun counter does not stop it', () => {
    const target: PieceSpec = { id: 'r', def: 'ru.447', side: 'ru', hex: 'yN5' };
    const { engine, state } = bed([...gun, target]);
    let s = aimed(engine, state, 'gg', 'yN5');
    s = { ...s, pieces: { ...s.pieces, gg: { ...s.pieces['gg']!, tags: { ...s.pieces['gg']!.tags, fire: 'prep' } }, gc: { ...s.pieces['gc']!, tags: { ...s.pieces['gc']!.tags, pinned: true } } } };
    expect(check(engine, s, { type: 'fire.ordnance', shot: { weapon: 'gg', target: 'yN5', targetType: 'ITT', intensive: true } })).toMatch(/pinned/i);
    const tank = (tags: Record<string, string | boolean | number>) => {
      const b = bed([{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'yK5', tags: { vca: 0, ca: 0, fire: 'prep', ...tags } }, target]);
      const t = aimed(b.engine, b.state, 'pz', 'yN5');
      return check(b.engine, t, { type: 'fire.ordnance', shot: { weapon: 'pz', target: 'yN5', targetType: 'ITT', intensive: true } });
    };
    expect(tank({ shock: 'shock' })).toMatch(/Shocked/);
    expect(tank({ stun: 'fresh' })).toMatch(/Stunned|STUN/i);
    expect(tank({ stun: 'plus1' }) ?? '').not.toMatch(/Stunned|STUN|Shocked/i);
  });
});

describe('C2.241: a Gun keeps Multiple ROF in Final Fire', () => {
  it('in the DFPh an unmarked Gun that keeps ROF fires again', () => {
    const { engine, state } = bed([...gun, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yN5' }], { first: 'ru', phase: 'DFPh' });
    const s = aimed(engine, state, 'gg', 'yN5');
    // To Hit 5+1: the colored 1 is within the 75L's ROF; the IFT DR misses.
    engine.forceDice(5, 1, 6, 6, ...Array(10).fill(6));
    const r = act(engine, s, { type: 'fire.ordnance', shot: { weapon: 'gg', target: 'yN5', targetType: 'ITT' } });
    expect(ev(r, 'sk2.ordnance.shot')).toHaveLength(1);
    expect(check(engine, r.state, { type: 'fire.ordnance', shot: { weapon: 'gg', target: 'yN5', targetType: 'ITT' } })).toBeNull();
  });
});

describe('C5.31, C5.32: Restricted and Limited Aim', () => {
  const passDff = (engine: Engine, s: GameState) => {
    while (engine.currentDecision(s)?.kind === 'firstFire') s = act(engine, s, { type: 'defPass' }).state;
    return s;
  };
  const caseC = (engine: Engine, s: GameState, mode: string) => shotOutlook(engine.env(s), { weapon: 't34', target: 'yM4', targetType: 'VTT' }, mode as never, 'ru').parts.find((p) => p.startsWith('Case C'));
  it('Bounding First Fire: +2 over the AFPh\'s Case C with ≤ 2 MP in the target\'s LOS, +1 at 2½–3; the AFPh never more', () => {
    const { engine, state } = makeEngine({ board: 'y', scenario: scenario('ru') as never, modules: ASL, startPhase: 'MPh', pieces: [{ id: 't34', def: 'ru.T34M43', side: 'ru', hex: 'yM9', tags: { vca: 0, ca: 0 } }, { id: 'pziv', def: 'ge.pzivf2', side: 'ge', hex: 'yM4', tags: { vca: 3, ca: 3 } }, ...far], counters: { [CZ_DEF_ID]: CZ_DEF }, dice: Array(40).fill(6) });
    let s = passDff(engine, act(engine, state, { type: 'vmove.start', vehicle: 't34' }).state);
    s = passDff(engine, act(engine, s, { type: 'move.step', to: 'yM8' }).state);
    expect(caseC(engine, s, 'bounding')).toMatch(/^Case C: \+6 /);
    s = passDff(engine, act(engine, s, { type: 'vmove.stop' }).state);
    expect(caseC(engine, s, 'bounding')).toMatch(/^Case C: \+5 /);
    for (let i = 0; i < 40 && s.phase !== 'AFPh'; i++) {
      const legal = engine.legalActions(s, engine.currentDecision(s)!.owner);
      const x = legal.find((y) => y.type === 'defPass') ?? legal.find((y) => y.type === 'vmove.end' || y.type === 'move.end') ?? legal.find((y) => y.type === 'endPhase')!;
      s = act(engine, s, x).state;
    }
    expect(s.phase).toBe('AFPh');
    expect(caseC(engine, s, 'advancing')).toMatch(/^Case C: \+4 /);
  });
});

describe('C.4: ordnance Area Fire is a To Hit DRM, never a halving', () => {
  it('in the AFPh at a concealed target: Case B and Case K; a pinned firer Case D', () => {
    const cz: PieceSpec[] = [
      { id: 'rc', def: 'ru.447', side: 'ru', hex: 'yN5', tags: { concealed: true } },
      { id: 'q', def: CZ_DEF_ID, side: 'ru', hex: 'yN5' },
    ];
    const { engine, state } = bed([...gun, ...cz], { phase: 'AFPh' });
    const s = aimed(engine, state, 'gg', 'yN5', 'ATT');
    const parts = shotOutlook(engine.env(s), { weapon: 'gg', target: 'yN5', targetType: 'ATT' }, 'advancing', 'ge').parts;
    expect(parts).toEqual(['Case B: +2 fire in the AFPh', 'Case K: +2 concealed target']);
    const pinned = { ...s, pieces: { ...s.pieces, gc: { ...s.pieces['gc']!, tags: { ...s.pieces['gc']!.tags, pinned: true } } } };
    expect(shotOutlook(engine.env(pinned), { weapon: 'gg', target: 'yN5', targetType: 'ATT' }, 'advancing', 'ge').parts.find((p) => p.startsWith('Case D'))).toMatch(/^Case D: \+2 /);
  });
});

describe('C3.331: Cases C1–C4, E, G and L never apply to the Area Target Type', () => {
  it('Point Blank Range (Case L) for the Infantry Target Type at an adjacent hex, none for the Area Target Type', () => {
    const { engine, state } = bed([{ id: 'gc', def: 'ge.228c', side: 'ge', hex: 'yM5' }, { id: 'gg', def: 'ge.AT75L', side: 'ge', heldBy: 'gc', tags: { ca: 0 } }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'yN5' }]);
    const s = aimed(engine, state, 'gg', 'yN5');
    const cases = (targetType: string) => shotOutlook(engine.env(s), { weapon: 'gg', target: 'yN5', targetType } as never, 'prep', 'ge').parts.map((p) => p.split(':')[0]);
    expect(cases('ITT')).toContain('Case L');
    for (const c of ['Case C1', 'Case C2', 'Case C3', 'Case C4', 'Case E', 'Case G', 'Case L', 'Case Q']) expect(cases('ATT')).not.toContain(c);
  });
});
