// Muscle guide: every muscle right under the skin, what it does and where one notices it. A tap on the figure, the arrows
// or the list bring a muscle close; its row leads to the exercises for it. Texts: js/utils/muscles-list.js.
import { api } from '../api.js';
import { createMuscleFigure } from '../components/muscle-figure.js';
import { muscleName } from '../components/named-map.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { GUIDE_MUSCLES, MUSCLE_GROUPS } from '../utils/muscles-list.js';
import { wide } from '../utils/wide.js';

export async function init(root, params = []) {
  const card = $(root, '[data-region="card"]');
  const link = $(root, '[data-region="link"]');
  let current = null;
  let library = [];

  const rows = new Map();
  MUSCLE_GROUPS.forEach(({ group, muscles }) => {
    const el = fill(clone('tpl-muscles-group'), { group, count: String(muscles.length) });
    renderList($(el, '[data-region="list"]'), 'tpl-muscles-row', muscles, (row, muscle) => {
      const button = $(row, 'button');
      rows.set(muscle.key, button);
      button.addEventListener('click', () => {
        pick(muscle);
        if (!wide.matches) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
    $(root, '[data-region="groups"]').append(el);
  });

  const figure = await createMuscleFigure($(root, '[data-region="stage"]'), {
    onPick: (key) => pick(GUIDE_MUSCLES.find((m) => m.key === key) ?? null, { stay: true }),
  });

  function describe() {
    fill(card, current ? { ...current, use: `For example ${current.use}` }
      : { name: `${GUIDE_MUSCLES.length} muscles`, latin: '', does: 'Tap one on the figure, or go through them with the arrows.', use: '' });
    rows.forEach((button, key) => button.setAttribute('aria-current', String(key === current?.key)));
    const count = current ? library.filter((x) => x.primary[0] === current.app).length : 0;
    link.hidden = !count;
    if (!count) return;
    link.href = `#/exercises/muscle/${encodeURIComponent(current.app)}`;
    fill(link, { link: `Exercises: ${muscleName(current.app)}`, count: String(count) });
  }
  // stay: the side of the body in view stays (the muscle was tapped there)
  function pick(muscle, { stay = false } = {}) {
    current = muscle;
    figure.show(muscle?.key ?? null, { stay });
    markSide();
    describe();
  }
  function markSide() {
    $$(root, '[data-side]').forEach((button) => {
      const on = button.dataset.side === figure.side;
      button.classList.toggle('is-selected', on);
      button.setAttribute('aria-pressed', String(on));
    });
  }

  $$(root, '[data-side]').forEach((button) => button.addEventListener('click', () => {
    if (!figure.turn(button.dataset.side)) current = null; // not to be seen from there
    markSide();
    describe();
  }));
  $$(root, '[data-step]').forEach((button) => button.addEventListener('click', () => {
    const step = Number(button.dataset.step);
    const at = current ? GUIDE_MUSCLES.indexOf(current) + step : step > 0 ? 0 : -1;
    pick(GUIDE_MUSCLES.at(at % GUIDE_MUSCLES.length));
  }));

  pick(GUIDE_MUSCLES.find((m) => m.key === params[0]) ?? null);
  api.searchExercises({ limit: 600 }).then((found) => { library = found; describe(); }, () => { /* the texts are enough without */ });
}
