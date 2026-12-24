import type { CSSProperties, ReactNode } from 'react';
import { obaChitImage } from '../../game/assets';
import { t } from '../../i18n';
import { ChitFace } from './ChitFace';
import { clamp01, easeIn, easeInOut, easeOut, easeOutBack, flipEase, hash01, lerp, seg, wobble } from './obaTiming';

/*
 * The Battery Access draw (ASLRB C1.21, C1.211), three ways to show it. The chit drawn is revealed to the opponent, so
 * both seats play the same draw at the same time; the pile's order and what is left in it stay secret.
 *
 * A, "Spotlight": the map dims, the pile comes to the middle of the screen, is shuffled, and one chit is lifted toward the
 *   player and turned over slowly, hanging on its edge before it shows its face.
 * B, "Tabletop": the draw happens in a tray under the battery card; the map stays in view. The chit slides off the pile
 *   and turns over in place, then drops into the row of chits drawn.
 * C, "Fan": the pile is fanned out face down along the bottom of the map; a light runs along the fan, slows and stops on
 *   one chit, which rises and turns over.
 */

/** `extra`/`extraRed`: the extra chit drawn for an un-Known enemy at the AR (C1.21), mixed back into the pile (C1.211). */
export type DrawOutcome = 'black' | 'red' | 'red2' | 'extra' | 'extraRed';
export const isExtra = (o: DrawOutcome) => o === 'extra' || o === 'extraRed';
export type DrawDirection = 'A' | 'B' | 'C';

export interface DrawProps {
  t: number;
  outcome: DrawOutcome;
  /** Chits in the pile before this draw. */
  pile: number;
  /** Which draw of the battery this is (the n-th chit drawn). */
  ordinal: number;
  w: number;
  h: number;
  /** Seen by the opponent (the other player drew). */
  opp?: boolean;
  /** Where the battery card's pile sits (pane px). */
  home: { x: number; y: number };
  /** Where the newest chit lands in the card's row of drawn chits (pane px). */
  slot: { x: number; y: number };
  /** The banner's title and line, when not the defaults. */
  title?: string;
  sub?: string;
  /** The drawing side, for the banner's colour (German by default). */
  side?: string;
  /** The verdict's line, when not the default (what the chit does at this point of the Fire Mission). */
  line?: string;
}

/** The moments of a direction's draw (ms, Full speed). */
export const DRAW_TIMES = {
  A: { shuffle: 700, lift: 2000, flip: 2550, reveal: 3800, exit: 5100, end: 5900 },
  B: { shuffle: 0, lift: 700, flip: 1000, reveal: 1950, exit: 3000, end: 3500 },
  C: { shuffle: 0, lift: 2350, flip: 2850, reveal: 3950, exit: 5200, end: 6000 },
} as const;

const colorOf = (o: DrawOutcome): 'black' | 'red' => (o === 'red' || o === 'red2' || o === 'extraRed' ? 'red' : 'black');

/** The chit being turned over: back up until it passes its edge, then its face. `angle` 0..180. */
function FlipChit({ outcome, size, angle, style, crack = 0, split = 0 }: { outcome: DrawOutcome; size: number; angle: number; style?: CSSProperties; crack?: number; split?: number }) {
  const face = colorOf(outcome);
  return (
    <div className="ocd-flip" style={{ width: size, height: size, ...style }}>
      <div className="ocd-flip-inner" style={{ transform: `rotateY(${angle}deg)` }}>
        <div className="ocd-side back">
          <ChitFace color="back" size={size} />
        </div>
        <div className="ocd-side front">
          {split > 0 ? (
            <>
              <ChitFace color={face} size={size} className="half left" style={{ transform: `translate(${-split * 40}px, ${split * split * 220}px) rotate(${-split * 28}deg)`, opacity: 1 - clamp01((split - 0.6) / 0.4) }} />
              <ChitFace color={face} size={size} className="half right" style={{ transform: `translate(${split * 46}px, ${split * split * 260}px) rotate(${split * 34}deg)`, opacity: 1 - clamp01((split - 0.6) / 0.4) }} />
            </>
          ) : (
            <ChitFace color={face} size={size} />
          )}
          {crack > 0 && split === 0 && <Crack p={crack} />}
        </div>
      </div>
    </div>
  );
}

/** A crack running across a red chit as it is rejected (drawn as it grows). */
function Crack({ p }: { p: number }) {
  const len = 160 * easeOut(clamp01(p));
  return (
    <svg className="ocd-crack" viewBox="0 0 48 48" aria-hidden="true">
      <path d="M6 9 L15 17 L13 22 L21 26 L19 31 L28 35 L33 43" pathLength={160} strokeDasharray={`${len} 400`} />
      <path d="M21 26 L27 23 L31 25" pathLength={160} strokeDasharray={`${Math.max(0, len - 70)} 400`} />
      <path d="M28 35 L35 32" pathLength={160} strokeDasharray={`${Math.max(0, len - 110)} 400`} />
    </svg>
  );
}

/** The verdict under the chit: a stamp and one line saying what it does (C1.21). */
function Verdict({ outcome, p, y, x, line: lineText }: { outcome: DrawOutcome; p: number; x: number; y: number; line?: string }) {
  const e = easeOutBack(clamp01(p * 1.6));
  const good = outcome === 'black' || outcome === 'extra';
  const word = outcome === 'red2' ? t('fx.oba.verdict.lost') : good ? t('fx.oba.verdict.access') : t('fx.oba.verdict.noAccess');
  const line =
    lineText ??
    (outcome === 'black'
      ? t('fx.oba.verdict.accessLine')
      : outcome === 'extra'
        ? t('fx.oba.verdict.extraLine')
        : outcome === 'red'
          ? t('fx.oba.verdict.noAccessLine')
          : outcome === 'extraRed'
            ? t('fx.oba.verdict.extraRedLine')
            : t('fx.oba.verdict.lostLine'));
  return (
    <div className={`ocd-verdict ${good ? 'good' : 'bad'} ${outcome}`} style={{ left: x, top: y, opacity: clamp01(p * 3) }}>
      <div className="ocd-stamp" style={{ transform: `rotate(-4deg) scale(${lerp(2.2, 1, e)})` }}>
        {word}
      </div>
      <div className="ocd-line" style={{ opacity: easeOut(seg(p, 0.35, 0.4)), transform: `translateY(${(1 - easeOut(seg(p, 0.35, 0.4))) * 8}px)` }}>
        {good && <i className="ocd-lamp" />}
        {line}
      </div>
    </div>
  );
}

/** The banner over a draw: whose battery, which draw, and (for the opponent) that it is shown to both players. */
function Banner({ outcome, ordinal, pile, opp, p, title, sub, side = 'ge' }: { outcome: DrawOutcome; ordinal: number; pile: number; opp?: boolean; p: number; title?: string; sub?: string; side?: string }) {
  const e = easeOut(p);
  return (
    <div className={`ocd-banner side-${side} ${isExtra(outcome) ? 'extra' : ''}`} style={{ opacity: e, transform: `translate(-50%, ${(1 - e) * -24}px)` }}>
      <span className="ocd-kicker">{isExtra(outcome) ? t('fx.oba.draw.extraKicker') : t('fx.oba.draw.kicker')}</span>
      <span className="ocd-title">{opp ? t('fx.oba.draw.titleOpp') : (title ?? t('fx.oba.draw.title'))}</span>
      <span className="ocd-sub">
        {sub ?? (isExtra(outcome) ? t('fx.oba.draw.extraWhy') : t('fx.oba.draw.sub', { n: ordinal, pile }))}
        {opp && <em> · {t('fx.oba.draw.shownBoth')}</em>}
      </span>
    </div>
  );
}

/** Light behind the revealed chit: slow rays for Access, a dull red smoulder for No Access. */
function RevealLight({ outcome, p, x, y, size }: { outcome: DrawOutcome; p: number; x: number; y: number; size: number }) {
  const good = outcome === 'black' || outcome === 'extra';
  const s = size * (good ? 3.4 : 2.8);
  return (
    <div className={`ocd-light ${good ? 'good' : 'bad'}`} style={{ left: x - s / 2, top: y - s / 2, width: s, height: s, opacity: clamp01(p * 2.5) * (good ? 1 : 0.9), transform: `rotate(${p * 40}deg) scale(${0.7 + 0.3 * easeOut(clamp01(p * 2))})` }} />
  );
}

/** Embers rising from a red chit. */
function Embers({ p, x, y, size, n = 18 }: { p: number; x: number; y: number; size: number; n?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => {
        const d = (p * 1.4 + hash01(i) * 0.8) % 1;
        const ex = x + (hash01(i + 9) - 0.5) * size * 1.1 + wobble(p * 2000, i, 10);
        const ey = y + size * 0.3 - d * size * 1.3;
        return <i key={i} className="ocd-ember" style={{ left: ex, top: ey, opacity: (1 - d) * clamp01(p * 4), transform: `scale(${0.6 + hash01(i + 3)})` }} />;
      })}
    </>
  );
}

// ---------------------------------------------------------------- A: Spotlight

export function DrawSpotlight(props: DrawProps) {
  const { t: now, outcome, w, h, home, slot } = props;
  const T = DRAW_TIMES.A;
  if (now >= T.end + 300) return null;
  const cx = w / 2;
  const cy = h * 0.46;
  const pileX = cx - Math.min(260, w * 0.22);
  const pileY = cy + 40;
  const BIG = Math.min(230, h * 0.26);
  const dimIn = easeOut(seg(now, 0, 400));
  const dimOut = easeOut(seg(now, T.exit + 200, 600));
  const dim = dimIn * (1 - dimOut);
  // The pile flies in from the battery card, shuffles, and goes home at the end.
  const pin = easeOut(seg(now, 150, 550));
  const pout = easeInOut(seg(now, T.exit, 650));
  const px = lerp(lerp(home.x, pileX, pin), home.x, pout);
  const py = lerp(lerp(home.y, pileY, pin), home.y, pout);
  const ps = lerp(lerp(0.35, 1, pin), 0.35, pout);
  const shuffling = now >= T.shuffle && now < T.lift;
  const sh = shuffling ? now - T.shuffle : 0;
  const pileCount = props.pile - (now >= T.lift && !isExtra(outcome) ? 1 : now >= T.lift && now < T.exit + 400 ? 1 : 0);
  // The drawn chit: off the top of the pile, up toward the player, then over.
  const lift = easeInOut(seg(now, T.lift, T.flip - T.lift));
  const fp = seg(now, T.flip, T.reveal - T.flip);
  const angle = 180 * flipEase(fp);
  const revealed = now >= T.reveal;
  const rp = seg(now, T.reveal, 1300);
  const good = outcome === 'black' || outcome === 'extra';
  const ex = seg(now, T.exit, T.end - T.exit);
  let chitX = lerp(pileX, cx, lift);
  let chitY = lerp(pileY - 70, cy - 30, lift) - Math.sin(Math.PI * lift) * 60;
  let size = lerp(118, BIG, lift);
  let rot = lerp(-8, 0, lift) + (revealed && !good ? wobble(now, 7, 3) * (1 - rp) : 0);
  let exitAngle = angle;
  if (ex > 0) {
    const e = easeInOut(ex);
    if (isExtra(outcome)) {
      // Turned face down again and mixed back into the pile (C1.211).
      exitAngle = 180 - 180 * easeInOut(clamp01(ex * 2));
      chitX = lerp(cx, px, easeIn(clamp01(ex * 1.4 - 0.3)));
      chitY = lerp(cy - 30, py - 20, easeIn(clamp01(ex * 1.4 - 0.3)));
      size = lerp(BIG, 118 * ps, easeIn(clamp01(ex * 1.4 - 0.3)));
    } else if (outcome !== 'red2') {
      chitX = lerp(cx, slot.x, e);
      chitY = lerp(cy - 30, slot.y, e);
      size = lerp(BIG, 22, e);
      rot = lerp(0, 0, e);
    }
  }
  const split = outcome === 'red2' ? easeIn(seg(now, T.reveal + 900, 1100)) : 0;
  const crack = !good && outcome !== 'extraRed' ? seg(now, T.reveal + 120, 420) : 0;
  const flash = !good ? Math.max(0, 1 - seg(now, T.reveal, 700)) * (now >= T.reveal ? 1 : 0) : 0;
  const bloom = good ? Math.max(0, 1 - seg(now, T.reveal, 900)) * (now >= T.reveal ? 1 : 0) : 0;
  const shake = !good && now >= T.reveal && now < T.reveal + 500 ? wobble(now * 3, 11, 9) * (1 - seg(now, T.reveal, 500)) : 0;
  return (
    <div className={`ocd ocd-a ${props.opp ? 'opp' : ''}`} style={{ transform: shake ? `translate(${shake}px, ${shake * 0.4}px)` : undefined }}>
      <div className="ocd-dim" style={{ opacity: dim }} />
      {flash > 0 && <div className="ocd-flash red" style={{ opacity: flash * 0.75 }} />}
      {bloom > 0 && <div className="ocd-flash good" style={{ opacity: bloom * 0.5 }} />}
      <Banner outcome={outcome} ordinal={props.ordinal} pile={props.pile} opp={props.opp} p={seg(now, 120, 500) * (1 - dimOut)} {...(props.title ? { title: props.title } : {})} {...(props.sub ? { sub: props.sub } : {})} {...(props.side ? { side: props.side } : {})} />
      <div className="ocd-desk" style={{ left: cx - 360, top: pileY - 40, opacity: dim * 0.9 }} />
      {/* The pile, shuffled: chits riffle out to either side and back. */}
      <div className="ocd-pile" style={{ left: px, top: py, transform: `translate(-50%, -50%) scale(${ps}) rotate(${shuffling ? wobble(sh, 1, 2.5) : 0}deg)` }}>
        {shuffling &&
          [0, 1, 2, 3].map((i) => {
            const k = clamp01((sh - i * 220) / 520);
            const out = Math.sin(Math.PI * k);
            const side = i % 2 === 0 ? -1 : 1;
            return <img key={i} className="ocd-riffle" src={obaChitImage('back', true)} alt="" style={{ transform: `translate(${side * out * 92}px, ${-out * 16 + i * 2}px) rotate(${side * out * 14}deg)`, zIndex: out > 0.5 ? 3 : 0 }} />;
          })}
        <img className="ocd-pile-img" src={obaChitImage('pile', true)} alt="" />
        <span className="ocd-count">{pileCount}</span>
      </div>
      {now >= T.lift && !(isExtra(outcome) && ex >= 1) && (
        <>
          {revealed && (
            <div style={{ opacity: 1 - easeOut(ex) }}>
              <RevealLight outcome={outcome} p={rp} x={chitX} y={chitY} size={size} />
            </div>
          )}
          <div className="ocd-shadow" style={{ left: chitX, top: chitY + size * 0.62 + 40 * lift, width: size * (0.9 + 0.3 * lift), opacity: 0.55 * (1 - ex) }} />
          <FlipChit outcome={outcome} size={size} angle={ex > 0 && isExtra(outcome) ? exitAngle : angle} crack={crack} split={split} style={{ left: chitX - size / 2, top: chitY - size / 2, transform: `rotate(${rot}deg)`, opacity: outcome === 'red2' ? 1 - easeOut(ex) : 1, filter: revealed && !good ? `drop-shadow(0 0 ${18 * (1 - ex)}px rgba(255,60,40,0.7))` : revealed ? `drop-shadow(0 0 ${22 * (1 - ex)}px rgba(255,248,210,0.55))` : undefined }} />
          {revealed && !good && (
            <div style={{ opacity: 1 - easeOut(ex) }}>
              <Embers p={rp} x={chitX} y={chitY} size={size} />
            </div>
          )}
        </>
      )}
      {revealed && ex < 1 && (
        <div style={{ opacity: 1 - easeOut(clamp01(ex * 2)) }}>
          <Verdict outcome={outcome} p={rp} x={cx} y={cy + BIG * 0.62 + 18} {...(props.line ? { line: props.line } : {})} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- B: Tabletop (the tray under the battery card)

export function DrawTray({ t: now, outcome, pile, line: lineText }: Pick<DrawProps, 't' | 'outcome' | 'pile' | 'line'>): ReactNode {
  const extra = isExtra(outcome);
  const T = DRAW_TIMES.B;
  const shuffling = now < T.lift;
  const slide = easeOut(seg(now, T.lift, T.flip - T.lift));
  const fp = seg(now, T.flip, T.reveal - T.flip);
  const angle = 180 * flipEase(fp);
  const revealed = now >= T.reveal;
  const rp = seg(now, T.reveal, 900);
  const good = outcome === 'black' || outcome === 'extra';
  const ex = seg(now, T.exit, T.end - T.exit);
  const crack = !good && !extra ? seg(now, T.reveal + 80, 380) : 0;
  const SIZE = 84;
  const back = extra && ex > 0;
  const chitX = back ? lerp(150, 12, easeInOut(ex)) : lerp(12, 150, slide);
  const tilt = back ? 180 - 180 * easeInOut(clamp01(ex * 1.6)) : angle;
  const word = outcome === 'red2' ? t('fx.oba.verdict.lost') : good ? t('fx.oba.verdict.access') : t('fx.oba.verdict.noAccess');
  const line = lineText ?? (outcome === 'black' ? t('fx.oba.verdict.accessLineShort') : outcome === 'extra' ? t('fx.oba.verdict.extraLineShort') : outcome === 'red' ? t('fx.oba.verdict.noAccessLineShort') : outcome === 'extraRed' ? t('fx.oba.verdict.extraRedLineShort') : t('fx.oba.verdict.lostLineShort'));
  return (
    <div className={`ocd-tray ${revealed ? (good ? 'good' : 'bad') : ''}`} style={{ opacity: 1 - (extra ? 0 : easeOut(ex)) }}>
      <span className="ocd-tray-kicker">{extra ? t('fx.oba.draw.extraKicker') : t('fx.oba.draw.kicker')}</span>
      <div className="ocd-tray-pile" style={{ transform: shuffling ? `translate(${wobble(now, 1, 2)}px, ${wobble(now, 2, 1)}px) rotate(${wobble(now, 3, 4)}deg)` : undefined }}>
        <img src={obaChitImage('pile', true)} alt="" />
        <span className="ocd-count small">{pile - (now >= T.lift && !(extra && ex >= 1) ? 1 : 0)}</span>
      </div>
      {now >= T.lift && (
        <FlipChit outcome={outcome} size={SIZE} angle={tilt} crack={crack} style={{ left: chitX, top: 22, filter: revealed && ex === 0 ? (good ? 'drop-shadow(0 0 12px rgba(255,248,210,0.6))' : 'drop-shadow(0 0 12px rgba(255,60,40,0.8))') : undefined }} />
      )}
      {revealed && (
        <div className={`ocd-tray-verdict ${good ? 'good' : 'bad'}`} style={{ opacity: easeOut(clamp01(rp * 2)) * (1 - easeOut(ex)), transform: `translateX(${(1 - easeOut(clamp01(rp * 2))) * -10}px)` }}>
          <b>{word}</b>
          <small>{line}</small>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- C: Fan

export function DrawFan(props: DrawProps) {
  const { t: now, outcome, w, h, pile } = props;
  const T = DRAW_TIMES.C;
  if (now >= T.end + 300) return null;
  const n = pile;
  const pick = Math.min(n - 1, Math.max(0, Math.round(n * 0.64)));
  const cx = w / 2;
  const baseY = h - 230;
  const CH = 84;
  const spread = easeOutBack(seg(now, 150, 650));
  const gather = easeInOut(seg(now, T.exit, 700));
  const dim = easeOut(seg(now, 0, 400)) * (1 - easeOut(seg(now, T.exit + 200, 600)));
  // The light runs along the fan, slowing (each step longer than the last) until it stops on the chit drawn.
  const sweepStart = 800;
  const steps: number[] = [];
  {
    let at = sweepStart;
    let dt = 60;
    const total = n * 2 + pick;
    for (let i = 0; i <= total; i++) {
      steps.push(at);
      at += dt;
      dt *= i > total - 7 ? 1.45 : 1.04;
    }
  }
  let lit = -1;
  for (let i = 0; i < steps.length; i++) if (now >= steps[i]!) lit = i;
  const litIdx = lit < 0 ? -1 : lit % n;
  const settled = lit === steps.length - 1;
  const rise = easeInOut(seg(now, T.lift, T.flip - T.lift));
  const fp = seg(now, T.flip, T.reveal - T.flip);
  const angle = 180 * flipEase(fp);
  const revealed = now >= T.reveal;
  const rp = seg(now, T.reveal, 1300);
  const good = outcome === 'black' || outcome === 'extra';
  const BIG = Math.min(220, h * 0.25);
  const arcAt = (i: number) => {
    const a = ((i - (n - 1) / 2) / Math.max(1, n - 1)) * 0.9 * spread * (1 - gather);
    return { x: cx + Math.sin(a) * 520, y: baseY + 520 - Math.cos(a) * 520, a };
  };
  const pickAt = arcAt(pick);
  const chitX = lerp(pickAt.x, cx, rise);
  const chitY = lerp(pickAt.y - 24, h * 0.42, rise);
  const size = lerp(CH, BIG, rise);
  const crack = !good ? seg(now, T.reveal + 120, 420) : 0;
  const split = outcome === 'red2' ? easeIn(seg(now, T.reveal + 900, 1100)) : 0;
  const ex = seg(now, T.exit, T.end - T.exit);
  const flash = !good && revealed ? Math.max(0, 1 - seg(now, T.reveal, 700)) : 0;
  return (
    <div className={`ocd ocd-c ${props.opp ? 'opp' : ''}`}>
      <div className="ocd-dim fan" style={{ opacity: dim }} />
      {flash > 0 && <div className="ocd-flash red" style={{ opacity: flash * 0.7 }} />}
      <Banner outcome={outcome} ordinal={props.ordinal} pile={props.pile} opp={props.opp} p={seg(now, 120, 500) * (1 - easeOut(seg(now, T.exit + 200, 600)))} />
      {Array.from({ length: n }, (_, i) => {
        if (i === pick && now >= T.lift) return null;
        const p = arcAt(i);
        const on = i === litIdx && now < T.lift;
        return (
          <div key={i} className={`ocd-fan-chit ${on ? 'lit' : ''} ${on && settled ? 'chosen' : ''}`} style={{ left: p.x - CH / 2, top: p.y - CH / 2 - (on ? (settled ? 26 : 12) : 0), transform: `rotate(${p.a}rad)`, opacity: dim }}>
            <img src={obaChitImage('back', true)} alt="" />
          </div>
        );
      })}
      {now < T.lift && litIdx >= 0 && <div className="ocd-sweep" style={{ left: arcAt(litIdx).x - 80, top: arcAt(litIdx).y - 150, opacity: dim }} />}
      {now >= T.lift && ex < 1 && (
        <>
          {revealed && (
            <div style={{ opacity: 1 - easeOut(ex) }}>
              <RevealLight outcome={outcome} p={rp} x={chitX} y={chitY} size={size} />
            </div>
          )}
          <FlipChit outcome={outcome} size={size} angle={angle} crack={crack} split={split} style={{ left: chitX - size / 2, top: chitY - size / 2, opacity: 1 - easeOut(ex), filter: revealed ? (good ? 'drop-shadow(0 0 22px rgba(255,248,210,0.55))' : 'drop-shadow(0 0 18px rgba(255,60,40,0.7))') : 'drop-shadow(0 18px 18px rgba(0,0,0,0.6))' }} />
          {revealed && !good && (
            <div style={{ opacity: 1 - easeOut(ex) }}>
              <Embers p={rp} x={chitX} y={chitY} size={size} />
            </div>
          )}
        </>
      )}
      {revealed && ex < 1 && (
        <div style={{ opacity: 1 - easeOut(clamp01(ex * 2)) }}>
          <Verdict outcome={outcome} p={rp} x={cx} y={h * 0.42 + BIG * 0.62 + 18} />
        </div>
      )}
      <div className="ocd-fan-count" style={{ opacity: dim, left: cx, top: baseY + 120 }}>
        {t('fx.oba.draw.fanCount', { n: now >= T.lift && !isExtra(outcome) ? n - 1 : n })}
      </div>
    </div>
  );
}
