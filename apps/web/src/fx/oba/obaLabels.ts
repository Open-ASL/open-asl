import type { QueryEnv } from '@asl/engine';
import { obaBattery, sideNameOf, type ObaBatteryDef } from '@asl/rules';
import { t } from '../../i18n';

/** A battery as the player reads it: "German 105mm battery" (ASLRB C1.1), "... mortar battery" for battalion mortar OBA. */
export function batteryName(env: QueryEnv, def: ObaBatteryDef | string): string {
  const d = typeof def === 'string' ? obaBattery(env, def) : def;
  if (!d) return String(def);
  const params = { side: sideNameOf(env, d.side), caliber: String(d.caliber) };
  return d.rocket ? t('fx.oba.live.rocketName', params) : d.battalionMortar ? t('fx.oba.live.mortarName', params) : t('fx.oba.live.name', params);
}

/**
 * A Bombardment area as the player reads it (ASLRB C1.81): "board u", or "the west halves of boards u and v (A-Q)". Its id
 * is `u` for a board, `u.west+v.west` for two printed halfboards.
 */
export function bombardAreaName(id: string): string {
  const parts = id.split('+').map((x) => x.split('.') as [string, string?]);
  if (parts.length === 1 && !parts[0]![1]) return t('screen.bombard.areaBoard', { board: parts[0]![0] });
  const boards = parts.map((x) => x[0]);
  const halves = new Set(parts.map((x) => x[1]));
  const half = halves.size === 1 ? [...halves][0] : 'mixed';
  const params = { a: boards[0]!, b: boards[1] ?? '' };
  return half === 'west' ? t('screen.bombard.areaWest', params) : half === 'east' ? t('screen.bombard.areaEast', params) : t('screen.bombard.areaHalves', { list: parts.map((x) => `${x[0]} ${x[1] ?? ''}`).join(', ') });
}

/** A Fire Mission's name (ASLRB C1.7): HE Concentration, Harassing Fire, SMOKE or WP Concentration. */
export const missionName = (type: string | undefined): string =>
  type === 'harass' ? t('fx.oba.mission.harass') : type === 'barrage' ? t('fx.oba.variant.barrageTitle') : type === 'smokeBarrage' ? t('fx.oba.variant.smokeBarrageTitle') : type === 'wpBarrage' ? t('fx.oba.variant.wpBarrageTitle') : type === 'smoke' ? t('fx.oba.variant.smokeTitle') : type === 'wp' ? t('fx.oba.variant.wpTitle') : t('fx.oba.mission.he');
