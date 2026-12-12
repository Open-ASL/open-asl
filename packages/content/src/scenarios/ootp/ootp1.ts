import type { ScenarioDef } from '@asl/rules';
import { buildingHexesWhere, edgeHexesWhere, hexesWithin, hexesWhere } from '../areas';


/**
 * OotP1's map: board u (northwest) with letter at right-hand side; hexrows A-S playable.
 * board o (southwest) with letter at left-hand side; hexrows O-GG playable.
 * board t (northeast) with letter at left-hand side; hexrows A-E playable.
 * board x (southeast) with letter at left-hand side; hexrows A-E playable.
 */
const OOTP1_BOARDS: ScenarioDef['boards'] = [
  { board: 'n', position: '0,0', rotation: 180, columns: ['A', 'S'] },
  { board: 'o', position: '0,1', columns: ['O', 'GG'] },
  { board: 't', position: '1,0', columns: ['A', 'E'] },
  { board: 'x', position: '1,1', columns: ['A', 'E'] },
]

/** Group A's entry: the east edge of the playing area */
const OOTP1_E_ENTRY = [...hexesWhere('t', { rows: ['E', 'E']}), ...hexesWhere('x', { rows: ['E', 'E']})];
/** German setup area, boards t and/or x on rows E through I inclusive */
const OOTP1_GE_SETUP = [...hexesWhere('t', { rows: ['B', 'E']}), ...hexesWhere('x', { rows: ['B', 'E']})]; 
/** American setup area, boards n and/or o, all hexrows inclusive */
const OOTP1_AM_SETUP = [...hexesWhere('n', { rows: ['A', 'S']}), ...hexesWhere('o', { rows: ['O', 'GG']})];
/** American reinforcement arrival hexes, board n between nY10 and nU10 inclusive */
const OOTP1_AM_ENTRY = [...hexesWhere('n', { rows: ['S', 'S']}), ...hexesWhere('o', { rows: ['O', 'O']})];
/** German exit locations */
const OOTP1_GE_EXIT = [...hexesWhere('n', { rows: ['S', 'S']}), ...hexesWhere('o', { rows: ['O', 'O']})];
/** German units subject to increased broken side morale level */
const OOTP1_GE_INF = ['ge.467', 'ge.247h', 'ge.447', 'ge.237h', 'ge.436', 'ge.236h'];


/** OotP 1: Goffigon Hold (International Highway east of Rocherather Baracken, December 17, 1944). */
export const OOTP_1: ScenarioDef = {
  id: 'ootp1',
  service: { theatre: 'nw-europe', campaign: 'rhineland'},
  product: 'ootp',
  number: 'OotP1',
  title: 'Goffigon Hold',
  designer: 'horsefield',
  credit: 'Design: horsefield',
  place: 'Near the German Border, east of Rocherather Baracken, Belgium',
  date: '17 December 1944',
  history:
    'Lt. Col. Tuttle, commander of 3rd Battalion, 23rd Infantry Regiment was tasked with forming a backup defensive position for the 3rd Battalion, 393rd Infantry as a German counterattack developed in the Ardennes.  Having left St Vith with only a limited complement of ammunition, and few antitank weapons, conditions were not ideal for a prolonged defense. Tuttle assigned Company I, including the 1st platoon led by 1st Lt. Long H. Goffigon to hold the left flank of the battalion and defend one of two roads running throug the battalion sector. It wasn’t long before 393rd Regiment troops were withdrawing through the battalion position, and not long after that Goffigon noticed troops forming up across the draw in front of his position.',
  aftermath:
    'I Company threw out as much fire as they could, and held off two infantry assaults. However, as German tanks began moving up, without artillery or anti-tank support the company was not able to hold on, and surviving elements withdrew towards Krinkelt. They had held for three hours.',
  victoryText: 'The German player wins at game end if they have exited at least 25 VP off the west edge of the board.',
  photo: { src: 'scenarios/ootp_1.jpg', caption: 'Long H. Goffigon' },
  // A 2x2 grid of boards: n is rotated with letter to left, and uses only rows a-y. All other boards are letter to
  // the left. Board o uses rows I-GG, while t and x use rows A-I. The whole play area is the same as two full boards
  // one above the other. n is NW, o is SW, t is NE and x is SE.
  boards: OOTP1_BOARDS,
  turns: 6,
  halfFinalTurn: false,
  month: 12,
  firstSide: 'am',
  sides: [
    { side: 'ge', name: 'German', nationality: 'ge', elr: 4, setupFirst: true },
    { side: 'am', name: 'American', nationality: 'am', elr: 4 },
  ],
  
  notes: ['Only hexrows A-I of boards t and x playable. Only hexrows A-Y of board n, and hexrows I-GG of board o are playable.'],
  forces: [
    {
      id: 'geA',
      group: 'Elements of panzergrenadier regiment of 12 SS Panzer division',
      side: 'ge',
      units: [
        { def: 'ge.467', count: 1, withSw: ['ge.MMG'] },
        { def: 'ge.467', count: 3, withSw: ['ge.LMG'] },
        { def: 'ge.447', count: 10 },
        { def: 'ge.L91', count: 1 },
        { def: 'ge.L81', count: 1},
        { def: 'ge.L80', count: 2},
        { def: 'ge.L70', count: 1}
      ],
      setup: { kind: 'area', description: 'On boards t and/or x, in hexrows E-I.', hexes: OOTP1_GE_SETUP},
    },
    {
      id: 'ge-t3',
      group: 'Supporting German Armor',
      side: 'ge',
      units: [
        { def: 'ge.pzvg', count: 3},
      ],
      setup: { kind: 'enter', turn: 3, edge: 'E', hexes: OOTP1_E_ENTRY, description: 'Turn 3 reinforcements, arriving from the east edge' },
    },
   
    {
      id: 'amA',
      group: 'Company I, 3rd Battalion, 23rd Infantry Regiment, 2nd Division',
      side: 'am',
      units: [
        { def: 'am.667', count: 2, withSw: ['am.HMG'] },
        { def: 'am.667', count: 4 },
        { def: 'am.666', count: 3 },
     /** { def: 'am.347h', count: 2, withSW: ['am.BAZ44'] },
     *   { def: 'am.347h', count: 1, withSW: ['am.MTR']},       
    */
        { def: 'am.L92', count: 1 },
        { def: 'am.L81', count: 1 },
        { def: 'am.L80', count: 1 }
      ],
      // Turn 1 is a placeholder: the SSR 1 dr gives the turn.
      setup: { kind: 'area', hexes: OOTP1_AM_SETUP, description: 'Setup anywhere on boards n and/or o.' },
    },
    {
      id: 'amB',
      group: 'Elements of 741st Tank Battalion',
      side: 'am',
      units: [
        { def: 'am.M4A3', count: 2},
      ],
      
      setup: { kind: 'enter', turn: 4, edge: 'W', hexes: OOTP1_AM_ENTRY, description: 'Enters on Turn 4 along the west edge of board n.'},
    }, 
  ],
  victory: [{ kind: 'exitVp', side: 'ge', vp: 25, edge: 'W', hexes: OOTP1_GE_EXIT, vehicleVp: { 'ge.pzvg': 8}  }],
  ssr: [
  { module: 'broken-morale', params: { side: 'ge', add: 1, defs: OOTP1_GE_INF, rule:'SSR1'}, text: 'German squads and half-squads have their broken side morale level increased by one.', part: true },
  ],
  balance: [
    { side: 'ge', text: 'Add two 4-6-7 squads to the German at start order of battle.', changes: [{ op: 'addUnits', force: 'geA', def: 'ge.467', count: 2 }] },
    { side: 'am', text: 'Add a 6-6-7 squad to the American at start order of battle.', changes: [{ op: 'addUnits', force: 'amA', def: 'am.667', count: 1 }] },
  ],
};
