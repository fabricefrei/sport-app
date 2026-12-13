import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { bindStepper } from '../components/stepper.js';
import { $, fill, renderList } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';

const NS = 'http://www.w3.org/2000/svg';
const ZONE_NAME = { 1: 'Recovery', 2: 'Endurance', 3: 'Tempo', 4: 'Threshold', 5: 'VO2max' };

export async function init(root, params) {
  const w = await api.getWorkout(params[0]);
  const done = w.status === 'done';
  const total = w.steps.reduce((sum, s) => sum + s.minutes, 0);

  fill(root, {
    day: w.day,
    title: w.title,
    meta: `${w.sport} · ${formatDuration(total)} · ${done ? 'done' : 'planned'}`,
    deviceStatus: done ? w.deviceStatus : '', // sending workouts to a device is not built
    summary: w.summary,
  });
  $(root, '[data-region="chart-title"]').textContent = done && w.actual?.hr?.length ? 'Planned zones and your heart rate' : 'Structure';

  drawChart(root, w, total);

  // Steps: repeated interval pairs are grouped into one line, as Garmin shows them
  renderList($(root, '[data-region="steps"]'), 'tpl-step', groupSteps(w.steps), (el, s) => {
    $(el, '.workout__zone').classList.add(`workout__zone--${s.zone}`);
  });

  const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
  if (done) {
    const actual = w.actual ?? { stats: [], intervals: [], coach: '' };
    const stats = $(root, '[data-region="stats"]');
    stats.hidden = !actual.stats.length;
    renderList(stats, 'tpl-stat', actual.stats);
    // The interval table and the coach's note only exist for recorded workouts.
    $(root, '[data-region="result"]').hidden = !actual.intervals.length && !actual.coach;
    $(root, '.workout__intervals').hidden = !actual.intervals.length;
    renderList($(root, '[data-region="intervals"]'), 'tpl-interval',
      actual.intervals.map((i) => ({ ...i, hitLabel: i.hit ? 'Reached' : 'Just below' })),
      (row, i) => { if (!i.hit) row.classList.add('is-short'); });
    fill(root, { coach: actual.coach });
    $(root, '[data-region="result"] .why').hidden = !actual.coach;
    $(root, '[data-region="by-hand"]').hidden = !w.byHand;
    $(root, '[data-action="undo-done"]').addEventListener('click', async (event) => {
      event.currentTarget.disabled = true;
      try {
        await api.undoWorkoutDone(w.id);
        refresh();
      } catch (error) {
        event.currentTarget.disabled = false;
        showToast(error.message);
      }
    });
  } else {
    setupEdit(root, w, refresh);
    const notes = w.notes ?? [];
    $(root, '[data-region="notes"]').hidden = !notes.length;
    renderList($(root, '[data-region="note-list"]'), 'tpl-note', notes.map((text) => ({ text })));
    $(root, '[data-region="planned-actions"]').hidden = false;
    // Changes go through the coach: the message is prepared there and sent when you tap Send.
    const ask = (text) => { location.hash = `#/coach/ask/${encodeURIComponent(text)}`; };
    $(root, '[data-action="short"]').addEventListener('click', () => ask(`I have less time for “${w.title}” on ${w.day}: only `));
    const indoor = $(root, '[data-action="indoor"]');
    indoor.hidden = w.sport !== 'Ride';
    indoor.addEventListener('click', () => ask(`I will do “${w.title}” indoors on the trainer. Please adapt it.`));

    // No watch, or not recorded: say it is done, with whatever is known about it.
    $(root, '[data-region="mark-done"]').hidden = false;
    $(root, '#done-minutes').value = total;
    $(root, '[data-action="mark-done"]').addEventListener('click', async (event) => {
      const number = (selector) => Number($(root, selector).value) || undefined;
      event.currentTarget.disabled = true;
      try {
        await api.markWorkoutDone(w.id, { minutes: number('#done-minutes'), distanceKm: number('#done-km'), avgHr: number('#done-hr') });
        showToast('Marked as done.');
        refresh();
      } catch (error) {
        event.currentTarget.disabled = false;
        showToast(error.message);
      }
    });
  }
}

// ---- changing the steps before the workout --------------------------------------------------------
// The editor works on blocks: single steps, and one block for repeated hard/easy intervals.
function toBlocks(steps) {
  const blocks = [];
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];
    // the same intervals the step list groups: hard parts named "Interval …" with recoveries between
    if (s.kind === 'work' && (s.label ?? '').startsWith('Interval') && steps[i + 1]?.kind === 'recover' && steps[i + 2]?.kind === 'work') {
      let end = i;
      while (steps[end + 1]?.kind === 'recover' && steps[end + 2]?.kind === 'work') end += 2;
      blocks.push({ type: 'intervals', work: { ...s }, rest: { ...steps[i + 1] }, reps: (end - i) / 2 + 1 });
      i = end;
      continue;
    }
    blocks.push({ type: 'step', step: { ...s } });
  }
  return blocks;
}

function toSteps(blocks) {
  return blocks.flatMap((b) => {
    if (b.type === 'step') return [b.step];
    return Array.from({ length: b.reps }, (_, n) => [
      { ...b.work, label: `Interval ${n + 1}` },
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
    event.currentTarget.disabled = true;
    try {
      await api.editWorkout(w.id, toSteps(blocks));
      showToast('Workout changed.');
      refresh();
    } catch (error) {
      event.currentTarget.disabled = false;
      showToast(error.message);
    }
  });
}

function groupSteps(steps) {
  const out = [];
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];
    if (s.kind === 'work' && steps[i + 1]?.kind === 'recover' && (s.label ?? '').startsWith('Interval')) {
      const reps = steps.filter((x) => x.kind === 'work').length;
      const rec = steps[i + 1];
      out.push({ ...s, label: `${reps} × ${s.minutes} min hard`, time: `${reps * s.minutes + (reps - 1) * rec.minutes} min`,
        target: `${s.target}. Between: ${rec.minutes} min ${rec.target.toLowerCase()}`, zoneLabel: `Z${s.zone}` });
      i = steps.lastIndexOf(steps.filter((x) => x.kind === 'work').at(-1));
      continue;
    }
    out.push({ ...s, time: `${s.minutes} min`, zoneLabel: `Z${s.zone}` });
  }
  return out;
}

function drawChart(root, w, total) {
  const W = 640, H = 200;
  const x = (min) => (min / total) * W;
  const bars = $(root, '[data-region="bars"]');
  let t = 0;
  w.steps.forEach((s) => {
    const h = (s.zone / 5) * (H - 20);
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

  const hr = $(root, '[data-region="hr"]');
  if (w.actual?.hr?.length) {
    // 90–185 bpm mapped onto the chart height
    const y = (bpm) => H - ((bpm - 90) / (185 - 90)) * H;
    hr.setAttribute('points', w.actual.hr.map((bpm, i) => `${x(i + 0.5).toFixed(1)},${y(bpm).toFixed(1)}`).join(' '));
  } else {
    hr.remove();
  }

  const axis = $(root, '[data-region="axis"]');
  const step = total > 60 ? 15 : 10;
  for (let m = 0; m <= total; m += step) {
    const label = document.createElement('span');
    label.textContent = `${m}′`;
    label.className = 'workout__tick';
    label.dataset.at = String(Math.round((m / total) * 100));
    axis.append(label);
  }
  // Position ticks with a CSS custom property set from JS (no inline style attributes in HTML).
  axis.querySelectorAll('.workout__tick').forEach((el) => el.style.setProperty('--at', `${el.dataset.at}%`));

  const zones = [...new Set(w.steps.map((s) => s.zone))].sort();
  renderList($(root, '[data-region="legend"]'), 'tpl-legend',
    [...zones.map((z) => ({ label: `Z${z} ${ZONE_NAME[z]}`, z })), ...(w.actual?.hr?.length ? [{ label: 'Your heart rate', z: 'hr' }] : [])],
    (el, item) => el.classList.add(`workout__legend-item--${item.z}`));
}
