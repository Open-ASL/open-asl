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
  stone,
  rows,
  onMap,
  buildings,
  swap,
} from './common';
const boards = [sheet(41), sheet(20, '0,1')];
const map = cardMap(boards);
const town = onMap(boards, rows(20, 'Y', 'GG')),
  hill = onMap(boards, rows(41, 'V', 'GG'));
const north = onMap(boards, rows(41, 'A', 'GG'));
const urban = buildings(map, onMap(boards, rows(20, 'A', 'GG')));
const maximum = (count: number) => ({
  kind: 'controlBuildings' as const,
  side: br,
  atLeast: 0,
  enemyAtMost: count,
  buildings: urban,
  buildingsLabel: 'board 20',
  rowhouseHexes: true,
});
const home = '20A5',
  returns = ['41Q1', '41I1', '41A5', '20I10', '20Q10'];
export const PP10: ScenarioDef = {
  ...card(10, 'A Cab for Sainte-Anne', 24, 6.5, boards, br, ge, 4, 3, 2, 6),
  forces: [
    force(
      'town',
      ge,
      'Grenadier Regiment 765, city sector',
      area(town, 'On or east of 20Y.'),
      [
        u('ge.467', 1, 'ge.MMG'),
        u('ge.467', 1, 'ge.LMG'),
        u('ge.467'),
        u('ge.447', 2, 'ge.LMG'),
        u('ge.447', 4),
        u('ge.436', 4),
        u('ge.L81'),
        u('ge.L80'),
        u('ge.L70'),
        u('ge.228c', 1, 'ge.AA20L6'),
      ],
      20,
    ),
    force(
      'ridge',
      ge,
      'Grenadier Regiment 765, hill sector',
      area(hill, 'On or east of 41V.'),
      [u('ge.467', 3), u('ge.L81'), u('ge.L61'), u('ge.228c', 1, 'ge.AA20L6')],
      12,
    ),
    force(
      'first',
      br,
      '1st Company',
      area(onMap(boards, rows(41, 'A', 'S')), 'On or west of 41S.'),
      [u('br.458', 2, 'br.LMGf'), u('br.458', 4), u('br.L92'), u('br.L81')],
    ),
    force(
      'third',
      br,
      '3rd Company',
      area(onMap(boards, rows(20, 'U', 'X')), 'Board 20 between U and X inclusive.'),
      [u('br.458', 2, 'br.LMGf'), u('br.458', 2), u('br.L92')],
    ),
    force(
      'taxi',
      br,
      'Motor pool and reserves',
      {
        ...enter(2, 'W', 'From turn 2 at 20A5. All arriving infantry ride as passengers.', [home]),
        orLater: true,
      },
      [
        u('br.458', 2, 'am.MMG'),
        u('br.458', 4, 'br.LMGf'),
        u('br.458', 2),
        u('br.457', 6),
        u('br.L81'),
        u('br.L80', 2),
        u('br.peugeot', 3),
        u('br.ton34', 3),
      ],
    ),
  ],
  victoryText:
    'The Free French win immediately when Germany holds four or fewer buildings on board 20. Otherwise, at game end Germany must hold at most nine there and have no Good Order non-crew MMC on board 41.',
  victory: [
    { ...maximum(4), immediate: true },
    {
      kind: 'all',
      side: br,
      of: [
        maximum(9),
        {
          kind: 'noGoodOrderEnemyIn',
          side: br,
          hexes: north,
          mmcOnly: true,
          excludeCrews: true,
          hexesLabel: 'hexes on board 41',
        },
      ],
    },
  ],
  exits: [{ side: br, hexes: [home, ...returns] }],
  ssr: [
    terrain(
      10,
      stone,
      'Clear 41FF2 and FF3. All buildings are stone. For victory, count each rowhouse hex separately and keep buildings that become rubble.',
    ),
    rule('stream', { depth: 'dry' }, 'The stream on board 41 is dry.'),
    rule(
      'initial-rubble',
      { side: br, count: 5 },
      'Choose five ground-level stone rubble hexes before play. Each must be a building or adjacent to rubble.',
    ),
    rule('falling-rubble-na', {}),
    rule(
      'ammo-shortage',
      { side: ge },
      'The Germans have ammunition shortage. Their guns must start outside buildings.',
    ),
    rule(
      'fortifications',
      {
        side: ge,
        within: town,
        mines: { known: 18, dummies: 3 },
        pillboxes: [{ capacity: 1, ca: 3, nca: 5 }],
      },
      'Place known AP mines, three dummy fields and a 1+3+5 pillbox in the city sector.',
    ),
    rule('no-quarter', { side: br }, 'The Free French have declared No Quarter.'),
    rule(
      'vehicle-shuttle',
      { side: br, force: 'taxi', home, returns },
      'Vehicles leaving through 20A5 can return there next turn. Other marked exits require two turns and cannot be German-controlled. Cargo left aboard is lost. Reload freely offboard and deploy two extra squads per turn. Empty vehicles cannot approach known enemies and are recalled once all personnel arrive.',
    ),
  ],
  balance: [
    {
      side: br,
      text: 'Add a ¾-ton truck.',
      changes: [{ op: 'addUnits', force: 'taxi', def: 'br.ton34', count: 1 }],
    },
    swap(
      ge,
      'first',
      'br.L92',
      'br.L91',
      'Downgrade one French 9-2 of the German player’s choice.',
    ),
  ],
};
