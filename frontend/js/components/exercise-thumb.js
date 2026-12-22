// A small still picture of an exercise for a list to pick from: its drawing in the end position, else the first frame of
// its video, else the muscle map. Returns what it shows; an Everkinetic drawing needs the credit near it.
import { drawingOf } from './exercise-visual.js';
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
  const src = media.video && (media.video[body] || media.video.male || media.video.female);
  if (src) {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = src;
    el.replaceChildren(video);
    return 'video';
  }
  el.classList.add('thumb--muscles');
  await renderMuscleMap(el, media);
  return 'muscles';
}
