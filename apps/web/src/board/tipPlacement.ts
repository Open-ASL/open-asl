/** A round handle on the map that a hint card must not cover. */
export interface TipDot {
  x: number;
  y: number;
  r: number;
}

export interface TipBox {
  /** The card's edge nearest its handle, and whether the card runs to the left of that edge. */
  edge: number;
  left: boolean;
}

/**
 * Where a handle's hint card goes so that it covers no handle, its own included: the card is pushed away from its
 * handle, past every dot it would lie on, on the side asked for. If that runs it off the pane (`min`..`max`), the other
 * side is tried; if both do, the side asked for is kept.
 */
export function clearTip(want: TipBox, other: number, width: number, top: number, bottom: number, dots: TipDot[], gap: number, min = -Infinity, max = Infinity): TipBox {
  const push = (edge: number, left: boolean): number => {
    for (let n = 0; n <= dots.length; n++) {
      const x0 = left ? edge - width : edge;
      const x1 = left ? edge : edge + width;
      const hit = dots.filter((d) => d.y + d.r > top && d.y - d.r < bottom && d.x + d.r > x0 && d.x - d.r < x1);
      if (!hit.length) break;
      edge = left ? Math.min(...hit.map((d) => d.x - d.r)) - gap : Math.max(...hit.map((d) => d.x + d.r)) + gap;
    }
    return edge;
  };
  const fits = (edge: number, left: boolean) => (left ? edge - width >= min : edge + width <= max);
  const a = push(want.edge, want.left);
  if (fits(a, want.left)) return { edge: a, left: want.left };
  const b = push(other, !want.left);
  return fits(b, !want.left) ? { edge: b, left: !want.left } : { edge: a, left: want.left };
}
