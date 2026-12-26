import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { shotContext } from '../src';
import { sk2CoreModules } from '../src/sk2';
import { sk3CoreModules } from '../src/sk3';
import { RU_VS_GE, act, makeEngine, type PieceSpec } from './fixtures';

/*
 * AFV cover on the Infantry Target Type (SK4 7.4; SK4 3.2.4 To Hit Case 17): "All Infantry in the same location as a
 * wreck/friendly AFV are entitled to a +1 TEM (negating FFMO)", and on the ITT the target's TEM is a To Hit DRM, not an
 * IFT DRM. So an ordnance shot on the ITT at a squad beside its own AFV in the open takes +1 To Hit, and the IFT attack
 * after a hit takes no second +1. The cover applies only where the hex has no other positive TEM, and never from an AFV
 * of the firer's own side.
 */

const extra = [...sk2CoreModules, ...sk3CoreModules];
const ev = (r: { events: { type: string; payload: unknown }[] }, type: string) => r.events.filter((e) => e.type === type).map((e) => e.payload as Record<string, unknown>);

/** A German PzKpfw IVF2 in yM9 facing north; a Russian squad in yM6 (range 3) with `others` there too. */
const game = (others: PieceSpec[], dice: number[] = [], terrain: Record<string, { terrain: string }> = {}) =>
  makeEngine({
    scenario: { ...RU_VS_GE, firstSide: 'ge' },
    extra,
    dice,
    terrain,
    pieces: [{ id: 'pz', def: 'ge.pzivf2', side: 'ge', hex: 'yM9', tags: { vca: 0, ca: 0 } }, { id: 'q', def: 'ru.447', side: 'ru', hex: 'yM6' }, ...others],
  });
const t34: PieceSpec = { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'yM6', tags: { vca: 3, ca: 3 } };
const ittShot = { weapon: 'pz', target: 'yM6', targetType: 'ITT' as const, ammo: 'HE' as const };
const thDrm = (engine: Engine, state: GameState) => {
  const env = engine.env(state);
  return env.explain('ordnance.thDrm', shotContext(env, ittShot as never, 'prep', 'ge'), 0);
};
const covered = (r: ReturnType<typeof thDrm>) => r.trace.some((t) => t.id === 'sk3.th.afv-cover' && !t.suppressedBy && t.before !== t.after);

describe('AFV cover on an Infantry Target Type shot (SK4 7.4, 3.2.4 Case 17)', () => {
  it('a squad beside its own AFV in the open: +1 on the To Hit DR', () => {
    const { engine, state } = game([t34]);
    const r = thDrm(engine, state);
    expect(covered(r)).toBe(true);
    // +1 BU firer, +1 AFV cover.
    expect(r.value).toBe(2);
  });

  it('a wreck gives the same cover', () => {
    const { engine, state } = game([{ ...t34, tags: { ...t34.tags, wreck: true } }]);
    expect(covered(thDrm(engine, state))).toBe(true);
  });

  it('no cover from an AFV of the firer’s side, nor where the hex has a positive TEM of its own', () => {
    const own = game([{ id: 'g', def: 'ge.pzivf2', side: 'ge', hex: 'yM6', tags: { vca: 3, ca: 3 } }]);
    expect(covered(thDrm(own.engine, own.state))).toBe(false);
    const woods = game([t34], [], { yM6: { terrain: 'woods' } });
    const r = thDrm(woods.engine, woods.state);
    expect(covered(r)).toBe(false);
    expect(r.trace.some((t) => t.id === 'sk2.th.tem' && t.before !== t.after)).toBe(true);
  });

  it('the +1 turns a hit into a miss, and a hit takes no second +1 on the IFT', () => {
    // 4+3 = 7, +1 BU, +1 cover = 9 > 8 (range 3): a miss. Without the cover it would have hit.
    const miss = game([t34], [4, 3]);
    expect(ev(act(miss.engine, miss.state, { type: 'fire.ordnance', shot: ittShot }), 'sk2.ordnance.shot')[0]).toMatchObject({ outcome: 'miss' });
    // 3+3 + 2 = 8: a hit. 75mm: the 12 column; IFT 3+4 = 7 with no DRM: a 2MC on the squad.
    const hit = game([t34], [3, 3, 3, 4, 1, 1]);
    const r = act(hit.engine, hit.state, { type: 'fire.ordnance', shot: ittShot });
    expect(ev(r, 'sk2.ordnance.shot')[0]).toMatchObject({ outcome: 'hit' });
    expect(ev(r, 'sk1.fire.result').find((e) => e['unit'] === 'q')).toMatchObject({ result: { kind: 'MC', n: 2 }, finalDr: 7 });
  });
});
