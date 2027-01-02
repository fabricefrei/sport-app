import { api } from '../api.js';
import { getActive, screenOf } from '../active-session.js';
import { startRun } from '../endurance-run.js';
import { change, takeBackDone } from '../outbox.js';
import { isoDay } from '../phone-copy.js';
import { busy } from '../components/busy.js';
import { wakeSound } from '../components/chime.js';
import { offerDelete } from '../components/delete-activity.js';
import { leavePage, offerDeletePlanned } from '../components/delete-planned.js';
import { offerEdit } from '../components/edit-done.js';
import { offerEveryWeek } from '../components/hand-sheet.js';
import { openLessTime } from '../components/less-time.js';
import { askMaxHr } from '../components/max-hr.js';
import { renderShare, shareInfo } from '../components/share-workout.js';
import { showToast } from '../components/toast.js';
import { bindStepper } from '../components/stepper.js';
import { menuButton } from '../components/workout-menu.js';
import { $, fill, renderList } from '../utils/dom.js';
import { numberBetween } from '../utils/number.js';
import { formatDuration } from '../utils/format.js';

const NS = 'http://www.w3.org/2000/svg';
const ZONE_NAME = { 1: 'Recovery', 2: 'Endurance', 3: 'Tempo', 4: 'Threshold', 5: 'VO2max' };

export async function init(root, params) {
  const [w, share] = await Promise.all([api.getWorkout(params[0]), shareInfo(params[0])]);
  const done = w.status === 'done';
  const total = w.steps.reduce((sum, s) => sum + s.minutes, 0);

  fill(root, {
    title: w.title,
    meta: [w.day, w.sport + (w.plannedSport ? ` (planned: ${w.plannedSport})` : ''), done ? '' : formatDuration(total)].filter(Boolean).join(' · '),
    headline: headline(w, done),
    stepsTitle: done ? 'As planned' : 'Steps',
    summary: w.summary,
  });
  const recorded = done && w.actual?.hr?.length;
  if (recorded) drawRecording(root, w.actual);
  else drawChart(root, w, total);

  // Steps: repeated interval pairs are grouped into one line, as Garmin shows them
  renderList($(root, '[data-region="steps"]'), 'tpl-step', groupSteps(w.steps), (el, s) => {
    $(el, '.workout__zone').classList.add(`workout__zone--${s.zone}`);
  });

  const notes = done ? [] : w.notes ?? [];
  $(root, '[data-region="notes"]').hidden = !w.summary && !notes.length;
  $(root, '[data-field="summary"]').hidden = !w.summary;
  renderList($(root, '[data-region="note-list"]'), 'tpl-note', notes.map((text) => ({ text })));

  const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
  if (done) {
    const actual = w.actual ?? { stats: [], intervals: [], coach: '' };
    $(root, '[data-region="stats-card"]').hidden = !actual.stats.length;
    renderList($(root, '[data-region="stats"]'), 'tpl-stat', actual.stats);
    const big = actual.stats.slice(0, 3);
    $(root, '[data-region="big3"]').hidden = !big.length;
    renderList($(root, '[data-region="big3"]'), 'tpl-big', big);
    renderZones(root, actual);
    // The interval table and the coach's note only exist for recorded workouts.
    $(root, '[data-region="result"]').hidden = !actual.intervals.length;
    $(root, '[data-region="coach-note"]').hidden = !actual.coach;
    const main = actual.intervalMain ?? '';
    const head = $(root, '[data-region="main-head"]');
    head.textContent = main;
    head.hidden = !main;
    renderList($(root, '[data-region="intervals"]'), 'tpl-interval', actual.intervals,
      (row, i) => {
        $(row, '[data-region="main-cell"]').hidden = !main;
        if (i.result) row.classList.add(`is-${i.result}`);
      });
    fill(root, { coach: actual.coach, intervalNote: actual.intervalNote ?? '' });
    $(root, '.workout__interval-note').hidden = !actual.intervalNote;
    $(root, '[data-region="by-hand"]').hidden = !w.byHand;
    offerEdit($(root, '[data-action="edit"]'), w.doneId);
    offerDelete($(root, '[data-action="delete"]'), { id: w.activityId, title: w.title });
    renderShare($(root, '[data-region="share"]'), share);
    $(root, '[data-action="undo-done"]').addEventListener('click', async (event) => {
      event.currentTarget.disabled = true;
      try {
        if (!await takeBackDone(w.id)) await api.undoWorkoutDone(w.id);
        refresh();
      } catch (error) {
        event.currentTarget.disabled = false;
        showToast(error.message);
      }
    });
  } else if (getActive()?.id === w.id) {
    const resume = $(root, '[data-action="start"]');
    resume.textContent = 'Resume';
    resume.hidden = false;
    resume.addEventListener('click', () => { location.hash = screenOf(getActive() ?? { id: w.id, run: true }); });
  } else {
    setupStart(root, w);
    setupEdit(root, w, refresh);
    offerDeletePlanned(root, w);
    $(root, '[data-region="planned-actions"]').hidden = false;
    offerEveryWeek(root, w.id, w.everyWeek);
    const item = { ...w, kind: 'endurance', detail: 'workout' };
    menuButton($(root, '[data-action="menu"]'), item, w.date, { leave: leavePage(root) });
    $(root, '[data-action="short"]').hidden = w.date < isoDay(new Date());
    $(root, '[data-action="short"]').addEventListener('click', () => openLessTime(item));
    // This one goes through the coach: the message is prepared there and sent when you tap Send.
    const ask = (text) => { location.hash = `#/coach/ask/${encodeURIComponent(text)}`; };
    const indoor = $(root, '[data-action="indoor"]');
    indoor.hidden = w.sport !== 'Ride';
    indoor.addEventListener('click', () => ask(`I will do “${w.title}” indoors on the trainer. Please adapt it.`));

    // No watch, or not recorded: say it is done, with whatever is known about it.
    const openDone = $(root, '[data-region="open-done"]');
    openDone.hidden = false;
    openDone.addEventListener('click', () => { openDone.hidden = true; $(root, '[data-region="mark-done"]').hidden = false; });
    $(root, '#done-minutes').value = total;
    $(root, '[data-action="mark-done"]').addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const number = (selector, name, min, max, more = {}) => numberBetween($(root, selector), name, min, max, { optional: true, ...more }) ?? undefined;
      try {
        const known = {
          minutes: number('#done-minutes', 'Minutes', 1, 1440, { whole: true }),
          distanceKm: number('#done-km', 'Distance', 0, 1000, { unit: 'km' }),
          avgHr: number('#done-hr', 'Avg heart rate', 30, 250, { whole: true }),
        };
        await busy(button, () => change('done', { session: w.id, known }));
        showToast('Marked as done.');
        refresh();
      } catch (error) {
        showToast(error.message);
      }
    });
  }
}

// Runs it on the phone's own clock (js/endurance-run.js).
function setupStart(root, w) {
  const start = $(root, '[data-action="start"]');
  start.hidden = !w.steps.length;
  start.addEventListener('click', async () => {
    const other = getActive();
    if (other) { showToast(`“${other.title}” is running. Finish or stop it first.`); return; }
    wakeSound(); // a browser allows tones only after a tap
    if (!await askMaxHr()) return;
    startRun(w);
    location.hash = screenOf(getActive());
  });
}

// The one sentence of this page: what the hard part is, or how it went.
function headline(w, done) {
  const found = (w.actual?.intervals ?? []).filter((i) => i.result);
  if (done && found.length) return `${found.filter((i) => i.result === 'reached').length} of ${found.length} intervals reached`;
  if (done) return 'Done';
  const main = groupSteps(w.steps).sort((a, b) => b.zone - a.zone || b.minutes - a.minutes)[0];
  if (!main) return w.summary ?? '';
  const feel = (main.target ?? '').split('. ')[0].replace(/\.$/, '');
  return `${/×/.test(main.label) ? main.label : `${main.minutes} min in zone ${main.zone}`}.${feel ? ` ${feel}.` : ''}`;
}

// ---- changing the steps before the workout --------------------------------------------------------
// The editor works on blocks: single steps, and one block for repeated hard/easy intervals.
function toBlocks(steps) {
  const blocks = [];
  for (let i = 0; i < steps.length; i += 1) {
    const reps = equalIntervals(steps, i);
    if (reps < 2) { blocks.push({ type: 'step', step: { ...steps[i] } }); continue; }
    blocks.push({ type: 'intervals', work: { ...steps[i] }, rest: { ...steps[i + 1] }, reps });
    i += 2 * (reps - 1);
  }
  return blocks;
}

function toSteps(blocks) {
  let interval = 0;
  return blocks.flatMap((b) => {
    if (b.type === 'step') return [isInterval(b.step) ? { ...b.step, label: `Interval ${interval += 1}` } : b.step];
    return Array.from({ length: b.reps }, (_, n) => [
      { ...b.work, label: `Interval ${interval += 1}` },
      ...(n < b.reps - 1 ? [b.rest] : []),
    ]).flat();
  }).map(({ kind, label, minutes, zone, target }) => ({ kind, label: label ?? '', minutes, zone, target: target ?? '' }));
}

function setupEdit(root, w, refresh) {
  const button = $(root, '[data-action="edit-steps"]');
  const view = $(root, '[data-region="steps"]');
  const editor = $(root, '[data-region="edit"]');
  const list = $(root, '[data-region="edit-steps"]');
  const total = $(root, '[data-region="edit-total"]');
  button.hidden = false;
  let blocks = [];
  const minutes = (n) => `${n} min`;
  const showTotal = () => { total.textContent = `Total ${formatDuration(toSteps(blocks).reduce((sum, s) => sum + s.minutes, 0))}`; };

  const draw = () => {
    list.replaceChildren(...blocks.map((b, index) => {
      const el = document.getElementById(b.type === 'step' ? 'tpl-edit-step' : 'tpl-edit-intervals').content.firstElementChild.cloneNode(true);
      const zone = b.type === 'step' ? b.step.zone : b.work.zone;
      $(el, '.workout__zone').classList.add(`workout__zone--${zone}`);
      if (b.type === 'step') {
        fill(el, { zoneLabel: `Z${zone}`, label: b.step.label, target: b.step.target ?? '' });
        bindStepper($(el, '[data-region="minutes"]'), { value: b.step.minutes, min: 1, max: 300, format: minutes, label: 'minutes',
          onChange: (v) => { b.step.minutes = v; showTotal(); } });
        $(el, '[data-action="remove"]').addEventListener('click', () => {
          if (blocks.length === 1) { showToast('A workout needs at least one step.'); return; }
          blocks = blocks.filter((_, i) => i !== index);
          draw();
        });
      } else {
        fill(el, { zoneLabel: `Z${zone}`, target: b.work.target ?? '' });
        bindStepper($(el, '[data-region="reps"]'), { value: b.reps, min: 1, max: 20, label: 'repeats', format: (v) => `${v} ×`,
          onChange: (v) => { b.reps = v; showTotal(); } });
        bindStepper($(el, '[data-region="work"]'), { value: b.work.minutes, min: 1, max: 60, format: minutes, label: 'minutes hard',
          onChange: (v) => { b.work.minutes = v; showTotal(); } });
        bindStepper($(el, '[data-region="rest"]'), { value: b.rest.minutes, min: 1, max: 30, format: minutes, label: 'minutes easy',
          onChange: (v) => { b.rest.minutes = v; showTotal(); } });
      }
      return el;
    }));
    showTotal();
  };

  const toggle = (editing) => {
    editor.hidden = !editing;
    view.hidden = editing;
    button.hidden = editing;
  };
  button.addEventListener('click', () => {
    blocks = toBlocks(w.steps);
    draw();
    toggle(true);
  });
  $(root, '[data-action="edit-cancel"]').addEventListener('click', () => toggle(false));
  $(root, '[data-action="edit-save"]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    try {
      await busy(button, () => change('steps', { session: w.id, steps: toSteps(blocks) }), { done: 'Saved' });
      showToast('Workout changed.');
      refresh();
    } catch (error) {
      showToast(error.message);
    }
  });
}

const isInterval = (s) => s?.kind === 'work' && (s.label ?? '').startsWith('Interval');

// How many equal intervals start at this step: same length and zone, with the same pause between them. A pyramid
// (2, 3, 4 min) is not equal: every step of it stands for itself.
function equalIntervals(steps, i) {
  const same = (a, b) => a.minutes === b.minutes && a.zone === b.zone;
  let reps = isInterval(steps[i]) ? 1 : 0;
  for (let k = i + 1; reps && steps[k]?.kind === 'recover' && isInterval(steps[k + 1])
    && same(steps[k + 1], steps[i]) && same(steps[k], steps[i + 1]); k += 2) reps += 1;
  return reps;
}

function groupSteps(steps) {
  const out = [];
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];
    const reps = equalIntervals(steps, i);
    if (reps > 1) {
      const rec = steps[i + 1];
      out.push({ ...s, label: `${reps} × ${s.minutes} min hard`, time: `${reps * s.minutes + (reps - 1) * rec.minutes} min`,
        target: `${s.target ? `${s.target}. ` : ''}Between: ${rec.minutes} min ${(rec.target ?? '').toLowerCase()}`.trim(), zoneLabel: `Z${s.zone}` });
      i += 2 * (reps - 1);
      continue;
    }
    out.push({ ...s, time: `${s.minutes} min`, zoneLabel: `Z${s.zone}` });
  }
  return out;
}

// A recorded workout: the heart-rate curve over the real time, with the intervals the app found in it as
// bands in their planned zone colour (the plan's own timing rarely matches a ride on real roads).
function drawRecording(root, actual) {
  const W = 640, H = 200;
  const stepS = actual.stepS ?? 60;
  const total = (actual.hr.length * stepS) / 60;
  const x = (min) => (min / total) * W;
  const bars = $(root, '[data-region="bars"]');
  const found = actual.intervals.filter((i) => i.startMin != null);
  found.forEach((i) => {
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', x(i.startMin)); rect.setAttribute('width', Math.max(2, x(i.durationMin)));
    rect.setAttribute('y', 0); rect.setAttribute('height', H);
    rect.setAttribute('class', `workout__band workout__bar--${i.zone}`);
    const title = document.createElementNS(NS, 'title');
    title.textContent = `Interval ${i.label}: ${i.resultLabel}`;
    rect.append(title);
    bars.append(rect);
  });

  const values = actual.hr.filter((v) => v != null);
  const lo = Math.min(...values) - 5, hi = Math.max(...values) + 5;
  const y = (bpm) => H - ((bpm - lo) / (hi - lo)) * H;
  const points = [];
  actual.hr.forEach((bpm, i) => { if (bpm != null) points.push(`${x((i + 0.5) * stepS / 60).toFixed(1)},${y(bpm).toFixed(1)}`); });
  $(root, '[data-region="hr"]').setAttribute('points', points.join(' '));
  drawScale(root, lo, hi);
  $(root, '[data-region="chart"]').setAttribute('aria-label', 'Heart rate over the workout, with the intervals marked');

  drawAxis(root, total);
}

// A quiet scale for the heart rate: two or three round values with a thin line across the picture.
function drawScale(root, lo, hi) {
  const figure = $(root, '.workout__chart');
  const step = hi - lo > 90 ? 40 : hi - lo > 40 ? 20 : 10;
  const scale = document.createElement('div');
  scale.className = 'workout__scale';
  scale.setAttribute('aria-hidden', 'true');
  scale.append(Object.assign(document.createElement('small'), { textContent: 'bpm' }));
  for (let v = Math.ceil((lo + 3) / step) * step; v < hi - (hi - lo) * 0.12; v += step) {
    const line = Object.assign(document.createElement('span'), { textContent: String(v) });
    line.style.setProperty('--at', `${(1 - (v - lo) / (hi - lo)) * 100}%`);
    scale.append(line);
  }
  figure.classList.add('has-scale');
  figure.prepend(scale);
}

function renderZones(root, actual) {
  const zones = actual.zones ?? [];
  const card = $(root, '[data-region="zones-card"]');
  card.hidden = !zones.length;
  if (!zones.length) return;
  const most = Math.max(...zones.map((z) => z.minutes), 1);
  renderList($(root, '[data-region="zones"]'), 'tpl-zone',
    zones.map((z) => ({ ...z, name: `Z${z.zone} ${ZONE_NAME[z.zone]}`, time: formatDuration(Math.round(z.minutes)) })),
    (el, z) => {
      const bar = $(el, '.workout__zone-fill');
      bar.classList.add(`workout__zone--${z.zone}`);
      bar.style.setProperty('--share', `${(z.minutes / most) * 100}%`);
    });
}

function drawAxis(root, total) {
  const axis = $(root, '[data-region="axis"]');
  const step = total > 90 ? 30 : total > 60 ? 15 : 10;
  for (let m = 0; m <= total; m += step) {
    const label = document.createElement('span');
    label.textContent = `${m}′`;
    label.className = 'workout__tick';
    label.dataset.at = String(Math.round((m / total) * 100));
    axis.append(label);
  }
  // Position ticks with a CSS custom property set from JS (no inline style attributes in HTML).
  axis.querySelectorAll('.workout__tick').forEach((el) => {
    const at = Number(el.dataset.at);
    el.style.setProperty('--at', `${at}%`);
    el.style.setProperty('--shift', at < 3 ? '0%' : at > 96 ? '-100%' : '-50%'); // the outer ones stay inside
  });
}

function drawChart(root, w, total) {
  const W = 640, H = 200;
  const x = (min) => (min / total) * W;
  const bars = $(root, '[data-region="bars"]');
  const top = Math.max(3, ...w.steps.map((s) => s.zone)); // an easy workout fills the picture too
  let t = 0;
  w.steps.forEach((s) => {
    const h = (s.zone / top) * H;
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', x(t) + 0.5); rect.setAttribute('width', Math.max(1, x(s.minutes) - 1));
    rect.setAttribute('y', H - h); rect.setAttribute('height', h);
    rect.setAttribute('class', `workout__bar workout__bar--${s.zone}`);
    const title = document.createElementNS(NS, 'title');
    title.textContent = `${s.label}: ${s.minutes} min, zone ${s.zone} (${ZONE_NAME[s.zone]})`;
    rect.append(title);
    bars.append(rect);
    t += s.minutes;
  });

  $(root, '[data-region="hr"]').remove();
  drawAxis(root, total);
}
