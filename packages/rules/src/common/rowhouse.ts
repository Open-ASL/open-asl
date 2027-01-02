import type { HexId, QueryEnv } from '@asl/engine';
import { cornerName, mod6, sideToward } from './hexCorners';
import { hexOfLoc, levelOfLoc, locId, type LocId } from './location';
import { statics } from './pieces';

/** B23.71. A black bar belongs to the shared side, not just one of its hexes. */
export function rowhouseSide(env: QueryEnv, a: HexId, b: HexId): boolean {
  return !!statics(env)
    .map.hexside?.(a, b)
    ?.some((s) => s.kind === 'rowhouse');
}

/** A Breach only opens the two corresponding Locations, and works both ways. */
export function rowhouseOpening(env: QueryEnv, a: LocId, b: LocId): boolean {
  const x = hexOfLoc(a),
    y = hexOfLoc(b);
  const rubble = env.state.ext['asl.rubble'] as Record<string, { from: number }> | undefined;
  if (rubble?.[x]?.from === 0 && rubble[y]?.from === 0) return true;
  if (levelOfLoc(a) !== levelOfLoc(b)) return false;
  const breaches = env.state.ext['asl.breach'] as { loc: LocId; toward: HexId }[] | undefined;
  return !!breaches?.some(
    (e) => (e.loc === a && e.toward === y) || (e.loc === b && e.toward === x),
  );
}

export function rowhouseBar(env: QueryEnv, a: LocId, b: LocId): boolean {
  return rowhouseSide(env, hexOfLoc(a), hexOfLoc(b)) && !rowhouseOpening(env, a, b);
}

/** The interior wall isn't ADJACENT above ground. A Breach DC can still reach it. */
export function rowhouseTargets(env: QueryEnv, at: LocId) {
  const map = statics(env).map;
  return map
    .neighbors(hexOfLoc(at))
    .map((h) => locId(h, levelOfLoc(at)))
    .filter(
      (to) =>
        rowhouseBar(env, at, to) && (map.hex(hexOfLoc(to))?.building?.upper ?? 0) >= levelOfLoc(at),
    );
}

export function rowhouseVertices(env: QueryEnv, from: LocId, to: LocId) {
  if (levelOfLoc(from) || levelOfLoc(to) || !rowhouseBar(env, from, to)) return [];
  const map = statics(env).map;
  const side = sideToward(map, from, to);
  if (side === null) return [];
  return [side, mod6(side + 1)].map((vertex) => ({
    vertex,
    via: cornerName(map, from, vertex)?.find((x) => x !== to),
  }));
}
