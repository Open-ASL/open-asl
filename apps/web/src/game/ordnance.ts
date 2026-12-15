import type { HexId, PieceId, QueryEnv, SideId } from '@asl/engine';
import {
  AMMO_NAME,
  hexName,
  ammoColumn,
  ammoKinds,
  ammoStatus,
  ammoUseIllegal,
  arcNeighbours,
  arcSpine,
  caOfSpine,
  defaultAmmo,
  isMgOrdnance,
  ordnanceOf,
  coveredArc,
  defOf,
  gun,
  hexOf,
  hexOfLoc,
  locOf,
  humanize,
  ordnanceDirectorIllegal,
  personnelAt,
  pieceLabel,
  inCoveredArc,
  latwBackblast,
  nearestSpine,
  shotOutlook,
  shotWeaponOf,
  statics,
  vehicle,
  type AmmoKind,
  type FireMode,
  type HexGridMap,
  type OrdnanceShot,
  type ShotOutlook,
  type TargetType,
} from '@asl/rules';
import { t, type MessageKey } from '../i18n';
import { latwToHit } from './counterNotes';

/** What an original To Hit DR can cost a LATW: a BAZ/PSK is removed on its X# (SK4 4.4.1), a PIAT malfunctions on its B10 (4.4.5), a PF fires once (4.4.2). */
function latwRemoval(d: { type: string; b?: number; latw?: { x?: number } }): string {
  if (d.latw?.x !== undefined) return t('game.ordnance.removedOnX', { x: d.latw.x });
  if (d.type === 'PF') return t('game.ordnance.oneShot');
  return t('game.ordnance.malfunctionsOnB', { b: d.b ?? 12 });
}

/**
 * The ammunition an unannounced shot fires, as the engine reads it (`shotContext`): AP on the Vehicle Target Type where the
 * weapon has it, else its default (HE where it has unlimited HE).
 */
export function shotAmmo(env: QueryEnv, gunId: PieceId, targetType: TargetType, ammo?: AmmoKind): AmmoKind | null {
  const g = env.state.pieces[gunId];
  const d = g ? shotWeaponOf(env, g) : null;
  if (!g || !d) return null;
  return ammo ?? (targetType === 'VTT' && d.ammo.ap && !d.latw ? 'AP' : defaultAmmo(env, g, d));
}

/** The hex a Gun stands in (its manning unit's when held). */
export function gunHexOf(env: QueryEnv, gunId: PieceId): HexId | null {
  const g = env.state.pieces[gunId];
  if (!g) return null;
  if (g.loc.kind === 'hex') return g.loc.hex;
  if (g.loc.kind === 'held') {
    const h = env.state.pieces[g.loc.by];
    return h?.loc.kind === 'hex' ? h.loc.hex : null;
  }
  return null;
}

/** The hexspine a Gun in `gunHex` would point at to cover `target`, changing least from `current`; null when none does (the Gun's own hex). */
export function spineToward(env: QueryEnv, gunHex: HexId, target: HexId, current = 0): number | null {
  const map = statics(env).map;
  // A target named by its Location (a cave, an upper level) stands for its hex.
  const a = map.hex(hexOfLoc(gunHex));
  const b = map.hex(hexOfLoc(target));
  if (!a || !b || a.id === b.id) return null;
  return nearestSpine(a.cube, current, b.cube);
}

/** The Covered Arc change a shot at `target` needs: the new spine, or null when the target is already covered. */
export function caChangeFor(env: QueryEnv, gunId: PieceId, target: HexId): number | null {
  const map = statics(env).map;
  const at = gunHexOf(env, gunId);
  const g = env.state.pieces[gunId];
  // A target named by its Location (a cave, ASLRB G11; an upper level) is turned to as its hex.
  const from = at ? map.hex(hexOfLoc(at)) : undefined;
  const to = map.hex(hexOfLoc(target));
  if (!from || !g || !to) return null;
  // A Light Mortar or other SW has no Covered Arc to turn (SK4 4.5).
  if (shotWeaponOf(env, g)?.light) return null;
  if (inCoveredArc(from.cube, coveredArc(g), to.cube)) return null;
  return nearestSpine(from.cube, coveredArc(g), to.cube);
}

/** The compass point of each hexspine, 0 to 5. */
const COMPASS = ['game.ordnance.n', 'game.ordnance.ne', 'game.ordnance.se', 'game.ordnance.s', 'game.ordnance.sw', 'game.ordnance.nw'] as const satisfies readonly MessageKey[];

/** "N5 / O5": the two hexes a Gun's hexspine points between, for naming a Covered Arc. */
export function spineLabel(env: QueryEnv, gunHex: HexId, spine: number): string {
  const map = statics(env).map as HexGridMap;
  const h = map.hex(gunHex) ?? map.offboardHex(gunHex);
  if (!h) return t('game.ordnance.spine', { spine });
  const [a, b] = arcNeighbours(h.cube, spine).map((c) => map.atCube(c)?.id);
  // From an offboard hex only the map side has names: say which way it points instead.
  if (!a && !b) return t('game.ordnance.awayFromMap', { direction: t(COMPASS[spine]!) });
  const name = (id: HexId | undefined) => (id ? hexName(env, id) : t('game.ordnance.off'));
  return `${name(a)} / ${name(b)}`;
}

/**
 * "N5 / O5": the two hexes a pillbox's Covered Arc hexspine points between (ASLRB B30.1). A fortification's `ca` is a
 * hex corner (0 east, clockwise), not a Gun's spine: `arcSpine` gives the spine of the same hexspine.
 */
export const pillboxArcLabel = (env: QueryEnv, hex: HexId, ca: number): string => spineLabel(env, hex, arcSpine(ca));

/**
 * The Covered Arc corner (`FortPlacement.ca`) a pillbox in `hex` starts with when placed: facing `target` (the map's
 * middle), so that hex is in its arc (B30.1, C3.2). Corner 0 when `target` is its own hex.
 */
export function pillboxCaToward(env: QueryEnv, hex: HexId, target: HexId): number {
  const spine = spineToward(env, hex, target);
  return spine === null ? 0 : caOfSpine(spine);
}

export interface ShotOption {
  type: TargetType;
  /** The ammunition announced; undefined fires the default (HE, or AP for a Gun without unlimited HE). */
  ammo?: AmmoKind;
  /** A LATW fired from inside a building: take the Backblast (true) or the +2 To Hit DRM (false), SK4 4.4.3. */
  backblast?: boolean;
  label: string;
  hint: string;
  available: boolean;
  /** The leader whose leadership DRM modifies this shot's To Hit DR (`directedShotOptions`). */
  director?: PieceId;
}

/**
 * The shots again, each directed by every leader in the weapon's hex: ordnance SW only (a Light Mortar, SK4 4.5 "with normal
 * leadership To Hit modification"; a LATW, SK4 4.4; ASLRB A7.531), or a Gun a special rule lets a leader direct. A leader who
 * may not direct now is listed greyed with the reason; a Gun's leaders and IFE (never leader-modified) add nothing.
 */
export function directedShotOptions(env: QueryEnv, gunId: PieceId, options: ShotOption[]): ShotOption[] {
  const g = env.state.pieces[gunId];
  const at = gunHexOf(env, gunId);
  if (!g || !at) return options;
  const leaders = personnelAt(env, at, g.side).filter((p) => defOf(env, p).kind === 'leader');
  const out: ShotOption[] = [];
  for (const o of options) {
    out.push(o);
    if (o.type === 'IFE') continue;
    for (const l of leaders) {
      const why = ordnanceDirectorIllegal(env, gunId, l.id, g.side, o.type);
      if (why && /never a Gun/.test(why)) continue;
      const name = pieceLabel(env, l).replace(/^\S+ /, '');
      out.push({
        ...o,
        director: l.id,
        label: t('game.ordnance.directedBy', { shot: o.label, leader: name }),
        hint: !o.available ? o.hint : why ? humanize(env, why) : t('game.ordnance.directedHint', { hint: o.hint, leader: name }),
        available: o.available && !why,
      });
    }
  }
  return out;
}

const TYPE_NAME = { ITT: 'game.ordnance.infantry', ATT: 'game.ordnance.area', IFE: 'game.ordnance.ife', VTT: 'game.ordnance.vehicle' } as const satisfies Record<TargetType, MessageKey>;

/** A shot's label: its Target Type and ammunition, and the Depletion Number of Special Ammo. */
const shotLabel = (type: (typeof TYPE_NAME)[TargetType], ammo: string, depletion: number | undefined) =>
  depletion !== undefined ? t('game.ordnance.shotLabelDepletion', { type: t(type), ammo, depletion }) : t('game.ordnance.shotLabel', { type: t(type), ammo });

/**
 * The ways a Gun can fire (SK4 3.2.4, 6.2, 6.8): each Target Type with each ammunition its counter
 * allows, then IFE. Options the Gun cannot use now stay listed, disabled, with the reason as hint:
 * AP-only Guns on the ATT, Special Ammo out of date or depleted, Smoke outside the PFPh/DFPh.
 */
export function shotOptions(env: QueryEnv, gunId: PieceId, mode: FireMode): ShotOption[] {
  const g = env.state.pieces[gunId];
  const d = g ? shotWeaponOf(env, g) : null;
  if (!g || !d) return [];
  const tables = statics(env).tables;
  const dflt = defaultAmmo(env, g, d);
  const out: ShotOption[] = [];
  // A vehicle's Main Armament may be barred outright (CE with an RST/1MT turret, Shock, Stun, disabled ...): every option says why.
  const at = hexOf(env.state, g);
  const maWhy: string | null = d.vehicle && at ? env.query('ordnance.maIllegal', { shot: { weapon: gunId, target: at, targetType: 'ITT' }, mode, side: g.side }, null) : null;
  // The Vehicle Target Type needs an enemy vehicle the side can see, or (full ASL) an enemy 5/8" "?" stack, which may hold one
  // (C3.31 "even if HIP/concealed"; A12.2): the rules then say at which target it may be declared.
  const noVehicle = Object.values(env.state.pieces).some(
    (p) =>
      p.side !== g.side &&
      p.loc.kind === 'hex' &&
      ((vehicle(env, p) && p.tags['wreck'] !== true && env.query('piece.visibleTo', { piece: p.id, viewer: g.side }, true)) || (p.loc.kind === 'hex' && env.query('ordnance.vttStack', { target: locOf(env.state, p)!, side: g.side }, null) !== null)),
  )
    ? null
    : t('game.ordnance.noVehicle');
  if (d.latw) {
    // A Bazooka: HEAT on its own To Hit Table, only at Infantry in a building or a Gun (SK4 4.4). From inside a building it
    // takes the Backblast or the +2 To Hit DRM; a PIAT has no Backblast, nor does a PTO hut (SK4 4.4.3, 8.2.1).
    const inBuilding = latwBackblast(env, gunId);
    const why = ammoUseIllegal(env, g, d, 'HEAT', 'ITT', mode);
    const effect = t('game.ordnance.latwEffect', { toHit: latwToHit(d.latw.th), fp: d.latw.fp, critical: d.latw.fp * 2, removal: latwRemoval(d) });
    if (!inBuilding) out.push({ type: 'ITT', label: t('game.ordnance.heatTable', { type: d.type }), hint: why ?? effect, available: !why });
    else {
      out.push({ type: 'ITT', backblast: false, label: t('game.ordnance.heatNoBackblast'), hint: why ?? t('game.ordnance.buildingDrm', { effect }), available: !why });
      out.push({ type: 'ITT', backblast: true, label: t('game.ordnance.heatBackblast'), hint: why ?? t('game.ordnance.buildingBackblast', { effect }), available: !why });
    }
    // At a vehicle: the same To Hit Table, then HEAT To Kill against the Armor Factor struck (SK4 4.4).
    const vWhy = ammoUseIllegal(env, g, d, 'HEAT', 'VTT', mode) ?? noVehicle;
    const vEffect = t('game.ordnance.latwVehicleEffect', { toHit: latwToHit(d.latw.th), tk: tables.toKill(d, 'HEAT', 1) ?? '—' });
    if (!inBuilding) out.push({ type: 'VTT', label: t('game.ordnance.vehicleHeat'), hint: vWhy ?? vEffect, available: !vWhy });
    else {
      out.push({ type: 'VTT', backblast: false, label: t('game.ordnance.vehicleHeatNoBackblast'), hint: vWhy ?? t('game.ordnance.buildingDrm', { effect: vEffect }), available: !vWhy });
      out.push({ type: 'VTT', backblast: true, label: t('game.ordnance.vehicleHeatBackblast'), hint: vWhy ?? t('game.ordnance.buildingBackblast', { effect: vEffect }), available: !vWhy });
    }
    return out;
  }
  // Who takes the WP NMC: the units hit (SK4); in full ASL every unit in the Location, friendly ones too, but a non-CE CT AFV
  // (ASLRB A24.31 "All units (including friendly ones) except a non-CE, CT AFV in a Location with a WP counter").
  const placesWp = statics(env).scenario.ruleset === 'full-asl' ? t('game.ordnance.placesWpAll') : t('game.ordnance.placesWpHit');
  for (const type of ['ITT', 'ATT'] as const) {
    // An ATR fires as ordnance at vehicles only; at Infantry it is a 1 FP SW on the IFT (SK4 4.4.4).
    if (d.type === 'ATR') continue;
    // So does an Infantry MG: at anything but an AFV it fires on the IFT with its unit (SK4 4.1).
    if (isMgOrdnance(d)) continue;
    // The chart has no row for this Target Type (a Mortar on the ITT, an AP-only Gun on the ATT).
    if (tables.gunColumn(d, type) === null && !(type === 'ATT' && d.ammo.ap && !d.ammo.he)) continue;
    if (d.type === 'MTR' && type === 'ITT') continue;
    for (const ammo of ammoKinds(d)) {
      const smoke = ammo === 'SMOKE' || ammo === 'WP';
      if (type === 'ITT' && smoke) continue;
      if (type === 'ATT' && !smoke && ammo !== 'HE' && !(ammo === 'AP' && dflt === 'AP')) continue;
      const why = maWhy ?? ammoUseIllegal(env, g, d, ammo, type, mode);
      const st = ammoStatus(env, g, d, ammo);
      const col = smoke ? null : ammoColumn(env, d, ammo, type, false);
      const effect = smoke
        ? ammo === 'WP'
          ? placesWp
          : t('game.ordnance.placesSmoke')
        : t(type === 'ATT' && d.type !== 'MTR' ? 'game.ordnance.hitColumnNoRof' : 'game.ordnance.hitColumn', { column: col ?? '—' });
      const targetType = t(type === 'ITT' ? 'game.ordnance.ittHint' : smoke ? 'game.ordnance.attSmokeHint' : 'game.ordnance.attHint');
      out.push({
        type,
        ...(ammo !== dflt ? { ammo } : {}),
        label: shotLabel(TYPE_NAME[type], AMMO_NAME[ammo], st.depletion),
        hint: why ?? (st.depletion !== undefined ? t('game.ordnance.gunHintDepletion', { type: targetType, effect, depletion: st.depletion }) : t('game.ordnance.gunHint', { type: targetType, effect })),
        available: !why,
      });
    }
  }
  // The Vehicle Target Type (SK4 3.2.4): AP first, then the other rounds the weapon has; never a Mortar.
  if (d.type !== 'MTR' && tables.toHit(d, 'VTT', 1)) {
    const vttDflt: AmmoKind = d.ammo.ap ? 'AP' : dflt;
    for (const ammo of [...new Set<AmmoKind>([vttDflt, ...ammoKinds(d)])]) {
      if (ammo === 'SMOKE' || ammo === 'WP') continue;
      const why = maWhy ?? ammoUseIllegal(env, g, d, ammo, 'VTT', mode) ?? noVehicle;
      const st = ammoStatus(env, g, d, ammo);
      const tk = (r: number) => tables.toKill(d, ammo as 'AP' | 'APCR' | 'APDS' | 'HEAT' | 'HE', r);
      out.push({
        type: 'VTT',
        ...(ammo !== vttDflt ? { ammo } : {}),
        label: shotLabel(TYPE_NAME.VTT, AMMO_NAME[ammo], st.depletion),
        hint:
          why ??
          (isMgOrdnance(d)
            ? t('game.ordnance.mgVehicleHint', { range: d.maxRange!, tk1: tk(1) ?? '—', tk6: tk(6) ?? '—' })
            : t('game.ordnance.vehicleHint', { ammo: AMMO_NAME[ammo], tk1: tk(1) ?? '—', tk6: tk(6) ?? '—', tk12: tk(12) ?? '—' })),
        available: !why,
      });
    }
  }
  if (d.ife) out.push({ type: 'IFE', label: t('game.ordnance.ifeLabel', { fp: d.ife }), hint: maWhy ?? t('game.ordnance.ifeHint'), available: !maWhy });
  return out;
}

/** The shot composer's reading of a shot: the rules' own `shotOutlook`. */
export type ThPreview = ShotOutlook;

/** What a shot would need: the To Hit number, the DRM the engine would apply (hindrance apart) and the DR to beat. */
export const thPreview = (env: QueryEnv, shot: OrdnanceShot, mode: FireMode, side: SideId, moving?: PieceId[]): ThPreview => shotOutlook(env, shot, mode, side, moving);
