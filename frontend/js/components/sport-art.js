// The picture on Training's hero card: today's sport as a small moving scene (one figure of soft tapered limbs before
// a landscape or in a gym, with the sun or the moon of the hour). Drawn from joint angles, so every sport shares one figure and takes the theme's colours. It rests
// while it is out of sight and stands still with reduced motion. scene(): which one fits a session, null for none.

const NS = 'http://www.w3.org/2000/svg';
const GROUND = 150;
const rad = (deg) => (deg * Math.PI) / 180;
const f = (n) => n.toFixed(1);
// A point `length` away; 0 degrees hangs down, positive turns forward (to the right).
const from = ([x, y], deg, length) => [x + Math.sin(rad(deg)) * length, y + Math.cos(rad(deg)) * length];

// A limb: two circles and the straight skin around them.
function limb([ax, ay], ar, [bx, by], br) {
  const d = Math.hypot(bx - ax, by - ay) || 1;
  const along = Math.atan2(by - ay, bx - ax);
  const turn = Math.acos(Math.max(-1, Math.min(1, (ar - br) / d)));
  const at = (x, y, r, a) => `${f(x + Math.cos(a) * r)} ${f(y + Math.sin(a) * r)}`;
  return `M${at(ax, ay, ar, along + turn)}A${ar} ${ar} 0 ${turn < Math.PI / 2 ? 1 : 0} 1 ${at(ax, ay, ar, along - turn)}`
    + `L${at(bx, by, br, along - turn)}A${br} ${br} 0 ${turn < Math.PI / 2 ? 0 : 1} 1 ${at(bx, by, br, along + turn)}Z`;
}
// The joint between two ends (knee, elbow): `side` 1 or -1 says to which side it bends.
function bend([ax, ay], [bx, by], one, two, side) {
  const d = Math.min(Math.hypot(bx - ax, by - ay), one + two - 0.01);
  const a = Math.atan2(by - ay, bx - ax) + side * Math.acos((one * one + d * d - two * two) / (2 * one * d));
  return [ax + Math.cos(a) * one, ay + Math.sin(a) * one];
}
const ball = ([x, y], r) => `M${f(x - r)} ${f(y)}a${r} ${r} 0 1 1 ${2 * r} 0a${r} ${r} 0 1 1 ${-2 * r} 0Z`;

const THIGH = 29; const SHIN = 28; const TORSO = 33; const UPPER = 18; const FORE = 17;
const mid = ([ax, ay], [bx, by], part) => [ax + (bx - ax) * part, ay + (by - ay) * part];
const leg = (hip, knee, ankle, toe) => ({
  skin: limb(hip, 7, knee, 5) + limb(knee, 5, ankle, 3.2),
  shorts: limb(hip, 8, mid(hip, knee, 0.62), 7),
  shoe: limb(mid(ankle, toe, -0.12), 3.7, toe, 2.7),
});
const arm = (shoulder, elbow, hand) => limb(shoulder, 4.8, elbow, 3.6) + limb(elbow, 3.6, hand, 2.9);
const trunk = (hip, shoulder) => limb(hip, 7.8, shoulder, 8.6);
const sleeve = (shoulder, elbow) => limb(shoulder, 5.8, mid(shoulder, elbow, 0.5), 5.2);
// Short hair: the upper part of the head; `look` is where the face points (0 = to the right, null = at us).
function hair([x, y], look) {
  const a = look === null ? -90 : look - 118; const w = look === null ? 82 : 92; const R = 9.6;
  const p = (deg) => `${f(x + Math.cos(rad(deg)) * R)} ${f(y + Math.sin(rad(deg)) * R)}`;
  return `M${p(a - w)}A${R} ${R} 0 0 1 ${p(a + w)}Q${f(x + Math.cos(rad(a)) * 2)} ${f(y + Math.sin(rad(a)) * 2)} ${p(a - w)}Z`;
}
const HEAD = 8.6;

// Seen from the side, on the move: `stride` is how far the legs swing.
function stepping(t, { stride, lift, lean, bob, elbow, pack }) {
  const side = (p) => {
    const thigh = lean * 0.9 + stride * Math.sin(p);
    const knee = 8 + lift * Math.max(0, Math.cos(p + 0.45)) ** 1.4;
    return { thigh, knee };
  };
  const p = t * Math.PI * 2;
  const low = [side(p), side(p + Math.PI)];
  const reach = Math.max(...low.map(({ thigh, knee }) => THIGH * Math.cos(rad(thigh)) + SHIN * Math.cos(rad(thigh - knee))));
  const hip = [0, GROUND - 4 - Math.max(reach, THIGH + SHIN - 6) - bob * (0.5 - 0.5 * Math.cos(2 * p + 0.6))];
  const shoulder = from(hip, 180 - lean, TORSO);
  const legOf = ({ thigh, knee }) => {
    const k = from(hip, thigh, THIGH); const a = from(k, thigh - knee, SHIN);
    return leg(hip, k, a, from(a, 88 + (thigh - knee) * 0.75, 8.5));
  };
  const armOf = (q) => {
    const swing = stride * 0.95 * Math.sin(q); const e = from(shoulder, swing, UPPER);
    return { skin: arm(shoulder, e, from(e, swing + elbow, FORE)), sleeve: sleeve(shoulder, e) };
  };
  const [near, far, nearArm, farArm] = [legOf(low[0]), legOf(low[1]), armOf(p + Math.PI), armOf(p)];
  const head = from(shoulder, 180 - lean * 1.4, 19);
  return {
    back: far.skin + farArm.skin, backWear: far.shorts + farArm.sleeve, backShoe: far.shoe,
    skin: near.skin + ball(head, HEAD) + limb(shoulder, 4, head, 4), shorts: near.shorts, shoe: near.shoe, shirt: trunk(hip, shoulder), hair: hair(head, 4),
    over: nearArm.skin, sleeve: nearArm.sleeve,
    extra: pack ? limb(from(shoulder, 268, 11), 6.5, from(hip, 262, 9), 8) : '',
  };
}

const SCENES = {
  run: { seconds: 0.78, hills: 26, draw: (t) => stepping(t, { stride: 39, lift: 92, lean: 11, bob: 6, elbow: 92 }) },
  hike: { seconds: 1.25, hills: 11, peaks: true, draw: (t) => stepping(t, { stride: 23, lift: 48, lean: 7, bob: 1.6, elbow: 28, pack: true }) },
  ride: {
    seconds: 0.95, hills: 34,
    draw(t) {
      const r = 21; const y = GROUND - r - 1; const back = [-33, y]; const front = [33, y]; const crank = [-5, y + 2];
      const hip = [-17, y - 45]; const shoulder = [12, y - 69]; const grip = [28, y - 38];
      const turn = t * Math.PI * 2;
      const legOf = (a) => {
        const pedal = [crank[0] + Math.cos(a) * 9.5, crank[1] + Math.sin(a) * 9.5];
        const ankle = [pedal[0] - 5, pedal[1] - 5];
        return leg(hip, bend(hip, ankle, THIGH, SHIN, -1), ankle, [pedal[0] + 3, pedal[1] - 1]);
      };
      const spokes = ([x, yy]) => [0, 1, 2, 3, 4].map((n) => {
        const a = turn * 1.6 + (n * Math.PI * 2) / 5; // five turns of a fifth look the same: no jump at the loop
        return `M${x} ${yy}L${f(x + Math.cos(a) * r)} ${f(yy + Math.sin(a) * r)}`;
      }).join('');
      const near = legOf(turn); const far = legOf(turn + Math.PI); const face = [24, y - 83]; const elbow = bend(shoulder, grip, UPPER, FORE, 1);
      const seat = [-19, y - 36]; const head = [23, y - 35];
      return {
        back: far.skin, backWear: far.shorts, backShoe: far.shoe,
        skin: near.skin + ball(face, HEAD) + limb(shoulder, 4, face, 4), shorts: near.shorts, shoe: near.shoe, shirt: trunk(hip, shoulder),
        helmet: `M${f(face[0] - 10.5)} ${f(face[1] + 0.5)}a10.5 10 0 0 1 21 -2.5q-10 1 -21 2.5Z`,
        over: arm(shoulder, elbow, grip), sleeve: sleeve(shoulder, elbow),
        lines: `${ball(back, r)}${ball(front, r)}M${back}L${crank}L${seat}ZM${crank}L${head}L${seat}M${front}L${head}l-1 -5l7 1M${seat[0] - 6} ${seat[1] - 2}h13`,
        thin: spokes(back) + spokes(front),
      };
    },
  },
  gym: {
    seconds: 3.6, size: 0.88, room: true,
    draw(t) {
      // Up, hold, down, hold: a press seen from the front.
      const ease = (x) => x * x * (3 - 2 * x);
      const up = t < 0.3 ? ease(t / 0.3) : t < 0.48 ? 1 : t < 0.86 ? 1 - ease((t - 0.48) / 0.38) : 0;
      const dip = up * (1 - up) * 5;
      const hip = [0, GROUND - 57 + dip]; const chest = [0, hip[1] - 32]; const bar = chest[1] - 3 - up * 35;
      const side = (s) => {
        const h = [s * 5, hip[1]]; const ankle = [s * 15, GROUND - 4]; const shoulder = [s * 11.5, chest[1]]; const hand = [s * 22, bar];
        const elbow = bend(shoulder, hand, UPPER, FORE, s);
        return { ...leg(h, bend(h, ankle, 27, 26.5, -s), ankle, [s * 20, GROUND - 2.6]), arm: arm(shoulder, elbow, hand), sleeve: sleeve(shoulder, elbow) };
      };
      const both = (k) => side(1)[k] + side(-1)[k]; const face = [0, chest[1] - 17];
      const plate = (x, h, w) => `M${x - w / 2} ${f(bar - h / 2 + 2)}q0 -2 2 -2h${w - 4}q2 0 2 2v${h - 4}q0 2 -2 2h${4 - w}q-2 0 -2 -2z`;
      return {
        skin: both('skin') + limb(face, 4, [0, chest[1]], 4) + ball(face, HEAD), shorts: both('shorts') + limb([-3, hip[1]], 7, [3, hip[1]], 7), shoe: both('shoe'),
        shirt: limb([0, hip[1] - 4], 9, [0, chest[1] + 5], 11.5) + limb([-10, chest[1] + 1], 5.6, [10, chest[1] + 1], 5.6), hair: hair(face, null),
        over: both('arm'), sleeve: both('sleeve'),
        lines: `M-58 ${f(bar)}H58`,
        extra: plate(-45, 40, 7) + plate(-53, 28, 6) + plate(45, 40, 7) + plate(53, 28, 6),
      };
    },
  },
  stretch: {
    seconds: 7, room: 'mat',
    draw(t) {
      // Hands together over the head, slowly over to one side and to the other.
      const sway = Math.sin(t * Math.PI * 2); const tilt = Math.sign(sway) * Math.abs(sway) ** 0.75;
      const hip = [-tilt * 7, GROUND - 57]; const lean = 180 - tilt * 26;
      const chest = from(hip, lean, 31); const head = from(chest, 180 - tilt * 34, 18); const hands = from(head, 180 - tilt * 44, 26);
      const across = (d) => from(chest, lean - 90, d);
      const side = (q) => {
        const h = [hip[0] + q * 5, hip[1]]; const ankle = [q * 17, GROUND - 4]; const shoulder = across(q * 10.5);
        const elbow = bend(shoulder, hands, 24, 22, q);
        return { ...leg(h, mid(h, ankle, 0.5), ankle, [q * 23, GROUND - 2.6]), arm: arm(shoulder, elbow, hands), sleeve: sleeve(shoulder, elbow) };
      };
      const both = (k) => side(1)[k] + side(-1)[k];
      return {
        back: both('arm'), skin: both('skin') + limb(chest, 4, head, 4) + ball(head, HEAD), shorts: both('shorts') + limb([hip[0] - 3, hip[1]], 7, [hip[0] + 3, hip[1]], 7), shoe: both('shoe'),
        shirt: limb(from(hip, lean, 3), 8.8, [chest[0], chest[1] + 2], 10.5) + limb(across(-9), 5.4, across(9), 5.4), sleeve: both('sleeve'), hair: hair(head, null),
      };
    },
  },
};

export function scene({ kind, sport = '', title = '' } = {}) {
  if (kind === 'strength') return 'gym';
  if (kind === 'mobility') return 'stretch';
  const text = `${sport} ${title}`;
  if (/\brid|bike|bik|cycl|velo|rad\b|spin/i.test(text)) return 'ride';
  if (/hik|wander|mountain|walk/i.test(text)) return 'hike';
  if (/\brun|jog|lauf/i.test(text)) return 'run';
  return null;
}

// Hills that repeat every 358 units, so they can roll by without an end.
const wave = (y, h, n) => {
  const w = 358 / n;
  let d = `M0 170V${y}`;
  for (let i = 0; i < n * 2; i += 1) d += `q${w / 4} ${-h} ${w / 2} 0t${w / 2} 0`;
  return `${d}V170Z`;
};
const PEAKS = 'M0 170V112L52 62L84 96L122 48L176 108L214 78L262 118L304 82L358 112L410 62L442 96L480 48L534 108L572 78L620 118L662 82L716 112V170Z';

// Pines and round trees on the near hill, twice in a row for the endless roll.
const TREES = [[18, 128, 15, 1], [40, 131, 11, 1], [126, 131, 12, 0], [196, 141, 17, 1], [214, 143, 12, 1], [312, 143, 13, 0]];
const trees = [0, 358].map((dx) => TREES.map(([x, y, h, pine]) => (pine
  ? `M${x + dx - h * 0.42} ${y}L${x + dx} ${y - h * 1.7}L${x + dx + h * 0.42} ${y}Z`
  : `${ball([x + dx, y - h], h * 0.62)}M${x + dx - 0.9} ${y - h}h1.8v${h}h-1.8z`)).join('')).join('');
const cloud = (x, y, k) => `M${x} ${y}a${6 * k} ${6 * k} 0 0 1 ${3 * k} ${-11 * k}a${10 * k} ${10 * k} 0 0 1 ${19 * k} ${-2 * k}a${7 * k} ${7 * k} 0 0 1 ${5 * k} ${13 * k}Z`;
const clouds = [0, 358].map((dx) => cloud(110 + dx, 62, 1) + cloud(300 + dx, 44, 0.75)).join('');
// Indoors: a window with the sky behind it, a rack with dumbbells, a plant.
const dumbbell = (x, y) => `M${x} ${y}h3v-3h4v3h5v-3h4v3h3v3h-3v3h-4v-3h-5v3h-4v-3h-3z`;
const plant = (x) => `M${x - 7} 132h14l-2 18h-10zM${x} 134C${x - 3} 118 ${x - 12} 112 ${x - 17} 111C${x - 15} 122 ${x - 9} 130 ${x} 134C${x - 5} 112 ${x + 1} 100 ${x + 3} 96C${x + 9} 108 ${x + 6} 122 ${x} 134C${x + 5} 119 ${x + 12} 115 ${x + 17} 114C${x + 15} 124 ${x + 9} 131 ${x} 134Z`;

// By the clock: a high sun in the day, a low warm one in the morning and the evening, the moon and stars at night.
function sky(hour) {
  if (hour < 6 || hour >= 21) return { time: 'night', y: 62, r: 30 };
  if (hour < 9 || hour >= 16) return { time: 'low', y: 92, r: 56 };
  return { time: 'day', y: 74, r: 54 };
}
const STARS = [[36, 58], [84, 34], [128, 66], [164, 26], [186, 72], [318, 74], [296, 28], [338, 50], [60, 86]];
const LAYERS = ['back', 'backWear', 'backShoe', 'thin', 'lines', 'extra', 'skin', 'shoe', 'shorts', 'shirt', 'hair', 'helmet', 'over', 'sleeve'];

export function sportArt(root, name, { still = null, hour = new Date().getHours() } = {}) {
  const { seconds, hills = 0, peaks = false, size = 1, room = null, draw } = SCENES[name];
  const svg = document.createElementNS(NS, 'svg');
  const { time, y, r } = sky(hour);
  svg.setAttribute('viewBox', '0 0 358 168');
  svg.setAttribute('preserveAspectRatio', 'xMidYMax slice');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `sport-art sport-art--${name} sport-art--${time}`);
  svg.innerHTML = `${time === 'night' ? `<path class="sport-art__stars" d="${STARS.map((at) => ball(at, 1.3)).join('')}"/>` : ''}
    <circle class="sport-art__sun" cx="232" cy="${y}" r="${r}"/>
    ${hills ? `<path class="sport-art__clouds" d="${clouds}"/>` : ''}
    <path class="sport-art__far" d="${peaks ? PEAKS : wave(112, 34, 2)}"/>
    <g class="sport-art__roll"><path class="sport-art__near" d="${wave(136, 20, 1)}"/>${hills ? `<path class="sport-art__trees" d="${trees}"/>` : ''}</g>
    <path class="sport-art__ground" d="M0 ${GROUND}H716V170H0Z"/>
    ${room === true ? `<path class="sport-art__rack" d="M24 108h78v3h-78zM24 130h78v3h-78zM28 104h3v46h-3zM95 104h3v46h-3z"/><path class="sport-art__kit" d="${[36, 58, 76].map((x) => dumbbell(x, 102)).join('')}${[36, 58, 76].map((x) => dumbbell(x, 124)).join('')}"/>` : ''}
    ${room === 'mat' ? `<path class="sport-art__kit" d="${plant(70)}"/><rect class="sport-art__mat" x="186" y="${GROUND - 1.5}" width="92" height="5" rx="2.5"/>` : ''}
    <g transform="translate(232 ${GROUND * (1 - size)}) scale(${size})">${LAYERS.map((k) => `<path class="sport-art__${k}"/>`).join('')}</g>`;
  const part = (k) => svg.querySelector(`.sport-art__${k}`);
  const parts = LAYERS.map((k) => [k, part(k)]);
  const roll = (k, x) => part(k).setAttribute('transform', `translate(${f(-x % 358)} 0)`);
  const show = (ms) => {
    const now = draw((ms / 1000 / seconds) % 1);
    for (const [k, el] of parts) el.setAttribute('d', now[k] ?? '');
    if (!hills) return;
    const way = (ms / 1000) * hills;
    roll('clouds', way * 0.16);
    roll('far', way * 0.4);
    roll('roll', way);
  };
  root.replaceChildren(svg);
  show((still ?? 0.4) * seconds * 1000);
  if (still !== null || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let frame = 0; let start = null;
  const step = (now) => { start ??= now - seconds * 400; show(now - start); frame = svg.isConnected ? requestAnimationFrame(step) : 0; };
  new IntersectionObserver(([entry]) => {
    cancelAnimationFrame(frame);
    if (entry.isIntersecting) frame = requestAnimationFrame(step);
  }).observe(svg);
}
