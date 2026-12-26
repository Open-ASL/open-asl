import type { HexId } from '@asl/engine';
import type { Statics } from '@asl/rules';

/** The terrain of a shellhole hex (ASLRB B2), as the map carries it once an SSR has redrawn a printed terrain into it. */
const SHELLHOLES = 'shellholes';

/**
 * The hexes a scenario's terrain redraw makes shellholes ("Orchards are shellholes": ASLRB B2) that the board art drawn
 * for the scenario does not show, so the map draws the shellhole counter on them, as on a shellhole placed in play
 * (B2.1, C1.823). A board the scenario draws with its own art (its entry's `art`: a scenario base or overlays drawn for
 * its SSRs) shows the redrawn terrain, and gets no counter. No board prints shellholes, so every shellhole hex of the
 * map is a redrawn one. Presentation only: the rules read the hex's terrain, never the counter.
 */
export function redrawnShellholeMarkers(st: Pick<Statics, 'map' | 'scenario'>): Set<HexId> {
  const drawn = new Set(st.scenario.boards.filter((b) => !!b.art?.base || !!b.art?.overlays?.length).map((b) => b.board));
  const out = new Set<HexId>();
  for (const h of st.map.hexes()) if (h.terrain === SHELLHOLES && !drawn.has(h.board)) out.add(h.id);
  return out;
}

const memo = new WeakMap<object, Set<HexId>>();
/** `redrawnShellholeMarkers`, once per map (the redraw is fixed for the game). */
export function redrawnShellholeMarkersOf(st: Pick<Statics, 'map' | 'scenario'>): Set<HexId> {
  let out = memo.get(st.map);
  if (!out) memo.set(st.map, (out = redrawnShellholeMarkers(st)));
  return out;
}
