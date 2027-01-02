// The running endurance workout (2027-01-02, the owner's picks from two rounds of drafts: the ring, and below the tone and
// the voice that make looking at it unnecessary). js/endurance-run.js keeps the time, this page only shows it. With a strap
// (Android app) the heart rate stands on a scale of the zones below the ring, or for an easy workout large in its place.
import { api } from '../api.js';
import { clearActive, getActive, resumeActive } from '../active-session.js';
import { act, getRun, handOver, largeOn, pulseOf, setLarge, setWaitHard } from '../endurance-run.js';
import { hardParts, isHard, leftInAll, leftOf, nameOf, placeOf, trained } from '../interval-clock.js';
import { change, changesWaiting } from '../outbox.js';
import { replaceWith } from '../router.js';
import { askTwice } from '../components/ask-twice.js';
import { busy } from '../components/busy.js';
import { setSound, soundOn, wakeSound } from '../components/chime.js';
import { openSheet } from '../components/sheet.js';
import { askStrap, openStrap, strap } from '../components/strap.js';
import { showToast } from '../components/toast.js';
import { canSpeak, setVoice, voiceOn } from '../components/voice.js';
import { $, $$, clone, fill } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';

const RING = 2 * Math.PI * 46;
const ARC = (4 * Math.PI) / 3; // the gauge, open at the bottom
const ZONES = [1, 2, 3, 4, 5];

export async function init(root, params) {
  const active = getActive();
  if (active?.id !== params[0] || !active.run) { replaceWith(`#/workout/${encodeURIComponent(params[0])}`); return; }
  let floors = [];
  const { steps } = active.run;
  const stage = $(root, '.run__stage');

  // The whole workout as steps: how long each is and how hard, those behind one pale.
  $(root, '[data-region="steps"]').append(...steps.map((step) => {
    const bar = document.createElement('i');
    bar.className = `run__step run__step--${step.zone}`;
    bar.style.setProperty('--minutes', step.minutes);
    return bar;
  }));
  const bars = $$(root, '.run__step');
  const easy = !steps.some(isHard);
  $(root, '[data-region="arcs"]').prepend(...ZONES.map(arcOf));

  const aimOf = (zone) => (!floors.length ? '' : zone >= 5 ? `from ${floors[4]} bpm` : zone <= 1 ? `up to ${floors[1] - 1} bpm` : `${floors[zone - 1]} to ${floors[zone] - 1} bpm`);

  const paint = () => {
    const run = getRun();
    if (!run) return;
    const now = Date.now();
    const left = leftOf(run, now);
    const share = run.over ? 1 : run.waiting ? 0 : left / (steps[run.i].minutes * 60000);
    const number = $(root, '[data-region="number"]');
    const text = run.waiting ? `+${clockText(now - run.waiting)}` : clockText(left);
    number.textContent = text;
    $(root, '[data-region="lineTime"]').textContent = text;
    stage.style.setProperty('--left', run.waiting ? 1 : share);
    number.classList.toggle('is-long', text.length > 4);
    const ring = $(root, '.run__ring-now');
    ring.style.strokeDashoffset = String(RING * (1 - share));
    ring.classList.toggle('is-empty', share === 0); // its round ends would leave a dot
    $(root, '[data-region="left"]').textContent = run.over ? '' : `${formatDuration(Math.ceil(leftInAll(run, now) / 60000))} left`;
    bars.forEach((bar, i) => bar.style.setProperty('--gone', run.over || i < run.i ? 1 : i > run.i ? 0 : 1 - share));
  };

  const pulse = () => {
    const run = getRun();
    if (!run) return;
    const { name, bpm } = strap();
    const { zone } = steps[run.i];
    const show = Boolean(name) && !run.over;
    const large = show && bpm > 0 && easy && largeOn() && floors.length && !run.waiting;
    Object.assign(stage.dataset, { pulse: !show ? 'none' : large ? 'large' : 'scale' });
    $(root, '[data-region="pulse"]').hidden = !show || large;
    $(root, '[data-region="large"]').hidden = !large;
    if (!show) return;
    fill(root, { bpm: bpm || '–', strap: bpm ? `Aim: ${aimOf(zone) || `zone ${zone}`}` : 'Looking for your strap', largeAim: aimOf(zone) });
    const scale = $(root, '.run__scale');
    scale.hidden = !floors.length;
    if (!floors.length) return;
    $$(scale, 'i').forEach((part, i) => part.classList.toggle('is-aim', i + 1 === zone));
    $$(root, '[data-region="arcs"] path').forEach((part, i) => part.classList.toggle('is-aim', i + 1 === zone));
    scale.classList.toggle('is-silent', !bpm);
    if (!bpm) return;
    const at = placeOnScale(floors, bpm);
    scale.style.setProperty('--at', at);
    const [x, y] = onArc(at);
    Object.entries({ cx: x, cy: y }).forEach(([k, v]) => $(root, '.run__needle').setAttribute(k, v));
  };

  const draw = () => {
    const run = getRun();
    if (!run) return;
    const step = steps[run.i];
    const next = steps[run.i + 1];
    const state = run.over ? 'over' : run.waiting ? 'wait' : run.end ? 'run' : 'pause';
    Object.assign(stage.dataset, { state, zone: step.zone });
    const hard = steps.filter(isHard).length;
    const minutes = minutesOf(run);
    fill(root, {
      place: run.over ? 'Workout done' : placeOf(steps, run.i) || active.title,
      what: { over: '', wait: 'Ready?', pause: 'Paused', run: nameOf(step) }[state],
      zone: state === 'wait' ? 'Tap to start' : `Zone ${step.zone}`,
      aim: state === 'wait' ? '' : aimOf(step.zone),
      nextLabel: run.over ? '' : next ? 'Next' : 'Last part',
      next: run.over ? [formatDuration(minutes), hard && `${hardParts(run, run.over).length} of ${hard} ${hard === 1 ? 'interval' : 'intervals'}`, pulseOf(active.id) && `${pulseOf(active.id)} bpm`].filter(Boolean).join(' · ')
        : next ? `${nameOf(next)} ${next.minutes} min` : '',
    });
    bars.forEach((bar, i) => bar.classList.toggle('is-now', !run.over && i === run.i));
    const main = $(root, '[data-action="toggle"]');
    main.setAttribute('aria-label', state === 'run' ? 'Pause' : state === 'wait' ? 'Start the hard part' : 'Go on');
    $(main, 'use').setAttribute('href', `#i-player-${state === 'run' ? 'pause' : 'play'}`);
    $(root, '[data-region="said"]').textContent = run.over ? 'Workout done' : `${placeOf(steps, run.i)} ${nameOf(step)}, ${step.minutes} minutes`;
    pulse();
    paint();
  };

  const save = async (button) => {
    const run = getRun();
    const known = { minutes: minutesOf(run), intervals: hardParts(run, run.over), avgHr: pulseOf(active.id) };
    try {
      await busy(button, () => change('done', { session: active.id, known, at: run.over }));
    } catch (error) {
      if (error?.status !== 404) { showToast(error.message || 'Could not save. Try again.'); return; }
      showToast('This workout is not in your plan any more. Log it under Add.');
    }
    clearActive();
    if (changesWaiting()) showToast('Saved on your phone. Your server gets it once you are online.');
    replaceWith(`#/workout/${encodeURIComponent(active.id)}`);
  };
  const stop = () => {
    const kept = getActive();
    clearActive();
    location.hash = '#/today';
    showToast('Workout stopped. Nothing was recorded.', { action: 'Undo', onAction: () => { resumeActive(kept); location.hash = `#/run/${encodeURIComponent(kept.id)}`; } });
  };

  ['toggle', 'skip', 'back'].forEach((what) => $(root, `[data-action="${what}"]`).addEventListener('click', () => act(what)));
  ['clock', 'line'].forEach((what) => $(root, `[data-action="${what}"]`).addEventListener('click', () => { if (!getRun().over) act('toggle'); }));
  $(root, '[data-action="save"]').addEventListener('click', (event) => save(event.currentTarget));
  $(root, '[data-action="menu"]').addEventListener('click', () => openMenu({ title: active.title, steps, stop,
    finish: () => { act('finish'); save($(root, '[data-action="save"]')); } }));
  root.addEventListener('pointerdown', wakeSound, { passive: true }); // the first tap anywhere allows the tones

  draw();
  api.getHeartRate().then(({ zones }) => { floors = zones; draw(); }, () => { /* the zone's number is enough */ });
  const painting = setInterval(() => { if (root.isConnected) paint(); else leave(); }, 200);
  const leave = () => { clearInterval(painting); window.removeEventListener('sport:run', draw); window.removeEventListener('sport:strap', pulse); };
  window.addEventListener('sport:run', draw);
  window.addEventListener('sport:strap', pulse);
  askStrap();
}

const minutesOf = (run) => Math.max(1, Math.round(trained(run, run.over ?? Date.now()) / 60000));

// Where a heart rate stands on five zones of the same width, 0 to 1; the last one counts as wide as the one before.
// RunState.placeOf in the Android app does the same.
function placeOnScale(floors, bpm) {
  const edges = [...floors, 2 * floors[4] - floors[3]];
  const held = Math.min(edges[5], Math.max(edges[0], bpm));
  const i = Math.max(0, floors.findLastIndex((from) => held >= from));
  return (i + (held - edges[i]) / (edges[i + 1] - edges[i])) / 5;
}

const point = (angle) => [50 + 45 * Math.sin(angle), 50 - 45 * Math.cos(angle)].map((n) => n.toFixed(2));
const onArc = (share) => point(ARC * (share - 0.5));
function arcOf(zone) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const from = point(ARC * ((zone - 1) / 5 - 0.5) + 0.02);
  const to = point(ARC * (zone / 5 - 0.5) - 0.02);
  path.setAttribute('d', `M${from.join(' ')}A45 45 0 0 1 ${to.join(' ')}`);
  path.setAttribute('class', `run__arc--${zone}`);
  return path;
}

function clockText(ms) {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function openMenu({ title, steps, finish, stop }) {
  const { root, close } = openSheet('tpl-run-menu');
  fill(root, { title });
  const switches = [
    { label: 'Sound', on: soundOn(), set: (on) => { setSound(on); handOver(); } },
    canSpeak() && { label: 'Voice', note: 'says what comes next', on: voiceOn(), set: (on) => { setVoice(on); handOver(); } },
    strap().name && !steps.some(isHard) && { label: 'Heart rate large', note: 'the time below it', on: largeOn(), set: setLarge },
    steps.some(isHard) && { label: 'Hard part waits for me', note: 'for traffic: tap when the road is free', on: getRun().waitHard, set: setWaitHard },
  ].filter(Boolean);
  $(root, '[data-region="switches"]').append(...switches.map(({ label, note = '', on, set }) => {
    const row = fill(clone('tpl-run-switch'), { label, note });
    let now = on;
    const show = () => row.setAttribute('aria-checked', String(now));
    row.addEventListener('click', () => { now = !now; set(now); show(); });
    show();
    return row;
  }));
  const over = Boolean(getRun().over);
  const belt = $(root, '[data-action="strap"]');
  belt.hidden = over || strap().state === 'none';
  fill(belt, { strap: strap().bpm ? `${strap().bpm} bpm` : strap().name ? 'not in reach' : 'connect one' });
  belt.addEventListener('click', () => { close(); openStrap(); });
  const end = $(root, '[data-action="finish"]');
  end.hidden = over;
  end.addEventListener('click', () => { close(); finish(); });
  askTwice($(root, '[data-action="stop"]'), () => { close(); stop(); }, { question: 'Tap again to stop' });
}
