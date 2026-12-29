// A running stretching session (2026-12-29, the owner: the time is what matters, and it is done in order). One stretch at
// a time: which one, which side, and the seconds left so large that they can be read from the mat. It goes on by itself:
// time to get into position, the hold, the other side, the next stretch, with a soft tone and a buzz at each change, so
// the phone can lie on the floor. Moves counted in reps wait for a tap. Used by pages/session.js; markup `tpl-stretch-run`.
import { api } from '../api.js';
import { loadPartial } from '../utils/partials.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { buzz } from './press.js';
import { chime, setSound, soundOn, wakeSound } from './chime.js';
import { muscleThumb } from './muscle-zoom.js';
import { openSheet } from './sheet.js';
import { renderExerciseVisual } from './exercise-visual.js';
import { stayAwake } from '../stay-awake.js';

const READY_S = 10; // into the position of a new stretch
const SWITCH_S = 5; // to the other side, or once more
const REP_S = 4; // a slow repetition, only for the time left
const LATE_MS = 3000; // the phone was away for longer: it waits instead of running on by itself
const RING = 2 * Math.PI * 46;

// The holds of one stretch in order: { side, seconds } or, counted, { reps }. "Each side" means both sides, set by set.
export function holdsOf(ex) {
  // An older plan only has a text: "2 × 45 s per side", "60 s"
  const text = !ex.seconds && !ex.reps && /^(?:(\d+)\s*×\s*)?(\d+)\s*s\b/.exec(ex.hold ?? '');
  const seconds = ex.seconds || (text ? Number(text[2]) : 0);
  const sets = ex.sets || (text && Number(text[1])) || 1;
  const both = ex.sides === 'each' || /per side/.test(ex.hold ?? '');
  const sides = seconds && both ? ['Left', 'Right'] : [''];
  return Array.from({ length: sets }, () => sides.map((side) => ({ side, seconds, reps: ex.reps, both }))).flat();
}

const secondsOf = (hold) => hold.seconds || (hold.reps || 10) * REP_S * (hold.both ? 2 : 1);
export const planText = (ex) => {
  const [hold] = holdsOf(ex);
  const sets = ex.sets || holdsOf(ex).length / (hold.side ? 2 : 1);
  const amount = hold.seconds ? `${hold.seconds} s` : hold.reps ? `${hold.reps} reps` : '';
  if (!amount) return ex.hold ?? '';
  return `${sets > 1 ? `${sets} × ` : ''}${amount}${hold.both ? ' each side' : ''}`;
};

// list: where it is drawn. place: where it was left ({ i, h, left } or { end }), null at the start. ticked: the stretches done, by
// their place in the list. onChange({ ticked, place }) after each step, onLeft(text) the time left, onRemove(index).
export function runStretches({ list, session, ticked = [], place = null, editable, onChange, onLeft, onRemove }) {
  const el = clone('tpl-stretch-run');
  list.replaceChildren(el);
  const done = new Set(ticked);
  let mapOf = null; // whose muscles and picture are in view
  let rest = 0; // when the picture comes to rest
  let media = {};
  let i = place?.i ?? 0;
  let h = place?.h ?? 0;
  let phase = 'ready'; // ready, hold, count (reps), end
  let total = READY_S * 1000;
  let left = total;
  let until = null; // the clock runs: when this phase is over; null while it stands
  let timer = 0;
  let held = h > 0; // something of this stretch was really done, so skipping its rest still counts it

  const exercise = () => session.exercises[i];
  const holds = () => holdsOf(exercise());
  const hold = () => holds()[h];
  const say = () => onChange({ ticked: [...done].sort((a, b) => a - b), place: phase === 'end' ? { end: true } : { i, h, left: phase === 'hold' ? left : null } });

  const begin = (next, ms, run = true) => {
    phase = next;
    total = ms;
    left = ms;
    until = run && ms ? Date.now() + ms : null;
    draw();
    say();
    stayAwake();
  };
  const goTo = (exIndex, holdIndex, run = true) => {
    const same = exIndex === i && phase !== 'end';
    if (!same) held = false;
    i = exIndex;
    h = holdIndex;
    if (hold().seconds) begin('ready', (same ? SWITCH_S : READY_S) * 1000, run);
    else begin('count', 0);
  };
  const end = () => {
    chime('end');
    buzz([180, 90, 180, 90, 260]);
    begin('end', 0);
  };
  // The next hold, or the next stretch that is not done yet. What was jumped over stays in the list, not done.
  const goOn = (run = true) => {
    if (h + 1 < holds().length) { goTo(i, h + 1, run); return; }
    if (held) done.add(i);
    const next = session.exercises.findIndex((_x, k) => k > i && !done.has(k));
    if (next < 0) end(); else goTo(next, 0, run);
  };
  const finishHold = (run = true) => {
    held = true;
    chime('change');
    buzz([120, 80, 120]);
    goOn(run);
  };
  const startHold = (run = true) => {
    if (run) { chime('start'); buzz(80); }
    begin('hold', hold().seconds * 1000, run);
  };

  const tick = () => {
    if (!el.isConnected) { stop(); return; }
    if (!until) return;
    left = until - Date.now();
    if (left > 0) { paint(); return; }
    const onTime = left > -LATE_MS;
    if (phase === 'ready') startHold(onTime);
    else finishHold(onTime);
  };
  const pause = (leaving = false) => {
    if (!until) return;
    left = Math.max(0, until - Date.now());
    until = null;
    say();
    if (!leaving) draw(); // its templates may be gone with the page
  };
  const play = () => {
    if (until || !left) return;
    until = Date.now() + left;
    draw();
  };
  const toggle = () => { wakeSound(); if (phase === 'count') finishHold(); else if (until) pause(); else play(); };

  // --- what is in view ---
  const secondsLeft = () => {
    if (phase === 'end') return 0;
    const rest = holds().slice(h + 1).reduce((sum, x) => sum + SWITCH_S + secondsOf(x), 0);
    const now = phase === 'count' ? secondsOf(hold()) : left / 1000 + (phase === 'ready' ? hold().seconds : 0);
    return session.exercises.reduce((sum, ex, k) => (k <= i || done.has(k) ? sum
      : sum + holdsOf(ex).reduce((s, x, n) => s + secondsOf(x) + (n ? SWITCH_S : READY_S), 0)), now + rest);
  };
  const paint = () => {
    const counted = phase === 'count';
    $(el, '[data-region="number"]').textContent = counted ? hold().reps || '' : String(Math.ceil(left / 1000));
    // Getting ready fills it, the hold empties it.
    const share = phase === 'end' || counted ? 1 : phase === 'ready' ? 1 - left / total : left / total;
    $(el, '.stretch__ring-now').style.strokeDashoffset = String(RING * (1 - Math.min(1, Math.max(0, share))));
    onLeft(phase === 'end' ? '' : `${Math.ceil(secondsLeft() / 60)} min left`);
  };
  // The stretch's own video: it shows how to get into position, then comes to rest in the stretched position for the hold,
  // because movement beside the seconds is hard to ignore. A stretch without a video or drawing shows its muscles there:
  // the figure of Training knows one stretch only and would show a wrong one.
  const drawPicture = (own) => {
    const slot = $(el, '[data-region="art"]');
    const shown = renderExerciseVisual(slot, own);
    el.classList.toggle('has-picture', Boolean(shown));
    el.classList.toggle('has-video', shown?.source === 'video');
    if (shown?.source === 'video') drawGround(slot);
    movePicture();
  };
  // The video is square with a grey studio around the person, a little different in each. The room beside it goes on in the
  // same grey: a few colours down its left edge, drawn wide. Where the mat runs out of the picture it is left out.
  const drawGround = (slot) => {
    const still = new Image();
    still.addEventListener('load', () => {
      const ground = document.createElement('canvas');
      ground.width = 1;
      ground.height = 12;
      const paper = ground.getContext('2d', { willReadFrequently: true });
      paper.drawImage(still, still.naturalWidth * 0.01, 0, 1, still.naturalHeight, 0, 0, 1, 12);
      const rows = paper.getImageData(0, 0, 1, 12);
      for (let y = 1; y < 12; y += 1) {
        const [at, above] = [y * 4, y * 4 - 4];
        if (rows.data[at] < rows.data[above] - 6) for (let k = 0; k < 3; k += 1) rows.data[at + k] = rows.data[above + k];
      }
      paper.putImageData(rows, 0, 0);
      ground.className = 'stretch__ground';
      if ($(slot, 'video')?.poster === still.src) slot.prepend(ground);
    });
    still.src = $(slot, 'video').poster;
  };
  const movePicture = () => {
    clearTimeout(rest);
    const video = $(el, '[data-region="art"] video');
    if (!video) return;
    // It shows one side (`side`: the one it stretches); for the other one it is seen in a mirror.
    const shows = media[exercise().id]?.video?.side;
    video.classList.toggle('is-mirrored', Boolean(shows && hold().side && hold().side.toLowerCase() !== shows));
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (phase === 'end') { video.pause(); return; }
    if (phase !== 'hold' || !media[exercise().id]?.video?.hold) { video.play().catch(() => {}); return; }
    // The middle of the loop is the stretched position: it runs on to there and stays.
    const length = video.duration || 0;
    const middle = length / 2;
    const stay = () => { video.pause(); video.currentTime = middle; };
    if (video.paused || !length) { if (length) stay(); else video.addEventListener('loadedmetadata', movePicture, { once: true }); return; }
    rest = setTimeout(stay, ((middle - video.currentTime + length) % length) * 1000);
  };
  const drawText = async () => {
    const ex = exercise();
    const own = media[ex.id];
    if (mapOf === ex.id) { movePicture(); return; }
    mapOf = own ? ex.id : null;
    if (own) drawPicture(own);
    const old = $(el, '[data-region="map"]');
    const map = old.cloneNode(false); // without the tap of the stretch before
    old.replaceWith(map);
    await muscleThumb(map, ex.name, own ?? {});
  };
  const draw = () => {
    const ex = exercise();
    const now = hold();
    const over = phase === 'end';
    el.dataset.phase = phase;
    el.classList.toggle('is-paused', !until && ['ready', 'hold'].includes(phase));
    const sets = holds().length / (now.side ? 2 : 1);
    const set = Math.floor(h / (now.side ? 2 : 1)) + 1;
    const doing = !until && phase !== 'count' ? 'Paused' : phase === 'ready' ? (h ? (now.side ? 'Switch to' : 'Relax') : 'Get ready') : phase === 'count' ? (now.reps ? 'Slowly' : ex.hold ?? '') : 'Hold';
    fill(el, {
      name: over ? '' : ex.name,
      phase: over ? '' : doing,
      side: over ? '' : phase === 'count' ? (!now.reps ? '' : now.both ? 'each side' : 'reps') : now.side ? `${now.side} side` : '',
      set: over ? '' : sets > 1 ? `Set ${set} of ${sets}` : '',
    });
    $(el, '[data-region="holds"]').replaceChildren(...(over || holds().length < 2 ? [] : holds()).map((_x, k) => {
      const dot = document.createElement('i');
      dot.className = k < h ? 'is-on' : k === h ? 'is-now' : '';
      return dot;
    }));
    const main = $(el, '[data-action="toggle"]');
    const label = phase === 'count' ? 'Done, go on' : until ? 'Pause' : 'Go on';
    main.setAttribute('aria-label', label);
    $(main, 'use').setAttribute('href', `#i-${phase === 'count' ? 'check' : until ? 'player-pause' : 'player-play'}`);
    $(el, '[data-action="back"]').disabled = i === 0 && h === 0;
    $(el, '[data-action="again"]').disabled = phase === 'count'; // nothing runs that could start again
    // What comes next: said the whole time, so that one can think ahead during the hold.
    const next = over ? -1 : session.exercises.findIndex((_x, k) => k > i && !done.has(k));
    const open = session.exercises.filter((_x, k) => !done.has(k)).length;
    fill(el, {
      nextLabel: over ? (open ? 'Left out' : 'Stretches') : next < 0 ? 'Last stretch' : 'Next',
      nextName: over ? (open ? `${open} of ${session.exercises.length}` : `${session.exercises.length} done`) : next < 0 ? '' : session.exercises[next].name,
      nextPlace: next < 0 ? '' : `${next + 1} of ${session.exercises.length}`,
    });
    renderList($(el, '[data-region="rows"]'), 'tpl-stretch-row', session.exercises.map((x) => ({ name: x.name, plan: planText(x) })), (row, x, k) => {
      const isNow = !over && k === i;
      row.classList.toggle('is-now', isNow);
      row.classList.toggle('is-done', done.has(k));
      $(row, '[data-region="num"]').textContent = done.has(k) ? '' : String(k + 1);
      const button = $(row, 'button');
      if (isNow) button.setAttribute('aria-current', 'step');
      button.setAttribute('aria-label', `${x.name}, ${x.plan}${done.has(k) ? ', done' : isNow ? ', now' : ''}`);
      button.addEventListener('click', () => { if (isNow) { showHow(); return; } done.delete(k); goTo(k, 0); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    });
    $(el, '[data-region="said"]').textContent = over ? 'All done' : `${doing}. ${now.side ? `${now.side} side. ` : ''}${ex.name}`;
    drawText().catch(() => { /* no connection: name and time are there */ });
    paint();
  };

  // The clock waits while a window is open. Returns what lets it go on, unless something else is in view by then.
  const wait = () => {
    const at = i;
    const ran = Boolean(until);
    pause();
    return () => { if (ran && el.isConnected && at === i) play(); };
  };
  // How it is done, in a window.
  const showHow = async () => {
    const ex = exercise();
    const at = i;
    const { root, close } = openSheet('tpl-stretch-how', { onClose: wait() });
    fill(root, { name: ex.name, why: ex.why ?? '' });
    renderList($(root, '[data-region="steps"]'), 'tpl-stretch-step', (media[ex.id]?.instructions ?? []).map((text) => ({ text })));
    const remove = $(root, '[data-action="remove"]');
    remove.hidden = !editable || session.exercises.length < 2;
    remove.addEventListener('click', () => { close(); onRemove(at); });
  };

  const drawSound = () => {
    const button = $(el, '[data-action="sound"]');
    button.setAttribute('aria-pressed', String(soundOn()));
    $(button, 'use').setAttribute('href', `#i-volume${soundOn() ? '' : '-off'}`);
  };
  $(el, '[data-action="toggle"]').addEventListener('click', toggle);
  $(el, '[data-action="clock"]').addEventListener('click', toggle);
  $(el, '[data-action="how"]').addEventListener('click', showHow);
  $(el, '[data-action="sound"]').addEventListener('click', () => { setSound(!soundOn()); if (soundOn()) chime('start'); drawSound(); });
  $(el, '[data-action="next"]').addEventListener('click', () => { 
    if (phase === 'ready') { startHold(); return; }
    if (phase === 'hold' && left < total / 2) held = true;
    goOn();
  });
  $(el, '[data-action="back"]').addEventListener('click', () => {
    if (h > 0) { goTo(i, h - 1); return; }
    if (i > 0) { done.delete(i - 1); goTo(i - 1, holdsOf(session.exercises[i - 1]).length - 1); }
  });

  // This hold once more, from its first second.
  $(el, '[data-action="again"]').addEventListener('click', () => { if (phase === 'hold') startHold(); else goTo(i, h); });
  el.addEventListener('pointerdown', wakeSound, { passive: true }); // the first tap anywhere allows the tones

  // Leaving the screen stops the clock; coming back shows where it was, waiting for Play.
  const whenLeft = () => { if (!el.isConnected || !/^#\/session\//.test(location.hash)) { stop(); pause(true); } };
  const stop = () => {
    clearInterval(timer);
    clearTimeout(rest);
    window.removeEventListener('hashchange', whenLeft);
  };
  window.addEventListener('hashchange', whenLeft);

  Promise.all(session.exercises.map(async (x) => { media[x.id] = await api.getExerciseMedia(x.id).catch(() => null); }))
    .then(() => { if (el.isConnected && phase !== 'end') drawText(); });

  const redraw = ({ ticked: now, at = i } = {}) => { // the plan changed: a stretch added, taken out or put back
    if (now) { done.clear(); now.forEach((k) => done.add(k)); }
    session.exercises.filter((x) => !(x.id in media)).forEach(async (x) => { media[x.id] = await api.getExerciseMedia(x.id).catch(() => null); if (el.isConnected) drawText(); });
    const open = session.exercises.findIndex((_x, k) => k >= at && !done.has(k));
    if (open === i && at === i && phase !== 'end' && !now) draw();
    else if (open < 0) { i = 0; h = 0; begin('end', 0); }
    else { const runs = Boolean(until); phase = 'end'; goTo(open, 0, runs); }
  };

  drawSound();
  loadPartial('muscle-zoom').catch(() => {});
  if (place?.end || session.exercises.every((_x, k) => done.has(k))) begin('end', 0);
  else if (place && session.exercises[i] && hold()) {
    goTo(i, h, false);
    if (place.left && hold().seconds) { phase = 'hold'; total = hold().seconds * 1000; left = place.left; draw(); }
  } else {
    i = session.exercises.findIndex((_x, k) => !done.has(k));
    phase = 'end'; // nothing before it: the time for a new stretch
    goTo(i, 0);
  }
  timer = setInterval(tick, 100);
  return { redraw, stop, wait, get ticked() { return [...done]; }, get at() { return i; } };
}
