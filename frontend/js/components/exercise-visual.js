// Exercise picture: a prerendered video, one repetition looped (red main muscles, orange helpers), in the body chosen in
// Settings › Body; the other body's video where only that one exists. An exercise without a video has no picture:
// renderExerciseVisual empties the container and returns null, and the page shows the muscle map.
// Returns { toggle, paused } so pages can pause it.
import { state } from '../state.js';

export function renderExerciseVisual(container, media) {
  const body = state.bodyMap === 'female' ? 'female' : 'male';
  if (media.video?.male || media.video?.female) return renderVideo(container, media, body);
  container.replaceChildren();
  return null;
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
    sides: media.video.sides ?? null,
    hold: Boolean(media.video.hold),
  };
}
