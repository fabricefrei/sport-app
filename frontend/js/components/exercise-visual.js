// Exercise picture: a start and an end drawing that crossfade, in one line-drawing style.
// - Everkinetic drawings (CC BY-SA 4.0) where the library has the exercise.
// - Otherwise the coach's own drawing: the same figure template posed from the AI-written
//   start and end keyframes, seen at an angle and drawn as black line art like Everkinetic.
// - Neither: no drawing yet. Returns null; the page shows the muscle map and the steps only.
// Returns { toggle, paused } so pages can pause the crossfade.
import { renderLineFigure } from './line-figure.js';

export function renderExerciseVisual(container, media) {
  if (!media.everkinetic && !media.rig) {
    container.replaceChildren();
    return null;
  }
  const wrap = document.createElement('div');
  wrap.className = 'ek';
  const frames = ['start', 'end'].map((phase) => {
    const frame = document.createElement('div');
    frame.className = `ek__frame ek__frame--${phase === 'start' ? 'relaxation' : 'tension'}`;
    wrap.append(frame);
    return frame;
  });

  const credit = document.createElement('span');
  credit.className = 'ek__credit';

  if (media.everkinetic) {
    ['relaxation', 'tension'].forEach((phase, i) => {
      const img = document.createElement('img');
      img.src = `assets/everkinetic/${media.everkinetic.id}-${phase}.svg`;
      img.alt = `${media.name}, ${i ? 'end' : 'start'} position`;
      frames[i].append(img);
    });
    const link = document.createElement('a');
    link.href = 'https://github.com/everkinetic/data';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Drawing: Everkinetic, CC BY-SA 4.0';
    credit.append(link);
  } else {
    wrap.classList.add('ek--generated');
    frames.forEach((frame, i) => {
      renderLineFigure(frame, media.rig, { still: i ? -1 : 0, label: `${media.name}, ${i ? 'end' : 'start'} position` });
    });
    credit.textContent = 'Drawn by the coach';
  }
  wrap.append(credit);
  container.replaceChildren(wrap);

  let paused = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  wrap.classList.toggle('is-paused', paused);
  return {
    toggle() { paused = !paused; wrap.classList.toggle('is-paused', paused); return paused; },
    get paused() { return paused; },
  };
}
