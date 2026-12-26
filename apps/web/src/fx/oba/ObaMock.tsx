import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { HexId, QueryEnv } from '@asl/engine';
import { ActionWheel, action, group, type WheelItem } from '../../board/ActionWheel';
import { YourCall } from '../Overlays';
import { markerImage } from '../../game/assets';
import { t } from '../../i18n';
import { BatteryCard, StillDie, type CardState } from './BatteryCard';
import { ChitFace } from './ChitFace';
import { DRAW_TIMES, DrawFan, DrawSpotlight, DrawTray, type DrawDirection, type DrawOutcome } from './ChitDraw';
import { allHexes, grainHex, hexDist, hexesWithin, readGeom, type Geom, type P } from './obaGeom';
import { BlastArt, Compass, Drift, HexMark, HexNote, HexResult, Impact, Incoming, LosLine, Mover, ObaCounter, ObserverTag, Puff, Region, Shade, Waves } from './ObaBoardFx';
import { clamp01, easeIn, easeInOut, easeOut, easeOutBack, hash01, lerp, seg, wobble } from './obaTiming';
import './oba.css';

/*
 * Development only: still mock-ups of the Offboard Artillery presentation (ASLRB C1), drawn in a real game screen with
 * scripted outcomes, for choosing a direction before any OBA rules exist. Open a full ASL test bed game with
 * `?obaMock=<scene>` (and `&obaT=<ms>` to hold one moment), or drive it with
 * `window.aslObaMock({ scene, variant, dir, t, level })`; `t: null` plays the scene in a loop.
 *
 * The scripted Fire Mission: a German 100+mm battery (8B/3R pile, C1.211; Contact 8, C1.2; Accuracy ≤ 2, C1.3), the 9-2
 * in T3 as Observer, an AR on the Russian 4-2-6 in the P5 wooden building; the SR drifts to N6 (coloured dr 5: hexside 5;
 * white dr 2: two hexes, C1.31), is Corrected back onto P5 with Conversion predesignated (C1.332) and becomes a HE
 * Concentration FFE:1 (C1.5).
 */

export type ObaScene = 'hud' | 'contact' | 'draw' | 'ar' | 'error' | 'correct' | 'ffe' | 'harass' | 'smoke' | 'wp' | 'barrage' | 'creeping' | 'rocket';
export interface ObaMockCfg {
  scene: ObaScene;
  variant?: string;
  dir?: DrawDirection;
  outcome?: DrawOutcome;
  /** Hold this moment (ms into the scene); null plays it in a loop. */
  t: number | null;
  level?: 'full' | 'fast' | 'off';
  opp?: boolean;
  /** Re-centre the map on the scene's action (default true). */
  focus?: boolean;
}

const OBS: HexId = 'uT3';
const AR: HexId = 'uP5';
const BAD: HexId = 'uM5';
const EXTRA: HexId = 'uK6';
const COLORED = 5;
const WHITE = 2;

interface Ctx {
  env: QueryEnv;
  g: Geom;
  t: number;
  cfg: ObaMockCfg;
  los: Set<HexId>;
  hexes: HexId[];
}

interface SceneOut {
  board?: ReactNode;
  html?: ReactNode;
  card: CardState;
  overlay?: ReactNode;
  call?: { title: string; text: string };
  wheel?: { hex: HexId; title: string; items: WheelItem[] };
  shake?: number;
  length: number;
}

const noop = () => {};
const baseCard = (over: Partial<CardState> = {}): CardState => ({ status: 'noContact', step: 'contact', pile: 11, drawn: [], mission: null, ...over });

/** The point on segment a–b nearest to c (where a blocked LOS is drawn to stop). */
function nearestOn(a: P, b: P, c: P): P {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const k = clamp01(((c.x - a.x) * dx + (c.y - a.y) * dy) / (dx * dx + dy * dy));
  return { x: a.x + dx * k, y: a.y + dy * k };
}

// ---------------------------------------------------------------- scenes

function hudScene({ g, cfg }: Ctx): SceneOut {
  const wheel = cfg.variant === 'wheel';
  return {
    length: 1,
    card: baseCard(),
    html: <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />,
    ...(wheel
      ? {
          wheel: {
            hex: OBS,
            title: 'T3',
            items: [
              action(t('fx.oba.wheel.contact'), noop, { hint: t('fx.oba.wheel.contactHint'), active: true }),
              group(t('fx.oba.wheel.fire'), [action(t('fx.oba.wheel.fire'), noop)], { hint: t('fx.oba.wheel.fireHint') }),
              action(t('fx.oba.wheel.kindle'), noop),
              action(t('fx.oba.wheel.pass'), noop),
            ],
          },
        }
      : { call: { title: t('fx.oba.call.contactTitle'), text: t('fx.oba.call.contactText') } }),
  };
}

function contactScene({ g, t: now, cfg }: Ctx): SceneOut {
  const v = cfg.variant ?? 'ok';
  const phone = v === 'phone';
  const maint = v === 'maint';
  const dice: [number, number] = v === 'fail' ? [6, 5] : maint ? [4, 5] : phone ? [6, 4] : [2, 3];
  const need = phone ? 11 : 8;
  const drm = maint ? 1 : 0;
  const ok = dice[0] + dice[1] - drm <= need;
  const LAND = 1400;
  const flipP = seg(now, LAND + 200, 450);
  const from: CardState['status'] = maint ? 'access' : 'noContact';
  const to: CardState['status'] = ok ? (maint ? 'access' : 'contact') : 'noContact';
  return {
    length: 3200,
    card: baseCard({
      status: to,
      ...(from !== to && now > LAND + 200 ? { flipFrom: { status: from, p: flipP } } : from !== to ? { status: from } : {}),
      step: maint ? 'sr' : 'contact',
      ...(maint ? { pile: 10, drawn: ['black'], mission: t('fx.oba.card.missionSr', { hex: 'N6' }) } : {}),
      radio: { t: now, dice, need, drm, phone, label: maint ? 'fx.oba.radio.maintLabel' : phone ? 'fx.oba.radio.phoneLabel' : 'fx.oba.radio.label' },
      ...(now > LAND ? { glow: { tone: ok ? 'good' : 'bad', p: seg(now, LAND, 900) } } : {}),
    }),
    board: now < LAND + 400 ? <Waves g={g} hex={OBS} t={now} /> : ok ? <Waves g={g} hex={OBS} t={now} color="#8dff86" /> : null,
    html: (
      <>
        <ObserverTag g={g} hex={OBS} active label={t('fx.oba.map.observer')} phone={phone} />
        {maint && <ObaCounter g={g} hex="uN6" art="sr" />}
      </>
    ),
  };
}

function drawScene({ g, t: now, cfg }: Ctx): SceneOut {
  const dir = cfg.dir ?? 'A';
  const outcome = cfg.outcome ?? 'black';
  const level = cfg.level ?? 'full';
  // The battery's history before this draw (C1.211): the card shows the pile's size and the chits drawn so far.
  const before: ('black' | 'red')[] = outcome === 'red' ? ['black', 'black'] : outcome === 'red2' ? ['black', 'black', 'red', 'black'] : [];
  const pile = 11 - before.length;
  const ordinal = before.length + 1;
  const T = DRAW_TIMES[dir];
  const face: 'black' | 'red' = outcome === 'red' || outcome === 'red2' ? 'red' : 'black';
  const off = level === 'off';
  const done = off || now >= T.exit + (dir === 'B' ? 0 : 400);
  const revealed = off || now >= T.reveal;
  const permanent = outcome !== 'extra';
  const drawn = done && permanent ? [...before, face] : before;
  const good = face === 'black';
  const status: CardState['status'] = !revealed ? 'contact' : outcome === 'red2' ? 'lost' : good ? 'access' : 'contact';
  const home = { x: 14 + 34, y: 0 };
  const card = baseCard({
    status,
    ...(revealed && !off && now < T.reveal + 450 && (good || outcome === 'red2') ? { flipFrom: { status: 'contact', p: seg(now, T.reveal, 450) } } : {}),
    step: revealed && good ? 'ar' : 'access',
    // The chit leaves the pile as it is lifted; an extra chit goes back into it (C1.21).
    pile: (done && permanent) || (!off && now >= T.lift && now < T.exit + 400) ? pile - 1 : pile,
    drawn,
    ...(done && permanent && !off ? { arriving: seg(now, T.end - 350, 350) } : {}),
    mission: outcome === 'red' && !revealed ? t('fx.oba.card.missionFfe', { stage: 'FFE:C', hex: 'P5' }) : null,
    ...(dir !== 'B' && !off && now > 150 && now < T.exit + 500 ? { pileAway: true } : {}),
    ...(dir === 'B' && !off && now < T.lift ? { shuffle: now } : {}),
    ...(revealed && !off ? { glow: { tone: good ? 'good' : 'bad', p: seg(now, T.reveal, 1000) } } : {}),
    ...(outcome === 'red2' && revealed ? { lost: off ? 1 : seg(now, T.reveal + 1600, 700) } : {}),
    ...(dir === 'B' && !off ? { tray: <DrawTray t={now} outcome={outcome} pile={pile} /> } : {}),
  });
  // A red chit with a FFE:C on the map: the FFE comes off and the Fire Mission is Cancelled (C1.21, C1.34).
  const sweep = outcome === 'red' ? (off ? (revealed ? 1 : 0) : seg(now, T.reveal + 250, 700)) : 0;
  const html =
    outcome === 'red' && sweep < 1 ? (
      <>
        <BlastArt g={g} hex={AR} art="FFER" opacity={0.85 * (1 - sweep)} />
        <ObaCounter g={g} hex={AR} art="ffeC" opacity={1 - easeIn(sweep)} lift={sweep * 40} scale={1 - 0.5 * sweep} style={{ translate: `${-sweep * 260}px ${-sweep * 220}px`, rotate: `${-sweep * 40}deg` }} />
      </>
    ) : null;
  const pane = { w: g.w, h: g.h };
  // Where the card's pile and drawn row sit now, so chits fly to the right places.
  const paneBox = document.querySelector('.board-pane')?.getBoundingClientRect();
  const box = (sel: string) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r && paneBox ? { x: r.left - paneBox.left, y: r.top - paneBox.top, w: r.width, h: r.height } : null;
  };
  const pileBox = box('.oba-mock .oc-pile');
  const rowBox = box('.oba-mock .oc-drawn-row');
  const slot = rowBox ? { x: rowBox.x + rowBox.w + 12, y: rowBox.y + rowBox.h / 2 } : { x: 14 + 168 + 26 * drawn.length, y: 330 };
  let overlay: ReactNode = null;
  if (!off) {
    const props = { t: now, outcome, pile, ordinal, w: pane.w, h: pane.h, opp: cfg.opp, home: pileBox ? { x: pileBox.x + pileBox.w / 2, y: pileBox.y + pileBox.h / 2 } : { x: home.x, y: 340 }, slot };
    if (dir === 'A') overlay = <DrawSpotlight {...props} />;
    else if (dir === 'C') overlay = <DrawFan {...props} />;
  } else {
    overlay = <OffResult outcome={outcome} />;
  }
  return { length: T.end + 900, card, html: <><ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />{html}</>, overlay };
}

/** Animation off: the draw is a line under the card and the chit's face in the log; nothing moves (fx off, reduced motion). */
function OffResult({ outcome }: { outcome: DrawOutcome }) {
  const face = outcome === 'red' || outcome === 'red2' ? 'red' : 'black';
  return (
    <div className={`oba-off-toast ${face === 'black' ? 'good' : 'bad'}`}>
      <ChitFace color={face} size={44} />
      <div>
        <div className="oot-label">{outcome === 'extra' ? t('fx.oba.draw.extraKicker') : t('fx.oba.draw.kicker')}</div>
        <div className="oot-word">{outcome === 'red2' ? t('fx.oba.verdict.lost') : face === 'black' ? t('fx.oba.verdict.access') : t('fx.oba.verdict.noAccess')}</div>
        <div className="oot-line">{outcome === 'black' ? t('fx.oba.verdict.accessLineShort') : outcome === 'extra' ? t('fx.oba.verdict.extraLineShort') : outcome === 'red' ? t('fx.oba.verdict.noAccessLineShort') : t('fx.oba.verdict.lostLineShort')}</div>
      </div>
    </div>
  );
}

function arScene({ g, env, t: now, cfg, los, hexes }: Ctx): SceneOut {
  const v = cfg.variant ?? 'ok';
  const hover = v === 'bad' ? BAD : v === 'extra' ? EXTRA : AR;
  const ok = v !== 'bad';
  const a = g.c(OBS);
  const b = g.c(hover);
  const n4 = g.c('uN4');
  const blockedAt = !ok && a && b && n4 ? nearestOn(a, b, n4) : null;
  const dark = hexes.filter((h) => !los.has(h) && h !== OBS);
  const bob = Math.sin(now / 260) * 3;
  return {
    length: 2400,
    card: baseCard({ status: 'access', step: 'ar', pile: 10, drawn: ['black'] }),
    call: { title: t('fx.oba.call.arTitle'), text: t('fx.oba.call.arText') },
    board: (
      <>
        <Shade g={g} hexes={dark} opacity={0.5} />
        {[...los].map((h) => (
          <HexMark key={h} g={g} hex={h} stroke="rgba(240,207,114,0.35)" width={1} k={0.94} />
        ))}
        <HexMark g={g} hex={hover} stroke={ok ? '#f0cf72' : '#ff5f55'} width={3} fill={ok ? 'rgba(240,207,114,0.16)' : 'rgba(255,95,85,0.12)'} glow={ok ? '#f0cf72' : '#ff5f55'} />
        <LosLine g={g} from={OBS} to={hover} ok={ok} blockedAt={blockedAt} t={now} />
        {ok && <Compass g={g} hex={hover} p={0.55} />}
      </>
    ),
    html: (
      <>
        <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
        {ok && <ObaCounter g={g} hex={hover} art="ar" ghost lift={10 + bob} opacity={0.92} />}
        <HexNote g={g} hex={hover} side={hover === EXTRA ? 'left' : 'below'} tone={ok ? (v === 'extra' ? 'hot' : 'good') : 'bad'} dy={hover === EXTRA ? 0 : 14}>
          <b>{ok ? t('fx.oba.ar.noteTitle', { hex: hover.slice(1) }) : t('fx.oba.ar.noLosTitle', { hex: hover.slice(1) })}</b>
          <span>{ok ? (v === 'extra' ? t('fx.oba.ar.extraNote') : t('fx.oba.ar.knownNote')) : t('fx.oba.ar.noLosNote', { hex: 'N4' })}</span>
          <small>{ok ? t('fx.oba.ar.clickHint') : t('fx.oba.ar.noLosRule')}</small>
        </HexNote>
      </>
    ),
  };
}

/** The AR, its Accuracy dr, the Error DR on its compass and the drift to where the SR lands (C1.3, C1.31). */
function errorScene({ g, env, t: now, cfg }: Ctx): SceneOut {
  const level = cfg.level ?? 'full';
  const k = level === 'fast' ? 0.42 : 1;
  const T = { place: 0, acc: 500 * k, accLand: 1150 * k, compass: 1700 * k, errLand: 2400 * k, lit: 2500 * k, step: 2750 * k, stepMs: 320 * k, land: 0, puff: 0, end: 0 };
  T.land = T.step + WHITE * T.stepMs;
  T.puff = T.land + 220 * k;
  T.end = T.puff + 1600 * k;
  const off = level === 'off';
  const now2 = off ? 99999 : now;
  const SR = grainHex(env, AR, COLORED, WHITE) ?? AR;
  const place = easeOutBack(seg(now2, T.place, 450 * k));
  const showAcc = now2 >= T.acc;
  const accLanded = now2 >= T.accLand;
  const missed = accLanded;
  const cp = seg(now2, T.compass, 400 * k);
  const errLanded = now2 >= T.errLand;
  const lit = now2 >= T.lit ? COLORED : undefined;
  const stepP = now2 >= T.step ? Math.min(WHITE, (now2 - T.step) / T.stepMs) : 0;
  const landed = now2 >= T.land;
  const arFade = landed ? 1 - seg(now2, T.land, 400 * k) : 1;
  const puffP = seg(now2, T.land - 40, 1500 * k);
  const srDrop = easeOut(seg(now2, T.land, 380 * k));
  const o = g.c(AR);
  const fall = !landed && now2 > T.land - 300 * k ? seg(now2, T.land - 300 * k, 300 * k) : 0;
  const so = g.c(SR);
  return {
    length: T.end + 800,
    card: baseCard({ status: 'access', step: landed ? 'sr' : 'ar', pile: 10, drawn: ['black'], mission: landed ? t('fx.oba.card.missionSr', { hex: SR.slice(1) }) : null }),
    board: (
      <>
        <LosLine g={g} from={OBS} to={AR} ok t={now2} />
        {now2 >= T.compass && arFade > 0 && (
          <g opacity={arFade}>
            <Compass g={g} hex={AR} lit={lit} p={cp} />
          </g>
        )}
        {stepP > 0 && <g opacity={landed ? 1 - seg(now2, T.land + 600 * k, 500 * k) : 1}><Drift g={g} env={env} from={AR} side={COLORED} n={WHITE} p={stepP} /></g>}
        {fall > 0 && so && <line x1={so.x + g.R * 1.6} y1={so.y - g.R * 4 + fall * g.R * 3.4} x2={so.x + g.R * 1.6 * (1 - fall)} y2={so.y - g.R * 0.6 * (1 - fall)} stroke="#fff4dc" strokeWidth={2.4} strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 5px #ffb070)' }} />}
        {landed && <Puff g={g} hex={SR} p={puffP} kind="spot" seed={3} />}
      </>
    ),
    html: (
      <>
        <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
        {arFade > 0 && <ObaCounter g={g} hex={AR} art="ar" opacity={arFade * clamp01(place * 1.5)} scale={0.7 + 0.3 * place} lift={(1 - place) * 18} />}
        {landed && <ObaCounter g={g} hex={SR} art="sr" opacity={srDrop} lift={(1 - srDrop) * 26} scale={1.25 - 0.25 * srDrop} />}
        {showAcc && o && !landed && (
          <div className={`oba-roll ${missed ? 'bad' : ''}`} style={{ left: o.x + g.R * 1.9, top: o.y - g.R * 2.4 }}>
            <span className="or-label">{t('fx.oba.error.accuracy')}</span>
            <span className="or-row">
              <StillDie value={4} colored t={now2} land={T.accLand} size={26} />
              <span className="or-need">{t('fx.oba.error.accuracyNeed')}</span>
            </span>
            {accLanded && <span className="or-result">{t('fx.oba.error.miss')}</span>}
            {errLanded || now2 >= T.errLand - 550 * k ? (
              <>
                <span className="or-label second">{t('fx.oba.error.errorDr')}</span>
                <span className="or-row">
                  <StillDie value={COLORED} colored t={now2} land={T.errLand} size={26} />
                  <StillDie value={WHITE} t={now2} land={T.errLand + 90 * k} size={26} />
                </span>
                {errLanded && (
                  <span className="or-result plain">
                    {t('fx.oba.error.direction', { side: COLORED })}
                    <br />
                    {t('fx.oba.error.extent', { n: WHITE })}
                  </span>
                )}
              </>
            ) : null}
          </div>
        )}
        {landed && (
          <HexNote g={g} hex={SR} side="left" tone="hot">
            <b>{t('fx.oba.error.srTitle', { hex: SR.slice(1) })}</b>
            <span>{t('fx.oba.error.srNote')}</span>
            <small>{t('fx.oba.error.srRule')}</small>
          </HexNote>
        )}
      </>
    ),
  };
}

function correctScene({ g, env, t: now, cfg, hexes }: Ctx): SceneOut {
  const v = cfg.variant ?? 'sr';
  const SR = grainHex(env, AR, COLORED, WHITE) ?? AR;
  if (v === 'wheel') {
    return {
      length: 1,
      card: baseCard({ status: 'access', step: 'sr', pile: 10, drawn: ['black'], mission: t('fx.oba.card.missionSr', { hex: SR.slice(1) }) }),
      board: <HexMark g={g} hex={SR} stroke="#ff7a2f" width={3} glow="#ff7a2f" />,
      html: (
        <>
          <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
          <ObaCounter g={g} hex={SR} art="sr" />
        </>
      ),
      wheel: {
        hex: SR,
        title: SR.slice(1),
        items: [
          action(t('fx.oba.wheel.leave'), noop, { hint: t('fx.oba.wheel.leaveHint') }),
          action(t('fx.oba.wheel.correct'), noop, { hint: t('fx.oba.wheel.correctHint') }),
          group(t('fx.oba.wheel.correctConvert'), [action(t('fx.oba.mission.he'), noop), action(t('fx.oba.mission.harass'), noop), action(t('fx.oba.mission.smoke'), noop), action(t('fx.oba.mission.wp'), noop)], { hint: t('fx.oba.wheel.correctConvertHint') }),
          action(t('fx.oba.wheel.convert'), noop, { disabled: true, hint: t('fx.oba.wheel.convertNo', { hex: SR.slice(1) }) }),
          action(t('fx.oba.wheel.cancelSr'), noop, { hint: t('fx.oba.wheel.cancelSrHint') }),
        ],
      },
    };
  }
  const ffe = v === 'ffe';
  const centre = ffe ? AR : SR;
  const reach = ffe ? 3 : 18;
  const target: HexId = ffe ? 'uR5' : AR;
  const inReach = new Set(hexesWithin(env, centre, reach));
  const outside = hexes.filter((h) => !inReach.has(h));
  const dist = hexDist(env, centre, target);
  const cap = Math.ceil(dist / 3);
  const capHexes = hexesWithin(env, target, cap);
  const pulse = 0.65 + 0.35 * Math.sin(now / 300);
  const drm = dist >= 13 ? 2 : dist >= 7 ? 1 : 0;
  const a = g.c(centre);
  const b = g.c(target);
  return {
    length: 2400,
    card: baseCard({ status: 'access', step: ffe ? 'ffe1' : 'sr', pile: 10, drawn: ['black'], mission: ffe ? t('fx.oba.card.missionFfe', { stage: 'FFE:1', hex: 'P5' }) : t('fx.oba.card.missionSr', { hex: SR.slice(1) }) }),
    call: { title: ffe ? t('fx.oba.call.correctFfeTitle') : t('fx.oba.call.correctTitle'), text: ffe ? t('fx.oba.call.correctFfeText') : t('fx.oba.call.correctText') },
    board: (
      <>
        <Shade g={g} hexes={outside} opacity={0.42} />
        <Region g={g} env={env} hexes={[...inReach]} stroke="#f0cf72" width={2.5} dash="10 6" glow="rgba(240,207,114,0.7)" inner />
        <Region g={g} env={env} hexes={capHexes} stroke="#ff9a4a" width={2.5} opacity={pulse} glow="#ff7a2f" />
        {capHexes.map((h) => (
          <HexMark key={h} g={g} hex={h} fill="rgba(255,122,47,0.10)" k={0.98} />
        ))}
        <HexMark g={g} hex={target} stroke="#f0cf72" width={3} fill="rgba(240,207,114,0.14)" glow="#f0cf72" />
        {a && b && (
          <>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#000" strokeOpacity={0.5} strokeWidth={7} strokeLinecap="round" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#f0cf72" strokeWidth={3} strokeDasharray="2 7" strokeLinecap="round" />
          </>
        )}
        {ffe && <BlastFill g={g} env={env} hex={AR} />}
      </>
    ),
    html: (
      <>
        <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
        {ffe && <BlastArt g={g} hex={AR} art="FFER" />}
        <ObaCounter g={g} hex={centre} art={ffe ? 'ffe1' : 'sr'} />
        <ObaCounter g={g} hex={target} art="ar" ghost lift={8 + Math.sin(now / 260) * 3} opacity={0.92} />
        <HexNote g={g} hex={target} side={ffe ? 'right' : 'right'} tone="hot">
          <b>{ffe ? t('fx.oba.correct.ffeTitle', { n: dist }) : t('fx.oba.correct.title', { n: dist })}</b>
          <span>{t('fx.oba.correct.cap', { n: cap })}</span>
          {!ffe && <span>{t('fx.oba.correct.convert', { drm })}</span>}
          <small>{t('fx.oba.correct.rule')}</small>
        </HexNote>
        {(() => {
          const ringLabelHex = grainHex(env, centre, 1, reach) ?? grainHex(env, centre, 2, reach);
          return ringLabelHex && !ffe ? (
            <HexNote g={g} hex={ringLabelHex} side="below" tone="neutral">
              <b>{t('fx.oba.correct.reach', { n: reach })}</b>
            </HexNote>
          ) : null;
        })()}
      </>
    ),
  };
}

/** The Blast Area's hexes, faintly tinted (C1.32): `color` red (HE), blue (Harassing Fire), white (SMOKE). */
function BlastFill({ g, env, hex, radius = 1, color = '#ff5040', opacity = 0.16 }: { g: Geom; env: QueryEnv; hex: HexId; radius?: number; color?: string; opacity?: number }) {
  const area = hexesWithin(env, hex, radius);
  return (
    <>
      {area.map((h) => (
        <HexMark key={h} g={g} hex={h} fill={color} opacity={opacity} k={0.99} />
      ))}
      <Region g={g} env={env} hexes={area} stroke={color} width={2.5} glow={color} />
    </>
  );
}

/** The units a FFE's resolution rolls for in the mock-up, with their DR and result (C1.5: one DR a hex). */
interface HexRoll {
  hex: HexId;
  dice?: [number, number];
  final?: number;
  text: string;
  sub?: string;
  tone: 'bad' | 'good' | 'neutral';
}

function ffeScene({ g, env, t: now, cfg }: Ctx): SceneOut {
  const v = cfg.variant ?? 'fire';
  const level = cfg.level ?? 'full';
  if (v === 'flip') return flipScene({ g, env, t: now, cfg } as Ctx);
  if (v === 'enter') return enterScene({ g, env, t: now, cfg } as Ctx);
  const off = level === 'off';
  const k = level === 'fast' ? 0.3 : 1;
  const now2 = off ? 99999 : now;
  const area = hexesWithin(env, AR, 1);
  const order = [...area].sort((a, b) => hash01(a.length * 13 + a.charCodeAt(2) * 7 + a.charCodeAt(1)) - hash01(b.length * 13 + b.charCodeAt(2) * 7 + b.charCodeAt(1)));
  const INC = 1700 * k;
  const STAG = 170 * k;
  const rolls: HexRoll[] = [
    // P5: the Russian 4-2-6 in a wooden building (+2 TEM): 20 FP column (100+mm, C.6), Final DR 9 → 1MC.
    { hex: 'uP5', dice: [3, 4], final: 9, text: t('fx.oba.ffe.mc1'), sub: t('fx.oba.ffe.tem', { tem: 2 }), tone: 'bad' },
  ];
  const impactAt = (h: HexId) => INC + order.indexOf(h) * STAG;
  const shake = !off && now2 > INC && now2 < INC + 7 * STAG + 500 * k ? wobble(now2 * 2.5, 4, 7) * (1 - seg(now2, INC, 7 * STAG + 500 * k)) : 0;
  const settled = now2 >= INC + 7 * STAG + 300 * k;
  return {
    length: INC + 7 * STAG + 3600 * k,
    shake,
    card: baseCard({ status: 'access', step: 'ffe1', pile: 10, drawn: ['black'], mission: t('fx.oba.card.missionFfe', { stage: 'FFE:1', hex: 'P5' }), ...(settled && !off ? { glow: { tone: 'bad', p: seg(now2, INC + 7 * STAG + 300 * k, 900) } } : {}) }),
    board: (
      <>
        {now2 < INC + 200 && !off && <Incoming g={g} hexes={area} p={seg(now2, 0, INC)} />}
        {(settled || off) && <BlastFill g={g} env={env} hex={AR} opacity={0.12} />}
        {!off && area.map((h, i) => <Impact key={h} g={g} hex={h} p={seg(now2, impactAt(h), 950 * Math.max(0.5, k))} seed={i * 5 + 1} />)}
        {!off && area.map((h, i) => <Impact key={`b${h}`} g={g} hex={h} p={seg(now2, impactAt(h) + 520 * k, 900 * Math.max(0.5, k))} seed={i * 5 + 3} scale={0.7} />)}
        {!off && area.map((h, i) => <Puff key={`d${h}`} g={g} hex={h} p={seg(now2, impactAt(h) + 200 * k, 2400 * k)} kind="dust" seed={i * 3} />)}
      </>
    ),
    html: (
      <>
        <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
        {(settled || off) && <BlastArt g={g} hex={AR} art="FFER" opacity={0.8 * (off ? 1 : easeOut(seg(now2, INC + 7 * STAG + 300 * k, 500 * k)))} />}
        {(settled || off) && <ObaCounter g={g} hex={AR} art="ffe1" />}
        {now2 < INC && !off && (
          <HexNote g={g} hex="uQ5" side="right" tone="hot">
            <b>{t('fx.oba.ffe.incoming')}</b>
            <span>{t('fx.oba.ffe.incomingNote')}</span>
          </HexNote>
        )}
        {rolls.map((r) => (
          <HexResult key={r.hex} g={g} hex={r.hex} p={off ? 0.5 : seg(now2, impactAt(r.hex) + 350 * k, 3600 * k)} dice={r.dice} final={r.final} text={r.text} sub={r.sub} tone={r.tone} />
        ))}
      </>
    ),
  };
}

/** FFE:1 → FFE:2 (next friendly fire phase) → FFE:C (C1.5): the counter turns over in place. */
function flipScene({ g, env, t: now }: Ctx): SceneOut {
  const a = seg(now, 300, 700);
  const b = seg(now, 2300, 700);
  const stage = now < 1000 ? 'ffe1' : now < 3000 ? 'ffe2' : 'ffeC';
  const flipY = now < 1700 ? 180 * easeInOut(a) : 180 * easeInOut(b);
  const from = now < 1700 ? 'ffe1' : 'ffe2';
  const art = now < 1700 ? 'ffe2' : 'ffeC';
  return {
    length: 4000,
    card: baseCard({ status: 'access', step: stage as 'ffe1', pile: 10, drawn: ['black'], mission: t('fx.oba.card.missionFfe', { stage: stage === 'ffe1' ? 'FFE:1' : stage === 'ffe2' ? 'FFE:2' : 'FFE:C', hex: 'P5' }) }),
    board: <BlastFill g={g} env={env} hex={AR} opacity={0.1} />,
    html: (
      <>
        <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
        <BlastArt g={g} hex={AR} art="FFER" />
        <ObaCounter g={g} hex={AR} art={art} from={from} flipY={flipY} lift={Math.sin(Math.PI * (now < 1700 ? a : b)) * 14} />
        <HexNote g={g} hex={AR} side="right" tone="neutral">
          <b>{now < 1700 ? t('fx.oba.ffe.toFfe2') : t('fx.oba.ffe.toFfeC')}</b>
          <span>{now < 1700 ? t('fx.oba.ffe.toFfe2Note') : t('fx.oba.ffe.toFfeCNote')}</span>
        </HexNote>
      </>
    ),
  };
}

/** A unit entering a Blast Area hex in its MPh is attacked there (C1.51). */
function enterScene({ g, env, t: now }: Ctx): SceneOut {
  const move = seg(now, 200, 700);
  const hit = 900;
  return {
    length: 3600,
    card: baseCard({ status: 'access', step: 'ffe2', pile: 10, drawn: ['black'], mission: t('fx.oba.card.missionFfe', { stage: 'FFE:2', hex: 'P5' }) }),
    board: (
      <>
        <BlastFill g={g} env={env} hex={AR} opacity={0.1} />
        <Impact g={g} hex="uP4" p={seg(now, hit, 950)} seed={7} />
        <Impact g={g} hex="uP4" p={seg(now, hit + 380, 900)} seed={9} scale={0.7} />
        <Puff g={g} hex="uP4" p={seg(now, hit + 150, 2200)} kind="dust" seed={2} />
      </>
    ),
    html: (
      <>
        <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
        <BlastArt g={g} hex={AR} art="FFER" />
        <ObaCounter g={g} hex={AR} art="ffe2" />
        <Mover g={g} def="ru.527" from="uP3" to="uP4" p={move} />
        <HexResult g={g} hex="uP4" p={seg(now, hit + 300, 3000)} dice={[5, 6]} final={11} text={t('fx.oba.ffe.nmc')} sub={t('fx.oba.ffe.enterSub')} tone="bad" />
        <HexNote g={g} hex="uQ3" side="right" tone="hot">
          <b>{t('fx.oba.ffe.enterTitle')}</b>
          <span>{t('fx.oba.ffe.enterNote')}</span>
        </HexNote>
      </>
    ),
  };
}

function variantScene({ g, env, t: now, cfg }: Ctx): SceneOut {
  const scene = cfg.scene;
  const INC = 1500;
  if (scene === 'harass' || scene === 'rocket') {
    const rocket = scene === 'rocket';
    const area = hexesWithin(env, AR, 2);
    const order = [...area].sort((a, b) => hash01(a.charCodeAt(1) * 3 + a.charCodeAt(2) * 11 + (a.charCodeAt(3) || 0)) - hash01(b.charCodeAt(1) * 3 + b.charCodeAt(2) * 11 + (b.charCodeAt(3) || 0)));
    const STAG = rocket ? 55 : 110;
    const settle = INC + area.length * STAG + 400;
    return {
      length: settle + 2600,
      shake: now > INC && now < settle ? wobble(now * 2.5, 5, rocket ? 8 : 4) * (1 - seg(now, INC, settle - INC)) : 0,
      card: baseCard({ status: 'access', step: 'ffe1', pile: 10, drawn: ['black'], mission: rocket ? t('fx.oba.card.missionRocket', { hex: 'P5' }) : t('fx.oba.card.missionHarass', { hex: 'P5' }) }),
      board: (
        <>
          {now < INC + 200 && <Incoming g={g} hexes={area} p={seg(now, 0, INC)} color={rocket ? '#ff6a3a' : '#5a8cff'} />}
          {now >= settle - 300 && <BlastFill g={g} env={env} hex={AR} radius={2} color={rocket ? '#ff5040' : '#4f78d6'} opacity={0.13} />}
          {rocket &&
            now > INC - 700 &&
            now < settle &&
            area.map((h, i) => {
              const o = g.c(h);
              const s = seg(now, INC - 600 + order.indexOf(h) * STAG, 600);
              if (!o || s <= 0 || s >= 1) return null;
              const x0 = o.x - g.R * 9;
              const y0 = o.y - g.R * 6;
              const x = lerp(x0, o.x, easeIn(s));
              const y = lerp(y0, o.y, easeIn(s));
              return <line key={`r${i}`} x1={lerp(x0, x, 0.55)} y1={lerp(y0, y, 0.55)} x2={x} y2={y} stroke="#ffd9a0" strokeWidth={2.2} strokeLinecap="round" opacity={0.9} style={{ filter: 'drop-shadow(0 0 5px #ff8a3a)' }} />;
            })}
          {area.map((h, i) => (
            <Impact key={h} g={g} hex={h} p={seg(now, INC + order.indexOf(h) * STAG, rocket ? 900 : 750)} seed={i * 3 + 2} scale={rocket ? 0.95 : 0.6} tint={rocket ? '#ffb347' : '#ffd08a'} />
          ))}
          {area.map((h, i) => (
            <Puff key={`p${h}`} g={g} hex={h} p={seg(now, INC + order.indexOf(h) * STAG + 150, 2200)} kind="dust" seed={i} />
          ))}
        </>
      ),
      html: (
        <>
          <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
          {now >= settle - 300 && <BlastArt g={g} hex={AR} art={rocket ? 'FFERhar' : 'FFEBhar'} harass opacity={0.75 * easeOut(seg(now, settle - 300, 500))} />}
          {now >= settle - 300 && <ObaCounter g={g} hex={AR} art="ffe1" harass={!rocket} />}
          <HexResult g={g} hex="uP5" p={seg(now, INC + order.indexOf('uP5') * STAG + 300, 3200)} dice={[2, 4]} final={8} text={rocket ? t('fx.oba.ffe.mc2') : t('fx.oba.ffe.ptc')} sub={t('fx.oba.ffe.tem', { tem: 2 })} tone="bad" />
          <HexResult g={g} hex="uP3" p={seg(now, INC + order.indexOf('uP3') * STAG + 300, 3200)} dice={[6, 3]} final={12} text={t('fx.oba.ffe.none')} sub={t('fx.oba.ffe.tem', { tem: 3 })} tone="neutral" />
          <HexNote g={g} hex={grainHex(env, AR, 3, 2) ?? AR} side="right" tone="neutral">
            <b>{rocket ? t('fx.oba.variant.rocketTitle') : t('fx.oba.variant.harassTitle')}</b>
            <span>{rocket ? t('fx.oba.variant.rocketNote') : t('fx.oba.variant.harassNote')}</span>
          </HexNote>
        </>
      ),
    };
  }
  if (scene === 'smoke' || scene === 'wp') {
    const wp = scene === 'wp';
    const area = hexesWithin(env, AR, 1);
    const STAG = 140;
    const settle = INC + area.length * STAG + 600;
    return {
      length: settle + 2600,
      card: baseCard({ status: 'access', step: 'ffe1', pile: 10, drawn: ['black'], mission: wp ? t('fx.oba.card.missionWp', { hex: 'P5' }) : t('fx.oba.card.missionSmoke', { hex: 'P5' }) }),
      board: (
        <>
          {now < INC + 200 && <Incoming g={g} hexes={area} p={seg(now, 0, INC)} color="#e6e6dc" />}
          {area.map((h, i) => (
            <Impact key={`i${h}`} g={g} hex={h} p={seg(now, INC + i * STAG, 600)} seed={i * 3 + 2} scale={0.45} tint={wp ? '#ffffff' : '#fff2c8'} />
          ))}
          {area.map((h, i) => (
            <Puff key={h} g={g} hex={h} p={Math.min(0.62, seg(now, INC + i * STAG, 2400))} kind={wp ? 'wp' : 'smoke'} seed={i * 2 + 1} />
          ))}
        </>
      ),
      html: (
        <>
          <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />
          {now >= settle && <ObaCounter g={g} hex={AR} art="ffe1" />}
          {wp && <HexResult g={g} hex="uP5" p={seg(now, INC + 500, 3200)} dice={[4, 5]} final={9} text={t('fx.oba.ffe.wpNmc')} sub={t('fx.oba.ffe.wpSub')} tone="bad" />}
          <HexNote g={g} hex={grainHex(env, AR, 3, 2) ?? AR} side="right" tone="neutral">
            <b>{wp ? t('fx.oba.variant.wpTitle') : t('fx.oba.variant.smokeTitle')}</b>
            <span>{wp ? t('fx.oba.variant.wpNote') : t('fx.oba.variant.smokeNote')}</span>
          </HexNote>
        </>
      ),
    };
  }
  // Barrage (E12.11): a Blast Area one hex wide and nine long along a Hex Grain, the FFE counter in the middle and a
  // Barrage counter four hexes away at each end, its arrow pointing through the line to the FFE. A Creeping Barrage
  // (E12.7) is Corrected toward its Aiming Hex each PFPh, about two hexes along its Creeping Barrage Hex Grain.
  const creeping = scene === 'creeping';
  const lineOf = (centre: HexId): HexId[] => {
    const out: HexId[] = [];
    for (let i = -4; i <= 4; i++) {
      const h = i === 0 ? centre : i < 0 ? grainHex(env, centre, 1, -i) : grainHex(env, centre, 4, i);
      if (h) out.push(h);
    }
    return out;
  };
  // Two hexes west along the Alternate Hex Grain (same row number): toward the Aiming Hex.
  const ahead = (h: HexId) => {
    const a = grainHex(env, h, 5, 1);
    return (a && grainHex(env, a, 6, 1)) ?? h;
  };
  const line = lineOf(AR);
  const next = line.map(ahead);
  const advance = creeping ? seg(now, 4200, 900) : 0;
  const STAG = 110;
  const settle = INC + line.length * STAG + 400;
  const cur = creeping && advance >= 1 ? next : line;
  const ends = [cur[0], cur[cur.length - 1]].filter((h): h is HexId => !!h);
  const centre = creeping && advance >= 1 ? ahead(AR) : AR;
  return {
    length: creeping ? 7000 : settle + 2600,
    shake: now > INC && now < settle ? wobble(now * 2.5, 6, 5) * (1 - seg(now, INC, settle - INC)) : 0,
    card: baseCard({ status: 'access', step: 'ffe1', pile: 10, drawn: ['black'], mission: creeping ? t('fx.oba.card.missionCreeping', { hex: centre.slice(1) }) : t('fx.oba.card.missionBarrage', { hex: 'P5' }) }),
    board: (
      <>
        {now < INC + 200 && <Incoming g={g} hexes={line} p={seg(now, 0, INC)} />}
        {line.map((h, i) => (
          <Impact key={h} g={g} hex={h} p={seg(now, INC + i * STAG, 800)} seed={i * 4 + 1} scale={0.8} />
        ))}
        {line.map((h, i) => (
          <Puff key={`p${h}`} g={g} hex={h} p={seg(now, INC + i * STAG + 150, 2200)} kind="dust" seed={i + 4} />
        ))}
        {now >= settle - 200 && (
          <>
            {line.map((h) => (
              <HexMark key={`f${h}`} g={g} hex={h} fill="#ff5040" opacity={0.13 * (1 - advance)} k={0.99} />
            ))}
            <Region g={g} env={env} hexes={line} stroke="#ff5040" width={3} glow="#ff5040" opacity={1 - advance} />
          </>
        )}
        {creeping && now >= 3200 && (
          <>
            <Region g={g} env={env} hexes={next} stroke="#ff9a4a" width={3} dash="8 5" glow="#ff7a2f" opacity={0.5 + 0.5 * advance} />
            {line.map((h) => {
              const a = g.c(h);
              const b = g.c(ahead(h));
              if (!a || !b) return null;
              const e = easeOut(seg(now, 3200, 600)) * (1 - advance);
              return <line key={`a${h}`} x1={a.x} y1={a.y} x2={lerp(a.x, b.x, e * 0.78)} y2={lerp(a.y, b.y, e * 0.78)} stroke="#ffb070" strokeWidth={2.5} strokeLinecap="round" markerEnd="url(#oba-arrow)" opacity={e > 0 ? 1 : 0} />;
            })}
          </>
        )}
      </>
    ),
    html: (
      <>
        {!creeping && <ObserverTag g={g} hex={OBS} label={t('fx.oba.map.observer')} />}
        {now >= settle - 200 && (
          <>
            <ObaCounter g={g} hex={centre} art="ffe1" opacity={easeOut(seg(now, settle - 200, 500))} />
            {ends.map((h) => (
              <BarMarker key={h} g={g} hex={h} toward={centre} opacity={easeOut(seg(now, settle - 200, 500))} />
            ))}
          </>
        )}
        <HexNote g={g} hex={grainHex(env, AR, 3, 2) ?? AR} side="right" tone="neutral">
          <b>{creeping ? t('fx.oba.variant.creepingTitle') : t('fx.oba.variant.barrageTitle')}</b>
          <span>{creeping ? t('fx.oba.variant.creepingNote') : t('fx.oba.variant.barrageNote')}</span>
        </HexNote>
      </>
    ),
  };
}

/** The VASL Barrage counter (E12.11) at an end of the line, its arrow turned to point through the line to the FFE. */
function BarMarker({ g, hex, toward, opacity }: { g: Geom; hex: HexId; toward: HexId; opacity: number }) {
  const o = g.c(hex);
  const c = g.c(toward);
  const src = markerImage('BarMrk');
  if (!o || !c || !src) return null;
  const size = g.R * 1.22;
  // The art's arrow points left (west): turn it to point at the FFE.
  const ang = (Math.atan2(c.y - o.y, c.x - o.x) * 180) / Math.PI - 180;
  return (
    <div className="oba-counter bar" style={{ left: o.x - size / 2, top: o.y - size / 2, width: size, height: size, opacity, transform: `rotate(${ang}deg)` }}>
      <img src={src} alt="" />
    </div>
  );
}

const SCENES: Record<ObaScene, (c: Ctx) => SceneOut> = {
  hud: hudScene,
  contact: contactScene,
  draw: drawScene,
  ar: arScene,
  error: errorScene,
  correct: correctScene,
  ffe: ffeScene,
  harass: variantScene,
  smoke: variantScene,
  wp: variantScene,
  barrage: variantScene,
  creeping: variantScene,
  rocket: variantScene,
};

/** Where each scene centres the map, and how close. */
const FOCUS: Partial<Record<ObaScene, { hex: HexId; scale: number; x?: number; y?: number }>> = {
  hud: { hex: 'uR5', scale: 1.45, x: 0.62 },
  contact: { hex: 'uR5', scale: 1.45, x: 0.62 },
  draw: { hex: 'uR5', scale: 1.45, x: 0.62 },
  ar: { hex: 'uQ5', scale: 1.45, x: 0.6 },
  error: { hex: 'uQ5', scale: 1.6, x: 0.6 },
  correct: { hex: 'uP5', scale: 1.35, x: 0.58 },
  ffe: { hex: 'uQ5', scale: 1.7, x: 0.6 },
  harass: { hex: 'uQ5', scale: 1.45, x: 0.6 },
  rocket: { hex: 'uQ5', scale: 1.45, x: 0.6 },
  smoke: { hex: 'uQ5', scale: 1.7, x: 0.6 },
  wp: { hex: 'uQ5', scale: 1.7, x: 0.6 },
  barrage: { hex: 'uQ5', scale: 1.15, x: 0.6 },
  creeping: { hex: 'uO5', scale: 1.15, x: 0.6 },
};

type BoardHook = { view(): { x: number; y: number; scale: number }; setView(x: number, y: number, s?: number): void; hexToClient(h: HexId): P | null };

function focusMap(pane: HTMLElement, f: { hex: HexId; scale: number; x?: number; y?: number }) {
  const b = (window as unknown as { aslBoard?: BoardHook }).aslBoard;
  if (!b) return;
  const r = pane.getBoundingClientRect();
  const v = b.view();
  b.setView(v.x, v.y, f.scale);
  const c = b.hexToClient(f.hex);
  if (!c) return;
  const v2 = b.view();
  b.setView(v2.x + (r.left + r.width * (f.x ?? 0.55) - c.x), v2.y + (r.top + r.height * (f.y ?? 0.55) - c.y), f.scale);
}

function readCfg(): ObaMockCfg | null {
  const q = new URLSearchParams(location.search);
  const scene = q.get('obaMock') as ObaScene | null;
  if (!scene || !(scene in SCENES)) return null;
  const tq = q.get('obaT');
  return {
    scene,
    ...(q.get('obaVariant') ? { variant: q.get('obaVariant')! } : {}),
    ...(q.get('obaDir') ? { dir: q.get('obaDir') as DrawDirection } : {}),
    ...(q.get('obaOutcome') ? { outcome: q.get('obaOutcome') as DrawOutcome } : {}),
    t: tq === null ? null : Number(tq),
  };
}

/** The mock-up harness: hooks `window.aslObaMock` and draws the chosen scene over the map. */
export default function ObaMock({ env, paneRef }: { env: QueryEnv; paneRef: RefObject<HTMLDivElement | null> }) {
  const [cfg, setCfg] = useState<ObaMockCfg | null>(readCfg);
  const [, setTick] = useState(0);
  const start = useRef(performance.now());
  useEffect(() => {
    (window as unknown as { aslObaMock: unknown }).aslObaMock = (c: ObaMockCfg | null) => {
      start.current = performance.now();
      setCfg(c);
    };
  }, []);
  useEffect(() => {
    if (!cfg || !paneRef.current || cfg.focus === false) return;
    const f = cfg.scene === 'ar' && cfg.variant === 'extra' ? { hex: 'uN5' as HexId, scale: 1.45, x: 0.5 } : FOCUS[cfg.scene];
    if (f) focusMap(paneRef.current, f);
  }, [cfg, paneRef]);
  // Redraw every frame: the map may move, and a playing scene advances.
  useEffect(() => {
    if (!cfg) return;
    let raf = 0;
    const loop = () => {
      setTick((n) => n + 1);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [cfg]);
  const hexes = useMemo(() => allHexes(env), [env]);
  // Traced only while a scene plays: the harness sits idle in every other game.
  const on = !!cfg;
  const los = useMemo(() => new Set(on ? hexes.filter((h) => h === OBS || env.query('los.trace', { from: OBS, to: h }, { clear: true, hindrance: 0, parts: [] } as never).clear) : []), [env, hexes, on]);
  // The scene shakes the map itself when shells land.
  const shakeRef = useRef(0);
  const g = cfg ? readGeom(env, paneRef.current, OBS) : null;
  const out = cfg && g ? SCENES[cfg.scene]({ env, g, t: 0, cfg, los, hexes }) : null;
  const len = out?.length ?? 1;
  const now = cfg ? (cfg.t ?? (performance.now() - start.current) % (len + 1200)) : 0;
  const scene = cfg && g ? SCENES[cfg.scene]({ env, g, t: now, cfg, los, hexes }) : null;
  const shake = scene?.shake ?? 0;
  useEffect(() => {
    const host = paneRef.current?.querySelector<HTMLElement>('.board-host');
    if (!host) return;
    if (shake !== shakeRef.current) {
      host.style.transform = shake ? `translate(${shake.toFixed(1)}px, ${(shake * 0.5).toFixed(1)}px)` : '';
      shakeRef.current = shake;
    }
  });
  if (!cfg || !g || !scene) return null;
  const wheelAt = scene.wheel ? g.c(scene.wheel.hex) : null;
  return (
    <div className={`oba-mock ${cfg.level === 'off' ? 'fx-off' : ''}`} style={{ transform: shake ? `translate(${shake.toFixed(1)}px, ${(shake * 0.5).toFixed(1)}px)` : undefined }}>
      <svg className="oba-board" width={g.w} height={g.h} aria-hidden="true">
        <defs>
          <marker id="oba-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill="#ffb070" />
          </marker>
        </defs>
        {scene.board}
      </svg>
      <div className="oba-board-html">{scene.html}</div>
      <BatteryCard s={scene.card} />
      {scene.call && (
        <div className="oba-call">
          <YourCall side="ge" who={null} title={scene.call.title} text={scene.call.text} />
        </div>
      )}
      {scene.overlay}
      {scene.wheel && wheelAt && <ActionWheel at={wheelAt} title={scene.wheel.title} items={scene.wheel.items} onClose={noop} />}
    </div>
  );
}

