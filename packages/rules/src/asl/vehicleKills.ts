import type { Ctx, Piece, PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { markCcWhereShared } from './tpbf';
import { byId, defOf, statics } from '../common/pieces';
import type { MmcDef } from '../common/statics';
import { DR_ORIGINAL, noteOriginalDr, type DrOriginalFn } from '../common/dice';
import { FP, type ApplyResultFn } from '../sk1/fire';
import { P as MP, type UnitFn } from '../sk1/morale';
import { T, pieceOf, setTags } from '../sk1/status';
import { OP, type ResolveHitFn } from '../sk2/ordnance';
import { mgAsOrdnance } from '../sk2/status';
import { hitLocation } from '../sk3/facing';
import { T3, hasStunPlus1, isAbandoned, isImmobile, isShocked, isStunned, isWreck, vehicle } from '../sk3/status';
import { VS, type EffectAppliedFn } from '../sk3/vehicleStatus';
import { freshId } from './freshId';
import { WRECK_BURNING_EVENT, WRECK_BURNING_TAG } from './mgVehicles';

/*
 * What becomes of a destroyed or Immobilized vehicle in full ASL (ASLRB C7.4-C7.7, D5.5-D5.8, A9.61, A11.501, A22.612, C1.55,
 * C3.332, B28.52), beyond the Starter Kit's wreck (SK4 7.10).
 *
 * - **Burning Wreck** (C7.6, C7.7 and its note A, D5.7): "Any Final To Kill DR ≤ half of the Final TK# of a vehicle target turns
 *   that vehicle into a burning wreck ... The PRC of any vehicle which becomes a burning wreck are eliminated with no chance to
 *   roll for survival". A red CS# adds -1 to that DR "for Burning Wreck determination purposes only". The AFV Destruction
 *   Table's columns: Direct Fire, DC and MG burn at ≤ half the Final TK#; FT/MOL below the TK# ("All vehicles eliminated by a
 *   FT/MOL attack DR < its To Kill Number are automatically burning wrecks"; = TK# eliminates, note A applies [errata J7]), and
 *   "Any Original FT TK DR of 2 results in a burning wreck" (C7.344); Indirect Fire and the Area Target Type at a Final DR ≤ half
 *   the K/# DR (C1.55, C3.332); CC at a DR ≤ half the CCV, or a subsequent dr of 1 after an Original 2 (A11.5, A11.501); A-T
 *   mines at 4KIA (B28.52, `asl/mines.ts`); A-P mines never. The `burning` tag (lasting) marks the wreck: it is set when the
 *   result is known, before the wreck is made, so the Crew Survival DR below sees it. The Blaze's own effects (smoke, movement,
 *   spreading) are `asl/wreckBlaze.ts`.
 * - **Crew Survival** (D5.6, D5.34): "If, after its elimination, the vehicle's owner makes a Final DR ≤ its CS#, a vehicle-crew
 *   counter is placed beneath the wreck (expending all remaining MF) and is subject to the effects of Hazardous Movement ...
 *   vs all subsequent attacks during that phase [EXC: A CS DR is NA if that vehicle was eliminated in CC or turned into a
 *   Burning Wreck]"; +1 if the crew was Shocked or Stunned, or carries the "+1" Stun counter (D5.34: "+1 to any ... Crew
 *   Survival ... DR"); a lower-case cs# gives the crew no chance. An Unconfirmed Kill's wreck has "no DR for Crew Survival"
 *   (C7.42). The crew is the nationality's vehicular crew counter (1-2-7 and the like, A1.123, D5.1); one that fired a vehicular
 *   weapon or was a moving target that Player Turn is placed under a Prep/Final Fire counter (D5.8). Hazardous Movement lasts
 *   that phase only (Q&A [VFTT #9] to D5.5, D5.6 & D6.1): the `bailedOut` tag holds the phase, off when it ends or when pinned.
 *   In a Location in Melee the crew is in the Melee (Q&A [K33] to A11.15, D2.3 & D5.6). Placement is no entry: no minefield
 *   attack (Q&A [K33] to B28.41 & D5.6).
 * - **Immobilization TC** (D5.5): "An immediate TC is required of the non-Shocked, non-Stunned Inherent crew of a vehicle ...
 *   that becomes immobilized by any non-CC attack, or that is already bogged/immobilized and is hit by Direct Fire ordnance
 *   which fails to destroy, Stun, or Shock it but that would have destroyed or Shocked it with an Original TK or IFT DR of 5.
 *   Failure ... the crew being immediately placed beneath the vehicle (expending all remaining MF) and subject to the Hazardous
 *   Movement DRM during that phase ... Place an Abandoned counter on the vehicle". The Collateral Attack of the same hit comes
 *   first (Q&A [K33] to C1.55, D.8 & D5.5; to D.8 & D5.5), so the TC waits (`immobTcDue`) until the attack's resolution ends:
 *   after the ordnance hit (`OP.resolveHit`), and after any other action that made one due (an IFT attack, a DC, a mine). Reading: a Possible
 *   Shock is no certain Shock, and a Dud "has no effect" (C7.35): neither calls the TC. The "+1" Stun counter adds one (D5.34).
 *   Abandoned (`abandoned`, D5.41): "may not move or fire"; Shock/UK still apply to it and it recuperates (C7.42; Q&A [VFTT
 *   #11] to C7.4).
 * - **Shock recuperation** (C7.42): "At the end of the next RPh the AFV must roll for recuperation": the Starter Kit rolls as
 *   the RPh begins (SK4 3.1 step g); full ASL as it ends.
 */

export const IMMOB_TC_DUE = 'immobTcDue';
export const BAILED_OUT = 'bailedOut';
export const IMMOB_TC_EVENT = 'asl.vehicle.immobilizationTc';
export const CREW_SURVIVAL_EVENT = 'asl.vehicle.crewSurvival';

/** How a burning wreck came about, for the log. */
export type BurnRule = 'tk' | 'ft' | 'ftOriginal2' | 'mol' | 'area' | 'cc' | 'ccUnlikely' | 'mines' | 'vehicleLine' | 'vehicleLineUnlikely';
export interface WreckBurningEvent {
  vehicle: PieceId;
  rule: BurnRule;
  /** The Final DR judged (the red CS# -1 not included) and what it had to reach. */
  dr?: number;
  limit?: number;
  redCs?: boolean;
  /** Kept for the older MG line (A9.61): the weapon and the Final TK#. */
  weapon?: PieceId;
  finalTk?: number;
}

/** The phase a unit placed out of its vehicle is in Hazardous Movement for. */
export const phaseKey = (env: QueryEnv) => `${env.state.turn}:${env.state.attacker}:${env.state.phase}`;

/** Whether the vehicle has a red CS# (D5.7). */
const redCs = (env: QueryEnv, id: PieceId) => !!vehicle(env, pieceOf(env, id))?.csRed;

/** Mark a vehicle about to become a wreck as burning (C7.6, B25.14). */
export function markBurning(ctx: Ctx, ev: WreckBurningEvent) {
  if (ctx.state.pieces[ev.vehicle]?.tags[WRECK_BURNING_TAG] === true) return;
  setTags(ctx, ev.vehicle, { [WRECK_BURNING_TAG]: true });
  ctx.emit(WRECK_BURNING_EVENT, ev);
}

/** Whether a Final DR burns at "≤ half of" `of`, with the red CS# -1 (C7.6, C7.7 note A). */
const halfBurns = (dr: number, of: number, red: boolean) => (dr - (red ? 1 : 0)) * 2 <= of;

/** Whether the weapon whose To Kill DR this was is a MG (no Immobilization TC by the "would have" clause: not ordnance). */
function isMgWeapon(env: QueryEnv, weapon: PieceId): boolean {
  const w = env.state.pieces[weapon];
  if (!w) return false;
  if (defOf(env, w).kind === 'sw') return !!mgAsOrdnance(env, w);
  const d = vehicle(env, w);
  return !!d && (d.ma?.type === 'MG' || !!d.maMg);
}

/** The highest Final DR giving a K/# or KIA on the column (C1.55's "Final DR that corresponds to a K/# result"). */
function kDrOf(env: QueryEnv, column: number): number | null {
  let best: number | null = null;
  for (let dr = -4; dr <= 20; dr++) {
    const k = statics(env).tables.ift(column, dr).kind;
    if (k === 'K' || k === 'KIA') best = dr;
  }
  return best;
}
/**
 * The nationality's vehicular crew counter (A1.123: FP 1, distinct from the 2-FP Infantry crew and a Gun crew's reduced side),
 * its morale nearest the vehicle's crew morale.
 */
export function vehicleCrewDef(env: QueryEnv, v: Piece): string | null {
  const d = vehicle(env, v);
  if (!d) return null;
  const crews = Object.values(statics(env).counters).filter((c): c is MmcDef => c.kind === 'crew' && c.nationality === d.nationality && (c as MmcDef).fp === 1 && !(c as MmcDef).fullOf);
  if (!crews.length) return null;
  crews.sort((a, b) => Math.abs(a.morale - d.crewMorale) - Math.abs(b.morale - d.crewMorale) || b.morale - a.morale || (a.id < b.id ? -1 : 1));
  return crews[0]!.id;
}

/**
 * Put the vehicle's crew beneath it as a counter (D5.5 bail out, D5.6 survival): all MF spent, Hazardous Movement for the
 * rest of the phase, a fire marker if the vehicle fired or was a moving target this Player Turn (D5.8).
 */
function placeCrew(ctx: Ctx, v: Piece, before: Piece): PieceId | null {
  const defId = vehicleCrewDef(ctx, v);
  if (!defId || v.loc.kind !== 'hex') return null;
  const id = freshId(ctx, `${v.side}.crew`);
  const fired = before.tags[T.fire] !== undefined || before.tags[T3.movingTarget] === true || before.tags[T3.bff] !== undefined || before.tags[T.rofFired] !== undefined;
  const tags: Record<string, unknown> = { [BAILED_OUT]: phaseKey(ctx) };
  if (fired) tags[T.fire] = v.side === ctx.state.attacker ? 'prep' : 'final';
  if (ctx.state.phase === 'MPh' && v.side === ctx.state.attacker) tags[T.moved] = true;
  const loc = { kind: 'hex' as const, hex: v.loc.hex, ...('level' in v.loc && v.loc.level !== undefined ? { level: v.loc.level } : {}) };
  ctx.emit('piece.created', { piece: { id, defId, side: v.side, loc, tags } });
  // Bailing Out into an enemy-occupied Location: a CC counter, the crew not held in Melee (D6.5).
  markCcWhereShared(ctx, [id]);
  return id;
}

/** The Crew Survival DR (D5.6) after a vehicle's elimination. */
function crewSurvival(ctx: Ctx, id: PieceId, before: Piece) {
  const v = pieceOf(ctx, id);
  const d = vehicle(ctx, v);
  if (!d || d.cs === undefined || v.loc.kind !== 'hex') return;
  if (d.csPassengersOnly) {
    ctx.emit(CREW_SURVIVAL_EVENT, { vehicle: id, cs: d.cs, noChance: true });
    return;
  }
  const drm = isShocked(before) || isStunned(before) || hasStunPlus1(before) ? 1 : 0;
  const roll = ctx.roll(`Crew Survival for ${id} (CS ${d.cs})`);
  const survived = roll.total + drm <= d.cs;
  const crew = survived ? placeCrew(ctx, v, before) : null;
  ctx.emit(CREW_SURVIVAL_EVENT, { vehicle: id, cs: d.cs, dr: roll.dice as [number, number], drm, survived, ...(crew ? { crew } : {}) });
}

/** Run the Immobilization TC (D5.5) of every vehicle that has one due. */
export function runImmobilizationTcs(ctx: Ctx) {
  for (const p of Object.values(ctx.state.pieces).filter((x) => x.tags[IMMOB_TC_DUE] !== undefined).sort(byId)) {
    const why = p.tags[IMMOB_TC_DUE] as 'immobilized' | 'wouldHave';
    setTags(ctx, p.id, { [IMMOB_TC_DUE]: null });
    const d = vehicle(ctx, p);
    // "the non-Shocked, non-Stunned Inherent crew": a wreck, an Abandoned vehicle or a crew Shocked/Stunned meanwhile takes none.
    if (!d || isWreck(p) || isAbandoned(p) || isShocked(p) || isStunned(p) || p.loc.kind !== 'hex') continue;
    const mod = hasStunPlus1(p) ? 1 : 0;
    const roll = ctx.roll(`Immobilization TC for ${p.id}`);
    noteOriginalDr(ctx, roll, 'TC', p.side, p.id);
    const passed = roll.total + mod <= d.crewMorale;
    const crew = passed ? null : placeCrew(ctx, p, p);
    if (!passed) setTags(ctx, p.id, { [T3.abandoned]: true, [T3.ce]: null });
    ctx.emit(IMMOB_TC_EVENT, { vehicle: p.id, why, dr: roll.dice as [number, number], mod, morale: d.crewMorale, passed, ...(crew ? { crew } : {}) });
  }
}

/** Mark a vehicle's Immobilization TC due, unless it has no crew to take one. */
function tcDue(ctx: Ctx, id: PieceId, why: 'immobilized' | 'wouldHave') {
  const p = ctx.state.pieces[id];
  if (!p || isWreck(p) || isAbandoned(p) || p.tags[IMMOB_TC_DUE] !== undefined) return;
  setTags(ctx, id, { [IMMOB_TC_DUE]: why });
}

/** The latest Original IFT DR of the action (the "would have ... with an Original ... IFT DR of 5" clause of D5.5). */
const lastIftDr = new WeakMap<object, number>();

export const aslVehicleKillsModule: RuleModule = {
  id: 'asl.vehicleKills',
  ref: 'ASLRB C7.4, C7.42, C7.5, C7.6, C7.7, D5.5, D5.6, D5.7, D5.8',
  summary: 'Burning Wrecks, Crew Survival, the Immobilization TC and Abandoned vehicles; Shock recuperation at the end of the RPh.',
  requires: ['asl.mgVehicles', 'asl.freshId'],
  install(r) {
    r.event<{ vehicle: PieceId; why: 'immobilized' | 'wouldHave'; dr: [number, number]; mod: number; morale: number; passed: boolean; crew?: PieceId }>({ type: IMMOB_TC_EVENT, apply() {} });
    r.event<{ vehicle: PieceId; cs: number; dr?: [number, number]; drm?: number; survived?: boolean; crew?: PieceId; noChance?: boolean }>({ type: CREW_SURVIVAL_EVENT, apply() {} });

    // ---------------------------------------------------------------- the burn, as each result is known
    r.on<{ weapon: PieceId; target: PieceId; ammo: string; result: string; dr: [number, number] | null; finalTk: number | null; drm?: number; location?: 'hull' | 'turret'; shocked?: boolean }>({
      id: 'asl.vehicleKills.toKill',
      event: 'sk3.toKill',
      handler(ctx, ev) {
        const { weapon, target, ammo, result, dr, finalTk, drm = 0, location, shocked } = ev.payload;
        if (!dr || finalTk === null) return;
        const original = dr[0] + dr[1];
        const final = original + drm;
        const red = redCs(ctx, target);
        if (result === 'kill') {
          if (ammo === 'FT') {
            if (original === 2) markBurning(ctx, { vehicle: target, rule: 'ftOriginal2', dr: original });
            else if (final - (red ? 1 : 0) < finalTk) markBurning(ctx, { vehicle: target, rule: 'ft', dr: final, limit: finalTk, ...(red ? { redCs: true } : {}) });
          } else if (ammo === 'MOL') {
            if (final - (red ? 1 : 0) < finalTk) markBurning(ctx, { vehicle: target, rule: 'mol', dr: final, limit: finalTk, ...(red ? { redCs: true } : {}) });
          } else if (halfBurns(final, finalTk, red)) markBurning(ctx, { vehicle: target, rule: 'tk', dr: final, limit: finalTk, weapon, finalTk, ...(red ? { redCs: true } : {}) });
          return;
        }
        // D5.5's second clause: an already bogged/Immobilized vehicle hit by Direct Fire ordnance that fails to destroy, Stun or
        // Shock it, which an Original TK DR of 5 would have destroyed or Shocked.
        const v = ctx.state.pieces[target];
        if (!v || !isImmobile(v) || isWreck(v) || result === 'dud' || result === 'stun' || result === 'shock' || (result === 'possibleShock' && shocked)) return;
        if (ammo === 'FT' || ammo === 'MOL' || ammo === 'DC' || isMgWeapon(ctx, weapon)) return;
        const five = 5 + drm;
        const wouldKill = five < finalTk;
        const wouldShock = location === 'turret' && (five === finalTk || (ammo === 'HE' && five === finalTk + 1));
        if (wouldKill || wouldShock) tcDue(ctx, target, 'wouldHave');
      },
    });
    // CC (A11.5, A11.501): ≤ half the CCV, or a subsequent dr of 1.
    r.on<{ vehicle: PieceId; ccv: number; drm: number; dr: [number, number]; third?: number; result: string }>({
      id: 'asl.vehicleKills.cc',
      event: 'sk3.cc.vsVehicle',
      handler(ctx, ev) {
        const { vehicle: id, ccv, drm, dr, third, result } = ev.payload;
        if (result !== 'eliminated') return;
        const final = dr[0] + dr[1] + drm;
        const red = redCs(ctx, id);
        if (third === 1) markBurning(ctx, { vehicle: id, rule: 'ccUnlikely', dr: 1 });
        else if (third === undefined && halfBurns(final, ccv, red)) markBurning(ctx, { vehicle: id, rule: 'cc', dr: final, limit: ccv, ...(red ? { redCs: true } : {}) });
      },
    });
    // A-T mines: "an Original 4KIA turns it into a Burning Wreck" (B28.52).
    r.on<{ vehicle: PieceId; effect: string; dr: number[] }>({
      id: 'asl.vehicleKills.mines',
      event: 'asl.mines.vehicle',
      handler(ctx, ev) {
        if (ev.payload.effect === 'burningWreck') markBurning(ctx, { vehicle: ev.payload.vehicle, rule: 'mines' });
      },
    });
    // The Area Target Type and Indirect Fire vs an AFV (C1.55, C3.332): the IFT DR is the attack's.
    r.procedure<DrOriginalFn>(DR_ORIGINAL, (next) => (ctx, dr) => {
      if (dr.kind === 'IFT') lastIftDr.set(ctx, dr.total);
      next?.(ctx, dr);
    });
    r.procedure<ApplyResultFn>(FP.applyResult, (next) => (ctx, attack, column, baseFinal, out) => {
      if (attack.ordnance?.targetType !== 'ATT') return next!(ctx, attack, column, baseFinal, out);
      const vs = attack.targets.filter((u) => {
        const p = ctx.state.pieces[u];
        return !!p && !!vehicle(ctx, p) && !isWreck(p);
      });
      const tables = statics(ctx).tables;
      const kDr = kDrOf(ctx, column);
      const wasImmobile = new Map<PieceId, { final: number; location: 'hull' | 'turret' }>();
      for (const u of vs) {
        const final = baseFinal + ctx.explain('fire.unitDrm', { attack, unit: u }, 0).value;
        const [white, colored] = attack.ordnance.thDice ?? [1, 1];
        const aim = ctx.query('vehicle.areaHit', { attack, vehicle: u }, { location: hitLocation(white, colored) });
        if (aim.spared) continue;
        // "a Final DR ≤ half of the Final DR that corresponds to a K/# result on that IFT column results in a Burning Wreck" (C1.55).
        if (tables.ift(column, final).kind === 'KIA' && kDr !== null && halfBurns(final, kDr, redCs(ctx, u))) markBurning(ctx, { vehicle: u, rule: 'area', dr: final, limit: kDr, ...(redCs(ctx, u) ? { redCs: true } : {}) });
        if (isImmobile(pieceOf(ctx, u)) && !attack.ordnance.indirect) wasImmobile.set(u, { final, location: aim.location });
      }
      next!(ctx, attack, column, baseFinal, out);
      // A burning mark the attack did not end in a wreck goes again (nothing should leave one, but no live vehicle burns).
      for (const u of vs) if (ctx.state.pieces[u]?.tags[WRECK_BURNING_TAG] === true && !isWreck(pieceOf(ctx, u))) setTags(ctx, u, { [WRECK_BURNING_TAG]: null });
      // D5.5's second clause for a Direct Fire Area Target Type hit: an Original IFT DR of 5 would have destroyed or Shocked it.
      const original = lastIftDr.get(ctx);
      if (original === undefined) return;
      for (const [u, { final, location }] of wasImmobile) {
        const p = pieceOf(ctx, u);
        if (isWreck(p) || isShocked(p) || isStunned(p)) continue;
        const five = final - original + 5;
        const wouldKill = tables.ift(column, five).kind === 'KIA';
        const wouldShock = location === 'turret' && kDr !== null && five <= kDr + 1 && !wouldKill;
        if (wouldKill || wouldShock) tcDue(ctx, u, 'wouldHave');
      }
    });

    r.contribute({
      id: 'asl.ft.original2',
      query: 'ft.vsAfv.autoKill',
      ref: 'ASLRB C7.344',
      apply: (v, { dr }) => v || dr === 2,
    });

    // ---------------------------------------------------------------- after the wreck / the Immobilization
    r.procedure<EffectAppliedFn>(VS.effectApplied, (next) => (ctx, id, effect, before, opts) => {
      next?.(ctx, id, effect, before, opts);
      if (effect === 'immobilized') {
        // "becomes immobilized": not one already Immobilized (a bogged one becomes so).
        if (!opts.cc && before.tags[T3.immob] !== true) tcDue(ctx, id, 'immobilized');
        return;
      }
      // A wreck: no TC is due any more; a burning one loses its crew outright (C7.6); else Crew Survival unless CC or UK.
      if (ctx.state.pieces[id]?.tags[IMMOB_TC_DUE] !== undefined) setTags(ctx, id, { [IMMOB_TC_DUE]: null });
      if (ctx.state.pieces[id]?.tags[WRECK_BURNING_TAG] === true) return;
      // An Abandoned vehicle has no crew inside to survive.
      if (opts.cc || opts.noSurvival || isAbandoned(before)) return;
      crewSurvival(ctx, id, before);
    });
    // The TC comes once the attack that Immobilized the vehicle has resolved, its Collateral Attack included.
    r.procedure<ResolveHitFn>(OP.resolveHit, (next) => (ctx, sc, hit, targets, results) => {
      const out = next ? next(ctx, sc, hit, targets, results) : [];
      runImmobilizationTcs(ctx);
      return out;
    });
    // Any other attack (an IFT attack, a DC, a mine, CC never): once the action has resolved, before a Sniper it activated.
    r.afterAction({ id: 'asl.vehicleKills.immobilizationTc', priority: -10, run: runImmobilizationTcs });

    // ---------------------------------------------------------------- Hazardous Movement out of the vehicle (D5.5, D5.6)
    r.contribute({
      id: 'asl.drm.bailedOut',
      query: 'fire.unitDrm',
      ref: 'ASLRB D5.5, D5.6, A4.62',
      label: '-2 Hazardous Movement (out of its vehicle this phase)',
      when: ({ unit }, env) => env.state.pieces[unit]?.tags[BAILED_OUT] === phaseKey(env),
      apply: (v) => v - 2,
    });
    r.procedure<UnitFn>(MP.pin, (next) => (ctx, unit, reason) => {
      next?.(ctx, unit, reason);
      if (ctx.state.pieces[unit]?.tags[BAILED_OUT] !== undefined) setTags(ctx, unit, { [BAILED_OUT]: null });
    });
    r.on<{ phase: string }>({
      id: 'asl.vehicleKills.phaseEnd',
      event: 'turn.phaseEnded',
      handler(ctx) {
        for (const p of Object.values(ctx.state.pieces).filter((x) => x.tags[BAILED_OUT] !== undefined).sort(byId)) setTags(ctx, p.id, { [BAILED_OUT]: null });
      },
    });

    // ---------------------------------------------------------------- Shock recuperation at the end of the RPh (C7.42)
    r.contribute({ id: 'asl.vehicle.recuperationAtRphEnd', query: 'vehicle.recuperationAtRphEnd', ref: 'ASLRB C7.42', apply: () => true });
  },
};

