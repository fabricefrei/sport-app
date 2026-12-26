// A small still picture of an exercise for a list to pick from: its drawing in the end position, else the first frame of
// its video, else the muscle map. Returns what it shows; an Everkinetic drawing needs the credit near it.
import { drawingOf, stillOf } from './exercise-visual.js';
import { renderLineFigure } from './line-figure.js';
import { renderMuscleMap } from './muscle-map.js';
import { state } from '../state.js';

export async function renderThumb(el, media) {
  const body = state.bodyMap === 'female' ? 'female' : 'male';
  const drawing = drawingOf(media);
  if (drawing === 'coach') {
    renderLineFigure(el, media.rig, { still: -1, body, label: '' });
    return drawing;
  }
  if (drawing) {
    const img = new Image();
    img.src = `assets/everkinetic/${media.everkinetic.id}-tension.svg`;
    img.alt = '';
    el.replaceChildren(img);
    return drawing;
  }
  const still = media.video && stillOf(media.video, body);
  if (still) {
    const img = new Image();
    img.className = 'thumb__still';
    img.src = still;
    img.alt = '';
    el.replaceChildren(img);
    return 'video';
  }
  el.classList.add('thumb--muscles');
  await renderMuscleMap(el, media);
  return 'muscles';
}
