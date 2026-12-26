import type { CSSProperties } from 'react';
import { counterImage, obaChitImage } from '../../game/assets';
import { t, type MessageKey } from '../../i18n';
import { ChitFace } from './ChitFace';
import { easeOut, hash01, seg, wobble } from './obaTiming';

/*
 * The battery card (ASLRB C1.1, C1.2, C1.21, C1.211): one per OBA battery (radio) a side has, read-only, in the top left
 * of the map. It carries what the Scenario Aid Card would: the radio's Contact value, the Battery Contact/Access status
 * (the VASL marker, flipped as it changes), the Draw Pile (its size only: the chits' colours are secret, C1.211) and the
 * chits drawn and removed so far, the Fire Mission's stage, and the Observer. Both players see it.
 */

export type MissionStep = 'contact' | 'access' | 'ar' | 'sr' | 'ffe1' | 'ffe2' | 'ffeC';
const STEPS = [
  { id: 'contact', key: 'fx.oba.step.contact' },
  { id: 'access', key: 'fx.oba.step.access' },
  { id: 'ar', key: 'fx.oba.step.ar' },
  { id: 'sr', key: 'fx.oba.step.sr' },
  { id: 'ffe1', key: 'fx.oba.step.ffe1' },
  { id: 'ffe2', key: 'fx.oba.step.ffe2' },
  { id: 'ffeC', key: 'fx.oba.step.ffeC' },
] as const satisfies readonly { id: MissionStep; key: MessageKey }[];

export interface RadioPanel {
  /** The radio's DR so far: `t` ms into the contact beat; dice land at 1400 (full). */
  t: number;
  dice: [number, number];
  need: number;
  /** Maintenance (C1.22): −1 to the DR. */
  drm?: number;
  phone?: boolean;
  /** An Original 12: the radio breaks down (C1.22). */
  broke?: boolean;
  label: 'fx.oba.radio.label' | 'fx.oba.radio.phoneLabel' | 'fx.oba.radio.maintLabel';
}

export interface CardState {
  /** The card stands at the map's right edge instead of its left (the action is under its usual place). */
  dock?: 'right';
  status: 'noContact' | 'contact' | 'access' | 'lost';
  /** The status the marker is turning from, with the flip's progress (0..1). */
  flipFrom?: { status: CardState['status']; p: number };
  step: MissionStep | null;
  pile: number;
  /** Chits drawn and removed for good (C1.211), in order. */
  drawn: ('black' | 'red')[];
  /** The newest drawn chit is arriving (0..1): it slides into its place in the row. */
  arriving?: number;
  /** The Fire Mission as it stands (its type and the FFE's hex), already worded. */
  mission: string | null;
  radio?: RadioPanel;
  /** The pile has gone to the centre of the screen for a draw (direction A/C): only its outline stays. */
  pileAway?: boolean;
  /** The pile shuffles (ms into the shuffle). */
  shuffle?: number;
  /** 0..1: the card glows for a result. */
  glow?: { tone: 'good' | 'bad'; p: number };
  /** Battery lost for the scenario (0..1 into the stamp). */
  lost?: number;
  /** A tray under the card for the tabletop draw (direction B). */
  tray?: React.ReactNode;
  /** The battery and Observer (the mock-ups use the scripted German battery). `radioDef`: the radio or Field Phone counter. */
  info?: { name: string; caliber: string; fp: string; contact: string; observerArt: string | null; observerName: string; observerHex: string; phase: string; radioDef?: string };
  /** The battery's side, for its colour (German by default). */
  side?: string;
}

/** Whether a status lamp is lit: Contact once Radio Contact is made, Access once a black chit is drawn (C1.2, C1.21). */
const lampOn = (s: CardState['status'], lamp: 'contact' | 'access') => (lamp === 'contact' ? s === 'contact' || s === 'access' : s === 'access' || s === 'lost');
/** A lamp coming on (or going out) flickers as the status changes. */
function lampStyle(s: CardState, lamp: 'contact' | 'access'): CSSProperties | undefined {
  if (!s.flipFrom || lampOn(s.status, lamp) === lampOn(s.flipFrom.status, lamp)) return undefined;
  const p = s.flipFrom.p;
  const flicker = p < 0.6 ? (Math.floor(p * 14) % 2 === 0 ? 0.25 : 1) : 1;
  return { ['--lamp' as string]: String(lampOn(s.status, lamp) ? flicker * Math.min(1, p * 1.6) : 1 - p) };
}
const STATUS_KEY = {
  noContact: 'fx.oba.status.noContact',
  contact: 'fx.oba.status.contact',
  access: 'fx.oba.status.access',
  lost: 'fx.oba.status.lost',
} as const satisfies Record<CardState['status'], MessageKey>;

export function BatteryCard({ s }: { s: CardState }) {
  const stepAt = s.step ? STEPS.findIndex((x) => x.id === s.step) : -1;
  const reds = s.drawn.filter((c) => c === 'red').length;
  const flip = s.flipFrom ? s.flipFrom.p : 1;
  const shownStatus = s.flipFrom && flip < 0.5 ? s.flipFrom.status : s.status;
  const glowStyle: CSSProperties = s.glow ? { ['--glow' as string]: String(Math.sin(Math.PI * s.glow.p)) } : {};
  return (
    <div className={`oba-card side-${s.side ?? 'ge'} ${s.dock === 'right' ? 'dock-right' : ''} ${s.glow ? `glow-${s.glow.tone}` : ''} ${s.status === 'lost' && (s.lost ?? 1) >= 1 ? 'is-lost' : ''}`} style={glowStyle} role="group" aria-label={t('fx.oba.card.aria')}>
      <div className="oc-head">
        <img className="oc-radio" src={counterImage(s.info?.radioDef ?? (s.radio?.phone ? 'ge.Phone' : 'ge.Radio'), false) ?? ''} alt={t('fx.oba.card.radio')} />
        <div className="oc-title">
          <span className="oc-kicker">
            {t('fx.oba.card.kicker')}
            {s.info && <em className="oc-phase">{s.info.phase}</em>}
          </span>
          <span className="oc-name">{s.info?.name ?? t('fx.oba.card.name')}</span>
          <span className="oc-spec">
            <i>{s.info?.caliber ?? t('fx.oba.card.caliber')}</i>
            <i>{s.info?.fp ?? t('fx.oba.card.fp')}</i>
            <i>{s.info?.contact ?? (s.radio?.phone ? t('fx.oba.card.phoneContact') : t('fx.oba.card.contact'))}</i>
          </span>
        </div>
        <div className="oc-lamps" role="status" aria-label={t(STATUS_KEY[shownStatus])}>
          {/* The Battery Contact counter's two sides as lamps (C1.21): lit as Contact, then Access, is gained. */}
          <span className={`oc-lamp contact ${lampOn(s.status, 'contact') ? 'on' : ''}`} style={lampStyle(s, 'contact')}>
            <i />
            {t('fx.oba.status.contact')}
          </span>
          <span className={`oc-lamp access ${lampOn(s.status, 'access') ? 'on' : ''} ${s.status === 'lost' ? 'lost' : ''}`} style={lampStyle(s, 'access')}>
            <i />
            {s.status === 'lost' ? t('fx.oba.status.lost') : t('fx.oba.status.access')}
          </span>
        </div>
      </div>
      <div className="oc-observer">
        <img src={s.info?.observerArt ?? counterImage('ge.L92', false) ?? ''} alt="" />
        <span className="oc-obs-label">{t('fx.oba.card.observer')}</span>
        <span className="oc-obs-name">{s.info?.observerName ?? t('fx.oba.card.observerName')}</span>
        <span className="oc-obs-hex">{s.info?.observerHex ?? 'T3'}</span>
      </div>
      <ol className="oc-steps" aria-label={t('fx.oba.card.stepsAria')}>
        {STEPS.map((x, i) => (
          <li key={x.id} className={i < stepAt ? 'past' : i === stepAt ? 'now' : ''}>
            {t(x.key)}
          </li>
        ))}
      </ol>
      {s.radio && <RadioStrip r={s.radio} />}
      <div className="oc-chits">
        <div className={`oc-pile ${s.pileAway ? 'away' : ''}`} style={s.shuffle !== undefined ? { transform: `translate(${wobble(s.shuffle, 1, 2.2)}px, ${wobble(s.shuffle, 2, 1.4)}px) rotate(${wobble(s.shuffle, 3, 3)}deg)` } : undefined}>
          <img src={obaChitImage('pile')} alt="" />
          <span className="oc-count">{s.pile}</span>
        </div>
        <div className="oc-pile-label">
          <span>{t('fx.oba.card.pile')}</span>
          <small>{t('fx.oba.card.pileNote')}</small>
        </div>
        <div className="oc-drawn">
          <span className="oc-drawn-label">{t('fx.oba.card.drawn')}</span>
          <div className="oc-drawn-row">
            {s.drawn.length === 0 && <span className="oc-none">—</span>}
            {s.drawn.map((c, i) => {
              const arriving = i === s.drawn.length - 1 && s.arriving !== undefined && s.arriving < 1;
              const a = arriving ? easeOut(s.arriving!) : 1;
              return <ChitFace key={i} color={c} size={22} className="oc-mini" style={arriving ? { opacity: a, transform: `translateY(${(1 - a) * -16}px) scale(${1 + (1 - a) * 0.6})` } : undefined} word={false} />;
            })}
          </div>
          <span className={`oc-reds ${reds >= 2 ? 'lost' : reds === 1 ? 'one' : ''}`} title={t('fx.oba.card.redsTitle')}>
            <i className={reds >= 1 ? 'on' : ''} />
            <i className={reds >= 2 ? 'on' : ''} />
            {t('fx.oba.card.reds', { n: Math.min(reds, 2) })}
          </span>
        </div>
      </div>
      <div className="oc-mission">
        <span className="oc-mission-label">{t('fx.oba.card.mission')}</span>
        <span className="oc-mission-text">{s.mission ?? t('fx.oba.card.noMission')}</span>
      </div>
      {s.tray}
      {s.lost !== undefined && (
        <div className="oc-lost-stamp" style={{ opacity: easeOut(seg(s.lost, 0, 0.4)), transform: `rotate(-9deg) scale(${1.8 - 0.8 * easeOut(seg(s.lost, 0, 0.35))})` }}>
          {t('fx.oba.card.lostStamp')}
        </div>
      )}
    </div>
  );
}

/** The Radio Contact (or Maintenance) DR: a scope whose static settles into a carrier wave as the dice land (C1.2, C1.22). */
function RadioStrip({ r }: { r: RadioPanel }) {
  const LAND = 1400;
  const landed = r.t >= LAND;
  const total = r.dice[0] + r.dice[1];
  const final = total - (r.drm ?? 0);
  const ok = !r.broke && final <= r.need;
  const settle = seg(r.t, LAND, 500);
  // The scope: noise fades into a clean sine on success, into a flat, broken trace on failure.
  const pts: string[] = [];
  for (let i = 0; i <= 80; i++) {
    const x = (i / 80) * 200;
    const noise = (hash01(i * 7.13 + Math.floor(r.t / 70)) - 0.5) * 26;
    const sine = Math.sin(i / 4.2 + r.t / 90) * 10;
    const amp = landed ? (ok ? sine * settle + noise * (1 - settle) : noise * (1 - settle) * 0.9 + (hash01(i + Math.floor(r.t / 120)) - 0.5) * 3) : noise * (0.6 + 0.4 * Math.sin(r.t / 160));
    pts.push(`${x.toFixed(1)},${(22 + amp).toFixed(1)}`);
  }
  return (
    <div className={`oc-radio-strip ${landed ? (ok ? 'ok' : 'fail') : 'calling'}`}>
      <div className="ors-top">
        <span className="ors-label">{t(r.label)}</span>
        <span className="ors-need">{r.drm ? t('fx.oba.radio.needDrm', { need: r.need, drm: -(r.drm ?? 0) }) : t('fx.oba.radio.need', { need: r.need })}</span>
      </div>
      <div className="ors-body">
        <svg className="ors-scope" viewBox="0 0 200 44" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <pattern id="ors-grid" width="20" height="11" patternUnits="userSpaceOnUse">
              <path d="M20 0H0V11" fill="none" stroke="rgba(127,224,122,0.12)" strokeWidth="0.6" />
            </pattern>
          </defs>
          <rect width="200" height="44" fill="url(#ors-grid)" />
          <polyline points={pts.join(' ')} fill="none" stroke={landed && !ok && settle > 0.5 ? '#ff6a5a' : '#8dff86'} strokeWidth="1.6" strokeLinejoin="round" style={{ filter: 'drop-shadow(0 0 3px rgba(141,255,134,0.8))' }} />
        </svg>
        <div className="ors-dice">
          {[r.dice[1], r.dice[0]].map((v, i) => (
            <StillDie key={i} value={v} colored={i === 0} t={r.t} land={LAND - 260 + i * 120} />
          ))}
        </div>
        <div className="ors-total" style={{ opacity: easeOut(seg(r.t, LAND, 250)) }}>
          <b>{final}</b>
          {r.drm ? <small>{t('fx.oba.radio.drmNote', { dr: total, drm: -(r.drm ?? 0) })}</small> : null}
        </div>
      </div>
      <div className="ors-result" style={{ opacity: easeOut(seg(r.t, LAND + 150, 300)), transform: `translateY(${(1 - easeOut(seg(r.t, LAND + 150, 300))) * 6}px)` }}>
        {ok ? (r.drm ? t('fx.oba.radio.maintained') : t('fx.oba.radio.contact')) : r.broke ? t('fx.oba.radio.broken') : t('fx.oba.radio.noContact')}
        <small>{ok ? t('fx.oba.radio.contactNote') : r.broke ? t('fx.oba.radio.brokenNote') : t('fx.oba.radio.noContactNote')}</small>
      </div>
    </div>
  );
}

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

/** A die drawn at time `t`: it tumbles in and lands at `land` ms (the app's die, held to the presentation clock). */
export function StillDie({ value, colored, t: now, land, size = 30 }: { value: number; colored?: boolean; t: number; land: number; size?: number }) {
  const p = seg(now, land - 550, 550);
  const e = easeOut(p);
  const face = p < 1 ? 1 + Math.floor(hash01(Math.floor(now / 70) + (colored ? 3 : 0)) * 6) : value;
  const on = new Set(PIPS[face] ?? []);
  const style: CSSProperties = {
    width: size,
    height: size,
    opacity: p <= 0 ? 0 : 1,
    transform: p < 1 ? `translateY(${(1 - e) * -34}px) rotate(${(1 - e) * -220}deg) scale(${0.6 + 0.4 * e})` : undefined,
  };
  return (
    <div className={`die oba-die ${colored ? 'colored' : ''}`} style={style}>
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className={`pip ${on.has(i) ? '' : 'off'}`} />
      ))}
    </div>
  );
}
