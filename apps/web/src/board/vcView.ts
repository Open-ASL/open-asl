/**
 * What the board shows of the Victory Conditions in the hexes: the objective stars, outlines and tints, and the
 * Control chits. The HUD's VC button steps through the three views.
 */
export type VcView = 'all' | 'control' | 'none';

/** The view the next click on the VC button gives: all, then the Control chits alone, then nothing, then all again. */
export const nextVcView = (v: VcView): VcView => (v === 'all' ? 'control' : v === 'control' ? 'none' : 'all');

/** The VC button's tooltip: what the next click does. */
export const vcViewTitle = (v: VcView): string =>
  v === 'all' ? 'Hide the victory conditions in hexes' : v === 'control' ? 'Hide the Control emblems too (the stars and tints are hidden)' : 'Show the victory conditions in hexes again';
