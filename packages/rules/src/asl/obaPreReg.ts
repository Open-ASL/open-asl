import type { Action, Ctx, Decision, HexId, QueryEnv, RuleBuilder, SideId } from '@asl/engine';
import { statics } from '../common/pieces';
import { GAME_BEGIN, type GameBeginFn } from '../common/turn';
import { OBA_STATE_EVENT, batteryState, currentObserver, obaBatteries, obaBattery, type ObaBatteryDef, type PreRegState } from './oba';
import { resolveFfe } from './obaFfe';
import { posOf, isBarrageGrain, isBarrageType, isRocket, sameGrain, type BarrageGrain, type ObaMissionType } from './obaMission';

/*
 * Offboard Artillery: Pre-Registered Fire (ASLRB C1.73-C1.733).
 *
 * C1.73: "Pre-Registered Fire may be used only if allowed by SSR or DYO-purchase (H1.53), and only if that battery's Observer
 * starts the game onboard or is an Offboard Observer (1.63; E7.6). Prior to the start of the opponent's setup, that
 * Observer's owner may secretly record ≥ one (as determined by SSR or DYO-purchase) target hex as that battery's
 * Pre-Registered hex(es)." The hexes are recorded at the start of setup, before either side sets up (so always before the
 * opponent's), any hex of the map, with no LOS needed (Q&A to C1.73), and kept from the opponent and spectators. The
 * Observer is fixed as play begins: the leader then possessing the battery's radio or Field Phone on the map, or the Offboard
 * Observer; none, and the hexes are never used. C1.733: "always limited to the specific Observer and battery (not radio or
 * field phone) that start the scenario with such capabilities".
 *
 * "If that Observer has both Battery Access and a LOS to any non-Aerial Location in a Pre-Registered hex of that battery,
 * the following rules apply": an AR set in that hex has passed exactly that LOS check (C1.3). C1.731 (a FFE:1 at once on the
 * first AR of a Fire Mission there) and C1.732 (Accuracy on an Original dr ≤ 4, an error's Extent dr halved FRU; C1.62 EXC:
 * no Hindrance drm) are in `obaMission.ts`. A hex used so is revealed to everyone (`asl.oba.preReg`): the Accuracy number,
 * or the FFE:1 put straight down, shows it; an AR there that fails its LOS check reveals nothing.
 *
 * E12.2: "for each Pre-Registered hex that the player wishes to also have available for use with a Barrage, he must at this
 * time also secretly record two Barrage Blast Area hexes that are adjacent to that Pre-Registered hex but not adjacent to
 * each other. ... All Pre-Registered hexes assigned a Barrage option from the same OBA battery must use parallel (Alternate)
 * Hex Grains." Recorded with the hexes, as the two directions from the hex (`BarrageGrain`); a Rocket OBA battery never has
 * one (E12.1). A hex's Barrage option is shown only when a Barrage is placed there (its counters show the alignment).
 */

export const OBA_PREREG_DECISION = 'asl.oba.preRegister';
export const OBA_PREREG_ACTION = 'asl.oba.preRegister';
export const OBA_PREREG_EVENT = 'asl.oba.preReg';
/** C1.732: Accurate on an Original dr ≤ 4 while the AR is in a Pre-Registered hex. */
export const PRE_REG_ACCURACY = 4;

/** How many hexes the battery Pre-Registers (C1.73: "≥ one (as determined by SSR or DYO-purchase)"). */
export const preRegCount = (def: ObaBatteryDef): number => (def.naval ? 1 : def.creeping ? 0 : def.preRegistered === true ? 1 : typeof def.preRegistered === 'number' ? Math.max(0, Math.floor(def.preRegistered)) : 0);

/** The side's batteries that record Pre-Registered hexes. */
export const preRegBatteries = (env: QueryEnv, side?: SideId): ObaBatteryDef[] => obaBatteries(env, side).filter((d) => preRegCount(d) > 0 && !d.creeping);

/** The battery's Pre-Registered hexes as the viewer's state holds them (the opponent's: only those revealed). */
export const preRegHexes = (env: QueryEnv, id: string): HexId[] => batteryState(env, id).preReg?.hexes ?? [];

/**
 * C1.73, C1.733: whether an AR in `hex` (its LOS checked) brings the battery's Pre-Registered Fire: one of its hexes, and its
 * Observer the one fixed as play began (or its Offboard Observer). Battery Access is the request sequence's own condition.
 */
export function preRegUsable(env: QueryEnv, def: ObaBatteryDef, hex: HexId): boolean {
  if (def.naval) return false;
  const pr = batteryState(env, def.id).preReg;
  if (!pr || !pr.fixed || pr.void || !pr.hexes.includes(hex)) return false;
  if (def.offboard) return true;
  const st = batteryState(env, def.id);
  const obs = st.observer ?? currentObserver(env, def)?.id;
  return !!pr.observer && obs === pr.observer;
}

/** E12.2: the battery's usable Barrage-capable Pre-Registered hexes (as the viewer's state holds them). */
export function barrageHexes(env: QueryEnv, def: ObaBatteryDef): HexId[] {
  const pr = batteryState(env, def.id).preReg;
  return Object.keys(pr?.barrage ?? {}).filter((h) => preRegUsable(env, def, h)).sort();
}

/** Why the battery may not put a FFE:1 of `type` straight onto an AR in `hex` (C1.731), or null. */
export function preRegDirectIllegal(env: QueryEnv, def: ObaBatteryDef, hex: HexId, type: ObaMissionType): string | null {
  if (!preRegCount(def)) return 'This battery has no Pre-Registered Fire (ASLRB C1.73)';
  if (!preRegUsable(env, def, hex)) return 'Only on one of the battery\'s Pre-Registered hexes, called by the Observer it started with (ASLRB C1.73, C1.731, C1.733)';
  if (isBarrageType(type) && !batteryState(env, def.id).preReg?.barrage?.[hex]) return 'A Barrage only on a Pre-Registered hex recorded as Barrage-capable (ASLRB E12.2, E12.3)';
  return null;
}

/** The hex is shown to be Pre-Registered (C1.731/C1.732 in use); `direct`: the FFE:1 announced with its type (C1.7). */
export function revealPreReg(ctx: Ctx, def: ObaBatteryDef, hex: HexId, direct?: ObaMissionType) {
  const st = batteryState(ctx, def.id);
  const pr = st.preReg;
  if (!pr) return;
  const shown = direct && isBarrageType(direct) && pr.barrage?.[hex] && !(pr.barrageShown ?? []).includes(hex);
  if (!(pr.revealed ?? []).includes(hex) || shown)
    ctx.emit(OBA_STATE_EVENT, { battery: def.id, state: { ...st, preReg: { ...pr, revealed: [...new Set([...(pr.revealed ?? []), hex])].sort(), ...(shown ? { barrageShown: [...(pr.barrageShown ?? []), hex].sort() } : {}) } } });
  ctx.emit(OBA_PREREG_EVENT, { battery: def.id, side: def.side, hex, ...(direct ? { direct } : {}) });
}

/** A Pre-Registered record as `viewer` may see it: its owner all of it, anyone else only the hexes revealed. */
export function viewPreReg(pr: PreRegState, own: boolean): PreRegState {
  if (own) return pr;
  const revealed = pr.revealed ?? [];
  const shown = (pr.barrageShown ?? []).filter((h) => pr.barrage?.[h]);
  return {
    hexes: [...revealed],
    ...(revealed.length ? { revealed: [...revealed] } : {}),
    ...(shown.length ? { barrage: Object.fromEntries(shown.map((h) => [h, pr.barrage![h]!])), barrageShown: [...shown] } : {}),
  };
}

/** E12.2: each battery's Barrage-capable hexes, with their alignment. */
export type PreRegBarrage = Record<string, Record<HexId, BarrageGrain>>;
export type ObaPreRegAction = Action & { type: typeof OBA_PREREG_ACTION; hexes: Record<string, HexId[]>; barrage?: PreRegBarrage };

const mapHexIds = (env: QueryEnv): HexId[] => [...statics(env).map.hexes()].map((h) => h.id).filter((h) => !statics(env).map.isHidden?.(h));

/** Why the recording is not legal: each of the side's Pre-Registering batteries its number of distinct map hexes. */
export function preRegIllegal(env: QueryEnv, side: SideId, hexes: Record<string, HexId[]>, barrage: PreRegBarrage = {}): string | null {
  const map = statics(env).map;
  for (const def of preRegBatteries(env, side)) {
    const list = hexes[def.id] ?? [];
    const n = preRegCount(def);
    const offshore=def.naval && batteryState(env,def.id).preReg;
    if(offshore && (list.some(h=>!def.naval!.origins.includes(h)) || Object.keys(barrage[def.id]??{}).length))
      return 'Select the column of the offshore battery along the south edge (G14.62)';
    if (def.naval && !offshore && (list.some(h=>!def.naval!.opening.includes(h)) || Object.keys(barrage[def.id]??{}).length))
      return 'Record one FFE:2 on a whole hex of board 43 numbered 4 or lower (AP6 SSR 3)';
    if (new Set(list).size !== list.length) return 'Each Pre-Registered hex once (ASLRB C1.73)';
    if (list.length !== n) return `Record ${n} Pre-Registered hex${n === 1 ? '' : 'es'} for the ${def.caliber}mm battery (ASLRB C1.73)`;
    if (list.some((h) => !map.hex(h) || map.isHidden?.(h))) return 'A Pre-Registered hex is a hex of the map (ASLRB C1.73)';
  }
  for (const id of Object.keys(hexes)) {
    const def = obaBattery(env, id);
    if (!def || def.side !== side || !preRegCount(def)) return 'Not one of your Pre-Registering batteries (ASLRB C1.73)';
  }
  for (const [id, rec] of Object.entries(barrage)) {
    const def = obaBattery(env, id);
    if (!def || def.side !== side || !preRegCount(def)) return 'Not one of your Pre-Registering batteries (ASLRB C1.73)';
    if (isRocket(def)) return 'A rocket OBA battery cannot be used for any type of Barrage (ASLRB E12.1)';
    const grains = Object.entries(rec);
    for (const [hex, g] of grains) {
      if (!(hexes[id] ?? []).includes(hex)) return 'A Barrage option is recorded for one of the battery\'s Pre-Registered hexes (ASLRB E12.2)';
      if (!Array.isArray(g) || !g.every((x) => Number.isInteger(x) && x >= 0 && x < 6) || !isBarrageGrain(g)) return 'Two hexes adjacent to the Pre-Registered hex but not to each other (ASLRB E12.2)';
    }
    if (grains.some(([, g]) => !sameGrain(g, grains[0]![1]))) return 'All of a battery\'s Barrage-capable hexes use parallel (Alternate) Hex Grains (ASLRB E12.2)';
  }
  return null;
}

/** A default recording (bots, tests): the first hexes of the opponent's setup area, else of the map. */
function defaultPreReg(env: QueryEnv, side: SideId): Record<string, HexId[]> {
  const sc = statics(env).scenario;
  const theirs = sc.forces.filter((f) => f.side !== side).flatMap((f) => (f.setup.kind === 'area' ? f.setup.hexes : []));
  const pool = [...new Set(theirs.length ? theirs : mapHexIds(env))].sort();
  const out: Record<string, HexId[]> = {};
  let i = 0;
  for (const def of preRegBatteries(env, side)) {
    const list=def.naval && (batteryState(env,def.id).preReg?def.naval.origins:def.naval.opening);
    out[def.id] = list ? [list[Math.floor(list.length/2)]!] : Array.from({ length: preRegCount(def) }, () => pool[i++ % pool.length]!).filter((h, k, a) => a.indexOf(h) === k);
  }
  return out;
}

export function installObaPreReg(r: RuleBuilder) {
  r.event<{ battery: string; side: SideId; hex: HexId; direct?: ObaMissionType }>({ type: OBA_PREREG_EVENT, apply() {} });

  // Before anyone sets up: each side with Pre-Registering batteries records its hexes (on top of the setup decisions).
  r.setup({
    id: 'asl.oba.preReg.ask',
    priority: 500,
    run(ctx) {
      if (ctx.state.phase !== 'setup') return;
      const sides = statics(ctx).scenario.sides.map((s) => s.side).filter((side) => preRegBatteries(ctx, side).length > 0);
      for (const side of [...sides].reverse()) ctx.pushDecision({ kind: OBA_PREREG_DECISION, owner: side, deadlineClass: 'turn', data: { phase: 'setup', batteries: preRegBatteries(ctx, side).map((d) => d.id) } });
    },
  });

  r.action<ObaPreRegAction>({
    type: OBA_PREREG_ACTION,
    decisionKinds: [OBA_PREREG_DECISION],
    legal: (env, d) => [{ type: OBA_PREREG_ACTION, hexes: defaultPreReg(env, d.owner) }],
    validate: (env, a, d) => preRegIllegal(env, d.owner, a.hexes, a.barrage),
    resolve(ctx, a, d: Decision) {
      for (const def of preRegBatteries(ctx, d.owner)) {
        const st = batteryState(ctx, def.id);
        if(def.naval && st.preReg){
          ctx.emit(OBA_STATE_EVENT,{battery:def.id,state:{...st,navalOrigin:a.hexes[def.id]![0]}});
          continue;
        }
        const barrage = a.barrage?.[def.id];
        const rec = barrage && Object.keys(barrage).length ? { barrage: Object.fromEntries(Object.entries(barrage).map(([h, g]) => [h, [g[0], g[1]] as BarrageGrain])) } : {};
        ctx.emit(OBA_STATE_EVENT, { battery: def.id, state: { ...st, preReg: { hexes: [...(a.hexes[def.id] ?? [])], ...rec } } });
      }
      ctx.popDecision(d.id);
      if (ctx.state.decisions.length === 0) ctx.proc<GameBeginFn>(GAME_BEGIN)(ctx);
    },
  });

  // The concealed opening mission is revealed only after both setups. It is never a C1.73 accuracy bonus.
  r.procedure<GameBeginFn>('sk1.scenario.begin',next=>ctx=>{
    for(const def of preRegBatteries(ctx)) {
      if(!def.naval)continue;
      const {preReg,...state}=batteryState(ctx,def.id);
      const hex=preReg?.hexes[0];
      if(!hex)continue;
      if(!state.navalOrigin) {
        ctx.pushDecision({kind:OBA_PREREG_DECISION,owner:def.side,deadlineClass:'setup',data:{phase:'setup',batteries:[def.id],navalOrigin:true}});
        return;
      }
      ctx.emit(OBA_STATE_EVENT,{battery:def.id,state:{...state,ffe:{at:posOf(ctx,hex),stage:2,type:'he',naval:def.id}}});
      resolveFfe(ctx,def.id,true);
    }
    next?.(ctx);
  });

  // C1.73: the Observer the battery starts the game with (onboard), fixed as play begins.
  r.on({
    id: 'asl.oba.preReg.observer',
    event: 'turn.phaseStarted',
    handler(ctx) {
      for (const def of preRegBatteries(ctx)) {
        const st = batteryState(ctx, def.id);
        if (!st.preReg || st.preReg.fixed) continue;
        const obs = def.offboard ? null : currentObserver(ctx, def);
        const pr: PreRegState = { ...st.preReg, fixed: true, ...(obs ? { observer: obs.id } : {}), ...(!def.offboard && !obs ? { void: true as const } : {}) };
        ctx.emit(OBA_STATE_EVENT, { battery: def.id, state: { ...st, preReg: pr } });
      }
    },
  });
}
