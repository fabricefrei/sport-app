// The figure of the muscle guide: a rendered picture per view and over it the outline of every muscle as an SVG path, so a
// muscle can be tapped, takes the theme's colour and stays sharp when it comes close. scripts/build_muscle_guide.py writes
// both; new pictures need no change here. Views: front, back, side, and open (the side with the arm out of the way).
import { api } from '../api.js';
import { setBodyMap, state } from '../state.js';
import { $, $$, clone } from '../utils/dom.js';

const SIDES = { front: ['front'], side: ['side', 'open'], back: ['back'] };
const CLOSEST = 2.6; // how far a small muscle is brought up; the pictures hold that much
const ROOM = 1.45; // around the muscle
const FINGER = 10; // px: a tap beside a narrow muscle still means it

const outlines = {};
function load(body, view) {
  const path = `assets/muscles/${body}-${view}.svg`;
  outlines[path] ??= fetch(path).then((res) => { if (!res.ok) throw new Error(path); return res.text(); })
    .catch((error) => { delete outlines[path]; throw error; });
  return outlines[path];
}

export async function createMuscleFigure(stage, { onPick }) {
  if (!state.bodyMap) {
    try { setBodyMap((await api.getMe()).user.bodyMap); } catch { setBodyMap('male'); }
  }
  const body = state.bodyMap === 'female' ? 'female' : 'male';
  const layers = {};
  await Promise.all(Object.values(SIDES).flat().map(async (view) => {
    const layer = clone('tpl-muscles-layer');
    const svg = await load(body, view);
    layer.insertAdjacentHTML('beforeend', svg);
    const img = $(layer, 'img');
    img.loading = view === 'front' ? 'eager' : 'lazy';
    img.src = `assets/muscles/${body}-${view}.webp`;
    layers[view] = layer;
  }));
  stage.replaceChildren(...Object.values(layers));

  const shape = (view, key) => $(layers[view], `[data-muscle="${key}"]`);
  // How much of the muscle a view shows, in the drawing's units: the one that shows most of it is its best.
  const area = (view, key) => Number(shape(view, key)?.dataset.area ?? 0);
  const best = (key, views) => views.reduce((a, b) => (area(b, key) > area(a, key) ? b : a));

  let view = 'front';
  let muscle = null;

  function draw() {
    Object.entries(layers).forEach(([name, layer]) => {
      layer.classList.toggle('is-shown', name === view);
      $$(layer, '.is-picked').forEach((el) => el.classList.remove('is-picked'));
      layer.style.removeProperty('transform');
    });
    const path = muscle && shape(view, muscle);
    if (!path) return;
    path.classList.add('is-picked');
    // The picture stands in the middle of the stage as high as fits; the muscle's box is brought to the middle and up.
    const { width: w, height: h } = path.ownerSVGElement.viewBox.baseVal;
    const [W, H] = [stage.clientWidth, stage.clientHeight];
    const box = path.getBBox();
    const unit = Math.min(W / w, H / h);
    const zoom = Math.max(1, Math.min(CLOSEST, W / (box.width * unit * ROOM), H / (box.height * unit * ROOM)));
    const at = (middle, size, drawn) => {
      const place = ((size - drawn * unit) / 2 + middle * unit) * zoom;
      return Math.min(0, Math.max(size - size * zoom, size / 2 - place));
    };
    layers[view].style.transform = `translate(${at(box.x + box.width / 2, W, w)}px, ${at(box.y + box.height / 2, H, h)}px) scale(${zoom})`;
  }

  stage.addEventListener('click', (event) => {
    const under = (x, y) => document.elementFromPoint(x, y)?.closest('[data-muscle]');
    const { clientX: x, clientY: y } = event;
    const hit = under(x, y) ?? [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([a, b]) => under(x + a * FINGER, y + b * FINGER)).find(Boolean);
    const key = hit && stage.contains(hit) ? hit.dataset.muscle : null;
    onPick(key === muscle ? null : key); // the same once more, or beside the body: the whole figure again
  });
  new ResizeObserver(draw).observe(stage);

  return {
    get side() { return Object.keys(SIDES).find((side) => SIDES[side].includes(view)); },
    // Null shows the whole figure from the side it is seen from now.
    show(key, { stay = false } = {}) {
      muscle = key;
      if (!key) view = SIDES[this.side][0];
      else if (!stay || !shape(view, key)) view = best(key, Object.keys(layers));
      draw();
    },
    // Turns the figure; false when the muscle is not to be seen from there, then the whole figure is shown.
    turn(side) {
      view = muscle ? best(muscle, SIDES[side]) : SIDES[side][0];
      if (muscle && !shape(view, muscle)) { muscle = null; view = SIDES[side][0]; }
      draw();
      return Boolean(muscle);
    },
  };
}
