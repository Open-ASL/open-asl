import type { HexId, QueryEnv } from '@asl/engine';
import { statics } from '@asl/rules';

/*
 * Board geometry for Offboard Artillery: hex centres in board-pane pixels, read from the board's hex-to-screen mapping each
 * frame, so the overlay follows the map as it is panned or zoomed; positions off the map (C1.321) are extrapolated.
 */

export interface P {
  x: number;
  y: number;
}

export interface Geom {
  /** A hex's centre in pane pixels (null when the hex is not on the map). */
  c(hex: HexId): P | null;
  /** Centre-to-corner radius of a hex, px. */
  R: number;
  /** The screen angle (radians) from a hex centre toward its hexside 1 (the top hexside of the AR counter). */
  up: number;
  /** The hex's outline as an SVG points list, `k` × its size. */
  poly(hex: HexId, k?: number): string;
  /** A point `d` hex-radii from a hex centre toward its hexside `side` (1..6, clockwise from the top; C1.31). */
  toward(hex: HexId, side: number, d: number): P | null;
  /** The pane's size. */
  w: number;
  h: number;
  /**
   * The playing area in pane pixels: the box of the map's hex centres, as the board edges run through the centres of the
   * half hexes along them. What is drawn for a Blast Area is clipped to it. Null when it cannot be read.
   */
  board: { x0: number; y0: number; x1: number; y1: number } | null;
}

type MapLike = {
  hex(id: HexId): { cube: { q: number; r: number; s: number } } | undefined;
  atCube?(c: { q: number; r: number; s: number }): { id: HexId } | undefined;
  hexes(): Iterable<{ id: HexId; cube: { q: number; r: number; s: number } }>;
};

/** The cube step across the AR counter's hexside n (1 top, clockwise), as the C1.31 Direction of Error reads it. */
const SIDE: Record<number, [number, number, number]> = { 1: [0, -1, 1], 2: [1, -1, 0], 3: [1, 0, -1], 4: [0, 1, -1], 5: [-1, 1, 0], 6: [-1, 0, 1] };

export const mapOf = (env: QueryEnv) => statics(env).map as unknown as MapLike;

/** The hex across the AR counter's hexside `side` from `hex`, `n` hexes along the Hex Grain (C1.31); null off the map. */
export function grainHex(env: QueryEnv, hex: HexId, side: number, n: number): HexId | null {
  const m = mapOf(env);
  const c = m.hex(hex)?.cube;
  const d = SIDE[side];
  if (!c || !d) return null;
  return m.atCube?.({ q: c.q + d[0] * n, r: c.r + d[1] * n, s: c.s + d[2] * n })?.id ?? null;
}

/** Hex distance between two map hexes. */
export function hexDist(env: QueryEnv, a: HexId, b: HexId): number {
  const m = mapOf(env);
  const x = m.hex(a)?.cube;
  const y = m.hex(b)?.cube;
  if (!x || !y) return Infinity;
  return Math.max(Math.abs(x.q - y.q), Math.abs(x.r - y.r), Math.abs(x.s - y.s));
}

/** Every map hex within `n` hexes of `hex` (the hex itself included): a Blast Area (C1.32, C1.72) or a reach ring (C1.4). */
export function hexesWithin(env: QueryEnv, hex: HexId, n: number): HexId[] {
  const out: HexId[] = [];
  for (const h of mapOf(env).hexes()) if (hexDist(env, hex, h.id) <= n) out.push(h.id);
  return out;
}

export function allHexes(env: QueryEnv): HexId[] {
  return [...mapOf(env).hexes()].map((h) => h.id);
}

type BoardHook = { hexToClient(id: HexId): P | null };
type Cube = { q: number; r: number; s: number };

/**
 * A key for a position on the map or off it (C1.321: a round kept on "an extra board butted against the playing area"): its
 * hex id on the map, else `@q,r,s`. `Geom.c` places either.
 */
export const posKey = (pos: Cube & { hex?: HexId }): HexId => pos.hex ?? `@${pos.q},${pos.r},${pos.s}`;
const parseKey = (k: string): Cube | null => {
  if (!k.startsWith('@')) return null;
  const [q, r, s] = k.slice(1).split(',').map(Number);
  return q === undefined || r === undefined || s === undefined ? null : { q, r, s };
};

/** The hex (or offboard position) `n` hexes across the AR counter's hexside `side` from `hex` (C1.31), off the map too. */
export function grainKey(env: QueryEnv, hex: HexId, side: number, n: number): HexId | null {
  const m = mapOf(env);
  const c = m.hex(hex)?.cube ?? parseKey(hex);
  const d = SIDE[side];
  if (!c || !d) return null;
  const to = { q: c.q + d[0] * n, r: c.r + d[1] * n, s: c.s + d[2] * n };
  return m.atCube?.(to)?.id ?? posKey(to);
}

/** The hexes at the corners of the map's hex grid (its convex hull's vertices among them), once per map. */
const cornerCache = new WeakMap<object, HexId[]>();
function cornerHexes(m: MapLike): HexId[] {
  const hit = cornerCache.get(m);
  if (hit) return hit;
  // The extremes along sixteen directions of the axial plane: a rectangle's corners are among them, at any orientation.
  const dirs: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1], [2, 1], [1, 2], [2, -1], [1, -2]];
  const best = new Map<string, { v: number; id: HexId }>();
  for (const h of m.hexes())
    for (const [a, b] of dirs)
      for (const sgn of [1, -1]) {
        const v = sgn * (a * h.cube.q + b * h.cube.r);
        const k = `${a},${b},${sgn}`;
        const cur = best.get(k);
        if (!cur || v > cur.v) best.set(k, { v, id: h.id });
      }
  const out = [...new Set([...best.values()].map((x) => x.id))];
  cornerCache.set(m, out);
  return out;
}

/**
 * The geometry as the board is drawn now. `toClient` is the board's own hex-to-screen mapping (the game screen's); the
 * development hook stands in without it. Positions off the map are extrapolated from the grid's two axes at `anchor`.
 */
export function readGeom(env: QueryEnv, pane: HTMLElement | null, anchor: HexId, toClient?: ((id: HexId) => P | null) | null): Geom | null {
  const hook = toClient ?? (window as unknown as { aslBoard?: BoardHook }).aslBoard?.hexToClient;
  if (!hook || !pane) return null;
  const r = pane.getBoundingClientRect();
  const onMap = (hex: HexId): P | null => {
    const p = hook(hex);
    return p ? { x: p.x - r.left, y: p.y - r.top } : null;
  };
  const m = mapOf(env);
  const ac = m.hex(anchor)?.cube;
  const a0 = onMap(anchor);
  // The screen steps of the grid's q and r axes at the anchor (whichever neighbours are on the map).
  const step = (d: [number, number, number]): P | null => {
    if (!ac || !a0) return null;
    for (const k of [1, -1]) {
      const h = m.atCube?.({ q: ac.q + d[0] * k, r: ac.r + d[1] * k, s: ac.s + d[2] * k });
      const p = h ? onMap(h.id) : null;
      if (p) return { x: ((p.x - a0.x) * k), y: ((p.y - a0.y) * k) };
    }
    return null;
  };
  const vq = step([1, 0, -1]);
  const vr = step([0, 1, -1]);
  const c = (hex: HexId): P | null => {
    const cube = parseKey(hex);
    if (!cube) return onMap(hex);
    if (!ac || !a0 || !vq || !vr) return null;
    const dq = cube.q - ac.q;
    const dr = cube.r - ac.r;
    return { x: a0.x + vq.x * dq + vr.x * dr, y: a0.y + vq.y * dq + vr.y * dr };
  };
  const a = c(anchor);
  // Hexside 1's direction: toward the hex above the anchor, or away from the one below it (an anchor on the top edge).
  const top = grainHex(env, anchor, 1, 1);
  const below = top ? null : grainHex(env, anchor, 4, 1);
  const b = top ? c(top) : below ? c(below) : null;
  if (!a || !b) return null;
  const D = Math.hypot(b.x - a.x, b.y - a.y);
  const R = D / Math.sqrt(3);
  const up = top ? Math.atan2(b.y - a.y, b.x - a.x) : Math.atan2(a.y - b.y, a.x - b.x);
  const poly = (hex: HexId, k = 1) => {
    const o = c(hex);
    if (!o) return '';
    const pts: string[] = [];
    for (let i = 0; i < 6; i++) {
      const ang = up + Math.PI / 6 + (i * Math.PI) / 3;
      pts.push(`${(o.x + Math.cos(ang) * R * k).toFixed(1)},${(o.y + Math.sin(ang) * R * k).toFixed(1)}`);
    }
    return pts.join(' ');
  };
  const toward = (hex: HexId, side: number, d: number): P | null => {
    const o = c(hex);
    if (!o) return null;
    const ang = up + ((side - 1) * Math.PI) / 3;
    return { x: o.x + Math.cos(ang) * R * d, y: o.y + Math.sin(ang) * R * d };
  };
  const corners = cornerHexes(m).map((h) => onMap(h)).filter((x): x is P => !!x);
  const board = corners.length ? { x0: Math.min(...corners.map((x) => x.x)), y0: Math.min(...corners.map((x) => x.y)), x1: Math.max(...corners.map((x) => x.x)), y1: Math.max(...corners.map((x) => x.y)) } : null;
  return { c, R, up, poly, toward, w: r.width, h: r.height, board };
}
