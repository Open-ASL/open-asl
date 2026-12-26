import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { inCoveredArc, nearestSpine, sk2CoreModules, statics } from '../src';
import { GE_VS_BR, act, makeEngine } from './fixtures';

/*
 * Emplacement and Gunshield against a Mortar Air Burst (SK4 1.1.1, 6.3, 6.6; ASLRB B13.3, C11.2, C11.5).
 *
 * - Woods TEM is +1; "Mortar fire vs Infantry or CE vehicles in a woods hex instead receives a -1 TEM due to Air
 *   Bursts" (SK4 1.1.1 and its glossary entry). Under an Air Burst the +1 woods TEM is not in effect at all.
 * - Emplacement is +2 TEM that "cannot be used in conjunction with any other TEM or Gunshield DRM (6.6) (the owner
 *   may choose one or the other but not both) ... The negative DRM from an Air Burst does apply cumulatively with
 *   Emplacement TEM" (SK4 6.3). So an emplaced crew in woods under an Air Burst: +2 Emplacement -1 Air Burst = +1.
 *   Full ASL gives the same (ASLRB B13.3 EX: foxhole +2, Air Burst -1, Final TEM +1).
 * - Without an Air Burst the better of Emplacement (+2) and the hex's TEM applies: +2 in woods or Open Ground.
 * - The Gunshield (+1 vs Mortar fire, SK4 6.6) is never cumulative with other positive TEM, Emplacement included: an
 *   emplaced crew keeps +2 Emplacement, -1 Air Burst = +1. A crew whose Gun is not Emplaced takes the +1 Gunshield and,
 *   since the -1 Air Burst is "always applicable" and only positive TEM is chosen against (ASLRB B13.3, C11.5;
 *   SK4 6.6 is silent on Air Bursts), the -1 as well: 0.
 */

function facing(toward: string): number {
  const probe = makeEngine({ scenario: GE_VS_BR, extra: sk2CoreModules, pieces: [{ id: 'x', def: 'ge.467', side: 'ge', hex: 'yK5' }] });
  const map = statics(probe.engine.env(probe.state)).map;
  const spine = nearestSpine(map.hex('yM5')!.cube, 0, map.hex(toward)!.cube) ?? 0;
  expect(inCoveredArc(map.hex('yM5')!.cube, spine, map.hex(toward)!.cube)).toBe(true);
  return spine;
}

/** A German 50mm Mortar in yK5 against a British 57mm AT Gun crew in yM5 (woods or Open Ground), Gun facing the Mortar. */
function game(opts: { woods: boolean; emplaced: boolean }, dice: number[]): { engine: Engine; state: GameState } {
  return makeEngine({
    scenario: GE_VS_BR,
    extra: sk2CoreModules,
    dice,
    ...(opts.woods ? { terrain: { yM5: { terrain: 'woods' } } } : {}),
    pieces: [
      { id: 'u', def: 'ge.467', side: 'ge', hex: 'yK5' },
      { id: 'm', def: 'ge.MTR', side: 'ge', heldBy: 'u' },
      { id: 'bc', def: 'br.228c', side: 'br', hex: 'yM5' },
      { id: 'g57', def: 'br.AT57L', side: 'br', heldBy: 'bc', tags: { ca: facing('yK5'), ...(opts.emplaced ? { emplaced: true } : {}) } },
    ],
  });
}

type Explain = { label?: string }[];
/** The crew's whole IFT DRM (the attack's DRM plus the crew's own) and every DRM label that went into it. */
function crewDrm(opts: { woods: boolean; emplaced: boolean }): { total: number; labels: string[] } {
  // TH 7 at range 2 on the Area Target Type: 2+4 hits. IFT 6+6: no Direct Hit, so the Gunshield may count.
  const { engine, state } = game(opts, [2, 4, 6, 6]);
  const t = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'm', target: 'yM5', targetType: 'ATT' } });
  const attack = t.events.find((e) => e.type === 'sk1.fire.attack')!.payload as { drm: number; explain?: Explain };
  const crew = t.events.filter((e) => e.type === 'sk1.fire.result').map((e) => e.payload as { unit: string; drm?: number; explain?: Explain }).find((r) => r.unit === 'bc')!;
  expect(crew).toBeDefined();
  const labels = [...(attack.explain ?? []), ...(crew.explain ?? [])].map((n) => n.label ?? '').filter(Boolean);
  return { total: (crew.drm ?? 0) + attack.drm, labels };
}

describe('Emplacement and Gunshield vs a Mortar Air Burst (SK4 1.1.1, 6.3, 6.6)', () => {
  it('an emplaced crew in woods under an Air Burst: +2 Emplacement -1 Air Burst = +1 (SK4 6.3, ASLRB B13.3 EX)', () => {
    const r = crewDrm({ woods: true, emplaced: true });
    expect(r.labels).toContain('+2 Emplacement TEM');
    expect(r.labels).toContain('-1 Air Burst (woods)');
    expect(r.labels.some((l) => l.includes('Gunshield'))).toBe(false);
    expect(r.total).toBe(1);
  });

  it('an emplaced crew in Open Ground: +2 Emplacement, no Gunshield on top (SK4 6.3, 6.6)', () => {
    const r = crewDrm({ woods: false, emplaced: true });
    expect(r.labels).toContain('+2 Emplacement TEM');
    expect(r.labels.some((l) => l.includes('Gunshield'))).toBe(false);
    expect(r.total).toBe(2);
  });

  it('a crew of a Gun not Emplaced in woods under an Air Burst: +1 Gunshield vs Mortar fire -1 Air Burst = 0 (SK4 6.6, ASLRB B13.3, C11.5)', () => {
    const r = crewDrm({ woods: true, emplaced: false });
    expect(r.labels).toContain('+1 Gunshield');
    expect(r.labels).toContain('-1 Air Burst (woods)');
    expect(r.total).toBe(0);
  });

  it('a crew of a Gun not Emplaced in Open Ground: +1 Gunshield vs Mortar fire (SK4 6.6)', () => {
    const r = crewDrm({ woods: false, emplaced: false });
    expect(r.labels).toContain('+1 Gunshield');
    expect(r.total).toBe(1);
  });

  it('without an Air Burst an emplaced crew in woods takes the better of Emplacement and woods TEM: +2, Gunshield not added (SK4 6.3, 6.6)', async () => {
    const { emplacementDrm, gunshieldDrm } = await import('../src/sk2/guns');
    const { engine, state } = game({ woods: true, emplaced: true }, []);
    const env = engine.env(state);
    const tem = env.query('hex.tem', { hex: 'yM5' }, 0);
    expect(tem).toBe(1);
    const small = { side: 'ge' as const, target: 'yM5', targets: ['bc'], hindrance: 0, mode: 'prep' as const, parts: [{ piece: 'u', firer: 'u', kind: 'inherent' as const, hex: 'yK5', range: 4, dist: 2 }] };
    // Small Arms: woods +1 and Emplacement's extra +1 make +2; the +2 Gunshield is not added on top.
    expect(tem + emplacementDrm(env, 'bc', small as never)).toBe(2);
    expect(gunshieldDrm(env, 'bc', small as never)).toBe(0);
  });

  it('without an Air Burst a crew of a Gun not Emplaced in woods takes +2 Gunshield instead of the +1 woods TEM (SK4 6.6)', async () => {
    const { gunshieldDrm } = await import('../src/sk2/guns');
    const { engine, state } = game({ woods: true, emplaced: false }, []);
    const env = engine.env(state);
    const small = { side: 'ge' as const, target: 'yM5', targets: ['bc'], hindrance: 0, mode: 'prep' as const, parts: [{ piece: 'u', firer: 'u', kind: 'inherent' as const, hex: 'yK5', range: 4, dist: 2 }] };
    expect(env.query('hex.tem', { hex: 'yM5' }, 0) + gunshieldDrm(env, 'bc', small as never)).toBe(2);
  });
});
