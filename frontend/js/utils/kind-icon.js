// The icon and colour of a kind of training (owner's pick of 2026-12-22, "colour in measure"): a small tile in the pale
// tone of the kind's colour with the icon in it. Everything around it stays neutral. Icons come from the Tabler sprite.
// Which sport a name means is in the sports list (utils/sports.js); for a name it does not know, the words of the picture on
// Training decide (`sport-art/words.js`).
import { sportByKey, findSport } from './sports.js';
import { sportOf } from '../components/sport-art/words.js';

const ICONS = {
  dance: 'gymnastics', yoga: 'yoga', stretch: 'stretching', walk: 'walk', run: 'run', ride: 'bike', squat: 'barbell',
  swim: 'swimming', row: 'swimming', paddle: 'swimming',
  hike: 'mountain', climb: 'mountain', ski: 'mountain', downhill: 'mountain', snowboard: 'mountain',
  football: 'ball-volleyball', volleyball: 'ball-volleyball', basketball: 'ball-volleyball', handball: 'ball-volleyball',
  rugby: 'ball-volleyball', baseball: 'ball-volleyball', floorball: 'ball-volleyball', tennis: 'ball-volleyball',
  tableTennis: 'ball-volleyball', badminton: 'ball-volleyball',
};
// The picture comes close, its icon would be wrong: no ball in frisbee and on the ice, no mountain on stairs.
const OWN = [[/frisbee|(?<!uni|land|feld)hockey/i, 'user'], [/walk|stair|treppe/i, 'walk']];
const KINDS = { strength: 'barbell', endurance: 'heart-rate-monitor', mobility: 'stretching', other: 'user' };

const iconOf = (text) => (sportByKey(text) ?? findSport(text))?.icon ?? OWN.find(([words]) => words.test(text))?.[1] ?? ICONS[sportOf(text)];

export function iconName({ kind, sport = '', title = '' } = {}) {
  const known = sportByKey(sport);
  if (known?.group === 'Yours') return known.icon; // picked by the user
  if (kind === 'strength' || kind === 'mobility') return KINDS[kind];
  return iconOf(sport) ?? iconOf(title) ?? KINDS[kind] ?? 'dots';
}

export function setIcon(el, item) {
  el.querySelector('use').setAttribute('href', `#i-${iconName(item)}`);
}
