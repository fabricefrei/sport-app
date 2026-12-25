// The small muscle picture of an exercise in a list (session, preview): front and back, and a tap shows it large with
// the names of the muscles.
import { loadPartial } from '../utils/partials.js';
import { $, fill } from '../utils/dom.js';
import { renderMuscleMap } from './muscle-map.js';
import { muscleName, renderNamedMuscles } from './named-map.js';
import { openSheet } from './sheet.js';

const names = (muscles) => muscles.map(muscleName).join(', ');

async function zoom(name, primary, secondary) {
  await loadPartial('muscle-zoom');
  const { root } = openSheet('tpl-muscle-zoom');
  const helpers = secondary.filter((m) => !primary.includes(m));
  fill(root, { name, main: names(primary), helpers: helpers.length ? `Helping: ${names(helpers)}` : '' });
  await renderNamedMuscles($(root, '[data-region="map"]'), { primary, secondary });
}

// button: a `.muscle-thumb`; without muscles to show (an exercise typed by name) there is nothing to tap.
export function muscleThumb(button, name, { primary = [], secondary = [] } = {}) {
  button.setAttribute('aria-label', `Muscles of ${name}`);
  button.disabled = !primary.length && !secondary.length;
  button.addEventListener('click', () => zoom(name, primary, secondary).catch(() => { /* no connection: the small one stays */ }));
  return renderMuscleMap(button, { primary, secondary });
}
