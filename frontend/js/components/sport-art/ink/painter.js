// The ink landscape (the owner's pick of 2026-12-24): the person as one stroke of the brush in a landscape of ink, with a
// pale sun behind the hills. The place goes with the sport, everything else stays the same.
import { coarse, paintPerson } from '../brush.js';
import { clearOn, ease, mix } from '../drawing.js';
import { sun } from './sun.js';
import { hills, ridge, slide } from './hills.js';
import { GRASS, MEADOW, REEDS, bamboo, farAway, pines, plants, water } from './plants.js';
import { overhanging, rock } from './rock.js';
import { ice, onSlope, slope, track } from './winter.js';

const PLACES = {
  hills: ['run', 'ride', 'walk', 'inline', 'skateboard', 'skip', 'done', 'unknown', 'empty'], mountains: ['hike'], lake: ['swim', 'row', 'paddle', 'surf'],
  reeds: ['yoga', 'stretch', 'dance', 'rest'], rock: ['climb'], track: ['ski'], slope: ['downhill', 'snowboard'], ice: ['skate'],
  meadow: ['football', 'rugby', 'golf', 'baseball', 'tennis', 'badminton', 'floorball', 'volleyball', 'handball', 'basketball', 'tableTennis'],
}; // everything else, the gym above all, is among bamboo
const placeOf = (name) => Object.keys(PLACES).find((place) => PLACES[place].includes(name)) ?? 'bamboo';
// How fast the land goes by, in units a second; who stays where they are has none.
const PACE = { run: 16, walk: 8, hike: 7, ride: 24, swim: 7, row: 11, paddle: 10, surf: 12, ski: 15, downhill: 22, snowboard: 22, skate: 18, inline: 18, skateboard: 18, rugby: 16 };

// ---- two ranges of hills behind each other

const partner = (colours) => colours.partner;
const near = ({ dark, accent, from, land = accent }) => (dark ? mix(land, from, 0.8) : land);
const pair = (far, front, strong = 1, more) => [hills(far, partner, 0.62 * strong, 54, 3), hills(front, near, 0.6 * strong, 40, 11, more)];
const PINES = [[14, 20], [34, 30], [50, 23], [128, 17], [142, 25], [212, 27], [228, 36], [248, 24], [262, 18], [338, 20], [392, 32], [408, 24], [470, 18], [524, 26], [542, 35], [561, 22], [640, 24], [656, 32], [690, 19]];
const SOFT = pair(ridge([[60, 125, 54], [180, 95, 32], [325, 150, 58], [480, 105, 38], [610, 135, 50]], 116, 0.9), ridge([[20, 130, 34], [170, 150, 44], [390, 170, 30], [560, 140, 48]], 142, 1.2));
const HIGH = pair(ridge([[40, 95, 58], [112, 88, 80], [186, 78, 52], [262, 105, 74], [350, 78, 46], [424, 98, 84], [505, 78, 56], [590, 100, 74], [675, 70, 50]], 120, 1.5, 0.96),
  ridge([[80, 120, 40], [230, 130, 52], [400, 120, 38], [540, 140, 56], [680, 90, 36]], 146, 1.4, 1.1), 1, pines(PINES));
const LOW = pair(ridge([[80, 170, 34], [260, 150, 24], [430, 190, 38], [620, 160, 28]], 124, 0.7), ridge([[150, 210, 20], [420, 220, 26], [640, 160, 18]], 146, 0.8), 0.9);
const VALLEY = pair(ridge([[40, 120, 46], [130, 100, 62], [300, 130, 44], [420, 110, 66], [600, 140, 50]], 132, 1.2, 1),
  ridge([[90, 140, 24], [280, 150, 32], [470, 150, 22], [640, 130, 30]], 158, 1.1), 1, pines([[14, 18], [30, 26], [44, 20], [104, 15], [117, 22]]));
const SHORE = hills(ridge([[70, 130, 34], [210, 110, 22], [350, 150, 38], [520, 130, 26], [650, 110, 32]], 104, 0.8), partner, 0.6, 26, 3);
const OTHER_SHORE = farAway([...REEDS, ...GRASS.map((p) => ({ ...p, x: p.x + 34 }))], -46);
const BESIDE = REEDS.filter((p) => p.x < -185 || p.x > 170); // keeps clear of whoever is in the water

function range(s, [far, front], { drift, way }) { slide(s, far(s), 60 + drift * 0.6 + way * 0.3); slide(s, front(s), drift + way * 0.8); }
function ground(s, { wash }) {
  const left = -s.x / s.k - 6;
  coarse(s, [[left, 4], [left * 0.62, 2.5], [left * 0.25, 3.5], [40, 2.4], [122, 3.4]], (u) => 1 + 1.1 * Math.sin(u * Math.PI), wash, 1, { wet: 0.1, dry: 1.25, hairs: 7, seed: 21 });
}

const PAINT = {
  hills(s, v) { range(s, SOFT, v); ground(s, v); plants(s, GRASS, [v.pale, v.grey, v.grey], v.way * 1.6, v.way ? 1.15 : 0.8); v.person(); },
  mountains(s, v) { range(s, HIGH, v); ground(s, v); v.person(); },
  meadow(s, v) { range(s, LOW, v); ground(s, v); plants(s, MEADOW, [v.pale, v.grey, v.grey], v.way * 1.6, 1); v.person(); },
  bamboo(s, v) { range(s, SOFT, v); bamboo(s, [v.pale, v.grey, v.grey]); ground(s, v); v.person(); },
  reeds(s, v) {
    slide(s, LOW[0](s), 60 + v.drift * 0.6); water(s, [v.grey, v.pale], s.time * 2, -26, -4); ground(s, v); plants(s, REEDS, [v.pale, v.grey, v.deep, v.deep], 0, 0.9); v.person();
  },
  lake(s, v) {
    const { c } = s; const at = 60 + v.drift * 0.5 + v.way * 0.25; slide(s, SHORE(s), at);
    c.save(); c.globalAlpha = 0.22; c.translate(0, 212); c.scale(1, -1); slide(s, SHORE(s), at); c.restore(); // mirrored in the water
    water(s, [v.grey, v.pale], v.way * 1.2 + s.time * 2, -48, 10); plants(s, OTHER_SHORE, [v.grey, v.pale, v.grey], v.way * 0.7, 0.8);
    plants(s, BESIDE, [v.pale, v.grey, v.grey, v.deep], v.way * 1.6, 0.8); v.person();
  },
  rock(s, v) {
    slide(s, VALLEY[0](s), 40 + v.drift * 0.4); slide(s, VALLEY[1](s), 0);
    overhanging(s, () => { rock(s, s.rounds, v); v.person(); });
  },
  track, slope, ice,
};

// How the paint comes: the landscape from the left in the first second, then the person (brush.js).
const COMES = 1.2;
function reveal(s) {
  if (s.time >= COMES) return;
  const { c } = s; const u = ease(s.time / COMES) * 1.4; const edge = c.createLinearGradient(0, 0, s.W, 0);
  edge.addColorStop(Math.min(1, Math.max(0, u - 0.4)), '#000'); edge.addColorStop(Math.min(1, u), '#0000');
  c.save(); c.setTransform(s.scale, 0, 0, s.scale, 0, 0); c.globalCompositeOperation = 'destination-in'; c.fillStyle = edge; c.fillRect(0, 0, s.W, s.H); c.restore();
}

// By day the ground is pale, and so are the second feather colours of most birds: hills, plants and rock take them darker,
// as far as it takes to be seen (2026-12-29; the owner: "contrast is not the best"). By night they shine as they are.
const seen = new WeakMap(); // colours -> the same, clear enough
function clear(colours) {
  if (colours.dark) return colours;
  if (!seen.has(colours)) seen.set(colours, { ...colours, partner: clearOn(colours.paper, colours.partner, 2.3) });
  return seen.get(colours);
}

// { c, W, H, x, ground, k, scale, colours, info, name, time, phase, rounds }: x and ground say where the person stands, k how
// large one is; time in seconds, phase where in the movement (0 to 1), rounds how often it was done. `colours.land` is for a
// person who stands out from everything else. `only` leaves out the person ('place') or everything else ('person', for the
// widget's moving figure).
export function ink(picture, only) {
  const s = { ...picture, colours: clear(picture.colours) };
  const { dark, accent, land = accent, partner: second, from, paper } = s.colours; const tone = (colour, night, day) => (dark ? mix(colour, from, night) : mix(colour, paper, day));
  const v = {
    pale: tone(second, 0.62, 0.92), grey: tone(land, 0.62, 0.72), deep: tone(land, 0.82, 0.88), wash: tone(land, 0.6, 0.62),
    way: s.time * (PACE[s.name] ?? 0), drift: s.time * 1.2,
    person: () => { reveal(s); if (only !== 'place' && !s.info.placeOnly) paintPerson(s); },
    mirrored: () => { if (only !== 'place' && s.time > COMES) paintPerson(s, { bare: true }); },
  };
  const place = placeOf(s.name);
  if (only === 'person') { if (place === 'slope') onSlope(s, () => paintPerson(s)); else paintPerson(s); return; }
  if (!s.info.sunless) sun(s, place === 'rock' ? -78 : -44); // beside the person, never behind the head like a halo; the rock is on the right
  PAINT[place](s, v);
}
