// Today's sport as a flat landscape in the theme's colours: a sky with a big sun, the place of the sport, which passes by
// when the sport moves along, and a person of a few soft shapes (Settings › Look › Training picture, "Colour").
import { TAU, ease, frac, disk, rad } from '../drawing.js';
import { newCanvas } from '../brush.js';
import { fromTheFront, fromTheSide, hammock } from './figure.js';
import { WHITE, palette } from './palette.js';
import { PLACES } from './places.js';
import { FLOORS, TILE, clouds, sky } from './scenery.js';
import { paintInSpace } from './space.js';

// ---- the place, painted once and then only moved

const KEPT = 4; const places = new Map(); // key -> { p, layers }, the last few that were shown
function placeOf({ info, colours, W, H, x, ground: g, scale }) {
  const key = [info.place, W, scale, ...Object.values(colours)].join(' '); let found = places.get(key);
  if (!found) {
    const p = palette(colours); const place = PLACES[info.place];
    const layer = (width, sharp, ...draw) => {
      const el = newCanvas(); el.width = Math.ceil(width * sharp); el.height = Math.ceil(H * sharp); const c = el.getContext('2d'); c.scale(sharp, sharp); draw.forEach((f) => f({ c, p, g, W: width, H, x })); return el;
    };
    const tile = (draw) => draw && layer(TILE, Math.min(2, scale), draw);
    found = { p, layers: place.still ? { back: layer(W, scale, place.still) } : { back: layer(W, scale, sky), clouds: tile(clouds), far: tile(place.far), mid: tile(place.mid), floor: tile(FLOORS[place.floor]), near: tile(place.near) } };
  }
  places.delete(key); places.set(key, found); if (places.size > KEPT) places.delete(places.keys().next().value);
  return found;
}
function passing({ c, W, H }, el, way) { if (el) for (let at = -frac(way / TILE) * TILE - TILE; at < W + 60; at += TILE) if (at + TILE > -60) c.drawImage(el, at, 0, TILE, H); }
function snowing({ c, W, ground: g, time, way }) {
  c.fillStyle = WHITE; c.globalAlpha = 0.85;
  for (let i = 0; i < 22; i += 1) disk(c, [frac(i * 0.618 + (Math.sin(time + i) * 5 - way * 0.45) / (W + 20)) * (W + 20) - 10, frac(i * 0.7548 + (time * (13 + (i % 4) * 5)) / (g + 10)) * (g + 10) - 4], 1 + (i % 3) * 0.5);
  c.globalAlpha = 1;
}

// ---- the person

function person(s) {
  const { c, p, info, k } = s; const J = info.pose(s.phase); const shade = info.shade ?? J.shade ?? 24; if (info.turned) c.scale(-1, 1);
  if (shade) { c.fillStyle = p.shadow; c.beginPath(); c.ellipse(1, 1.4, shade, 2.6, 0, 0, TAU); c.fill(); }
  c.translate(0, -(info.raise ?? 0) / k);
  // What the person holds: lines in the gear's colour, a ball in the second one.
  const held = { ...s, colours: { ...s.colours, accent: p.pop } };
  const gear = (draw) => { if (draw) { c.save(); Object.assign(c, { strokeStyle: p.gear, fillStyle: p.gear, lineWidth: 2.1, lineCap: 'round', lineJoin: 'round' }); draw(c, held); c.restore(); } };
  gear(J.behind);
  if (J.space) paintInSpace(c, J, p, s); else if (J.front) fromTheFront(c, J, p, s); else fromTheSide(c, J, p, s, () => gear(J.between));
  gear(J.before);
}

const COMES = 0.4; // seconds until everything is there
// s: what stage.js and still.js hand over (ink/painter.js says what), and `woman` = which body. `only` = 'place' leaves out
// the person.
export function flat(s, only) {
  const { c, W, H, x, ground: g, info, time } = s; const { p, layers } = placeOf(s); const way = s.rounds * (info.stride ?? 0); const slope = -rad(info.slope ?? 0); const k = info.size ?? 1;
  const tilted = (draw) => { c.save(); if (slope) { c.translate(x, g); c.rotate(slope); c.translate(-x, -g); } draw(); c.restore(); };
  c.drawImage(layers.back, 0, 0, W, H);
  if (layers.floor) {
    passing(s, layers.clouds, way * 0.06 + time * 2); passing(s, layers.far, way * 0.12);
    tilted(() => {
      passing(s, layers.mid, way * 0.36); passing(s, layers.floor, way); if (slope) { c.fillStyle = p.land(0.16); c.fillRect(-60, H - 1, W + 120, 90); }
      passing(s, layers.near, way);
    });
  }
  if (only !== 'place') {
    const scene = { ...s, p, layers, way, k };
    tilted(() => { c.translate(x, g); c.scale(k, k); if (info.hammock) hammock(c, p, scene); else if (info.pose) person(scene); });
    if (info.snowing) snowing({ ...s, way });
  }
  if (time < COMES) { c.globalCompositeOperation = 'destination-in'; c.globalAlpha = ease(time / COMES); c.fillStyle = WHITE; c.fillRect(0, 0, W, H); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; }
}
