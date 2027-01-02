import type { ScenarioDef } from '@asl/rules';
import {
  br,
  ge,
  u,
  card,
  force,
  area,
  enter,
  cardMap,
  sheet,
  rule,
  terrain,
  vines,
  rows,
  onMap,
  NORTH_LEFT,
  buildings,
} from './common';
import { parseHex } from '../areas';
const boards = [15, 35, 2].map((b, i) => sheet(b, '0,' + i, undefined, ['A', 'P']));
const map = cardMap(boards, NORTH_LEFT);
const bank = (west: boolean) =>
  onMap(
    boards,
    rows(35, 'A', 'P').filter((h) => {
      const { col, n } = parseHex(h)!;
      const stream = [4, 3, 4, 4, 4, 4, 4, 4, 5, 5, 6, 5, 4, 3, 3, 2][col - 1]!;
      return west ? n > (col === 13 ? 5 : stream) : n < stream;
    }),
  );
const americans = onMap(boards, rows(15, 'A', 'I')),
  hills = onMap(boards, rows(2, 'A', 'P'));
const toward = map.edge('N');
export const PP3: ScenarioDef = {
  ...card(
    3,
    'Le Viet Relief',
    19,
    7,
    boards,
    ge,
    br,
    4,
    3,
    2,
    4,
    'North of Hyères',
    'Laurent Cunin, Jean-Claude Lallemant and Sylvain Desné',
  ),
  compass: NORTH_LEFT,
  forces: [
    force(
      'attack',
      ge,
      'Grenadier Regiment 765',
      area(bank(true), 'Board 35 west of the stream.'),
      [
        u('ge.467', 2, 'ge.MMG'),
        u('ge.467', 2, 'ge.LMG'),
        u('ge.447', 1, 'ge.LMG'),
        u('ge.447', 1, 'ge.PSK'),
        u('ge.447', 1, 'ge.MTR'),
        u('ge.447', 3),
        u('ge.436', 5),
        u('ge.L91'),
        u('ge.L81'),
        u('ge.L70', 2),
      ],
    ),
    force('guns', ge, 'Support platoon', area(hills, 'On board 2.'), [
      u('ge.228c', 2, 'ge.HMG'),
      u('ge.228c', 1, 'ge.AA20L6'),
      u('ge.L70'),
    ]),
    force(
      'american',
      br,
      '7th US Infantry Regiment',
      area(americans, 'On or north of row I on board 15.'),
      [
        u('am.667', 2, 'am.MMG'),
        u('am.667', 2),
        u('am.666', 2, 'am.MTR'),
        u('am.666', 2),
        u('am.L91'),
        u('am.L80'),
        u('am.L70'),
        u('am.Jeep'),
      ],
    ),
    force(
      'ffi',
      br,
      'Local resistance',
      area(bank(false), 'Board 35 east of the stream.'),
      [u('pa.337', 1, 'br.LMGf'), u('pa.337', 2), u('pa.L80')],
      8,
    ),
    force(
      'relief',
      br,
      '6th Company, 11th March Battalion',
      enter(4, 'E', 'Through the east edge of board 15 on turn 4.'),
      [
        u('br.458', 6, 'br.LMG'),
        u('br.458', 2, 'am.MMG'),
        u('br.458', 2, 'am.MTR'),
        u('br.457', 1, 'br.PIAT'),
        u('br.457', 3),
        u('br.L92'),
        u('br.L81'),
        u('br.L80'),
        u('br.L70'),
      ],
    ),
  ],
  exits: [{ side: br, edge: 'N' }],
  victoryText:
    'At the end of turn 5 Germany wins if American infantry remain at least six hexes from the north edge or the Americans have exited fewer than 15 VP there, including prisoners. Otherwise Germany must control a building on board 15 at game end.',
  victory: [
    {
      kind: 'controlBuildings',
      side: ge,
      atLeast: 1,
      buildings: buildings(map, onMap(boards, rows(15, 'A', 'P'))),
      buildingsLabel: 'on board 15',
    },
  ],
  ssr: [
    terrain(
      3,
      { ...vines, brush: 'woods' },
      'Use olive groves, vineyards and woods for brush. Multi-hex buildings are stone and single houses wooden. Use the stream and pond on board 35, orchard across the seam and woods at 15C10.',
    ),
    rule(
      'allied-contingents',
      { side: br, groups: [['american'], ['ffi']], noBerserk: 'am' },
      'US, Free French and partisan leaders treat the other contingents as allies. American berserk results become battle hardening.',
    ),
    rule(
      'withdraw-contingent',
      { side: br, force: 'american', turn: 5, edge: toward, minimum: 15, distance: 6 },
      'Check the withdrawal at the end of turn 5. Remove remaining American personnel, support weapons and their prisoners. End melees left with only Germans.',
    ),
    rule(
      'fatigued-entry',
      { side: br, force: 'relief', fromTurn: 5 },
      'French reinforcements cannot double time until turn 5. Thereafter each must pass a normal task check first.',
    ),
    rule('fortifications', {
      side: br,
      foxholes: 2,
      foxholeAreas: [{ hexes: americans, count: 2 }],
      within: americans,
    }),
    rule('fortifications', {
      side: ge,
      foxholes: 3,
      foxholeAreas: [{ hexes: hills, count: 3 }],
      within: hills,
    }),
  ],
  balance: [
    {
      side: br,
      text: 'Remove the double-time restrictions.',
      changes: [{ op: 'removeSsr', index: 3 }],
    },
    {
      side: ge,
      text: 'Add a rifle squad and LMG to the attack.',
      changes: [
        { op: 'addUnits', force: 'attack', def: 'ge.467', count: 1 },
        { op: 'addSw', force: 'attack', to: 'ge.467', sw: 'ge.LMG', count: 1 },
      ],
    },
  ],
};
