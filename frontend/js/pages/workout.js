import { api } from '../api.js';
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
  $(root, '[data-region="chart-title"]').textContent = done ? 'Planned zones and your heart rate' : 'Structure';

  drawChart(root, w, total);

  // Steps: repeated interval pairs are grouped into one line, as Garmin shows them
  renderList($(root, '[data-region="steps"]'), 'tpl-step', groupSteps(w.steps), (el, s) => {
    $(el, '.workout__zone').classList.add(`workout__zone--${s.zone}`);
  });

  if (done) {
    const stats = $(root, '[data-region="stats"]');
    stats.hidden = false;
    renderList(stats, 'tpl-stat', w.actual.stats);
    $(root, '[data-region="result"]').hidden = false;
    renderList($(root, '[data-region="intervals"]'), 'tpl-interval',
      w.actual.intervals.map((i) => ({ ...i, hitLabel: i.hit ? 'Reached' : 'Just below' })),
      (row, i) => { if (!i.hit) row.classList.add('is-short'); });
    fill(root, { coach: w.actual.coach });
  } else {
    $(root, '[data-region="notes"]').hidden = false;
    renderList($(root, '[data-region="note-list"]'), 'tpl-note', w.notes.map((text) => ({ text })));
    $(root, '[data-region="planned-actions"]').hidden = false;
    // Changes go through the coach: the message is prepared there and sent when you tap Send.
    const ask = (text) => { location.hash = `#/coach/ask/${encodeURIComponent(text)}`; };
    $(root, '[data-action="short"]').addEventListener('click', () => ask(`I only have 60 minutes for “${w.title}”. Please shorten it.`));
    $(root, '[data-action="indoor"]').addEventListener('click', () => ask(`I will do “${w.title}” indoors on the trainer. Please adapt it.`));
  }
}

function groupSteps(steps) {
  const out = [];
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];
    if (s.kind === 'work' && steps[i + 1]?.kind === 'recover' && s.label.startsWith('Interval')) {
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
  if (w.actual?.hr) {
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
    [...zones.map((z) => ({ label: `Z${z} ${ZONE_NAME[z]}`, z })), ...(w.actual?.hr ? [{ label: 'Your heart rate', z: 'hr' }] : [])],
    (el, item) => el.classList.add(`workout__legend-item--${item.z}`));
}
