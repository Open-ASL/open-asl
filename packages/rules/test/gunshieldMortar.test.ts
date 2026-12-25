import { describe, expect, it } from 'vitest';
import type { Action, Ctx, Engine, GameState, RuleModule } from '@asl/engine';
import { FP, inCoveredArc, nearestSpine, sk2CoreModules, statics, type FireDeclaration, type FireMode, type ResolveFireFn } from '../src';
import { GE_VS_BR, act, makeEngine } from './fixtures';

/*
 * Gunshield (SK4 6.6): "The manning crew protected by a gunshield may add +2 to the IFT DR (+1 vs Mortar fire; 0 vs
 * FT)", for the Good Order crew only, against attacks through the Gun's Covered Arc. Full ASL gives the same +1 against
 * Indirect Fire (ASLRB C11.4, C11.5), and mortar fire is Indirect Fire (C.1).
 */

const testFire: RuleModule = {
  id: 'test.fire',
  install(r) {
    r.action<Action & { decl: FireDeclaration; mode: FireMode }>({
      type: 'test.fire',
      decisionKinds: ['phase'],
      validate: (env, a) => env.query('fire.illegal', { decl: a.decl, mode: a.mode, side: a.side }, null),
      resolve(ctx: Ctx, a) {
        ctx.proc<ResolveFireFn>(FP.resolve)(ctx, a.decl, a.mode);
      },
    });
  },
};

type Result = { unit: string; drm?: number; explain?: { label: string }[] };
const results = (events: { type: string; payload: unknown }[]) => events.filter((e) => e.type === 'sk1.fire.result').map((e) => e.payload as Result);
const labels = (r: Result | undefined) => (r?.explain ?? []).map((n) => n.label);

/** The spine the British Gun in yM5 points at: toward `toward` (inside its CA) or away from it. */
function caFacing(toward: string, inside: boolean): number {
  const probe = makeEngine({ scenario: GE_VS_BR, extra: sk2CoreModules, pieces: [{ id: 'x', def: 'ge.467', side: 'ge', hex: 'yK5' }] });
  const map = statics(probe.engine.env(probe.state)).map;
  const spine = nearestSpine(map.hex('yM5')!.cube, 0, map.hex(toward)!.cube) ?? 0;
  if (inside) return spine;
  const away = (spine + 3) % 6;
  expect(inCoveredArc(map.hex('yM5')!.cube, away, map.hex(toward)!.cube)).toBe(false);
  return away;
}

/** A German 50mm Mortar (and a squad, an FT) in yK5 against a British 57mm AT Gun crew and a squad in open yM5. */
function game(ca: number, dice: number[]): { engine: Engine; state: GameState } {
  return makeEngine({
    scenario: GE_VS_BR,
    extra: [...sk2CoreModules, testFire],
    dice,
    pieces: [
      { id: 'u', def: 'ge.467', side: 'ge', hex: 'yK5' },
      { id: 'm', def: 'ge.MTR', side: 'ge', heldBy: 'u' },
      { id: 'u2', def: 'ge.467', side: 'ge', hex: 'yL5' },
      { id: 'ft', def: 'ge.FT', side: 'ge', heldBy: 'u2' },
      { id: 'u3', def: 'ge.467', side: 'ge', hex: 'yK5' },
      { id: 'bc', def: 'br.228c', side: 'br', hex: 'yM5' },
      { id: 'g57', def: 'br.AT57L', side: 'br', heldBy: 'bc', tags: { ca } },
      { id: 'b1', def: 'br.457', side: 'br', hex: 'yM5' },
    ],
  });
}

describe('Gunshield DRM by kind of fire (SK4 6.6)', () => {
  it('a Mortar hit through the Covered Arc gives the crew +1, not +2; the squad stacked with it gets none', () => {
    // TH 7 at range 2 on the Area Target Type, no DRM: 2+4 hits. IFT 6+6: a Near Miss on the Gun.
    const { engine, state } = game(caFacing('yK5', true), [2, 4, 6, 6]);
    const t = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'm', target: 'yM5', targetType: 'ATT' } });
    const rs = results(t.events);
    const crew = rs.find((r) => r.unit === 'bc');
    expect(crew?.drm).toBe(1);
    expect(labels(crew)).toEqual(['+1 Gunshield']);
    const squad = rs.find((r) => r.unit === 'b1');
    expect(squad?.drm ?? 0).toBe(0);
    expect(labels(squad)).not.toContain('+1 Gunshield');
  });

  it('a Mortar hit from outside the Covered Arc gives no Gunshield', () => {
    const { engine, state } = game(caFacing('yK5', false), [2, 4, 6, 6]);
    const t = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'm', target: 'yM5', targetType: 'ATT' } });
    const crew = results(t.events).find((r) => r.unit === 'bc');
    expect(labels(crew).some((l) => l.includes('Gunshield'))).toBe(false);
  });

  it('Small Arms fire through the Covered Arc still gives +2', () => {
    const { engine, state } = game(caFacing('yK5', true), [6, 6]);
    const t = act(engine, state, { type: 'test.fire', mode: 'prep', decl: { units: ['u3'], sw: [], target: 'yM5' } });
    const crew = results(t.events).find((r) => r.unit === 'bc');
    expect(labels(crew)).toContain('+2 Gunshield');
  });

  it('FT fire through the Covered Arc gives 0', () => {
    const { engine, state } = game(caFacing('yL5', true), [6, 6]);
    const t = act(engine, state, { type: 'test.fire', mode: 'prep', decl: { units: [], sw: ['ft'], target: 'yM5' } });
    const crew = results(t.events).find((r) => r.unit === 'bc');
    expect(crew).toBeDefined();
    expect(labels(crew).some((l) => l.includes('Gunshield'))).toBe(false);
  });

  it('the shown IFT DRM for the crew matches: +1 vs the Mortar, +2 vs Small Arms', async () => {
    const { gunshieldDrm } = await import('../src/sk2/guns');
    const { engine, state } = game(caFacing('yK5', true), []);
    const env = engine.env(state);
    const base = { side: 'ge' as const, target: 'yM5', targets: ['bc', 'b1'], hindrance: 0 };
    const mortar = { ...base, mode: 'prep' as const, parts: [{ piece: 'm', firer: 'u', kind: 'ordnance' as const, hex: 'yK5', range: 99, dist: 2 }], ordnance: { targetType: 'ATT' as const, ch: false, column: 8, indirect: true } };
    const small = { ...base, mode: 'prep' as const, parts: [{ piece: 'u3', firer: 'u3', kind: 'inherent' as const, hex: 'yK5', range: 6, dist: 2 }] };
    expect(gunshieldDrm(env, 'bc', mortar as never)).toBe(1);
    expect(gunshieldDrm(env, 'bc', small as never)).toBe(2);
    expect(gunshieldDrm(env, 'b1', mortar as never)).toBe(0);
  });
});
