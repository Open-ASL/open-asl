import { describe, expect, it } from 'vitest';
import type { Engine, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, inCoveredArc, nearestSpine, piecesModule, statics, turnModule, type CounterDef } from '../../src';
import { WRECK_BURNING_TAG } from '../../src/asl/mgVehicles';
import { CREW_SURVIVAL_EVENT } from '../../src/asl/vehicleKills';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { COUNTERS, act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * A mortar's Area Target Type hit on an AFV resolves on the IFT "as if by Indirect Fire" (C7.345, C3.332): the C1.55 DRM
 * (all Armor Factors ≤ 4 -1), a K/# or one above Shocks or Immobilizes (C7.41), and a Final DR ≤ half the K/# DR leaves a
 * Burning Wreck whose crew dies with it (C1.55, C7.6). A Buttoned Up AFV alone in the hex is not immune to it, so the IFT DR
 * is made (A14.1). An American 81mm Mortar in yK5 fires HE at a lone, Buttoned Up PzKpfw IVF2 in yO5 (its AF are 3 to 6: no
 * C1.55 DRM); the fixture IFT's 8 column: DR ≤ 3 KIA, 5 K/1.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ev = (events: { type: string; payload: unknown }[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

function spineFor(engine: Engine, state: GameState, gunHex: string, target: string): number {
  const map = statics(engine.env(state)).map;
  if (inCoveredArc(map.hex(gunHex)!.cube, 0, map.hex(target)!.cube)) return 0;
  return nearestSpine(map.hex(gunHex)!.cube, 0, map.hex(target)!.cube)!;
}

function game(dice: number[], modules: RuleModule[], vehicleDef = 'ge.pzivf2') {
  const pieces = (ca: number): PieceSpec[] => [
    { id: 'c1', def: 'am.228c', side: 'am', hex: 'yK5' },
    { id: 'm', def: 'am.MTR81s', side: 'am', heldBy: 'c1', tags: { ca } },
    { id: 'pz', def: vehicleDef, side: 'ge', hex: 'yO5', tags: { vca: 0, ca: 0 } },
  ];
  const scenario = { firstSide: 'am', sides: [{ side: 'am', name: 'American', nationality: 'am', elr: 3 }, { side: 'ge', name: 'German', nationality: 'ge', elr: 3 }], forces: [] };
  // A Crew Survival number, as the real counter has (D5.6).
  const counters = { [vehicleDef]: { ...COUNTERS[vehicleDef]!, cs: 5 } as CounterDef };
  const probe = makeEngine({ scenario, modules, counters, pieces: pieces(0) });
  return makeEngine({ scenario, modules, counters, dice, pieces: pieces(spineFor(probe.engine, probe.state, 'yK5', 'yO5')) });
}
const fire = (engine: Engine, state: GameState) => act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'm', target: 'yO5', targetType: 'ATT' } });

describe('a mortar Area Target Type hit on an AFV in full ASL (C7.345, C3.332, C1.55)', () => {
  it('a Final DR at most half the K/# DR burns the AFV and its crew with it; the Starter Kit only wrecks it', () => {
    // To Hit 2+3; IFT 1+1 = 2, KIA, ≤ half the K/1 DR.
    const full = game([2, 3, 1, 1], [...SK, ...aslCoreModules]);
    const t = fire(full.engine, full.state);
    expect(ev(t.events, 'sk2.ordnance.shot')[0]).toMatchObject({ outcome: 'hit' });
    expect(ev(t.events, 'sk1.fire.noDr')).toEqual([]);
    expect(ev(t.events, 'sk3.areaHit').find((e) => e['vehicle'] === 'pz')?.['effect']).toBe('kill');
    expect(t.state.pieces['pz']!.tags['wreck']).toBe(true);
    expect(t.state.pieces['pz']!.tags[WRECK_BURNING_TAG]).toBe(true);
    expect(ev(t.events, CREW_SURVIVAL_EVENT)).toEqual([]);

    const sk = game([2, 3, 1, 1], SK);
    const u = fire(sk.engine, sk.state);
    expect(u.state.pieces['pz']!.tags['wreck']).toBe(true);
    expect(u.state.pieces['pz']!.tags[WRECK_BURNING_TAG]).toBeUndefined();
  });

  it('a KIA above that half is a plain wreck, and its crew rolls for Crew Survival (C1.55, D5.6)', () => {
    // IFT 1+2 = 3: KIA, more than half the K/1 DR 5.
    const { engine, state } = game([2, 3, 1, 2, 1, 1], [...SK, ...aslCoreModules]);
    const t = fire(engine, state);
    expect(t.state.pieces['pz']!.tags['wreck']).toBe(true);
    expect(t.state.pieces['pz']!.tags[WRECK_BURNING_TAG]).toBeUndefined();
    expect(ev(t.events, CREW_SURVIVAL_EVENT)).toEqual([expect.objectContaining({ vehicle: 'pz' })]);
  });
});
