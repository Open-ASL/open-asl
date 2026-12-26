import { describe, expect, it } from 'vitest';
import type { Engine, GameState, LoggedEvent, RuleModule } from '@asl/engine';
import { aslCoreModules, piecesModule, shotContext, turnModule } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * B9.33: "The TEM of shellholes, bridges, and entrenchments can be reduced in a similar manner by a firer's elevation
 * advantage": one per full level by which the firer's height above the target hex's base level exceeds the range. A
 * German squad in a shellhole hex (uO3) fired on by a Russian squad on level 1 of the building beside it (uP3, one level
 * over a range of one: no cut) and by one two levels up (cut to 0).
 */
const ASL: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const SCEN = { firstSide: 'ru', ruleset: 'full-asl', sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }], forces: [] };
const game = (pieces: PieceSpec[], terrain: Record<string, object> = {}) =>
  makeEngine({ board: 'u', terrain: { uO3: { terrain: 'shellholes' }, ...terrain }, scenario: SCEN as never, modules: ASL, pieces: [...pieces, { id: 'gfar', def: 'ge.467', side: 'ge', hex: 'uY10' }], startPhase: 'PFPh', dice: [6, 6, 6, 6] }) as { engine: Engine; state: GameState };
const result = (events: LoggedEvent[], unit: string) => events.find((e) => e.type === 'sk1.fire.result' && (e.payload as { unit: string }).unit === unit)?.payload as { drm?: number; explain?: { label?: string }[] } | undefined;

describe('B9.33: a firer\'s elevation advantage reduces the shellhole TEM', () => {
  it('one level up at range 1 keeps the +1', () => {
    const { engine, state } = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: 'uO3' }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'uP3', level: 1 }]);
    const r = act(engine, state, { type: 'fire', decl: { units: ['r'], sw: [], target: 'uO3' } });
    const attack = r.events.find((e) => e.type === 'sk1.fire.attack')?.payload as { drm: number };
    expect(attack.drm).toBe(1);
    expect(result(r.events as LoggedEvent[], 'g')?.drm ?? 0).toBe(0);
  });

  it('two levels up at range 1: the +1 is gone (-1 per Infantry unit there)', () => {
    const { engine, state } = game([{ id: 'g', def: 'ge.467', side: 'ge', hex: 'uO3' }, { id: 'r', def: 'ru.447', side: 'ru', hex: 'uP3', level: 2 }]);
    const r = act(engine, state, { type: 'fire', decl: { units: ['r'], sw: [], target: 'uO3' } });
    const res = result(r.events as LoggedEvent[], 'g');
    expect(res?.drm).toBe(-1);
    expect((res?.explain ?? []).map((n) => n.label)).toContainEqual(expect.stringMatching(/shellhole TEM reduced by the firer's elevation advantage/));
  });

  it('on the Infantry Target Type, where the TEM is a To Hit DRM (C3.33): -1 To Hit from a Gun on a hill two levels up at range 1', () => {
    const gun = (elevation: number) =>
      game([{ id: 'r', def: 'ru.447', side: 'ru', hex: 'uO3' }, { id: 'gc', def: 'ge.228c', side: 'ge', hex: 'uP3' }, { id: 'ag', def: 'ge.AT75L', side: 'ge', heldBy: 'gc' }], { uP3: { terrain: 'open', elevation } });
    const ids = (elevation: number) => {
      const { engine, state } = gun(elevation);
      const env = engine.env(state);
      return env.explain('ordnance.thDrm', shotContext(env, { weapon: 'ag', target: 'uO3', targetType: 'ITT' }, 'prep', 'ge'), 0).trace.filter((t) => !t.suppressedBy).map((t) => t.id);
    };
    expect(ids(2)).toContain('asl.shellholes.elevation.th');
    expect(ids(1)).not.toContain('asl.shellholes.elevation.th');
  });
});
