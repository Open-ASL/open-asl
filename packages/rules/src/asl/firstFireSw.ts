import type { RuleModule } from '@asl/engine';
import { pieceOf, sw } from '../sk1/status';

/*
 * A SW still eligible to fire after its holder's Defensive First Fire (ASLRB A8.1, A8.4). A8.1: "The DEFENDER must place
 * 'First Fire' counters above all units/weapons that have fired and exhausted their ROF (being sure to place any SW that
 * are still eligible to fire above that First Fire counter)"; A8.4: "During Final Fire any of the DEFENDER's units/weapons
 * that are not marked with a First, Final, Intensive, or No Fire counter may fire." Markers are per unit and per weapon.
 *
 * The Starter Kit default (`fire.finalSwUnderHolder`, true) fires a HS's, crew's or SMC's weapon under its holder's First
 * Fire marker in the DFPh (SK4 3.3.3: "A unit marked with First Fire has its and its Weapon's FP halved") and lets that
 * marker bar the holder's SW use as its own FP spent (SK1 4.0). In full ASL an unfired SW keeps its own marker: a leader
 * who directed First Fire, or a HS whose own FP First Fired in the MPh, fires his unfired LMG in the DFPh as any unmarked
 * weapon (full FP, any target in range). The one-weapon-or-own-FP limit of A7.352 still holds within the DFPh itself
 * (`firedOwnFpThisPhase`), and its SFF/FPF/Final Fire exception (A7.353) is unchanged.
 * - A squad's SW was already its own (A7.351: the squad's inherent FP and one SW are separate attacks): unchanged.
 * - Guns keep their manning unit's marker (A8.1's parenthetical names SW; a Gun's crew rules are Chapter C's).
 * - In the MPh nothing changes: a HS or crew that fired its own FP this phase fires its weapon only as SFF/FPF (A7.352,
 *   A7.353), as before.
 */
export const aslFirstFireSwModule: RuleModule = {
  id: 'asl.firstFireSw',
  ref: 'ASLRB A8.1, A8.4',
  summary: 'An unfired SW keeps its own fire marker: a HS, crew or SMC marked First Fire still fires it in Final Fire as an unmarked weapon.',
  requires: ['sk1.fire'],
  install(r) {
    r.contribute({
      id: 'asl.firstFireSw.ownMarker',
      query: 'fire.finalSwUnderHolder',
      ref: 'ASLRB A8.1, A8.4',
      apply: (v, { sw: list }, env) => (list.length > 0 && list.every((id) => !!env.state.pieces[id] && !!sw(env, pieceOf(env, id))) ? false : v),
    });
  },
};
