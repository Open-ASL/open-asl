import type { CSSProperties, ReactNode } from 'react';
import type { HexId, QueryEnv } from '@asl/engine';
import { counterImage, markerImage } from '../../game/assets';
import { grainHex, grainKey, type Geom, type P } from './obaGeom';
import { clamp01, easeIn, easeInOut, easeOut, hash01, lerp, seg, wobble } from './obaTiming';
import { StillDie } from './BatteryCard';

/*
 * The board side of Offboard Artillery (ASLRB C1.3–C1.72), drawn over the map for the mock-ups: the Observer and his
 * radio, the AR/SR/FFE counters (VASL art on the battery's colour), LOS from the Observer, the AR's compass and the
 * drift of an inaccurate round along the Hex Grain, reach rings, Blast Areas, the rounds landing and the results.
 */

export const GE_FACE = '#9cc3e1';
const SR_RED = '#c8362f';

/** A hex's outline. */
export function HexMark({ g, hex, stroke = 'none', fill = 'none', width = 2, dash, opacity = 1, k = 1, glow }: { g: Geom; hex: HexId; stroke?: string; fill?: string; width?: number; dash?: string; opacity?: number; k?: number; glow?: string }) {
  return <polygon points={g.poly(hex, k)} fill={fill} stroke={stroke} strokeWidth={width} strokeDasharray={dash} opacity={opacity} strokeLinejoin="round" style={glow ? { filter: `drop-shadow(0 0 6px ${glow})` } : undefined} />;
}

/** The outer edge of a set of hexes (a Blast Area, a reach ring): only hexsides with no member beyond them; `inner` leaves out those along the map edge. */
export function Region({ g, env, hexes, stroke, width = 2.5, dash, opacity = 1, glow, inner }: { g: Geom; env: QueryEnv; hexes: HexId[]; stroke: string; width?: number; dash?: string; opacity?: number; glow?: string; inner?: boolean }) {
  const set = new Set(hexes);
  const segs: string[] = [];
  for (const h of hexes) {
    const o = g.c(h);
    if (!o) continue;
    for (let side = 1; side <= 6; side++) {
      const n = grainHex(env, h, side, 1);
      if (n && set.has(n)) continue;
      if (inner && !n) continue;
      const a = g.up + ((side - 1) * Math.PI) / 3;
      const a1 = a - Math.PI / 6;
      const a2 = a + Math.PI / 6;
      segs.push(`M${(o.x + Math.cos(a1) * g.R).toFixed(1)} ${(o.y + Math.sin(a1) * g.R).toFixed(1)}L${(o.x + Math.cos(a2) * g.R).toFixed(1)} ${(o.y + Math.sin(a2) * g.R).toFixed(1)}`);
    }
  }
  return <path d={segs.join('')} fill="none" stroke={stroke} strokeWidth={width} strokeDasharray={dash} strokeLinecap="round" opacity={opacity} style={glow ? { filter: `drop-shadow(0 0 5px ${glow})` } : undefined} />;
}

/** Hexes darkened (out of the Observer's LOS, beyond a Correction's reach). */
export function Shade({ g, hexes, opacity = 0.55, fill = '#05080a' }: { g: Geom; hexes: HexId[]; opacity?: number; fill?: string }) {
  return (
    <g opacity={opacity}>
      {hexes.map((h) => (
        <polygon key={h} points={g.poly(h, 1.01)} fill={fill} />
      ))}
    </g>
  );
}

/** The Observer's LOS to a hex: a dashed brass thread, or red to where it is blocked. */
export function LosLine({ g, from, to, ok, blockedAt, t: now }: { g: Geom; from: HexId; to: HexId; ok: boolean; blockedAt?: P | null; t: number }) {
  const a = g.c(from);
  const b = g.c(to);
  if (!a || !b) return null;
  const end = !ok && blockedAt ? blockedAt : b;
  const color = ok ? '#f0cf72' : '#ff5f55';
  return (
    <g>
      <line x1={a.x} y1={a.y} x2={end.x} y2={end.y} stroke="#000" strokeOpacity={0.55} strokeWidth={6} strokeLinecap="round" />
      <line x1={a.x} y1={a.y} x2={end.x} y2={end.y} stroke={color} strokeWidth={2.4} strokeDasharray="9 6" strokeDashoffset={-now / 30} strokeLinecap="round" />
      {!ok && blockedAt && (
        <>
          <line x1={end.x} y1={end.y} x2={b.x} y2={b.y} stroke={color} strokeOpacity={0.35} strokeWidth={1.6} strokeDasharray="3 6" />
          <g transform={`translate(${end.x} ${end.y})`}>
            <circle r={11} fill="#1a0705" stroke={color} strokeWidth={2} />
            <path d="M-5 -5 L5 5 M5 -5 L-5 5" stroke={color} strokeWidth={2.6} strokeLinecap="round" />
          </g>
        </>
      )}
    </g>
  );
}

/** An OBA counter on the map: the VASL AR/SR/FFE art on the battery's colour (SR red, C1.31). */
export type ObaArt = 'ar' | 'sr' | 'ffe1' | 'ffe2' | 'ffeC';
const ART: Record<ObaArt, { white: string; trans: string }> = {
  ar: { white: 'ObaWar', trans: 'ObaTar' },
  sr: { white: 'ObaWsr', trans: 'ObaTsr' },
  ffe1: { white: 'ObaWffe1', trans: 'ObaTffe1' },
  ffe2: { white: 'ObaWffe2', trans: 'ObaTffe2' },
  ffeC: { white: 'ObaWffeC', trans: 'ObaTffeC' },
};
export function ObaCounter({ g, hex, art, opacity = 1, lift = 0, scale = 1, flipY = 0, from, ghost, harass, style }: { g: Geom; hex: HexId; art: ObaArt; opacity?: number; lift?: number; scale?: number; flipY?: number; from?: ObaArt; ghost?: boolean; harass?: boolean; style?: CSSProperties }) {
  const o = g.c(hex);
  if (!o) return null;
  const size = g.R * 1.22;
  // Mid-flip (FFE:1 → FFE:2 → FFE:C) the old face shows until the counter stands on its edge.
  const shown = from && flipY < 90 ? from : art;
  const red = shown === 'sr';
  const bg = red ? SR_RED : harass ? '#4f78d6' : GE_FACE;
  const src = markerImage(red || harass ? ART[shown].white : ART[shown].trans) ?? '';
  return (
    <div
      className={`oba-counter ${ghost ? 'ghost' : ''}`}
      style={{
        left: o.x - size / 2,
        top: o.y - size / 2 - lift,
        width: size,
        height: size,
        opacity,
        background: bg,
        transform: `perspective(400px) rotateY(${flipY < 90 ? flipY : flipY - 180}deg) scale(${scale})`,
        boxShadow: lift > 0 ? `0 ${6 + lift * 0.6}px ${10 + lift}px rgba(0,0,0,0.55)` : undefined,
        ...style,
      }}
    >
      <img src={src} alt="" />
    </div>
  );
}

/** The AR counter's six numbered hexsides, round its hex (C1.31: the coloured dr names one); `lit` glows. */
export function Compass({ g, hex, lit, p = 1 }: { g: Geom; hex: HexId; lit?: number; p?: number }) {
  const o = g.c(hex);
  if (!o) return null;
  const r1 = g.R * 1.05;
  const r2 = g.R * 1.55;
  const e = easeOut(p);
  return (
    <g opacity={e}>
      {[1, 2, 3, 4, 5, 6].map((side) => {
        const a = g.up + ((side - 1) * Math.PI) / 3;
        const a1 = a - Math.PI / 6 + 0.05;
        const a2 = a + Math.PI / 6 - 0.05;
        const on = side === lit;
        const pt = (r: number, ang: number) => `${(o.x + Math.cos(ang) * r).toFixed(1)} ${(o.y + Math.sin(ang) * r).toFixed(1)}`;
        const d = `M${pt(r1, a1)} L${pt(r2, a1)} A${r2} ${r2} 0 0 1 ${pt(r2, a2)} L${pt(r1, a2)} A${r1} ${r1} 0 0 0 ${pt(r1, a1)}Z`;
        const lx = o.x + Math.cos(a) * (r1 + r2) * 0.5;
        const ly = o.y + Math.sin(a) * (r1 + r2) * 0.5;
        return (
          <g key={side}>
            <path d={d} fill={on ? '#ff7a2f' : 'rgba(10,12,10,0.72)'} stroke={on ? '#ffd29a' : 'rgba(240,207,114,0.55)'} strokeWidth={on ? 2 : 1} style={on ? { filter: 'drop-shadow(0 0 8px #ff7a2f)' } : undefined} />
            <text x={lx} y={ly} textAnchor="middle" dominantBaseline="central" className={`oba-compass-n ${on ? 'on' : ''}`} fontSize={Math.max(11, g.R * 0.34)}>
              {side}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** The drift of an inaccurate round (C1.31): an arrow along the Hex Grain from the AR, hex by hex. `p` 0..n (hexes covered). */
export function Drift({ g, env, from, side, n, p }: { g: Geom; env: QueryEnv; from: HexId; side: number; n: number; p: number }) {
  const a = g.c(from);
  if (!a) return null;
  const path: P[] = [a];
  for (let i = 1; i <= n; i++) {
    const h = grainKey(env, from, side, i);
    const c = h ? g.c(h) : null;
    if (c) path.push(c);
  }
  const k = Math.min(p, n);
  const whole = Math.floor(k);
  const frac = k - whole;
  const tipA = path[Math.min(whole, path.length - 1)]!;
  const tipB = path[Math.min(whole + 1, path.length - 1)]!;
  const tip = { x: lerp(tipA.x, tipB.x, frac), y: lerp(tipA.y, tipB.y, frac) };
  const ang = Math.atan2(tipB.y - tipA.y, tipB.x - tipA.x) || Math.atan2(path[1]!.y - a.y, path[1]!.x - a.x);
  const head = (s: number) => `${tip.x + Math.cos(ang) * s},${tip.y + Math.sin(ang) * s} ${tip.x + Math.cos(ang + 2.5) * s},${tip.y + Math.sin(ang + 2.5) * s} ${tip.x + Math.cos(ang - 2.5) * s},${tip.y + Math.sin(ang - 2.5) * s}`;
  return (
    <g>
      <line x1={a.x} y1={a.y} x2={tip.x} y2={tip.y} stroke="#000" strokeOpacity={0.6} strokeWidth={9} strokeLinecap="round" />
      <line x1={a.x} y1={a.y} x2={tip.x} y2={tip.y} stroke="#ff9a4a" strokeWidth={4} strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 6px rgba(255,122,47,0.9))' }} />
      {path.slice(1, whole + 1).map((c, i) => (
        <g key={i} transform={`translate(${c.x} ${c.y})`}>
          <circle r={g.R * 0.36} fill="#120c06" stroke="#ffb070" strokeWidth={2} />
          <text textAnchor="middle" dominantBaseline="central" className="oba-step-n" fontSize={g.R * 0.42}>
            {i + 1}
          </text>
        </g>
      ))}
      {k > 0 && <polygon points={head(g.R * 0.42)} fill="#ffb070" stroke="#000" strokeWidth={1} />}
    </g>
  );
}

/** A soft cloud: a Spotting Round's puff, SMOKE, WP (white streamers). `p` 0..1. */
export function Puff({ g, hex, p, kind = 'spot', seed = 0 }: { g: Geom; hex: HexId; p: number; kind?: 'spot' | 'smoke' | 'wp' | 'dust'; seed?: number }) {
  const o = g.c(hex);
  if (!o || p <= 0) return null;
  const n = kind === 'spot' ? 7 : kind === 'dust' ? 6 : 10;
  const e = easeOut(clamp01(p * 1.4));
  const fade = kind === 'smoke' || kind === 'wp' ? 1 - 0.25 * clamp01((p - 0.6) / 0.4) : 1 - clamp01((p - 0.55) / 0.45);
  const tint = kind === 'spot' ? '#e9e4d6' : kind === 'wp' ? '#ffffff' : kind === 'dust' ? '#5a4a36' : '#d6d6d0';
  return (
    <g opacity={fade}>
      {kind === 'wp' &&
        Array.from({ length: 9 }, (_, i) => {
          const ang = (i / 9) * Math.PI * 2 + seed;
          const len = g.R * (1.1 + hash01(i + seed) * 0.8) * easeOut(clamp01(p * 2));
          const x2 = o.x + Math.cos(ang) * len;
          const y2 = o.y + Math.sin(ang) * len - len * 0.4;
          return <path key={`s${i}`} d={`M${o.x} ${o.y} Q${o.x + Math.cos(ang) * len * 0.6} ${o.y - len * 0.8} ${x2} ${y2}`} stroke="#fff" strokeWidth={2.2} fill="none" opacity={0.85} style={{ filter: 'drop-shadow(0 0 4px #fff)' }} />;
        })}
      {Array.from({ length: n }, (_, i) => {
        const ang = hash01(i * 3.1 + seed) * Math.PI * 2;
        const d = g.R * (kind === 'spot' ? 0.35 : 0.55) * hash01(i * 7.7 + seed) * e;
        const r = g.R * (kind === 'spot' ? 0.32 : 0.45) * (0.6 + hash01(i * 1.3 + seed) * 0.6) * (0.4 + 0.8 * e);
        return <circle key={i} cx={o.x + Math.cos(ang) * d + wobble(p * 900, i + seed, 2)} cy={o.y + Math.sin(ang) * d - e * g.R * 0.25} r={r} fill={tint} opacity={0.55} />;
      })}
    </g>
  );
}

/** One round of HE landing in a hex (C1.5): a flash, a shock ring, debris and dirty smoke. `p` 0..1 over ~900 ms. */
export function Impact({ g, hex, p, seed = 0, scale = 1, tint = '#ffb347' }: { g: Geom; hex: HexId; p: number; seed?: number; scale?: number; tint?: string }) {
  const o0 = g.c(hex);
  if (!o0 || p <= 0 || p >= 1) return null;
  const off = { x: (hash01(seed + 1) - 0.5) * g.R * 0.5, y: (hash01(seed + 2) - 0.5) * g.R * 0.4 };
  const o = { x: o0.x + off.x, y: o0.y + off.y };
  const R = g.R * scale;
  const flash = 1 - clamp01(p / 0.18);
  const ring = easeOut(clamp01(p / 0.5));
  const smoke = clamp01((p - 0.08) / 0.92);
  return (
    <g>
      <circle cx={o.x} cy={o.y} r={R * (0.3 + 1.5 * ring)} fill="none" stroke="#fff3d0" strokeWidth={3 * (1 - ring) + 0.5} opacity={(1 - ring) * 0.9} />
      {Array.from({ length: 8 }, (_, i) => {
        const smokeA = hash01(i + seed * 5) * Math.PI * 2;
        const d = R * (0.2 + 0.7 * easeOut(smoke)) * (0.6 + hash01(i * 2 + seed) * 0.6);
        return <circle key={i} cx={o.x + Math.cos(smokeA) * d * 0.7} cy={o.y + Math.sin(smokeA) * d * 0.5 - smoke * R * 0.7} r={R * (0.22 + 0.5 * easeOut(smoke)) * (0.7 + hash01(i + seed) * 0.5)} fill={i % 3 === 0 ? '#3a2c20' : '#5b5048'} opacity={0.6 * (1 - smoke) + 0.05} />;
      })}
      {Array.from({ length: 10 }, (_, i) => {
        const a = hash01(i * 9.1 + seed) * Math.PI * 2;
        const d = R * 1.6 * easeOut(clamp01(p / 0.6)) * (0.5 + hash01(i * 4.4 + seed) * 0.6);
        return <circle key={`d${i}`} cx={o.x + Math.cos(a) * d} cy={o.y + Math.sin(a) * d - Math.sin(Math.PI * clamp01(p / 0.6)) * R * 0.5} r={1.6} fill="#2a1d12" opacity={1 - clamp01(p / 0.7)} />;
      })}
      <circle cx={o.x} cy={o.y} r={R * (0.25 + 0.85 * easeOut(clamp01(p / 0.2)))} fill={tint} opacity={flash * 0.95} style={{ filter: `blur(${R * 0.12}px)` }} />
      <circle cx={o.x} cy={o.y} r={R * 0.45 * (1 - clamp01(p / 0.14))} fill="#ffffff" opacity={flash} />
    </g>
  );
}

/** Shells on their way: each Blast Area hex flickers and a streak falls toward it (C1.5's incoming whistle). */
export function Incoming({ g, hexes, p, color = '#ff6a3a' }: { g: Geom; hexes: HexId[]; p: number; color?: string }) {
  return (
    <g>
      {hexes.map((h, i) => {
        const o = g.c(h);
        if (!o) return null;
        const flick = 0.35 + 0.35 * Math.sin(p * 30 + i * 1.7);
        const fall = clamp01((p - 0.35 - hash01(i) * 0.3) / 0.4);
        const sx = o.x + g.R * 2.2;
        const sy = o.y - g.R * 5;
        const x = lerp(sx, o.x, easeIn(fall));
        const y = lerp(sy, o.y, easeIn(fall));
        return (
          <g key={h}>
            <polygon points={g.poly(h, 0.96)} fill={color} opacity={flick * easeOut(clamp01(p * 3)) * 0.35} />
            <circle cx={o.x} cy={o.y} r={g.R * (0.9 - 0.5 * p)} fill="none" stroke={color} strokeWidth={1.5} opacity={0.6 * easeOut(clamp01(p * 3))} strokeDasharray="4 5" />
            {fall > 0 && fall < 1 && <line x1={lerp(sx, x, 0.75)} y1={lerp(sy, y, 0.75)} x2={x} y2={y} stroke="#fff4dc" strokeWidth={2} strokeLinecap="round" opacity={0.85} style={{ filter: 'drop-shadow(0 0 4px #ffb070)' }} />}
          </g>
        );
      })}
    </g>
  );
}

/** Radio waves from the Observer while Contact is attempted (C1.2). */
export function Waves({ g, hex, t: now, color = '#8dff86' }: { g: Geom; hex: HexId; t: number; color?: string }) {
  const o = g.c(hex);
  if (!o) return null;
  return (
    <g>
      {[0, 1, 2].map((i) => {
        const k = ((now / 900 + i / 3) % 1 + 1) % 1;
        return <circle key={i} cx={o.x} cy={o.y} r={g.R * (0.7 + 2.2 * k)} fill="none" stroke={color} strokeWidth={2.2 * (1 - k) + 0.4} opacity={(1 - k) * 0.8} />;
      })}
    </g>
  );
}

/** The VASL Blast Area overlay (red HE, blue Harassing Fire, green for a second battery), sized to its hexes. */
export function BlastArt({ g, hex, art, opacity = 0.85, harass }: { g: Geom; hex: HexId; art: string; opacity?: number; harass?: boolean }) {
  const o = g.c(hex);
  const src = markerImage(art);
  if (!o || !src) return null;
  // The art's bursts sit on the hex centres of a 7-hex (or, for Harassing Fire, 19-hex) cluster.
  const w = g.R * (harass ? 7.6 : 4.6);
  const h = w * (harass ? 321 / 289 : 189 / 173);
  return <img className="oba-blast-art" src={src} alt="" style={{ left: o.x - w / 2, top: o.y - h / 2, width: w, height: h, opacity, ...boardInset(g, o.x - w / 2, o.y - h / 2, w, h) }} />;
}

/**
 * SVG drawn only within the playing area (`Geom.board`): a Blast Area's half hexes along the map edge stop at the edge.
 * `id` names the clip path; unique within the page's layers.
 */
export function BoardClip({ g, id, children }: { g: Geom; id: string; children: ReactNode }) {
  const b = g.board;
  if (!b) return <g>{children}</g>;
  const cid = `oba-clip-${id}`;
  return (
    <g clipPath={`url(#${cid})`}>
      <clipPath id={cid}>
        <rect x={b.x0} y={b.y0} width={b.x1 - b.x0} height={b.y1 - b.y0} />
      </clipPath>
      {children}
    </g>
  );
}

/** A CSS inset clipping a box at (`left`, `top`) of `w` × `h` to the playing area. */
export const boardInset = (g: Geom, left: number, top: number, w: number, h: number): CSSProperties => {
  const b = g.board;
  if (!b) return {};
  const t = Math.max(0, b.y0 - top);
  const r = Math.max(0, left + w - b.x1);
  const bt = Math.max(0, top + h - b.y1);
  const l = Math.max(0, b.x0 - left);
  return t || r || bt || l ? { clipPath: `inset(${t.toFixed(1)}px ${r.toFixed(1)}px ${bt.toFixed(1)}px ${l.toFixed(1)}px)` } : {};
};

/** The Observer: a ring round his hex, his radio beside the stack and a tag (C1.6). */
export function ObserverTag({ g, hex, active, phone, label }: { g: Geom; hex: HexId; active?: boolean; phone?: boolean; label: string }) {
  const o = g.c(hex);
  if (!o) return null;
  const size = g.R * 0.95;
  return (
    <>
      <div className={`oba-obs-ring ${active ? 'active' : ''}`} style={{ left: o.x - g.R * 1.25, top: o.y - g.R * 1.25, width: g.R * 2.5, height: g.R * 2.5 }} />
      <img className="oba-obs-radio" src={counterImage(phone ? 'ge.Phone' : 'ge.Radio', false) ?? ''} alt="" style={{ left: o.x + g.R * 0.62, top: o.y - g.R * 1.1, width: size, height: size }} />
      <div className="oba-obs-tag" style={{ left: o.x - g.R * 0.35, top: o.y + g.R * 0.95 }}>
        <span className="eye" aria-hidden="true" />
        {label}
      </div>
    </>
  );
}

/** A result floating over a hex: the DR (coloured die first) and what it did. */
export function HexResult({ g, hex, p, dice, final, text, tone, sub }: { g: Geom; hex: HexId; p: number; dice?: [number, number]; final?: number; text: string; tone: 'bad' | 'good' | 'neutral'; sub?: string }) {
  const o = g.c(hex);
  if (!o || p <= 0) return null;
  const e = easeOut(clamp01(p * 4));
  return (
    <div className={`oba-hex-result ${tone}`} style={{ left: o.x, top: o.y - g.R * 0.9 - e * 16, opacity: e * (1 - clamp01((p - 0.92) / 0.08)) }}>
      {dice && (
        <span className="ohr-dice">
          <StillDie value={dice[1]} colored t={1000} land={0} size={16} />
          <StillDie value={dice[0]} t={1000} land={0} size={16} />
        </span>
      )}
      {final !== undefined && <b className="ohr-final">{final}</b>}
      <span className="ohr-text">{text}</span>
      {sub && <small>{sub}</small>}
    </div>
  );
}

/**
 * A compact result for a large Blast Area (Harassing Fire's 19 hexes, C1.72): the Final DR and the result in a badge centred
 * on its hex, small enough (under 1.4 × 0.8 hex radii) that the badges of adjacent hexes never meet in either orientation
 * of the board.
 */
export function HexBadge({ g, hex, p, final, text, tone }: { g: Geom; hex: HexId; p: number; final: number; text: string; tone: 'bad' | 'good' | 'neutral' }) {
  const o = g.c(hex);
  if (!o || p <= 0) return null;
  const e = easeOut(clamp01(p * 4));
  const w = g.R * 1.36;
  const h = g.R * 0.74;
  // A half hex along the map edge: the badge is moved in onto the map (the hexes beside it in the next row or column are
  // half a hex up or down, so it still meets none of theirs).
  const b = g.board;
  const left = b ? Math.min(Math.max(o.x - w / 2, b.x0), b.x1 - w) : o.x - w / 2;
  const top = b ? Math.min(Math.max(o.y - h / 2, b.y0), b.y1 - h) : o.y - h / 2;
  return (
    <div className={`oba-hex-badge ${tone}`} style={{ left, top, width: w, height: h, fontSize: Math.max(8, g.R * 0.34), opacity: e * (1 - clamp01((p - 0.92) / 0.08)) }}>
      <b>{final}</b>
      <span>{text}</span>
    </div>
  );
}

/** A label pinned to a hex (a hover note, an explanation). */
export function HexNote({ g, hex, children, side = 'right', tone = 'neutral', dy = 0, reach = 1 }: { g: Geom; hex: HexId; children: ReactNode; side?: 'right' | 'left' | 'below' | 'above'; tone?: 'neutral' | 'bad' | 'good' | 'hot'; dy?: number; reach?: number }) {
  const o = g.c(hex);
  if (!o) return null;
  // `reach`: how many hexes out from `hex` the note stands clear of (2 for a 19-hex Blast Area).
  const d = 1.7 + (reach - 1) * 2.6;
  const style: CSSProperties =
    side === 'right'
      ? { left: o.x + g.R * d, top: o.y + dy, transform: 'translateY(-50%)' }
      : side === 'left'
        ? { left: o.x - g.R * d, top: o.y + dy, transform: 'translate(-100%, -50%)' }
        : side === 'below'
          ? { left: o.x, top: o.y + g.R * (d - 0.1) + dy, transform: 'translateX(-50%)' }
          : { left: o.x, top: o.y - g.R * (d - 0.1) + dy, transform: 'translate(-50%, -100%)' };
  return (
    <div className={`oba-note ${tone} ${side}`} style={style}>
      {children}
    </div>
  );
}

/** A moving unit's stand-in: its counter gliding from one hex to the next (for C1.51's entering attack). */
export function Mover({ g, def, from, to, p }: { g: Geom; def: string; from: HexId; to: HexId; p: number }) {
  const a = g.c(from);
  const b = g.c(to);
  const src = counterImage(def, false);
  if (!a || !b || !src) return null;
  const e = easeInOut(clamp01(p));
  const size = g.R * 1.22;
  return <img className="oba-mover" src={src} alt="" style={{ left: lerp(a.x, b.x, e) - size / 2, top: lerp(a.y, b.y, e) - size / 2 - Math.sin(Math.PI * e) * 6, width: size, height: size }} />;
}

/** Ease helpers re-exported for scenes. */
/**
 * The radio reaching for the battery (C1.2): signal arcs climb from the Observer toward the map edge while the dice
 * tumble. Made: the arcs go green and an answer pulses back down onto him. Failed: they break into red static. An
 * Original 12: sparks from the set (C1.22).
 */
export function RadioWaves({ g, hex, t: now, ok, broke }: { g: Geom; hex: HexId; t: number; ok: boolean; broke: boolean }) {
  const o = g.c(hex);
  if (!o) return null;
  const LAND = 1400;
  const landed = now >= LAND;
  const after = seg(now, LAND, 700);
  const radio = { x: o.x + g.R * 1.1, y: o.y - g.R * 0.62 };
  const calling = !landed || after < 1;
  const color = !landed || ok ? '#8dff86' : '#ff6a5a';
  const arcs: ReactNode[] = [];
  if (calling) {
    for (let i = 0; i < 4; i++) {
      const k = ((now / 820 + i / 4) % 1 + 1) % 1;
      const r = g.R * (0.45 + 2.6 * k);
      const fade = (1 - k) * (landed ? 1 - after : 1);
      // Arcs open upward (toward the battery, off the map), each with a small flicker.
      const spread = 0.55 + 0.25 * k;
      const a0 = -Math.PI / 2 - spread;
      const a1 = -Math.PI / 2 + spread;
      const p0 = { x: radio.x + Math.cos(a0) * r, y: radio.y + Math.sin(a0) * r };
      const p1 = { x: radio.x + Math.cos(a1) * r, y: radio.y + Math.sin(a1) * r };
      const jitter = landed && !ok ? `${4 + 6 * after} ${3 + 5 * after}` : undefined;
      const d = `M${p0.x} ${p0.y} A${r} ${r} 0 0 1 ${p1.x} ${p1.y}`;
      const flicker = 0.8 + 0.2 * Math.sin(now / 37 + i);
      // The rings of the approved look, then the arcs climbing toward the battery; a dark under-stroke keeps both
      // readable on open ground.
      const rr = g.R * (0.7 + 2.2 * k);
      arcs.push(<circle key={`cu${i}`} cx={o.x} cy={o.y} r={rr} fill="none" stroke="rgba(6,20,6,0.55)" strokeWidth={2.2 * (1 - k) + 2.4} opacity={fade * 0.6} />);
      arcs.push(<circle key={`c${i}`} cx={o.x} cy={o.y} r={rr} fill="none" stroke={color} strokeWidth={2.2 * (1 - k) + 0.4} strokeDasharray={jitter} opacity={fade * 0.85} />);
      arcs.push(<path key={`au${i}`} d={d} fill="none" stroke="rgba(6,20,6,0.6)" strokeWidth={3 * (1 - k) + 3} strokeLinecap="round" opacity={fade * flicker * 0.7} />);
      arcs.push(<path key={`a${i}`} d={d} fill="none" stroke={ok || !landed ? '#d6ffcf' : color} strokeWidth={3 * (1 - k) + 0.8} strokeLinecap="round" strokeDasharray={jitter} opacity={fade * flicker} style={{ filter: `drop-shadow(0 0 5px ${color})` }} />);
    }
  }
  if (landed && ok) {
    // The answer: a ring closing in on the Observer, then his hex glowing.
    const inP = seg(now, LAND, 520);
    if (inP < 1) arcs.push(<circle key="in" cx={o.x} cy={o.y} r={g.R * (3 - 2.4 * easeIn(inP))} fill="none" stroke="#b6ffaf" strokeWidth={3 + 2 * inP} opacity={0.4 + 0.6 * inP} style={{ filter: 'drop-shadow(0 0 8px #8dff86)' }} />);
    const glow = seg(now, LAND + 450, 500);
    if (glow > 0) arcs.push(<HexMark key="glow" g={g} hex={hex} stroke="#8dff86" width={3} fill="rgba(141,255,134,0.14)" glow="#8dff86" opacity={Math.sin(Math.PI * Math.min(1, glow * 0.8 + 0.2))} />);
  }
  if (landed && !ok) {
    // Static: short red dashes scattering from the set.
    for (let i = 0; i < 14; i++) {
      const a = ((i * 137.5) % 360) * (Math.PI / 180);
      const d = g.R * (0.4 + 1.6 * after) * (0.6 + ((i * 7) % 5) / 8);
      const x = radio.x + Math.cos(a) * d;
      const y = radio.y + Math.sin(a) * d * 0.7;
      arcs.push(<line key={`st${i}`} x1={x} y1={y} x2={x + 6 * Math.cos(a + 1.3)} y2={y + 6 * Math.sin(a + 1.3)} stroke={broke ? '#ffd27a' : '#ff6a5a'} strokeWidth={2} strokeLinecap="round" opacity={1 - after} />);
    }
  }
  return <g>{arcs}</g>;
}

export { seg, easeOut, easeInOut, clamp01, lerp };

/**
 * A Barrage counter at an end of the Barrage line, its arrow through the line toward the FFE (ASLRB E12.11): the straight
 * counter for a Hex Grain, the Alternate one for an Alternate Hex Grain (E12.2).
 */
export function BarMarker({ g, hex, toward, alt, opacity = 1 }: { g: Geom; hex: HexId; toward: HexId; alt?: boolean; opacity?: number }) {
  const o = g.c(hex);
  const c = g.c(toward);
  const src = markerImage(alt ? 'BarMrkAlt' : 'BarMrk') ?? markerImage('BarMrk');
  if (!o || !c || !src) return null;
  const size = g.R * 1.22;
  const ang = (Math.atan2(c.y - o.y, c.x - o.x) * 180) / Math.PI - 180;
  return (
    <div className="oba-counter bar" style={{ left: o.x - size / 2, top: o.y - size / 2, width: size, height: size, opacity, transform: `rotate(${ang}deg)` }}>
      <img src={src} alt="" />
    </div>
  );
}

/** A Creeping Barrage's step forward (ASLRB E12.74): a chevron arrow from the hex it stood in to the hex it creeps to. */
export function CreepArrow({ g, from, to, p, color = '#ff9a4a' }: { g: Geom; from: HexId; to: HexId; p: number; color?: string }) {
  const a = g.c(from);
  const b = g.c(to);
  if (!a || !b) return null;
  const x = a.x + (b.x - a.x) * p;
  const y = a.y + (b.y - a.y) * p;
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const s = g.R * 0.45;
  const head = `${x},${y} ${x - s * Math.cos(ang - 0.5)},${y - s * Math.sin(ang - 0.5)} ${x - s * Math.cos(ang + 0.5)},${y - s * Math.sin(ang + 0.5)}`;
  return (
    <g className="oba-creep-arrow" style={{ filter: `drop-shadow(0 0 4px ${color})` }}>
      <line x1={a.x} y1={a.y} x2={x} y2={y} stroke={color} strokeWidth={3.5} strokeDasharray="7 6" strokeLinecap="round" />
      <polygon points={head} fill={color} />
    </g>
  );
}
