import type { ScenarioDef } from '@asl/rules';
import { card, enter, kindlingNA, unit } from './common';
export const AP7: ScenarioDef = {
  ...card(7, 'Directive Number Three', 'Bill Sisler', 'Near Dubno, Russia', '27 June 1941', 6, 6),
  service: { theatre: 'eastern-front' },
  boards: [
    { board: '16', position: '0,0' },
    { board: '43', position: '0,1' },
    { board: '33', position: '0,2', rotation: 180 },
  ],
  weather: { wind: { from: 'NW', force: 'breeze' } },
  firstSide: 'ru',
  firstSideRoll: true,
  sides: [
    { side: 'ru', nationality: 'ru', name: 'Russian', elr: 3, san: 0 },
    { side: 'ge', nationality: 'ge', name: 'German', elr: 4, san: 0 },
  ],
  forces: [
    {
      id: 'ru',
      side: 'ru',
      group: 'Mobile Group Popiel',
      units: [
        unit('ru.447', 1, 'ru.LMG'),
        unit('ru.447', 5),
        unit('ru.L81'),
        unit('ru.T34M40', 3),
        unit('ru.BT7M37', 6),
        unit('ru.BT7A', 2),
        unit('ru.BT5M34', 2),
        unit('ru.T60M40', 2),
        unit('ru.T35', 3),
        unit('ru.ba20'),
        unit('x.sidecar3'),
        unit('x.cycle3', 5),
      ],
      setup: { ...enter(1, 'S', 'Enter along the south edge of board 33. All personnel enter as PRC.'), mpSpent: 'half' },
    },
    {
      id: 'ge',
      side: 'ge',
      group: 'Panzer Division 16',
      armorLeaders: ['ge.al81'],
      units: [
        unit('ge.468', 1, 'ge.LMG'),
        unit('ge.468', 3),
        unit('ge.L91'),
        unit('ge.pzivd', 2),
        unit('ge.pziiih', 3),
        unit('ge.pz38ta', 2),
        unit('ge.pz38te'),
        unit('ge.pziif', 6),
        unit('ge.spw2511', 2),
        unit('x.cycle3', 4),
      ],
      setup: { ...enter(1, 'N', 'Enter along the north edge of board 16. All personnel enter as PRC.'), mpSpent: 'half' },
    },
  ],
  victoryText: 'Russia wins immediately with 65 combined CVP and VP exited north. Prisoners count once.',
  victory: [{ kind: 'exitVp', side: 'ru', edge: 'N', vp: 65, casualties: 'enemy', singlePrisoners: true, immediate: true }],
  ssr: [
    {
      module: 'weather-rule',
      params: { minimumRoadMp: 1 },
      text: 'Dry EC with a mild breeze from the northwest. Road entry costs at least 1 MP.',
    },
    kindlingNA,
    {
      module: 'screened-entry',
      text: 'Both sides set up for entry in secret. The riders mount their motorcycles and halftracks for a preliminary half-MP move. After both groups enter, roll for the first side.',
    },
  ],
  balance: [
    { side: 'ru', text: 'Reduce the target to 60 VP.', changes: [{ op: 'patchVictory', index: 0, params: { vp: 60 } }] },
    { side: 'ge', text: 'Add a PzKpfw IIIH.', changes: [{ op: 'addUnits', force: 'ge', def: 'ge.pziiih', count: 1 }] },
  ],
};
