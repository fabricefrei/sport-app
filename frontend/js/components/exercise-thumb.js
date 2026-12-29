// A small still picture of an exercise for a list to pick from: the first frame of its video, else the muscle map.
import { stillOf } from './exercise-visual.js';
import { renderMuscleMap } from './muscle-map.js';
import { state } from '../state.js';

export async function renderThumb(el, media) {
  const still = media.video && stillOf(media.video, state.bodyMap === 'female' ? 'female' : 'male');
  if (still) {
    const img = new Image();
    img.src = still;
    img.alt = '';
    el.replaceChildren(img);
    return;
  }
  el.classList.add('thumb--muscles');
  await renderMuscleMap(el, media);
}
