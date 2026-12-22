// Body weight card on Progress: the latest weight, a small line over time, and a sheet to add, edit or
// delete entries. Fully optional: without entries the card only explains what it is for.
import { api } from '../api.js';
import { openSheet } from './sheet.js';
import { askTwice } from './ask-twice.js';
import { busy } from './busy.js';
import { showToast } from './toast.js';
import { $, fill, renderList } from '../utils/dom.js';

const SVG = 'http://www.w3.org/2000/svg';
const W = 320;
const H = 120;
const PAD = { top: 10, right: 12, bottom: 20, left: 34 };
const kgText = (kg) => `${Number.isInteger(kg) ? kg : kg.toFixed(1)} kg`;
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function el(name, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG, name);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  parent?.append(node);
  return node;
}

// One series over time: thin line, dots, a light grid with three weight labels, first and last date below.
// Tapping or hovering shows the nearest entry above the chart.
function drawChart(svg, readout, entries) {
  const points = [...entries].reverse(); // oldest first
  const days = (iso) => Date.parse(`${iso}T12:00:00`) / 864e5;
  const x0 = days(points[0].date);
  const span = Math.max(1, days(points.at(-1).date) - x0);
  const kgs = points.map((p) => p.kg);
  let lo = Math.min(...kgs);
  let hi = Math.max(...kgs);
  // Whole kilograms at the edges, at least 2 kg apart, so small day-to-day changes don't look dramatic.
  lo = Math.floor(lo - 0.3);
  hi = Math.max(Math.ceil(hi + 0.3), lo + 2);
  const x = (iso) => PAD.left + ((days(iso) - x0) / span) * (W - PAD.left - PAD.right);
  const y = (kg) => PAD.top + (1 - (kg - lo) / (hi - lo)) * (H - PAD.top - PAD.bottom);

  svg.replaceChildren();
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  [lo, (lo + hi) / 2, hi].filter(Number.isInteger).forEach((kg) => {
    el('line', { class: 'bw__grid', x1: PAD.left, x2: W - PAD.right, y1: y(kg), y2: y(kg) }, svg);
    el('text', { class: 'bw__axis', x: PAD.left - 6, y: y(kg) + 4, 'text-anchor': 'end' }, svg).textContent = kg;
  });
  [[points[0], 'start'], [points.at(-1), 'end']].forEach(([p, anchor]) => {
    if (anchor === 'end' && points.length === 1) return;
    el('text', { class: 'bw__axis', x: x(p.date), y: H - 4, 'text-anchor': anchor }, svg).textContent = p.label;
  });
  el('polyline', { class: 'bw__line', points: points.map((p) => `${x(p.date)},${y(p.kg)}`).join(' ') }, svg);
  const dots = points.map((p) => el('circle', { class: 'bw__dot', cx: x(p.date), cy: y(p.kg), r: 3.5 }, svg));
  dots.at(-1).classList.add('is-latest');

  const show = (i) => {
    dots.forEach((d, j) => d.classList.toggle('is-active', j === i));
    readout.textContent = i == null ? 'Tap the line to see a day' : `${points[i].label}: ${kgText(points[i].kg)}`;
  };
  const nearest = (event) => {
    const box = svg.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(x(p.date) - px) < Math.abs(x(points[best].date) - px)) best = i; });
    return best;
  };
  svg.onpointermove = (event) => show(nearest(event));
  svg.onpointerdown = (event) => show(nearest(event));
  svg.onpointerleave = (event) => { if (event.pointerType === 'mouse') show(null); };
  show(null);
}

function renderCard(card, view) {
  const has = Boolean(view.latest);
  $(card, '[data-region="bw-now"]').hidden = !has;
  $(card, '[data-region="bw-empty"]').hidden = has;
  $(card, '[data-action="bw-open"]').textContent = has ? 'Add or edit' : 'Add';
  const chart = $(card, '[data-region="bw-chart"]');
  chart.hidden = view.entries.length < 2;
  if (!has) return;
  fill($(card, '[data-region="bw-now"]'), {
    kg: Number.isInteger(view.latest.kg) ? view.latest.kg : view.latest.kg.toFixed(1),
    when: view.latest.date === todayIso() ? 'Today' : view.latest.label,
    change: view.latest.change,
  });
  $(card, '.bw__change').hidden = !view.latest.change;
  if (!chart.hidden) drawChart($(card, '[data-region="bw-svg"]'), $(card, '[data-region="bw-readout"]'), view.entries);
}

function openEditor(card, state) {
  const { root } = openSheet('tpl-bw-sheet');
  const form = $(root, '[data-region="bw-form"]');
  const kg = $(form, '[data-input="kg"]');
  const date = $(form, '[data-input="date"]');
  const error = $(root, '[data-region="bw-error"]');
  const submit = $(root, '[data-region="bw-submit"]');
  const cancel = $(root, '[data-action="bw-cancel"]');
  let editing = null;

  const reset = () => {
    editing = null;
    kg.value = '';
    date.value = todayIso();
    date.max = todayIso();
    submit.textContent = 'Save';
    cancel.hidden = true;
    error.hidden = true;
  };
  const update = (view) => {
    state.view = view;
    renderCard(card, view);
    renderList($(root, '[data-region="bw-list"]'), 'tpl-bw-entry', view.entries.map((e) => ({ ...e, kgText: kgText(e.kg) })), (row, entry) => {
      $(row, '[data-action="edit"]').addEventListener('click', () => {
        editing = entry.id;
        kg.value = entry.kg;
        date.value = entry.date;
        submit.textContent = 'Save change';
        cancel.hidden = false;
        kg.focus();
      });
      // Asks on the same button (X5); Undo puts the entry back with its day.
      askTwice($(row, '[data-action="delete"]'), async () => {
        try {
          update(await api.deleteBodyWeight(entry.id));
          if (editing === entry.id) reset();
          showToast(`Deleted ${kgText(entry.kg)}.`, {
            action: 'Undo',
            onAction: async () => {
              try { update(await api.addBodyWeight({ kg: entry.kg, date: entry.date })); } catch { showToast('Could not put it back.'); }
            },
          });
        } catch (err) {
          error.textContent = err.detail ?? 'Could not delete that entry.';
          error.hidden = false;
        }
      });
    });
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = Number(kg.value);
    if (!kg.value || !(value >= 25 && value <= 300)) {
      error.textContent = 'A body weight between 25 and 300 kg, please.';
      error.hidden = false;
      kg.focus();
      return;
    }
    const entry = { kg: value, date: date.value || todayIso() };
    try {
      update(await busy(submit, () => (editing ? api.updateBodyWeight(editing, entry) : api.addBodyWeight(entry)), { done: 'Saved' }));
      reset();
    } catch (err) {
      error.textContent = err.detail ?? 'Could not save that. Try again.';
      error.hidden = false;
    }
  });
  cancel.addEventListener('click', reset);
  reset();
  update(state.view);
  kg.focus();
}

export async function renderBodyWeight(card) {
  const state = { view: await api.getBodyWeight() };
  renderCard(card, state.view);
  $(card, '[data-action="bw-open"]').addEventListener('click', () => openEditor(card, state));
}
