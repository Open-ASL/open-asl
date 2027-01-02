import type { ScenarioDef } from '@asl/rules';
import {
  br,
  ge,
  card,
  force,
  u,
  sheet,
  enter,
  area,
  NORTH_LEFT,
  rows,
  rule,
  terrain,
  vines,
  engineers,
  onMap,
} from './common';

const boards = [sheet(43), sheet(2, '0,1', 180)];
const setup = onMap(boards, [...rows(2, 'H', 'U'), ...rows(43, 'M', 'CC')]);
const exits = Array.from({ length: 6 }, (_, i) => '43GG' + (i + 1));
export const PP7: ScenarioDef = {
  ...card(7, 'A Hunter in a Hurry', 21, 8.5, boards, br, ge, 4, 2, 2, 5, 'Northeast of Toulon'),
  compass: NORTH_LEFT,
  forces: [
    force(
      'defenders',
      ge,
      'Replacement Battalion and antitank detachment',
      area(setup, 'Rows H–U on board 2 or M–CC on board 43.'),
      [
        u('ge.467', 1, 'ge.HMG'),
        u('ge.467', 1, 'ge.LMG'),
        u('ge.467', 1, 'ge.PSK'),
        u('ge.467', 1, 'ge.MTR'),
        u('ge.447', 4),
        u('ge.L91'),
        u('ge.L80'),
        u('ge.L70'),
        u('ge.228c', 1, 'ge.AA88L'),
        u('ge.228c', 2, 'ge.AT76L'),
      ],
      12,
    ),
    force(
      'first',
      br,
      'Group Daboval and support company',
      enter(1, 'N', 'North edge on turn 1.'),
      [
        u('br.458', 3, 'br.LMG'),
        u('br.458', 2, 'am.BAZ44'),
        u('br.458', 3),
        u('br.L91'),
        u('br.L81'),
        u('br.L70'),
        u('br.648.ae', 2),
        u('br.228c', 2, 'am.MTR81s'),
        u('br.L92'),
        u('br.M5A1', 3),
        u('br.M8HMC'),
      ],
      0,
      ['br.al102'],
    ),
    force(
      'second',
      br,
      '2nd and 3rd Platoons, 5th African Chasseurs',
      { ...enter(3, 'N', 'North edge from turn 3.'), orLater: true },
      [u('br.M4A2', 10)],
      0,
      ['br.al92', 'br.al81'],
    ),
  ],
  victoryText:
    'The Free French win immediately on exiting 40 VP of AFV and vehicle crews through 43GG1–43GG6 on the south edge.',
  victory: [
    {
      kind: 'exitVp',
      side: br,
      hexes: exits,
      edge: 'S',
      vp: 40,
      immediate: true,
      afvAndCrews: true,
    },
  ],
  ssr: [
    terrain(
      7,
      { ...vines, brush: 'olive', shellholes: 'open' },
      'Replace brush and orchards with olive groves, grain with vineyard and shellholes with open ground. Clear 43H8, H9 and I9. The road from 2GG5 to 43GG5 is paved. Treat level 3 as level 2 and ignore cliffs. Kindling is prohibited.',
    ),
    rule('kindling-na', {}),
    rule(
      'hidden-units',
      { side: ge, quota: 2, byCounter: true },
      'Up to two German MMC may hide with their accompanying leaders and weapons.',
    ),
    rule(
      'fortifications',
      { side: ge, mines: { factors: 60, at: true, atOnly: true }, within: setup },
      'Place 20 antitank mine factors in the German setup area.',
    ),
    engineers,
  ],
  balance: [
    { side: ge, text: 'Require 45 exit VP.', changes: [{ op: 'setExitVp', side: br, vp: 45 }] },
    { side: br, text: 'Require 35 exit VP.', changes: [{ op: 'setExitVp', side: br, vp: 35 }] },
  ],
};
