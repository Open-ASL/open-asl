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
  rows,
  NORTH_LEFT,
  hexesWhere,
  swap,
  engineers,
} from './common';
import { buildingAt, buildingHexesOf, parseHex } from '../areas';

const boards = [sheet(6)];
const map = cardMap(boards, NORTH_LEFT);
const hotel = buildingHexesOf('6', '6M5');
const boundary = ['L10', 'D6', 'D5', 'J2', 'J0', 'Q1', 'Q2', 'X5', 'X8', 'T10'];
function point(id: string) {
  const { col, n } = parseHex(id)!;
  return { x: col, y: 2 * n - (col % 2) };
}
const polygon = boundary.map((id) => point('6' + id));
function inside(hex: string) {
  const p = point(hex);
  let inside = false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!,
      b = polygon[(i + 1) % polygon.length]!;
    const cross = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
    if (cross === 0 && (p.x - a.x) * (p.x - b.x) <= 0 && (p.y - a.y) * (p.y - b.y) <= 0)
      return true;
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y))
      inside = !inside;
  }
  return inside;
}
const perimeter = hexesWhere('6', {}).filter((h) => inside(h) && map.distance(h, '6N4') >= 4);
const inner = hexesWhere('6', {}).filter((h) => hotel.some((t) => map.distance(h, t) <= 1));
const entry = enter(1, 'E', 'Turn 1 at 6Y1.', ['6Y1']);
export const PP4: ScenarioDef = {
  ...card(
    4,
    'Peak Hour at the Golf Hotel',
    21,
    4.5,
    boards,
    br,
    ge,
    5,
    3,
    2,
    5,
    'Northeast of Hyères',
  ),
  compass: NORTH_LEFT,
  notes: [
    'The setup instruction names 10N4 on a single-board map. The four-hex exclusion is measured from 6N4 in the hotel.',
  ],
  forces: [
    force(
      'perimeter',
      ge,
      'Outer perimeter',
      area(perimeter, 'Inside or on ' + boundary.join('–') + ', at least four hexes from N4.'),
      [
        u('ge.467', 1, 'ge.HMG'),
        u('ge.467', 2, 'ge.MMG'),
        u('ge.467'),
        u('ge.447', 4),
        u('ge.228c', 1, 'ge.AT75L'),
        u('ge.228c'),
        u('ge.L81'),
        u('ge.L70'),
      ],
      16,
    ),
    force(
      'hotel',
      ge,
      'Hotel garrison',
      area(inner, 'In or next to the hotel.'),
      [
        u('ge.467', 1, 'ge.HMG'),
        u('ge.467'),
        u('ge.447', 2, 'ge.LMG'),
        u('ge.447', 2),
        u('ge.228c', 1, 'ge.AT75L'),
        u('ge.228c'),
        u('ge.L92'),
        u('ge.L61'),
      ],
      8,
    ),
    force(
      'marines',
      br,
      'Marine and Pacific Infantry Battalion',
      area(
        rows(6, 'A', 'I').filter((h) => !perimeter.includes(h)),
        'On or north of row I, outside the German setup zones.',
      ),
      [
        u('br.648', 3, 'br.LMG'),
        u('br.648', 2, 'am.MMG'),
        u('br.648', 4, 'br.LMGf'),
        u('br.648', 3),
        u('br.L91', 2),
        u('br.L102'),
        u('br.L81'),
      ],
    ),
    force('engineers', br, 'Divisional engineers', enter(2, 'W', 'West edge on turn 2.'), [
      u('br.648.ae', 2, 'br.LMG', 'br.DC'),
      u('br.648.ae', 2, 'br.FT'),
      u('br.648.ae', 2, 'br.DC'),
      u('br.L91'),
      u('br.L80'),
    ]),
    force('destroyers', br, '8th African Chasseurs', entry, [u('br.M10GMC', 2)]),
    force(
      'scouts',
      br,
      '1st Naval Fusiliers',
      entry,
      [
        u('br.458'),
        u('br.248h'),
        u('br.L81'),
        u('br.m5', 2),
        u('br.m5mmg'),
        u('br.M3A1SC'),
        u('br.Jeep'),
      ],
      0,
      ['br.al92'],
    ),
  ],
  victoryText:
    'At game end the Free French must control both the hotel at M5 and the other end of the German tunnel.',
  victory: [
    {
      kind: 'controlBuildings',
      side: br,
      atLeast: 1,
      buildings: [buildingAt('6', '6M5')],
      buildingsLabel: 'Golf Hotel',
      tunnelExit: true,
    },
  ],
  ssr: [
    terrain(
      4,
      { grain: 'vineyard' },
      'Vineyards replace grain. Roads are paved and the hotel has a third upper level. Wire cannot block a road.',
    ),
    rule('fortifications', {
      side: ge,
      within: perimeter,
      wire: 12,
      foxholes: 10,
      mines: { factors: 60, at: true },
      withinByKind: {
        wire: perimeter.filter((h) => !map.hex(h)!.features.some((f) => f.startsWith('road:'))),
      },
    }),
    rule(
      'tunnel',
      { side: ge, entrances: hotel },
      'Secretly choose a ground level entrance in the hotel and an exit in concealment terrain outside it. Neither can be destroyed.',
    ),
    rule(
      'hidden-units',
      { side: ge, quota: 2 },
      'The Germans can hide two squad equivalents with accompanying leaders and weapons. They may not deploy.',
    ),
    rule('no-deployment', { side: ge }),
    rule(
      'fanatic',
      { side: ge, leaderDrm: -2 },
      'German personnel are fanatic with a Good Order leader of −2 or better.',
    ),
    rule(
      'no-quarter-na',
      { side: br },
      'The Free French cannot declare No Quarter and may interrogate prisoners.',
    ),
    rule('interrogation', { side: br }),
    engineers,
    rule(
      'armor-assignment',
      { leader: 'br.al92', vehicle: 'br.M3A1SC' },
      'Assign the 9-2 to the M3A1 scout car. Its passenger is a 2-4-8. The M5(MMG) carries a 4-5-8.',
    ),
    rule('starting-passengers', {
      side: br,
      passengers: { 'br.M3A1SC': 'br.248h', 'br.m5mmg': 'br.458' },
    }),
    rule(
      'oba',
      {
        batteries: [
          {
            id: 'hotel',
            side: br,
            caliber: 150,
            wp: true,
            preRegistered: true,
            offboard: { hex: '6A1', level: 3 },
            origins: map.edge('E'),
            assaultWp: { missions: 2, fp: 12 },
          },
        ],
      },
      'Record a level 3 observer on the east edge and one pre-registered hex before German setup. Two automatic-access WP missions each attack at 12 FP before the WP check. No barrage, harassment, rubble, flame or shellholes.',
    ),
  ],
  balance: [
    swap(ge, 'hotel', 'ge.L61', 'ge.L80', 'Replace the 6+1 with an 8-0.'),
    {
      side: br,
      text: 'Add a 4-5-8 to the naval fusiliers.',
      changes: [{ op: 'addUnits', force: 'scouts', def: 'br.458', count: 1 }],
    },
  ],
};
