// Exercise picture. A prerendered video comes first: one repetition looped (red main muscles, orange helpers),
// in the body chosen in Settings › Body; the other body's video where only that one exists.
// Without a video: a start and an end drawing that crossfade, in one line-drawing style.
// Which one depends on Settings: the body (state.bodyMap) and Coach drawings (state.coachDrawings).
// - male: the Everkinetic drawing (CC BY-SA 4.0) where the library has one, otherwise the coach's
//   figure posed from the exercise's start and end pose (`rig`).
// - female, or Coach drawings "Every exercise": the coach's figure wherever the exercise has a pose;
//   an exercise that only has an Everkinetic drawing still shows that.
// - Coach drawings "Off": poses the coach wrote itself (`rig.by === 'coach'`) are not shown, only the
//   hand-made ones.
// - Neither: no drawing yet. Returns null; the page shows the muscle map and the steps only.
// The result also says which one was shown (`source`: 'video', 'everkinetic' or 'coach').
// Returns { toggle, paused } so pages can pause the crossfade.
import { canDraw, renderLineFigure } from './line-figure.js';
import { state } from '../state.js';

// Which drawing shows for this account: 'coach' (the posed figure), 'everkinetic' or null.
export function drawingOf(media) {
  const mode = state.coachDrawings;
  const posed = canDraw(media.rig) && !(mode === 'off' && media.rig.by === 'coach');
  if (posed && (state.bodyMap === 'female' || mode === 'all' || !media.everkinetic)) return 'coach';
  return media.everkinetic ? 'everkinetic' : null;
}

export function renderExerciseVisual(container, media) {
  const body = state.bodyMap === 'female' ? 'female' : 'male';
  if (media.video && (media.video[body] || media.video[body === 'female' ? 'male' : 'female'])) {
    return renderVideo(container, media, body);
  }
  const drawing = drawingOf(media);
  const useCoach = drawing === 'coach';
  if (!drawing) {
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

  if (!useCoach) {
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
      renderLineFigure(frame, media.rig, { still: i ? -1 : 0, body, label: `${media.name}, ${i ? 'end' : 'start'} position` });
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
    source: drawing,
  };
}

// The first frame of a video as a picture (written by scripts/import_exercise_videos.py). Android shows a grey play
// sign for every video that has not started, so the picture stands in for it.
export function stillOf(video, body) {
  const file = video[body] || video.male || video.female;
  return file?.replace('/videos/', '/video-stills/').replace(/\.mp4$/, '.jpg');
}

function renderVideo(container, media, body) {
  const other = body === 'female' ? 'male' : 'female';
  const video = document.createElement('video');
  video.className = 'ex-video';
  video.src = media.video[body] || media.video[other];
  video.poster = stillOf(media.video, body);
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.setAttribute('aria-label', `${media.name}, one repetition`);
  container.replaceChildren(video);

  // Reduced motion: the first frame stands still until Play is tapped.
  let paused = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const apply = () => {
    if (paused) video.pause();
    else video.play().catch(() => {}); // a browser that refuses autoplay keeps the first frame
  };
  apply();
  return {
    toggle() { paused = !paused; apply(); return paused; },
    get paused() { return paused; },
    source: 'video',
    sides: media.video.sides ?? null,
    hold: Boolean(media.video.hold),
  };
}
