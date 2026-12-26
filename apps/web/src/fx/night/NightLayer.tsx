import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { HexId, QueryEnv, SideId } from '@asl/engine';
import { hexOfLoc, illumHexes, isNight, locOf, nightExt, nightParams, obaBattery, planeOf, withinSight, type ObaPos } from '@asl/rules';
import { markerImage } from '../../game/assets';
import { t } from '../../i18n';
import type { FxLevel } from '../settings';
import type { ObaPlay } from '../useGameFx';
import { HexMark, HexNote, Shade } from '../oba/ObaBoardFx';
import { allHexes, hexDist, posKey, readGeom, type Geom, type P } from '../oba/obaGeom';
import { NIGHT_KINDS, clamp01, easeInOut, easeOut, easeOutBack, seg } from '../oba/obaTiming';
import { nightToast } from './nightToast';
import '../oba/oba.css';
import './night.css';

/*
 * Night and the Observation Plane on the map (ASLRB E1, E7.6). Standing: the darkness over the hexes none of the viewer's
 * units sees by night rules (E1.1: beyond their NVR, neither Illuminated nor a Gunflash), the warm light round each IR
 * with its counter (E1.923), the Gunflash markers (E1.8), and the scenario's NVR in a chip. Playing: a mortar's IR attempt
 * (Usage dr, Gunflash, malfunction), the IR dropping along its Random Direction path and its light spreading six hexes
 * (E1.932), the plane sweeping in from its edge hex to its target with the Sighting TC DR (E7.61), its Recall and a
 * Mistaken Attack (E7.31, E7.62). Everything is drawn from the viewer's own (redacted) position and the beats it was sent,
 * each of its kind's length (`OBA_BEAT_MS`, the rules' table the server's clock counts too). Effects Off: the toasts are
 * told by the OBA layer; the map shows the markers as they stand.
 */

/** How long a beat's note stays after its beat (ms). */
const LINGER = 900;

const darkCache = new WeakMap<object, Map<string, Set<HexId>>>();
/**
 * E1.1: the hexes none of `side`'s units sees by night rules alone (beyond each one's NVR, not Illuminated, not a
 * Gunflash), cached per position. Only `env`'s own pieces count: a viewer's darkness never depends on what it cannot see.
 */
export function darkHexes(env: QueryEnv, side: SideId): Set<HexId> {
  const per = darkCache.get(env.state) ?? new Map<string, Set<HexId>>();
  darkCache.set(env.state, per);
  const hit = per.get(side);
  if (hit) return hit;
  const out = new Set<HexId>();
  if (isNight(env)) {
    const from = [...new Set(Object.values(env.state.pieces).flatMap((p) => (p.side === side && p.loc.kind === 'hex' ? [locOf(env.state, p) ?? p.loc.hex] : [])))];
    for (const h of allHexes(env)) if (!from.some((f) => withinSight(env, f, h))) out.add(h);
  }
  per.set(side, out);
  return out;
}

type Note = (hex: HexId | undefined, tone: 'good' | 'bad' | 'hot' | 'neutral', extra?: ReactNode) => unknown;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Props {
  env: QueryEnv;
  paneRef: RefObject<HTMLDivElement | null>;
  level: FxLevel;
  plays: ObaPlay[];
  /** Whose sight the darkness is drawn by (null: a spectator's, none). */
  viewer: SideId | null;
  toClient?: RefObject<((id: HexId) => P | null) | null>;
}

export function NightLayer({ env, paneRef, level, plays, viewer, toClient }: Props) {
  const [, setTick] = useState(0);
  const now = performance.now();
  const mine = plays.filter((x) => NIGHT_KINDS.has(x.kind) && !x.off);
  const cur = level === 'off' ? undefined : [...mine].reverse().find((x) => x.start <= now && now < x.start + x.len + LINGER);
  const live = !!cur;
  const anchor = useRef<HexId | null>(null);
  anchor.current ??= allHexes(env)[0] ?? null;
  const night = isNight(env);
  useEffect(() => {
    let raf = 0;
    let sig = '';
    const loop = () => {
      if (live) setTick((n) => (n + 1) % 1_000_000);
      else {
        const a = anchor.current ? readGeom(env, paneRef.current, anchor.current, toClient?.current) : null;
        const next = a ? `${a.c(anchor.current!)?.x.toFixed(1)},${a.c(anchor.current!)?.y.toFixed(1)},${a.R.toFixed(2)},${a.w},${a.h}` : '';
        if (next !== sig) {
          sig = next;
          setTick((n) => (n + 1) % 1_000_000);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [live, plays, env, paneRef, toClient]);

  const g = anchor.current ? readGeom(env, paneRef.current, anchor.current, toClient?.current) : null;
  const board: ReactNode[] = [];
  const html: ReactNode[] = [];
  const ext = nightExt(env);
  // A beat taking markers off or putting an IR down draws them itself while it plays.
  const clearing = cur?.kind === 'nightCleared' && now < cur.start + cur.len ? cur : undefined;
  const flaring = cur?.kind === 'irFlare' && now < cur.start + cur.len ? cur : undefined;
  if (g && night) {
    if (viewer) board.push(<Shade key="dark" g={g} hexes={[...darkHexes(env, viewer)]} opacity={0.5} fill="#030710" />);
    for (const [i, rec] of (ext.illum ?? []).entries()) {
      const flareHex = flaring ? (flaring.payload['at'] as ObaPos | undefined) : undefined;
      if (flareHex && posKey(flareHex) === posKey(rec.at as ObaPos) && i === (ext.illum ?? []).length - 1) continue;
      board.push(<Shade key={`lit${i}`} g={g} hexes={illumHexes(env, rec.at)} opacity={0.14} fill="#ffc560" />);
      if (rec.hex) html.push(<NightMarker key={`ir${i}`} g={g} hex={rec.hex} art="IRred" glow />);
    }
    for (const f of ext.flash ?? []) html.push(<NightMarker key={`gf${f.loc}`} g={g} hex={hexOfLoc(f.loc)} art="Gunflash" small />);
  }
  if (g && cur) drawBeat(g, env, cur, now, board, html);
  if (g && clearing) {
    // E1.8, E1.923: the markers taken off fade out where they stood.
    const p = seg(now - clearing.start, 0, clearing.len);
    for (const loc of (clearing.payload['locs'] as string[] | undefined) ?? []) html.push(<NightMarker key={`off${loc}`} g={g} hex={hexOfLoc(loc)} art="Gunflash" small opacity={1 - p} />);
    for (const h of (clearing.payload['illum'] as (string | null)[] | undefined) ?? []) if (h) html.push(<NightMarker key={`offir${h}`} g={g} hex={h} art="IRred" opacity={1 - p} />);
  }
  const nvr = nightParams(env)?.baseNvr;
  if (!night && !cur) return null;
  return (
    <div className="oba-mock night-layer">
      {g && (
        <svg className="oba-board" width={g.w} height={g.h} aria-hidden="true">
          {board}
        </svg>
      )}
      <div className="oba-board-html">{html}</div>
      {nvr !== undefined && <NvrChip nvr={nvr} />}
    </div>
  );
}

/** E1.1: the scenario's Night Visibility Range, as the VASL NVR counter (its NVR layer and its digit layer on the white counter). */
export function NvrChip({ nvr }: { nvr: number }) {
  const digit = markerImage(`NVR${Math.max(0, Math.min(9, nvr))}`);
  return (
    <div className="night-nvr" title={t('fx.night.nvrHint', { n: nvr })}>
      <span className="night-nvr-art">
        <img src={markerImage('NVR') ?? ''} alt="" />
        {digit && <img className="digit" src={digit} alt="" />}
      </span>
      <span className="night-nvr-text">{t('fx.night.nvr', { n: nvr })}</span>
    </div>
  );
}

/** A night marker (IR, Gunflash) on its hex, VASL art. */
function NightMarker({ g, hex, art, small, glow, opacity = 1, scale = 1, lift = 0 }: { g: Geom; hex: HexId; art: string; small?: boolean; glow?: boolean; opacity?: number; scale?: number; lift?: number }) {
  const o = g.c(hex);
  if (!o) return null;
  return <NightArt at={o} g={g} art={art} small={!!small} glow={!!glow} opacity={opacity} scale={scale} lift={lift} />;
}

function NightArt({ at, g, art, small, glow, opacity, scale, lift }: { at: P; g: Geom; art: string; small: boolean; glow: boolean; opacity: number; scale: number; lift: number }) {
  const size = g.R * (small ? 0.82 : 1.05) * scale;
  // A Gunflash sits off-centre (top right of the hex), clear of the units' counters.
  const dx = small ? g.R * 0.45 : 0;
  const dy = small ? -g.R * 0.45 : 0;
  return (
    <div className={`night-marker ${glow ? 'glow' : ''}`} data-art={art} style={{ left: at.x - size / 2 + dx, top: at.y - size / 2 + dy - lift, width: size, height: size, opacity }}>
      <img src={markerImage(art) ?? ''} alt="" />
    </div>
  );
}

/** A beat of night or of the Observation Plane, `now` into it. */
function drawBeat(g: Geom, env: QueryEnv, cur: ObaPlay, now: number, board: ReactNode[], html: ReactNode[]) {
  const p = cur.payload;
  const T = now - cur.start;
  const progress = clamp01(cur.len > 0 ? T / cur.len : 1);
  const rm = reducedMotion();
  const words = nightToast(env, cur);
  const note: Note = (hex, tone, extra) =>
    hex && words
      ? html.push(
          <HexNote key="nnote" g={g} hex={hex} tone={tone}>
            <b>{words.word}</b>
            <span>{words.label}</span>
            {words.line && <small>{words.line}</small>}
            {extra}
          </HexNote>,
        )
      : undefined;
  switch (cur.kind) {
    case 'irUsage':
    case 'irMalf':
      note(String(p['from']), cur.kind === 'irMalf' || !p['ok'] ? 'bad' : 'good');
      return;
    case 'gunflash': {
      const s = rm ? 1 : 0.4 + 0.6 * easeOutBack(seg(T, 0, cur.len * 0.6));
      for (const loc of (p['locs'] as string[] | undefined) ?? []) html.push(<NightMarker key={`gfnew${loc}`} g={g} hex={hexOfLoc(loc)} art="Gunflash" small scale={s} />);
      return;
    }
    case 'irDone':
    case 'planeRecall': {
      const def = obaBattery(env, String(p['battery']));
      const hex = cur.kind === 'planeRecall' && def ? planeOf(env, def).hex : undefined;
      if (hex) note(hex, 'neutral');
      else if (words) html.push(<div key="nbanner" className="night-banner">{`${words.label}: ${words.word}${words.line ? ` — ${words.line}` : ''}`}</div>);
      return;
    }
    case 'planeMistake': {
      const hex = String(p['hex']);
      board.push(<HexMark key="mk" g={g} hex={hex} stroke="#ff5f55" width={3} fill="rgba(255,95,85,0.16)" glow="#ff5f55" />);
      note(hex, 'bad');
      return;
    }
    case 'irFlare':
      drawFlare(g, env, cur, T, rm, board, html, note);
      return;
    case 'planeSight':
      drawPlane(g, cur, T, rm, board, html, note);
      return;
    default:
  }
}

/**
 * E1.932: the IR fired at its initial hex drifts along its Random Direction path to where it lands, blooms, and its
 * light spreads to every hex within six (E1.923). Timeline (fractions of the beat): the DR at the initial hex, the drop
 * along the path, the bloom, the spread.
 */
function drawFlare(g: Geom, env: QueryEnv, cur: ObaPlay, T: number, rm: boolean, board: ReactNode[], html: ReactNode[], note: Note) {
  const p = cur.payload;
  const L = cur.len;
  const initial = String(p['initial']);
  const path = ((p['path'] as ObaPos[] | undefined) ?? []).map((x) => posKey(x));
  const at = p['at'] as ObaPos | undefined;
  const pts = [g.c(initial), ...path.map((h) => g.c(h))].filter((x): x is P => !!x);
  const drop = rm ? 1 : easeInOut(seg(T, L * 0.15, L * 0.4));
  // Where along the path the flare is: between its points, falling from high above the initial hex.
  const where = (() => {
    if (pts.length < 2) return pts[0] ?? null;
    const f = drop * (pts.length - 1);
    const i = Math.min(pts.length - 2, Math.floor(f));
    const k = f - i;
    return { x: pts[i]!.x + (pts[i + 1]!.x - pts[i]!.x) * k, y: pts[i]!.y + (pts[i + 1]!.y - pts[i]!.y) * k };
  })();
  if (pts.length > 1) board.push(<polyline key="irpath" points={pts.map((x) => `${x.x.toFixed(1)},${x.y.toFixed(1)}`).join(' ')} fill="none" stroke="#ffd36a" strokeWidth={2.5} strokeDasharray="3 6" strokeLinecap="round" opacity={0.85} />);
  board.push(<HexMark key="irinit" g={g} hex={initial} stroke="#ffd36a" width={2} dash="5 4" opacity={0.8} />);
  if (where) html.push(<NightArt key="irdrop" at={where} g={g} art="IRred" small={false} glow opacity={1} scale={1} lift={rm ? 0 : (1 - drop) * g.R * 1.6} />);
  const bloom = rm ? 1 : easeOut(seg(T, L * 0.55, L * 0.15));
  const end = at ? g.c(posKey(at)) : null;
  if (end && bloom > 0) board.push(<circle key="irbloom" cx={end.x} cy={end.y} r={g.R * (0.6 + 2.4 * bloom)} fill="rgba(255,214,120,0.35)" opacity={1 - bloom * 0.6} />);
  // The light spreading: ring by ring out to six hexes from the IR (hexes off the map from an IR beyond it: none).
  const spread = rm ? 1 : seg(T, L * 0.6, L * 0.35);
  const lit = (p['lit'] as HexId[] | undefined) ?? [];
  if (spread > 0 && at?.hex) board.push(<Shade key="irlit" g={g} hexes={lit.filter((h) => hexDist(env, at.hex!, h) <= 6 * spread + 0.01)} opacity={0.2} fill="#ffc560" />);
  else if (spread > 0) board.push(<Shade key="irlit" g={g} hexes={lit} opacity={0.2 * spread} fill="#ffc560" />);
  note(T < L * 0.55 ? initial : (at?.hex ?? initial), 'hot');
}

/** A small high-winged observation aircraft, nose to the right, in a 40 × 40 box. */
const PLANE_PATH = 'M3 20 L31 18.2 Q39 20 31 21.8 Z M17 3 L21 3 L22.5 37 L18.5 37 Z M3 14 L6.5 14 L7.5 26 L4 26 Z';

/**
 * E7.61: the plane comes over the Friendly Board Edge at its edge hex and sweeps to the planned Blast Area, its shadow
 * on the map; there it circles while the Sighting TC DR is read (Recall and a Mistaken Attack noted with it).
 */
function drawPlane(g: Geom, cur: ObaPlay, T: number, rm: boolean, board: ReactNode[], html: ReactNode[], note: Note) {
  const p = cur.payload;
  const L = cur.len;
  const a = g.c(String(p['edge']));
  const b = g.c(String(p['hex']));
  if (!a || !b) return;
  const f = rm ? 1 : easeInOut(seg(T, 0, L * 0.5));
  const circle = rm ? 0 : Math.max(0, T - L * 0.5) / 600;
  const r = g.R * 1.1;
  const x = a.x + (b.x - a.x) * f + (f >= 1 ? Math.cos(circle) * r - r : 0);
  const y = a.y + (b.y - a.y) * f + (f >= 1 ? Math.sin(circle) * r : 0);
  const heading = f < 1 ? Math.atan2(b.y - a.y, b.x - a.x) : circle + Math.PI / 2;
  board.push(<line key="pltrack" x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#9fd8ff" strokeWidth={2} strokeDasharray="2 8" strokeLinecap="round" opacity={0.7} />);
  board.push(<HexMark key="pledge" g={g} hex={String(p['edge'])} stroke="#9fd8ff" width={2} dash="5 4" opacity={0.8} />);
  board.push(<HexMark key="pltarget" g={g} hex={String(p['hex'])} stroke="#9fd8ff" width={2.5} glow="#9fd8ff" opacity={0.6 + 0.4 * f} />);
  const s = (g.R * 1.5) / 40;
  // Its shadow below and behind, then the aircraft.
  board.push(<path key="plshadow" d={PLANE_PATH} fill="rgba(0,0,0,0.45)" transform={`translate(${x + g.R * 0.5} ${y + g.R * 0.8}) rotate(${(heading * 180) / Math.PI}) scale(${s}) translate(-20 -20)`} />);
  board.push(<path key="plane" className="night-plane" d={PLANE_PATH} fill="#dfe7ee" stroke="#1d2730" strokeWidth={1.2} transform={`translate(${x} ${y}) rotate(${(heading * 180) / Math.PI}) scale(${s}) translate(-20 -20)`} />);
  if (T >= L * 0.5 || rm) {
    const labels = (p['labels'] as string[] | undefined) ?? [];
    note(String(p['hex']), p['passed'] ? 'good' : 'bad', labels.map((l) => <small key={l}>{l}</small>));
  }
}
