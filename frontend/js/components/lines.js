// Lines over time in one look (3A1, 3C1, 2026-12-22): `spark` is the small curve in a tile or a row, `renderLines` a
// big number with its line. Slide a finger along the line and the number shows that day; the other lines wait below
// as rows, a tap brings one up. Up always means better (`lowerBetter` turns a pace around).
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';
import { wide } from '../utils/wide.js';

const SVG = 'http://www.w3.org/2000/svg';

function node(name, attrs, parent) {
  const el = document.createElementNS(SVG, name);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  parent?.append(el);
  return el;
}

// Points spread evenly over the width; a flat series runs through the middle.
function place(values, w, h, pad, lowerBetter) {
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return values.map((v, i) => {
    const up = hi === lo ? 0.5 : lowerBetter ? (hi - v) / (hi - lo) : (v - lo) / (hi - lo);
    return [values.length > 1 ? pad + (i / (values.length - 1)) * (w - 2 * pad) : w / 2, h - pad - up * (h - 2 * pad)];
  });
}

// Soft curve that never swings past its points.
const curve = (pts) => pts.slice(1).reduce((d, [x, y], i) => {
  const [px, py] = pts[i];
  const mid = ((px + x) / 2).toFixed(1);
  return `${d} C${mid} ${py.toFixed(1)} ${mid} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`;
}, `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`);

function draw(svg, values, w, h, pad, { area = true, dot = 4, lowerBetter = false } = {}) {
  svg.replaceChildren();
  const pts = place(values, w, h, pad, lowerBetter);
  if (pts.length > 1) {
    const d = curve(pts);
    if (area) node('path', { class: 'line__area', d: `${d} L${pts.at(-1)[0]} ${h} L${pts[0][0]} ${h}Z` }, svg);
    node('path', { class: 'line__path', d }, svg);
  }
  node('circle', { class: 'line__dot', cx: pts.at(-1)[0], cy: pts.at(-1)[1], r: dot }, svg);
  return pts;
}

export function spark(values, { w = 112, h = 38, area = true, lowerBetter = false } = {}) {
  const svg = node('svg', { class: 'spark', viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
  draw(svg, values, w, h, 5, { area, dot: 3.5, lowerBetter });
  return svg;
}

// Counted week by week, not measured along the way: one bar a week, `shares` 0 to 1 of a full one.
export function bars(shares) {
  const box = document.createElement('span');
  box.className = 'bars';
  box.append(...shares.map((share) => {
    const [week, fill] = [document.createElement('span'), document.createElement('i')];
    fill.style.setProperty('--share', `${Math.round(Math.min(1, share) * 100)}%`);
    week.append(fill);
    return week;
  }));
  return box;
}

// The best and the lowest value as quiet lines with their number: a steep line can be a small change.
function scale(svg, points, pts, w) {
  const ys = pts.map((p) => p[1]);
  const [top, low] = [ys.indexOf(Math.min(...ys)), ys.indexOf(Math.max(...ys))];
  if (ys[top] === ys[low]) return;
  const g = node('g', { class: 'lines__scale' });
  [[top, -4], [low, 13]].forEach(([i, dy]) => {
    node('line', { x1: 0, x2: w, y1: ys[i], y2: ys[i] }, g);
    node('text', { x: 0, y: ys[i] + dy }, g).textContent = points[i].text;
  });
  svg.prepend(g);
}

// items: { title, value (text now), note, points: [{ label, value, text }], lowerBetter, group }. Items of one `group`
// stand one after the other and get its name above their rows; every line keeps its own scale.
export async function renderLines(container, items) {
  await loadPartial('lines');
  const card = clone('tpl-lines');
  const svg = $(card, '[data-region="chart"]');
  // Only the big number's own fields: the rows below carry the same names.
  const fillTop = (data) => ['.lines__head', '.lines__ends'].forEach((part) => fill($(card, part), data));
  // Drawn at the size it is shown at, so its words keep theirs; on a phone 320 is close enough.
  let W = wide.matches ? Math.max(320, container.clientWidth || 680) : 320;
  const H = wide.matches ? 280 : 156;
  let shown = 0;

  const show = () => {
    const item = items[shown];
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const last = item.points.length - 1;
    const rest = () => fillTop( { value: item.value, when: item.note });
    fillTop( { title: item.title, from: item.points[0].label, to: last ? item.points[last].label : '' });
    rest();
    svg.setAttribute('aria-label', `${item.title}: ${item.value}. ${item.note}`);
    const pts = draw(svg, item.points.map((p) => p.value), W, H, 16, { dot: 5, lowerBetter: item.lowerBetter });
    scale(svg, item.points, pts, W);
    const cursor = node('g', { class: 'line__cursor' }, svg);
    const stem = node('path', {}, cursor);
    const mark = node('circle', { r: 6.5 }, cursor);
    const at = (event) => {
      const box = svg.getBoundingClientRect();
      const x = ((event.clientX - box.left) / box.width) * W;
      const i = pts.reduce((best, p, n) => (Math.abs(p[0] - x) < Math.abs(pts[best][0] - x) ? n : best), 0);
      stem.setAttribute('d', `M${pts[i][0]} 4V${H}`);
      mark.setAttribute('cx', pts[i][0]);
      mark.setAttribute('cy', pts[i][1]);
      cursor.classList.add('is-on');
      fillTop( { value: item.points[i].text, when: item.points[i].label });
    };
    const leave = () => { cursor.classList.remove('is-on'); rest(); };
    svg.onpointerdown = at;
    svg.onpointermove = (event) => { if (event.pointerType === 'mouse' || event.pressure > 0) at(event); };
    svg.onpointerup = (event) => { if (event.pointerType !== 'mouse') leave(); };
    svg.onpointercancel = leave;
    svg.onpointerleave = leave;
    $$(card, '.lines__row').forEach((row, i) => {
      row.classList.toggle('is-selected', i === shown);
      row.setAttribute('aria-pressed', String(i === shown));
    });
  };

  const rows = $(card, '[data-region="rows"]');
  rows.hidden = items.length < 2;
  if (items.length > 1) {
    const heads = [];
    renderList(rows, 'tpl-lines-row', items, (row, item, i) => {
      $(row, '[data-region="spark"]').append(spark(item.points.map((p) => p.value), { w: 64, h: 30, area: false, lowerBetter: item.lowerBetter }));
      $(row, 'button').addEventListener('click', () => { shown = i; show(); });
      row.classList.toggle('is-grouped', Boolean(item.group));
      if (!item.group || item.group === items[i - 1]?.group) return;
      const head = clone('tpl-lines-group');
      fill(head, { group: item.group, count: `${items.filter((x) => x.group === item.group).length} ways` });
      heads.push([head, row]);
    });
    heads.forEach(([head, row]) => row.before(head));
  }
  show();
  container.replaceChildren(card);
  if (wide.matches) {
    new ResizeObserver(() => {
      const width = Math.round(svg.clientWidth);
      if (width < 200 || Math.abs(width - W) < 8) return;
      W = width;
      show();
    }).observe(svg);
  }
}
