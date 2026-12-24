// Where each sport of the flat landscape takes place: two or three quiet things that say at once where we are. A sport that
// moves along has pieces that pass by (far, mid, near and the floor, slower the farther away); the others stand in one
// picture (`still`).
import { disk, mix } from '../drawing.js';
import { WHITE } from './palette.js';
import {
  TILE, area, bench, box, dumbbells, fence, floodlight, flower, goal, ground, hall, hill, hills, hoop, lamp, line, mound, mountains, net, oval, pines,
  roundWindow, shaded, sky, stand, stones, town, trees, wall, windows,
} from './scenery.js';

// ---- sports that move along

const PEAKS = [[0, 26], [60, 72], [104, 40], [168, 90], [230, 40], [290, 68], [350, 36], [420, 82], [476, 40], [520, 26]];
const snowyPines = (s) => {
  const { p } = s; hill(s, 0, 12, 9, 2, 1.4, mix(p.snow, p.land(0.14), 0.62));
  pines(s, [[36, 46], [62, 34], [170, 52], [196, 38], [318, 44], [430, 54], [454, 36]], 0.38, 5, p.snow);
};
const park = (s) => { hill(s, 0.2, 10, 7, 3, 1); trees(s, [[40, 44], [70, 32], [196, 48], [318, 36], [344, 46], [452, 40]], 0.3, 5); };
const peaks = (s) => mountains(s, 0.13, 4, [[0, 40], [54, 92], [92, 62], [150, 118], [214, 58], [262, 88], [306, 60], [372, 108], [436, 50], [480, 70], [520, 40]]);
const shore = (s) => { hill(s, 0.22, 6, 5, 3, 1); pines(s, [[24, 26], [42, 34], [200, 24], [214, 32], [230, 22], [396, 30]], 0.32, 3); };
const farShore = (s) => hill(s, 0.12, 20, 14, 2, 0.4);
const buoys = ({ c, p, g }) => { c.fillStyle = p.pop; for (let x = 40; x < TILE; x += 130) disk(c, [x, g + 14], 3.4); };

const slope = {
  far: (s) => mountains(s, 0.12, 16, PEAKS, s.p.snow),
  mid(s) { // a chair lift over the pines
    const { c, p, g } = s; snowyPines(s); const k = p.land(0.46);
    line(c, k, 1.2, [0, g - 104], [TILE, g - 104]); line(c, k, 3.4, [130, g - 8], [130, g - 108]); line(c, k, 3, [120, g - 106], [140, g - 106]);
    for (const x of [40, 230, 420]) { line(c, k, 1.6, [x, g - 104], [x, g - 84]); line(c, k, 2.6, [x - 8, g - 90], [x - 8, g - 80], [x + 7, g - 80]); }
  },
  near: ({ c, p, g }) => { for (const x of [90, 350]) line(c, p.pop, 2.4, [x, g + 3], [x, g - 20]); },
  floor: 'snow',
};
const rink = {
  far: (s) => trees(s, [[30, 52], [66, 40], [180, 56], [220, 42], [330, 54], [372, 40], [470, 50]], 0.14, 28),
  mid({ c, p, g }) { // the boards, and lights on a line above them
    c.fillStyle = p.pale(0.75); c.fillRect(0, g - 36, TILE, 34); c.fillStyle = p.pop; c.fillRect(0, g - 38, TILE, 3.6); c.fillStyle = p.land(0.4); c.fillRect(0, g - 6, TILE, 4);
    c.fillStyle = p.land(0.24); for (let x = 20; x < TILE; x += 104) c.fillRect(x, g - 34, 1.6, 28);
    c.strokeStyle = p.land(0.44); c.lineWidth = 1.2; c.beginPath(); for (let x = 0; x < TILE; x += 104) { c.moveTo(x, g - 100); c.quadraticCurveTo(x + 52, g - 84, x + 104, g - 100); } c.stroke();
    c.fillStyle = p.pop; for (let x = 0; x < TILE; x += 104) for (const [d, y] of [[13, 93.5], [39, 89.5], [65, 89.5], [91, 93.5]]) disk(c, [x + d, g - y], 2.7);
  },
  floor: 'ice',
};
const pool = {
  far({ c, p, g }) { // the windows of the indoor pool
    c.fillStyle = p.land(0.1); c.fillRect(0, 0, TILE, g); c.fillStyle = shaded(c, 22, 88, p.sky[0], p.dark ? p.sky[1] : WHITE); for (let i = 0; i < 8; i += 1) box(c, i * 65 + 5, 22, 55, 66, 3);
  },
  mid({ c, p, g }) { // starting blocks on the tiled edge
    c.fillStyle = p.land(0.2); c.fillRect(0, g - 44, TILE, 30); c.fillStyle = p.pale(0.7); c.fillRect(0, g - 28, TILE, 14); c.fillStyle = p.land(0.24); for (let x = 0; x < TILE; x += 13) c.fillRect(x, g - 28, 0.9, 12);
    c.fillStyle = p.land(0.46); for (const x of [70, 200, 330, 460]) { box(c, x, g - 46, 22, 4, 1.6); box(c, x + 8, g - 44, 7, 17, 1); }
    c.fillStyle = mix(p.water, p.paper, 0.6); c.fillRect(0, g - 16, TILE, 40);
  },
  near({ c, p, g }) { for (let x = 0; x < TILE; x += 10) { c.fillStyle = (x / 10) % 4 < 2 ? p.pop : WHITE; box(c, x, g + 12, 8.4, 4.4, 2.2); } }, // the lane
  floor: 'water',
};

const promenade = { far: town, mid: park, near: (s) => { lamp(s, 128); lamp(s, 388); }, floor: 'path' };

// ---- sports that stay where they are

const gym = (more) => ({ still(s) { wall(s); windows(s, 150, 24, 190, 92, 3); dumbbells(s, 22); more?.(s); ground(s, 0.34); } });
const beam = ({ c, p }, x, y, half, low) => area(c, shaded(c, 0, low, p.sun + (p.dark ? '50' : 'cc'), p.sun + (p.dark ? '18' : '50')), [x - half, y], [x + half, y], [x + 66, low], [x - 66, low]);

const STILL = {
  squat: gym(({ c, p, g, x }) => { // the rack behind the bar
    const k = p.land(0.46); line(c, k, 4, [x - 34, g], [x - 34, g - 126], [x + 26, g - 126], [x + 26, g]); for (const d of [-34, 26]) line(c, p.pop, 3, [x + d, g - 84], [x + d + 7, g - 84]);
  }),
  lift: gym(),
  sportsHall: { still(s) { // wall bars and a box with a ball
    const { c, p, g } = s; hall(s); c.fillStyle = p.land(0.34); for (const x of [26, 74]) box(c, x, g - 98, 4, 98, 1); for (let i = 0; i < 9; i += 1) line(c, p.land(0.42), 2.4, [30, g - 92 + i * 10], [74, g - 92 + i * 10]);
    c.fillStyle = p.land(0.4); box(c, 102, g - 26, 38, 26, 3); c.fillStyle = p.land(0.56); disk(c, [121, g - 35], 9);
  } },
  yoga: { still(s) { wall(s); roundWindow(s); ground(s, 0.3); flower(s, 46, 1.25); } },
  stretch: { still(s) {
    const { c, p, g } = s; wall(s); windows(s, 140, 20, 200, 104, 2); flower(s, 44, 1.35); c.fillStyle = p.land(0.42); box(c, 78, g - 11, 34, 11, 5.5); c.fillStyle = p.land(0.26); disk(c, [106.5, g - 5.5], 3.2); ground(s, 0.3);
  } },
  stage: { still(s) { // a stage with its curtains and one light
    const { c, p, g, W, H, x } = s; c.fillStyle = p.land(p.dark ? 0.22 : 0.16); c.fillRect(0, 0, W, H); beam(s, x, -4, 14, g + 4); ground(s, 0.38); c.fillStyle = p.sun + (p.dark ? '40' : '99'); oval(c, x, g + 5, 66, 6.5);
    for (const [edge, d] of [[-6, 1], [W + 6, -1]]) for (let i = 0; i < 5; i += 1) {
      const a = edge + d * i * 13; c.fillStyle = p.land(i % 2 ? 0.46 : 0.54); c.beginPath(); c.moveTo(a, -4); c.lineTo(a + d * 14, -4);
      c.quadraticCurveTo(a + d * (12 - i * 1.4), g * 0.55, a + d * (13.6 - i * 4.6), g + 1); c.lineTo(a - d * i * 4.4, g + 1); c.quadraticCurveTo(a - d * i * 1.2, g * 0.55, a, -4); c.fill();
    }
  } },
  ring: { still(s) { // the ropes of a boxing ring and a punching bag
    const { c, p, g, W, x } = s; wall(s); beam(s, x, 10, 16, g); c.fillStyle = p.land(0.5); box(c, x - 19, 4, 38, 7, 3); line(c, p.land(0.5), 1.6, [62, 0], [62, 42]);
    c.fillStyle = p.land(0.46); box(c, 48, 40, 28, 70, 12); c.fillStyle = p.land(0.32); c.fillRect(48, 60, 28, 5); ground(s, 0.36);
    for (const [y, colour] of [[-74, p.pop], [-54, p.pale()], [-34, p.pop]]) line(c, colour, 2.4, [118, g + y], [W + 10, g + y]); c.fillStyle = p.land(0.56); for (const a of [118, W - 8]) box(c, a - 4, g - 84, 8, 84, 3);
  } },
  rock: { still(s) { // high above a valley; the rock itself passes by (climb.js)
    const { c, p, g, W, H, x } = s; const at = (list) => list.map(([a, up]) => [a - 236 + x, g - up]); sky(s, [x - 102, g - 98, 30], H);
    area(c, p.land(0.1), [-10, g - 30], ...at([[-10, 36], [26, 62], [48, 46], [84, 78], [112, 52], [138, 66], [176, 38], [214, 58]]), [W, g - 30], [W, H], [-10, H]);
    area(c, p.land(0.17), [-10, g - 8], ...at([[-10, 12], [30, 30], [66, 18], [104, 38], [150, 14], [196, 28]]), [W, g - 6], [W, H], [-10, H]);
    c.fillStyle = p.land(0.26); c.beginPath(); c.moveTo(-10, g + 4); c.quadraticCurveTo(x - 166, g - 12, x - 86, g + 2); c.quadraticCurveTo(x - 16, g + 10, W, g); c.lineTo(W, H); c.lineTo(-10, H); c.fill();
    for (const [a, h] of [[14, 9], [22, 12], [31, 8], [58, 10], [66, 13], [73, 9], [112, 8], [119, 11], [150, 9], [158, 12], [166, 8]]) { const [b, y] = [a - 236 + x, g + 4 + Math.sin(a / 40) * 1.5]; area(c, p.land(0.4), [b - h * 0.32, y], [b, y - h], [b + h * 0.32, y]); }
  } },
  footballPitch: { still(s) {
    const { c, p, g, W, x } = s; sky(s); floodlight(s, x - 196, 34); floodlight(s, x - 86, 44); stand(s, 46, 34); c.fillStyle = p.land(0.42); c.fillRect(0, g - 13, W, 13);
    ground(s, 0.3); c.fillStyle = p.pale(0.7); c.fillRect(0, g + 6, W, 1.8); goal(s, x + 76, 66, p.pale());
  } },
  basketball: { still(s) { hall(s); hoop(s, s.x + 73); } },
  beach: { still(s) {
    const { c, p, g, W, H, x } = s; sky(s); c.fillStyle = p.water; c.fillRect(0, g - 40, W, 44); c.fillStyle = mix(WHITE, p.water, 0.3); for (const [a, y, w] of [[20, 30, 30], [92, 22, 40], [150, 32, 22], [286, 28, 30]]) box(c, a, g - y, w, 1.6, 1);
    c.fillStyle = p.dark ? p.land(0.42) : mix(p.land(0.12), WHITE, 0.62); c.beginPath(); c.moveTo(-10, g - 10); c.quadraticCurveTo(120, g - 20, W + 10, g - 7); c.lineTo(W + 10, H + 20); c.lineTo(-10, H + 20); c.fill();
    line(c, p.land(0.46), 2.6, [58, g - 6], [66, g - 62]); c.fillStyle = p.pop; c.beginPath(); c.moveTo(36, g - 58); c.quadraticCurveTo(68, g - 92, 98, g - 50); c.quadraticCurveTo(66, g - 64, 36, g - 58); c.fill(); net(s, x + 80, 74, 44, p.land(0.5));
  } },
  handball: { still(s) { hall(s); goal(s, s.x + 78, 62, s.p.pale(), true); } },
  floorball: { still(s) {
    const { c, p, g, W, x } = s; hall(s); c.fillStyle = p.pale(0.8); c.fillRect(0, g - 25, W, 22); c.fillStyle = p.pop; c.fillRect(0, g - 26, W, 3); c.fillStyle = p.land(0.3); for (let a = 30; a < W; a += 74) c.fillRect(a, g - 23, 1.4, 20); goal(s, x + 88, 42, p.pop);
  } },
  tennis: { still(s) {
    const { c, p, g, W, x } = s; sky(s); hills(s); trees(s, [[30, 42], [62, 34], [128, 40], [330, 38]]); fence(s, 52); ground(s, 0.36); c.fillStyle = p.pale(0.8); c.fillRect(0, g + 6, W, 1.8); net(s, x + 90, 33, 2, p.land(0.56));
  } },
  badminton: { still(s) { hall(s); net(s, s.x + 86, 60, 34, s.p.land(0.56)); } },
  tableTennis: { still(s) { // a lamp over the table
    const { c, p, x } = s; wall(s); windows(s, x - 86, 24, 96, 82, 2); flower(s, 44, 1.3); const a = x + 76; line(c, p.land(0.5), 1.6, [a, 0], [a, 26]); area(c, p.land(0.5), [a - 8, 25], [a + 8, 25], [a + 22, 42], [a - 22, 42]);
    area(c, p.sun + (p.dark ? '22' : '88'), [a - 22, 42], [a + 22, 42], [a + 40, 108], [a - 40, 108]); ground(s, 0.34);
  } },
  golf: { still(s) {
    const { c, p, g, x } = s; sky(s); hills(s, 1.3); trees(s, [[24, 44], [48, 34], [120, 40], [150, 32]]); ground(s, 0.3); const a = x + 88; c.fillStyle = p.land(0.26); mound(c, a, g + 1, 58, 9);
    line(c, p.pale(), 2, [a, g - 8], [a, g - 56]); area(c, p.pop, [a + 1, g - 56], [a + 22, g - 49], [a + 1, g - 42]); c.fillStyle = p.pale(0.7); oval(c, 80, g + 7, 34, 4);
  } },
  baseball: { still(s) {
    const { c, p, g, W, x } = s; sky(s); floodlight(s, x - 202, 34); floodlight(s, x + 94, 38); stand(s, 48, 28); c.fillStyle = p.land(0.46); c.fillRect(0, g - 21, W, 21); c.fillStyle = p.pop; c.fillRect(0, g - 22, W, 2.6);
    ground(s, 0.3); c.fillStyle = p.land(0.14); oval(c, x, g + 6, 84, 8); area(c, p.pale(), [x + 30, g + 2], [x + 44, g + 2], [x + 48, g + 5], [x + 37, g + 8], [x + 26, g + 5]);
  } },
  meadow: { still(s) { sky(s); hills(s); trees(s, [[36, 54], [66, 40], [330, 48]]); ground(s, 0.28); stones(s, [[110, 5], [124, 7], [300, 5]], 0.4, 1.5); } },
  garden: { still(s) { // where the hammock hangs
    sky(s); hill(s, 0.1, 26, 17, 2); hill(s, 0.2, 9, 9, 3, 1); trees(s, [[40, 40], [66, 30]], 0.32, 6); ground(s, 0.3); stones(s, [[20, 6], [120, 7], [138, 5]], 0.42, 1.5);
  } },
  finish: { still(s) { // under the banner of the finishing line
    const { c, p, g, x } = s; sky(s); hills(s); trees(s, [[34, 48], [64, 36], [96, 42]]); ground(s, 0.34); c.fillStyle = p.land(0.5); for (const d of [-74, 82]) box(c, x + d, g - 142, 5, 142, 2);
    c.fillStyle = p.near.shirt; box(c, x - 78, g - 150, 169, 20, 4); c.fillStyle = p.pale(); for (let i = 0; i < 20; i += 1) for (const r of [0, 1]) if ((i + r) % 2) c.fillRect(x - 76 + i * 8.2, g - 146 + r * 6, 8.2, 6);
    c.fillStyle = p.pale(0.8); c.fillRect(x - 74, g + 4, 161, 3);
  } },
};

export const PLACES = {
  ...STILL, promenade, rink, pool, slope,
  walk: {
    far: (s) => hill(s, 0.1, 26, 17, 2), mid(s) { hill(s, 0.2, 9, 9, 3, 1); trees(s, [[40, 40], [66, 30], [186, 46], [300, 34], [322, 44], [440, 38]], 0.32, 6); }, floor: 'path',
    near: (s) => { bench(s, 96); lamp(s, 80, 66); bench(s, 356); lamp(s, 408, 66); },
  },
  road: {
    far: (s) => mountains(s, 0.14, 14, [[0, 30], [44, 66], [84, 38], [130, 84], [190, 34], [246, 62], [286, 44], [340, 78], [400, 32], [456, 56], [520, 30]]),
    mid: (s) => { hill(s, 0.24, 11, 10, 2, 2); pines(s, [[60, 24], [76, 32], [92, 22], [258, 28], [400, 34], [420, 24]], 0.36, 6); },
    near: ({ c, p, g }) => { for (let x = 30; x < TILE; x += 104) { c.fillStyle = p.land(0.5); box(c, x, g - 11, 3.4, 12, 1.4); c.fillStyle = p.pop; c.fillRect(x, g - 9, 3.4, 2.6); } },
    floor: 'road',
  },
  trail: {
    far: peaks, mid: (s) => { hill(s, 0.25, 6, 9, 2, 0.6); pines(s, [[30, 34], [48, 46], [70, 32], [196, 40], [330, 50], [350, 36], [372, 44], [470, 38]], 0.36, -1); },
    near: (s) => stones(s, [[70, 5], [84, 3.4], [230, 6], [380, 4.4], [395, 6]], 0.55), floor: 'path',
  },
  track: { far: slope.far, mid: snowyPines, floor: 'snow' },
  rugbyPitch: {
    far: (s) => stand({ ...s, W: TILE }, 52, 36),
    mid({ c, p, g }) { c.fillStyle = p.land(0.42); c.fillRect(0, g - 17, TILE, 17); for (const x of [120, 400]) { for (const d of [0, 40]) line(c, p.pale(), 2.8, [x + d, g], [x + d, g - 112]); line(c, p.pale(), 2.8, [x, g - 50], [x + 40, g - 50]); } },
    near: ({ c, p, g }) => { for (const x of [60, 320]) area(c, p.pale(0.8), [x, g + 1], [x + 4, g + 1], [x - 6, g + 22], [x - 12, g + 22]); }, floor: 'grass',
  },
  lake: { far: farShore, mid: shore, near: buoys, floor: 'water' },
  sea: { far: farShore, mid: (s) => hill(s, 0.2, 5, 5, 3, 1), floor: 'water' },
  river: {
    far: peaks, mid: (s) => { hill(s, 0.24, 5, 6, 3, 1); pines(s, [[30, 34], [52, 44], [250, 36], [270, 28], [420, 40]], 0.34, 3); },
    near({ c, p, g }) { // bulrushes
      for (const x of [120, 380]) for (const [d, h, q] of [[0, 17, -2], [6, 22, 1], [12, 15, 3], [18, 19, 4]]) {
        line(c, p.land(0.5), 1.8, [x + d, g + 18], [x + d + q, g + 18 - h]); if (d % 12) line(c, p.land(0.6), 4, [x + d + q, g + 18 - h], [x + d + q * 0.8, g + 27 - h]);
      }
    },
    floor: 'water',
  },
};
