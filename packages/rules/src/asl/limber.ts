import type { Action, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { byId, hexOf, statics } from '../common/pieces';
import { hexOfLoc } from '../common/location';
import type { GunDef } from '../common/statics';
import { PHASE_DECISION, askPhaseOwner } from '../common/turn';
import { phaseOwner } from '../sk1/firePhases';
import { fireMarker, gun, isGoodOrder, isPinned, mmc, pieceOf, setTags } from '../sk1/status';
import { SPINES, inCoveredArc, spineChange } from '../sk2/arc';
import { LIMBERED_TAG, T2, caTurnedIllegal, coveredArc, gunsOf } from '../sk2/status';
import { movingTargetDrm } from '../sk3/vehicleFire';
import { isTi } from './labor';
import { crewGroupIllegal, smcCrewGroups } from './gunCrew';

/*
 * Limbering and the Guns that never move (ASLRB C10.2-C10.26).
 * - C10.2: "Any Gun not designated as QSU must be limbered before it can be pushed, towed, or hooked up [EXC: NM and RFNM
 *   Guns]. A Gun with a 'Limbered' reverse side ... A limbered Gun cannot fire [EXC: LF Guns], nor can it be unlimbered
 *   while in tow." "A Malfunctioned Gun can be (un)limbered" and "can be repaired while limbered": the Malfunction is a
 *   marker, so neither is touched here.
 * - C10.21: "Limbering is accomplished by the Gun's crew (as per 10.111) during any fire phase in which the crew could
 *   otherwise fire the Gun (excluding Breakdown as a factor), although neither may fire in the Player Turn of
 *   (un)limbering." The crew per C10.111: a crew or a HS, "even if inherent in a squad", or five SMC (`smc`: the four
 *   with the possessing SMC, `asl/gunCrew.ts`). "Could otherwise fire" reads as: Good Order, unpinned, not TI, the Gun
 *   and that unit not yet fired this phase, the Gun not turned without firing this phase, nor pushed this Player Turn in the
 *   AFPh; and once a Gun was (un)limbered this Player Turn neither may fire again in it, so the other change waits too.
 * - C10.22: "may (un)limber a Gun and change its CA simultaneously" (no Case A, no CA lock); "A TI counter is placed on
 *   that MMC and Gun after it has unlimbered (but not when it has limbered)."
 * - C10.23: "QSU Guns ... can never be (un)limbered."
 * - C10.24: a Limbered Fire Gun fires limbered with "Gun Caliber Size, ROF, etc. on the limbered side" (`gun.limberedView`
 *   from `GunDef.lf`). "Limbered Fire is not allowed while a Gun is in tow": a Gun in tow is possessed by no one, so it
 *   has no shot at all.
 * - C10.25 RFNM: "may not (un)limber"; "may not use To Hit Cases A (i.e., it cannot change its CA), E (i.e., it cannot fire
 *   if a Known enemy unit occupies its own hex), J4, or L ... and any use of Case J is always doubled at ≤ six hexes";
 *   C10.26 NM: "may change CA normally, but may not (un)limber". Footnote 27: they "cannot be limbered or pushed if in firing
 *   mode at scenario start" (`gun.cannotPush`). Setting up in tow is not built, so they never move.
 */

export const LIMBER_TURN = 'limberTurn';
export const LIMBER_EVENT = 'asl.gun.limber';
/** `smc`: the four SMC who, with the SMC possessing the Gun, are its crew (C10.111). */
export type LimberAction = Action & { type: 'gun.limber' | 'gun.unlimber'; gun: PieceId; ca?: number; smc?: PieceId[] };

export const isLimbered = (p: Piece | undefined): boolean => p?.tags[LIMBERED_TAG] === true;
/** A Gun that may never (un)limber or move: No Movement or Restricted Fire, No Movement (C10.25, C10.26). */
export const neverMoves = (d: GunDef | null | undefined): boolean => !!d && (!!d.nm || !!d.rfnm);
/** C10.111: a crew, or a HS "even if inherent in a squad", may (un)limber, hook up and unhook a Gun (five SMC: `asl/gunCrew.ts`). */
export const isGunCrew = (env: QueryEnv, p: Piece | undefined): boolean => !!p && !!mmc(env, p);

/** Why `unit` (a crew or Gun that (un)limbered this Player Turn) may not fire, or null (ASLRB C10.21). */
export function limberFireBar(env: QueryEnv, unit: PieceId): string | null {
  return env.state.pieces[unit]?.tags[LIMBER_TURN] !== undefined ? `${unit} (un)limbered a Gun this Player Turn and may not fire (ASLRB C10.21)` : null;
}

/** Why `side` may not limber (`to` true) or unlimber `gunId` now (ASLRB C10.2-C10.26), or null. */
export function limberIllegal(env: QueryEnv, gunId: PieceId, side: SideId, to: boolean, smcs?: PieceId[]): string | null {
  const g = env.state.pieces[gunId];
  const d = g && gun(env, g);
  if (!g || !d) return 'Not a Gun';
  if (d.light || d.vehicle) return 'Only a Gun counter is (un)limbered';
  if (d.rfnm) return 'A RFNM Gun may not (un)limber (ASLRB C10.25)';
  if (d.nm) return 'A NM Gun may not (un)limber (ASLRB C10.26)';
  if (d.qsu) return 'A QSU Gun is never (un)limbered (ASLRB C10.23)';
  if (g.side !== side) return 'Not your Gun';
  const ph = env.state.phase;
  if ((ph !== 'PFPh' && ph !== 'DFPh' && ph !== 'AFPh') || phaseOwner(env) !== side) return 'A Gun is (un)limbered in a fire phase in which its crew could fire it (ASLRB C10.21)';
  if (to && isLimbered(g)) return 'The Gun is already limbered';
  if (!to && !isLimbered(g)) return 'The Gun is not limbered';
  if (g.loc.kind !== 'held') return 'Only a possessed Gun on the ground is (un)limbered (ASLRB C10.2: never while in tow)';
  const crew = pieceOf(env, g.loc.by);
  if (crew.loc.kind !== 'hex') return 'Its crew must be on foot (ASLRB C10.2)';
  if (!isGoodOrder(env, crew) || isPinned(crew)) return 'A pinned or broken crew cannot (un)limber its Gun';
  const group = crewGroupIllegal(env, crew, smcs);
  if (group) return group;
  if (isTi(crew)) return `${crew.id} is TI this Player Turn (ASLRB A4.8)`;
  if (g.tags[LIMBER_TURN] !== undefined || crew.tags[LIMBER_TURN] !== undefined) return 'The Gun was (un)limbered this Player Turn: neither it nor its crew may fire, so it waits (ASLRB C10.21)';
  if (fireMarker(g) || g.tags[T2.intensive]) return 'The Gun has fired this phase (ASLRB C10.21)';
  if (fireMarker(crew)) return 'Its crew has fired this phase (ASLRB C10.21)';
  const turned = caTurnedIllegal(env, g) ?? caTurnedIllegal(env, crew);
  if (turned) return turned;
  if (ph === 'AFPh' && (g.tags[T2.manhandled] || g.tags['portaged'])) return 'The Gun moved this Player Turn and could not fire in the AFPh (ASLRB C10.21)';
  return null;
}

/** Why a Gun may not fire now for being limbered or (un)limbered this Player Turn (C10.2, C10.21, C10.24), or null. */
function limberedShotIllegal(env: QueryEnv, weapon: PieceId): string | null {
  const w = env.state.pieces[weapon];
  if (!w) return null;
  const by = w.loc.kind === 'held' ? env.state.pieces[w.loc.by] : undefined;
  if (w.tags[LIMBER_TURN] !== undefined || by?.tags[LIMBER_TURN] !== undefined) return 'The Gun was (un)limbered this Player Turn: neither it nor its crew may fire (ASLRB C10.21)';
  if (isLimbered(w) && !gun(env, w)?.lf) return 'A limbered Gun cannot fire (ASLRB C10.2): unlimber it in a fire phase first';
  return null;
}

/** Why a Gun may not change its CA in this way now: RFNM never (Case A NA, C10.25). */
const rfnmCa = (d: GunDef | null) => (d?.rfnm ? 'A RFNM Gun cannot change its CA (ASLRB C10.25: no Case A)' : null);

export const aslLimberModule: RuleModule = {
  id: 'asl.limber',
  ref: 'ASLRB C10.2-C10.26',
  summary: 'Limbering and unlimbering Guns in a fire phase (TI after unlimbering, no fire that Player Turn), Limbered Fire, and the NM/RFNM Guns that never move.',
  requires: ['asl.labor'],
  install(r) {
    r.event<{ gun: PieceId; unit: PieceId; limbered: boolean; smc?: PieceId[]; ca?: number; from?: number }>({ type: LIMBER_EVENT, apply() {} });

    const act = (type: 'gun.limber' | 'gun.unlimber') =>
      r.action<LimberAction & { side: SideId }>({
        type,
        decisionKinds: [PHASE_DECISION],
        legal(env, d) {
          return gunsOf(env, d.owner).flatMap((g) => {
            const by = g.loc.kind === 'held' ? env.state.pieces[g.loc.by] : undefined;
            const groups = by && !mmc(env, by) ? smcCrewGroups(env, by) : [undefined];
            return groups.filter((smc) => !limberIllegal(env, g.id, d.owner, type === 'gun.limber', smc)).map((smc) => ({ type, gun: g.id, ...(smc ? { smc } : {}) }));
          });
        },
        validate(env, a) {
          const why = limberIllegal(env, a.gun, a.side, type === 'gun.limber', a.smc);
          if (why) return why;
          if (a.ca !== undefined) {
            if (!Number.isInteger(a.ca) || a.ca < 0 || a.ca >= SPINES) return 'Covered Arc is a hexspine 0-5';
            if (a.ca !== coveredArc(pieceOf(env, a.gun))) return rfnmCa(gun(env, pieceOf(env, a.gun)));
          }
          return null;
        },
        resolve(ctx, a) {
          const g = pieceOf(ctx, a.gun);
          const crew = pieceOf(ctx, (g.loc as { by: PieceId }).by);
          const limber = type === 'gun.limber';
          const from = coveredArc(g);
          // C10.22: the CA turns with it, free (no Case A, no CA lock).
          if (a.ca !== undefined && a.ca !== from) ctx.emit('sk2.gun.ca', { gun: g.id, from, to: a.ca, spines: spineChange(from, a.ca), reason: 'limber' });
          // Emplacement stays: it is lost by moving (C11.3), not by (un)limbering. So does HIP: neither is fire nor movement.
          setTags(ctx, g.id, { [LIMBERED_TAG]: limber ? true : null, [LIMBER_TURN]: true, ...(limber ? {} : { ti: true }) });
          for (const id of [crew.id, ...(a.smc ?? [])].sort()) setTags(ctx, id, { [LIMBER_TURN]: true, ...(limber ? {} : { ti: true }) });
          ctx.emit(LIMBER_EVENT, { gun: g.id, unit: crew.id, limbered: limber, ...(a.smc?.length ? { smc: [...a.smc].sort() } : {}), ...(a.ca !== undefined && a.ca !== from ? { ca: a.ca, from } : {}) });
          ctx.popDecision();
          askPhaseOwner(ctx, phaseOwner(ctx));
        },
      });
    act('gun.limber');
    act('gun.unlimber');

    // Neither the Gun nor its crew fires in the Player Turn of (un)limbering (C10.21); a limbered Gun fires only with LF (C10.2).
    r.contribute({
      id: 'asl.limber.noFire',
      query: 'fire.illegal',
      ref: 'ASLRB C10.2, C10.21',
      apply(v, { decl }, env) {
        if (v) return v;
        const holders = decl.sw.map((s) => env.state.pieces[s]?.loc).flatMap((l) => (l?.kind === 'held' ? [l.by] : []));
        for (const id of [...decl.units, ...holders, ...decl.sw]) {
          const p = env.state.pieces[id];
          if (p?.tags[LIMBER_TURN] !== undefined) return limberFireBar(env, id);
        }
        for (const id of decl.sw) {
          const p = env.state.pieces[id];
          if (p && isLimbered(p) && !gun(env, p)?.lf) return 'A limbered Gun cannot fire (ASLRB C10.2)';
        }
        return null;
      },
    });
    // The fire entries ask `ordnance.weaponIllegal`; the shot itself `ordnance.illegal`.
    r.contribute({ id: 'asl.limber.noOrdnance', query: 'ordnance.weaponIllegal', ref: 'ASLRB C10.2, C10.21, C10.24', apply: (v, { weapon }, env) => v ?? limberedShotIllegal(env, weapon) });
    r.contribute({ id: 'asl.limber.noOrdnanceShot', query: 'ordnance.illegal', ref: 'ASLRB C10.2, C10.21, C10.24', apply: (v, { shot }, env) => v ?? limberedShotIllegal(env, shot.weapon) });
    // C10.24: a limbered LF Gun fires as its limbered side prints it.
    r.contribute({
      id: 'asl.limber.lfView',
      query: 'gun.limberedView',
      ref: 'ASLRB C10.24',
      apply(v) {
        if (!v.lf) return v;
        const { barrel: _barrel, lf, ...rest } = v;
        void _barrel;
        return { ...rest, ...(lf.barrel ? { barrel: lf.barrel } : {}), ...(lf.rof !== undefined ? { rof: lf.rof } : {}), ...(lf.b !== undefined ? { b: lf.b } : {}), mount: lf.mount };
      },
    });

    // C10.2: in full ASL a limbered Gun may be pushed too; a NM/RFNM Gun never (C10.25, C10.26, footnote 27).
    r.contribute({
      id: 'asl.limber.push',
      query: 'gun.cannotPush',
      ref: 'ASLRB C10.2, C10.25, C10.26',
      layer: 10,
      apply(v, { gun: id }, env) {
        const g = env.state.pieces[id];
        const d = g && gun(env, g);
        if (!g || !d) return v;
        if (d.rfnm) return 'A RFNM Gun never moves (ASLRB C10.25)';
        if (d.nm) return 'A NM Gun never moves (ASLRB C10.26)';
        if (d.qsu || isLimbered(g)) return null;
        return 'This Gun must be limbered before it can be pushed (ASLRB C10.2): limber it in a fire phase';
      },
    });

    // C3.22: a Gun changes its CA without firing "only if at that time its crew is still able to fire it [EXC: (un)limbering
    // (10.22) ...]": never a limbered Gun without LF, nor one (un)limbered this Player Turn (the (un)limbering turned it, free).
    r.contribute({
      id: 'asl.limber.caWithoutFire',
      query: 'gun.canChangeCa',
      ref: 'ASLRB C3.22, C10.21',
      layer: 10,
      apply(v, { gun: id }, env) {
        if (v) return v;
        const why = limberedShotIllegal(env, id);
        return why ? `${why}; a Gun its crew cannot fire does not change its CA without firing (ASLRB C3.22)` : null;
      },
    });

    // ------------------------------------------------------------ RFNM (C10.25)
    r.contribute({
      id: 'asl.limber.rfnmCa',
      query: 'gun.canChangeCa',
      ref: 'ASLRB C10.25',
      layer: 10,
      apply: (v, { gun: id }, env) => v ?? rfnmCa(gun(env, pieceOf(env, id))),
    });
    r.contribute({
      id: 'asl.limber.rfnmShot',
      query: 'ordnance.illegal',
      ref: 'ASLRB C10.25',
      apply(v, { shot }, env) {
        if (v) return v;
        const w = env.state.pieces[shot.weapon];
        const d = w && gun(env, w);
        if (!w || !d?.rfnm) return null;
        const map = statics(env).map;
        const here = hexOf(env.state, w);
        const from = here ? map.hex(here)?.cube : undefined;
        const to = map.hex(hexOfLoc(shot.target))?.cube;
        const ca = shot.ca ?? coveredArc(w);
        if (shot.ca !== undefined && shot.ca !== coveredArc(w)) return 'A RFNM Gun cannot change its CA (ASLRB C10.25: no Case A)';
        if (from && to && ca !== null && !inCoveredArc(from, ca, to)) return 'The target is outside the CA of a RFNM Gun, which cannot change it (ASLRB C10.25)';
        return null;
      },
    });
    // No Case E: it cannot fire with a Known enemy unit in its own Location.
    r.contribute({
      id: 'asl.limber.rfnmOwnHex',
      query: 'ordnance.ownHex',
      ref: 'ASLRB C10.25',
      layer: 10,
      apply: (v, { weapon }, env) => v ?? (gun(env, pieceOf(env, weapon))?.rfnm ? 'A RFNM Gun cannot fire into its own Location (ASLRB C10.25: no Case E)' : null),
    });
    const rfnmShot = (sc: { weapon: PieceId }, env: QueryEnv) => !!gun(env, pieceOf(env, sc.weapon))?.rfnm;
    r.suppress<'ordnance.thDrm'>({ id: 'asl.limber.rfnm.noJ4', query: 'ordnance.thDrm', target: 'sk2.th.ffmo', when: rfnmShot });
    r.suppress<'ordnance.thDrm'>({ id: 'asl.limber.rfnm.noL', query: 'ordnance.thDrm', target: 'sk3.th.pointBlank', when: rfnmShot });
    r.suppress<'ordnance.thDrm'>({ id: 'asl.limber.rfnm.noLItt', query: 'ordnance.thDrm', target: 'asl.th.caseL.itt', when: rfnmShot });
    r.contribute({
      id: 'asl.limber.rfnm.doubleJ',
      query: 'ordnance.thDrm',
      ref: 'ASLRB C10.25',
      label: (sc, env) => `+${movingTargetDrm(sc, env)} Case J doubled at ≤ 6 hexes (RFNM, ASLRB C10.25)`,
      when: (sc, env) => rfnmShot(sc, env) && sc.range <= 6 && sc.shot.targetType === 'VTT' && movingTargetDrm(sc, env) > 0,
      apply: (v, sc, env) => v + movingTargetDrm(sc, env),
    });

    // The Player Turn of (un)limbering is over at the end of its CCPh.
    r.on<{ phase: string }>({
      id: 'asl.limber.cleanup',
      event: 'turn.phaseEnded',
      handler(ctx, ev) {
        if (ev.payload.phase !== 'CCPh') return;
        for (const p of Object.values(ctx.state.pieces).sort(byId)) if (p.tags[LIMBER_TURN] !== undefined) setTags(ctx, p.id, { [LIMBER_TURN]: null });
      },
    });
  },
};
