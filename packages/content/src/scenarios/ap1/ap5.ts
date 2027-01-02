import type { ScenarioDef } from '@asl/rules';
import { boardHexes } from '../../maps';
import { buildingsWhere, hexesWhere, parseHex } from '../areas';
import { cardMap, NORTH_LEFT } from '../classic/common';
import { area, card, enter, integrity, kindlingNA, onMap, unit } from './common';

const boards: ScenarioDef['boards'] = [
  { board: '43', position: '0,0' },
  { board: '38', position: '0,1' },
];
const map = cardMap(boards, NORTH_LEFT);
const zone = { rows: ['D', 'Z'] as [string, string] };
const buildings = boards.flatMap(({ board }) => {
  const huts = new Set(
    Object.values(boardHexes(board))
      .filter((h) => h.terrain === 'building-wood' && (h.buildings ?? 0) >= 2 && !h.partialBuilding)
      .map((h) => h.buildingId),
  );
  return buildingsWhere(board, zone).filter((id) => !huts.has(id));
});
const initial = map.edge('S,E').filter((h) => {
  const p = parseHex(h)!;
  return p.board === '43' && p.col >= 17 && p.n <= 6;
});
const exits = map.edge('W,N').filter((h) => {
  const p = parseHex(h)!;
  return p.board === '38' && p.col <= 9 && p.n >= 5;
});
export const AP5: ScenarioDef = {
  ...card(5, 'Invisible Foes', 'Pete Shelling', 'Near Davao, Mindanao, Philippines', '5 May 1945', 5, 8.5, 'moderate'),
  service: { theatre: 'pacific' },
  boards,
  compass: NORTH_LEFT,
  firstSide: 'am',
  sides: [
    { side: 'ja', nationality: 'ja', name: 'Japanese', setupFirst: true, elr: 3, san: 5 },
    { side: 'am', nationality: 'am', name: 'Allies', elr: 3, san: 4 },
  ],
  forces: [
    {
      id: 'ja',
      side: 'ja',
      group: '100th Infantry Division',
      concealment: 12,
      units: [
        unit('ja.447', 1, 'ja.HMG'),
        unit('ja.447', 2, 'ja.MMG'),
        unit('ja.447', 3, 'ja.LMG'),
        unit('ja.447', 2, 'ja.DC'),
        unit('ja.347', 2, 'ja.MTR'),
        unit('ja.347', 6),
        unit('ja.228c', 1, 'ja.AT47L'),
        unit('ja.228c', 1, 'ja.INF70s'),
        unit('ja.228c', 1, 'ja.AA20L'),
        unit('ja.228c', 3),
        unit('ja.L91'),
        unit('ja.L90'),
        unit('ja.L8p1', 2),
      ],
      setup: area(
        onMap(
          boards,
          boards.flatMap((b) => hexesWhere(b.board, zone)),
        ),
        'Set up on either board from D through Z.',
      ),
    },
    {
      id: 'am',
      side: 'am',
      group: '21st Infantry Regiment',
      units: [
        unit('am.667', 2, 'am.MMG'),
        unit('am.667', 2, 'am.DC'),
        unit('am.667', 2, 'am.BAZ45'),
        unit('am.666', 9),
        unit('am.L92'),
        unit('am.L81'),
        unit('am.L80'),
        unit('am.L70'),
        unit('am.M4105'),
        unit('am.M5A1'),
      ],
      setup: enter(1, 'S,E', 'Enter on board 43 between GG6 and Q1.', initial),
    },
    {
      id: 'convoy',
      side: 'am',
      group: '21st Infantry supply column',
      units: [unit('am.666', 2), unit('am.L70'), unit('am.M3ht', 2), unit('am.ton34', 6)],
      setup: {
        ...enter(
          2,
          'S',
          'Enter south of board 38 with half movement.',
          map.edge('S').filter((h) => h.startsWith('38')),
        ),
        mpSpent: 'half',
        mfSpent: 2,
        leaderMfSpent: 3,
      },
    },
    {
      id: 'guerrillas',
      side: 'am',
      group: '107th Guerrilla Division',
      units: [unit('pa.337', 2, 'ja.LMG'), unit('pa.337', 7), unit('pa.L91'), unit('pa.L80')],
      setup: enter(2, 'N', 'Enter from the north on either board.'),
    },
  ],
  victoryText:
    'The Allies win immediately for 50 American VP exited between 38I10 and 38A5, with each truck worth five. They can also win at game end by holding every non-hut building in the Japanese setup area.',
  victory: [
    { kind: 'exitVp', side: 'am', vp: 50, immediate: true, edge: 'W,N', hexes: exits, nationality: 'am', vehicleVp: { 'am.ton34': 5 } },
    {
      kind: 'controlBuildings',
      side: 'am',
      buildings,
      atLeast: buildings.length,
      buildingsLabel: 'non-hut buildings in the Japanese setup area',
    },
  ],
  ssr: [
    { module: 'weather-rule', text: 'Moderate EC and calm wind at start.' },
    kindlingNA,
    {
      module: 'pto-terrain',
      params: { roads: true, minimumRoadMp: 1 },
      text: 'Use PTO terrain with roads in play. Road entry costs at least one MP.',
    },
    {
      module: 'redraw-terrain',
      params: { board: '43', terrain: { kunai: 'hemp' } },
      text: 'Board 43 fields are hemp plantations. Entry costs 3 MF or 2 for partisans. TEM is +1 even against HE, indirect fire and DC.',
    },
    {
      module: 'fortifications',
      params: { side: 'ja', foxholes: 6, pillboxes: Array.from({ length: 4 }, () => ({ capacity: 1, ca: 3, nca: 5 })) },
      part: true,
    },
    { module: 'hidden-units', params: { side: 'ja', quota: 2, inConcealmentTerrain: true }, part: true },
    { module: 'setup-rule', params: { loadedTrucks: ['am.ton34'] }, text: 'The supply trucks have no spare portage capacity.' },
    {
      module: 'ammo-shortage',
      params: { side: 'am', nationality: 'pa' },
      text: 'Only the guerrillas suffer Ammunition Shortage. They may not Deploy, entrench or form multi-Location Fire Groups.',
    },
    {
      module: 'captured-use-exempt',
      params: { side: 'am', nationality: 'pa', defs: ['ja.LMG', 'am.LMG', 'am.MMG', 'am.HMG', 'am.HMG50'] },
      text: 'Partisans may use Japanese LMG and US MG without captured weapon penalties.',
    },
    // G1.621 applies to both sides from June 1942.
    { module: 'no-quarter', params: { side: 'ja' }, part: true },
    { module: 'no-quarter', params: { side: 'am' }, part: true },
    integrity({ ja: 244, am: 183 }, { am: ['am'] }),
  ],
  balance: [
    { side: 'ja', text: 'Allow one more squad equivalent to use HIP.', changes: [{ op: 'patchSsr', index: 5, params: { quota: 3 } }] },
    {
      side: 'am',
      text: 'Add an 8-0 and a flamethrower to the initial group.',
      changes: [
        { op: 'addUnits', force: 'am', def: 'am.L80', count: 1 },
        { op: 'addUnits', force: 'am', def: 'am.FT', count: 1 },
      ],
    },
  ],
};
