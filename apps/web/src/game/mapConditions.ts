import type { HexId, QueryEnv } from '@asl/engine';
import { columnIndex, orchardsInSeason, statics, weatherOf, type Ground } from '@asl/rules';
import { boardHexCenter, type ArtPlan } from '../board/seasonArt';

/** A hex that plays as other terrain than the board prints: grain out of season, an SSR's flooded fields. */
export interface TerrainShift {
  hex: HexId;
  /** The terrain id the board art shows. */
  printed: string;
  /** The terrain id the rules play it as. */
  now: string;
  /** Why, in the rules' words ("grain out of season = Open Ground", "SSR terrain"). */
  why: string;
}

/**
 * What the scenario's month, weather and special rules do to the printed map, as the rules see them, so the board
 * can be drawn that way (VASL's board SSR transformations, driven by the engine instead of a menu).
 */
export interface MapConditions {
  shifts: TerrainShift[];
  /** Every printed grain hex plays as this one terrain (the season, or an SSR such as S33's Plowed Fields). */
  grainTo: string | null;
  /** Orchards are out of season (ASLRB B14.2: bare, no LOS obstacle between elevations). */
  orchardsBare: boolean;
  ground: Ground;
}

export const NO_MAP_CONDITIONS: MapConditions = { shifts: [], grainTo: null, orchardsBare: false, ground: 'normal' };

type Trace = { label?: string; suppressedBy?: string; before: unknown; after: unknown; secret?: true }[];
/** The rule that made a change: the last applied entry that changed the value and may be shown. */
const why = (trace: Trace) => [...trace].reverse().find((t) => !t.suppressedBy && !t.secret && t.before !== t.after && t.label)?.label;

const isOrchard = (h: { terrain: string; features: string[] }) => h.terrain === 'orchard' || h.features.some((f) => f === 'orchard-road' || f.startsWith('orchard-road:'));

/** The map's conditions now: every hex's terrain asked of the engine and set beside the art's. */
export function mapConditions(env: QueryEnv): MapConditions {
  const s = statics(env);
  const shifts: TerrainShift[] = [];
  let grain: string | null | undefined;
  let orchards = false;
  for (const h of s.map.hexes()) {
    if (s.map.isHidden?.(h.id)) continue;
    if (isOrchard(h)) orchards = true;
    let res: { value: string; trace: Trace };
    try {
      res = env.explain('hex.terrain', { hex: h.id }, h.terrain);
    } catch {
      continue;
    }
    if (h.terrain === 'grain') grain = grain === undefined ? res.value : grain === res.value ? grain : null;
    if (res.value !== h.terrain && s.terrain[res.value]) shifts.push({ hex: h.id, printed: h.terrain, now: res.value, why: why(res.trace) ?? 'scenario special rule' });
  }
  return {
    shifts,
    grainTo: grain && grain !== 'grain' ? grain : null,
    orchardsBare: orchards && !orchardsInSeason(env),
    ground: weatherOf(env).ground,
  };
}

/** The terrains the board art can be redrawn as, for the board's grain or a single hex. */
const ART_TERRAIN = new Set(['open', 'plowed', 'flooded']);

/** What to redraw on each board of the map, by board id; a board with nothing to redraw is left out. */
export function artPlans(env: QueryEnv, c: MapConditions): Record<string, ArtPlan> {
  const map = statics(env).map;
  const grainTo = c.grainTo && ART_TERRAIN.has(c.grainTo) ? c.grainTo : null;
  const out: Record<string, ArtPlan> = {};
  const plan = (board: string) => (out[board] ??= { grainTo, hexes: [], bareOrchards: c.orchardsBare, ground: c.ground === 'snow' ? 'snow' : 'normal' });
  // Mud is kept and shown in words, but the board art is left as printed for it.
  for (const h of map.hexes()) plan(h.board);
  for (const sh of c.shifts) {
    // Grain the board-wide redraw already covers needs nothing more.
    if (sh.printed === 'grain' && sh.now === grainTo) continue;
    if (!ART_TERRAIN.has(sh.now)) continue;
    const h = map.hex(sh.hex);
    if (!h) continue;
    plan(h.board).hexes.push({ ...boardHexCenter(columnIndex(h.colLabel), h.row), to: sh.now });
  }
  for (const [b, p] of Object.entries(out)) if (!p.grainTo && p.hexes.length === 0 && !p.bareOrchards && p.ground === 'normal') delete out[b];
  return out;
}

/** The map conditions in words, for the briefing: "Grain is Open Ground (grain out of season = Open Ground)". */
export function conditionLines(env: QueryEnv, c: MapConditions): string[] {
  const s = statics(env);
  const name = (t: string) => s.terrain[t]?.name ?? t;
  const out: string[] = [];
  const grain = c.shifts.find((x) => x.printed === 'grain' && x.now === c.grainTo);
  if (grain) out.push(`Grain is ${name(grain.now)} (${grain.why})`);
  const rest = new Map<string, TerrainShift[]>();
  for (const x of c.shifts) {
    if (x.printed === 'grain' && x.now === c.grainTo) continue;
    const key = `${x.printed}→${x.now}`;
    rest.set(key, [...(rest.get(key) ?? []), x]);
  }
  for (const xs of rest.values()) {
    const ids = xs.map((x) => x.hex.slice(1));
    out.push(`${name(xs[0]!.printed)} in ${ids.length > 6 ? `${ids.length} hexes` : ids.join(', ')} is ${name(xs[0]!.now)} (${xs[0]!.why})`);
  }
  if (c.orchardsBare) out.push('Orchards are out of season: bare, a +1 Hindrance and never an obstacle between elevations');
  if (c.ground === 'snow') out.push('Ground Snow');
  if (c.ground === 'mud') out.push('Mud');
  return out;
}

/** The stack card's note for a hex the map shows changed: "printed Grain · grain out of season = Open Ground". */
export function shiftNote(env: QueryEnv, hex: HexId): string | null {
  const s = statics(env);
  const h = s.map.hex(hex);
  if (!h) return null;
  const res = env.explain('hex.terrain', { hex }, h.terrain);
  if (res.value !== h.terrain) {
    const w = why(res.trace);
    return `printed ${s.terrain[h.terrain]?.name ?? h.terrain}${w ? ` · ${w}` : ''}`;
  }
  if (isOrchard(h) && !orchardsInSeason(env)) return 'orchard out of season: bare, a +1 Hindrance and never an obstacle between elevations';
  return null;
}
