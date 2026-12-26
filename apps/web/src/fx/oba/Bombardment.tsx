import type { ReactNode } from 'react';
import type { HexId, QueryEnv } from '@asl/engine';
import { sideNameOf } from '@asl/rules';
import { t } from '../../i18n';
import type { ObaPlay } from '../useGameFx';
import { BoardClip, HexMark, Incoming, Region, Shade } from './ObaBoardFx';
import type { Geom } from './obaGeom';
import { bombardAreaName } from './obaLabels';
import { clamp01, easeOut, seg } from './obaTiming';

/*
 * A Bombardment before play (ASLRB C1.8-C1.823), drawn over the board in the FFE's look: the area designated outlined in red,
 * the six dr and the rows they spare washed green, the shells whistling in over the area, the barrage rolling across it (its
 * bursts are the board's own OBA effects, `useGameFx`), and the hexes that took a result ringed as it ends. Each beat is of
 * its kind's length (`OBA_BEAT_MS`), so both screens play it together. Every hex drawn is public: the area, the spared rows
 * and the attacked hexes; a result is ringed only from what this screen's events show (a hidden unit's check is its owner's
 * alone, C1.82).
 */

export const BOMBARD_KINDS = new Set(['bombardArea', 'bombardSpared', 'bombardIncoming', 'bombardImpact', 'bombardResult']);
export const isBombardKind = (k: string) => BOMBARD_KINDS.has(k);

/** One hex's result, as this screen's events show it (gathered as the Bombardment ends). */
export interface BombardResult {
  hex: HexId;
  tone: 'bad' | 'hot';
}

const RED = '#ff5f55';
const SPARED = '#6fd06a';

/** The Bombardment's own records, from the beats played so far: the area, then the rows spared. */
function bombardOf(plays: ObaPlay[], cur: ObaPlay) {
  const upTo = plays.filter((x) => isBombardKind(x.kind) && x.start <= cur.start);
  const area = [...upTo].reverse().find((x) => x.kind === 'bombardArea')?.payload;
  const spared = [...upTo].reverse().find((x) => x.kind === 'bombardSpared')?.payload;
  return { area, spared };
}

export function drawBombardBeat(g: Geom, env: QueryEnv, plays: ObaPlay[], cur: ObaPlay, progress: number, out: ReactNode[], html: ReactNode[]) {
  // Drawn within the playing area only: the half hexes along the board edges stop at it.
  const board: ReactNode[] = [];
  out.push(
    <BoardClip key="bb-clip" g={g} id="bb-clip">
      {board}
    </BoardClip>,
  );
  const { area, spared } = bombardOf(plays, cur);
  const hexes = (area?.['hexes'] as HexId[] | undefined) ?? [];
  const sparedHexes = cur.kind === 'bombardArea' ? [] : ((spared?.['spared'] as HexId[] | undefined) ?? []);
  const attacked = (spared?.['attacked'] as HexId[] | undefined) ?? hexes;
  const firer = String(cur.payload['firer'] ?? area?.['firer'] ?? '');
  const name = bombardAreaName(String(area?.['area'] ?? ''));
  const T = cur.kind === 'bombardArea' ? easeOut(progress) : 1;

  // The area: a red wash and its outline, drawn in as the area is designated.
  board.push(<Shade key="bb-area" g={g} hexes={cur.kind === 'bombardArea' ? hexes : attacked} fill={RED} opacity={cur.kind === 'bombardImpact' ? 0.1 : 0.16 * T} />);
  board.push(<Region key="bb-edge" g={g} env={env} hexes={hexes} stroke={RED} width={3} opacity={0.9 * T} glow={RED} inner />);
  // The spared rows wash green, row after row, as their dr are read (C1.81).
  if (sparedHexes.length) {
    const wash = cur.kind === 'bombardSpared' ? seg(progress, 0.3, 0.5) : 1;
    board.push(<Shade key="bb-spared" g={g} hexes={sparedHexes} fill={SPARED} opacity={0.26 * wash} />);
  }
  if (cur.kind === 'bombardIncoming') {
    // The whistle of the shells coming in over the area: a dozen streaks falling, the area darkening under them.
    const step = Math.max(1, Math.floor(attacked.length / 14));
    board.push(<Shade key="bb-dark" g={g} hexes={attacked} opacity={0.22 * progress} />);
    board.push(<Incoming key="bb-in" g={g} hexes={attacked.filter((_, i) => i % step === 0)} p={progress} />);
  }
  if (cur.kind === 'bombardResult') {
    const results = (cur.payload['results'] as BombardResult[] | undefined) ?? [];
    const p = seg(progress, 0, 0.3);
    for (const r of results) board.push(<HexMark key={`bb-r-${r.hex}`} g={g} hex={r.hex} stroke={r.tone === 'hot' ? '#ffb070' : RED} width={2.5} k={0.92} opacity={easeOut(p)} glow={RED} />);
  }

  // The title plate in the middle of the board's top: whose Bombardment, where, and what each beat is.
  const dr = (spared?.['dr'] as number[] | undefined) ?? [];
  const coords = (spared?.['coords'] as number[] | undefined) ?? [];
  const line =
    cur.kind === 'bombardArea'
      ? t('fx.oba.bombard.areaLine', { area: name, count: hexes.length })
      : cur.kind === 'bombardSpared'
        ? t('fx.oba.bombard.sparedLine', { coords: coords.join(', ') || '–', count: sparedHexes.length })
        : cur.kind === 'bombardIncoming'
          ? t('fx.oba.bombard.incomingLine')
          : cur.kind === 'bombardImpact'
            ? t('fx.oba.bombard.impactLine', { count: attacked.length })
            : t('fx.oba.bombard.resultLine', { count: ((cur.payload['results'] as unknown[] | undefined) ?? []).length });
  const fade = cur.kind === 'bombardResult' ? 1 - seg(progress, 0.85, 0.15) : clamp01(progress * 6);
  html.push(
    <div key="bb-plate" className="oba-bombard" style={{ opacity: fade, left: g.board ? (g.board.x0 + g.board.x1) / 2 : g.w / 2, top: g.board ? Math.max(12, g.board.y0 + 12) : 12 }}>
      <b>{t('fx.oba.bombard.title', { side: sideNameOf(env, firer) })}</b>
      <span>{line}</span>
      {cur.kind !== 'bombardArea' && dr.length === 6 && (
        <span className="oba-bombard-dice">
          {dr.map((d, i) => (
            <i key={i} className={i >= 3 ? 'plus6' : ''} style={{ opacity: cur.kind === 'bombardSpared' ? seg(progress, i * 0.06, 0.12) : 1 }}>
              {i >= 3 ? d + 6 : d}
            </i>
          ))}
        </span>
      )}
    </div>,
  );
}
