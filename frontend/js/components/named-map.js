// The muscle map with names (3G3, 2026-12-22): the body map plus a label per worked muscle group between the front
// and the back figure, each with a line to its place. The exercise page names what an exercise trains, Progress
// (Strength) names the week's groups.
import { renderMuscleMap } from './muscle-map.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Where a line ends in the template (viewBox 400 x 390: front figure around x 100, back figure around x 300).
const PLACES = {
  neck: ['Neck', 104, 62], traps: ['Traps', 278, 84], shoulders: ['Shoulders', 132, 87], chest: ['Chest', 118, 90],
  lats: ['Lats', 282, 127], 'middle back': ['Upper back', 293, 101], 'lower back': ['Lower back', 297, 149],
  biceps: ['Biceps', 141, 122], triceps: ['Triceps', 260, 122], forearms: ['Forearms', 151, 171],
  abdominals: ['Abs', 110, 150], obliques: ['Side abs', 121, 152], serratus: ['Serratus', 124, 120], glutes: ['Glutes', 284, 193],
  abductors: ['Outer hips', 277, 178], adductors: ['Inner thighs', 105, 224], quadriceps: ['Quads', 118, 232],
  hamstrings: ['Hamstrings', 283, 241], calves: ['Calves', 280, 298],
};

export const muscleName = (muscle) => PLACES[muscle]?.[0] ?? muscle;

// Labels sit at the height of their muscle; close ones are pushed apart, in order from head to foot.
const GAP = 27;
function spread(rows) {
  const sorted = [...rows].sort((a, b) => a.y - b.y);
  sorted.forEach((row, i) => { row.at = Math.max(row.y, i ? sorted[i - 1].at + GAP : 24); });
  for (let i = sorted.length - 1, limit = 376; i >= 0; i -= 1, limit -= GAP) sorted[i].at = Math.min(sorted[i].at, limit);
  // pull a pushed-down cluster back up towards its muscles where there is room
  for (let i = 0; i < sorted.length; i += 1) {
    const floor = i ? sorted[i - 1].at + GAP : 24;
    sorted[i].at = Math.max(floor, Math.min(sorted[i].at, Math.max(sorted[i].y, floor)));
  }
  return sorted;
}

function draw(container, rows) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 400 390');
  svg.setAttribute('class', 'named-map__names');
  svg.setAttribute('aria-hidden', 'true');
  spread(rows).forEach((row) => {
    const half = row.label.length * 4.9 + 6;
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', `M${row.x} ${row.y}L${row.x < 200 ? 200 - half : 200 + half} ${row.at - 5}`);
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', 200);
    text.setAttribute('y', row.at);
    if (row.quiet) text.setAttribute('class', 'is-quiet');
    text.textContent = row.label;
    svg.append(line, text);
  });
  container.classList.add('named-map');
  container.append(svg);
}

// An exercise: main muscles named strongly, helpers quietly.
export async function renderNamedMuscles(container, { primary = [], secondary = [] }) {
  await renderMuscleMap(container, { primary, secondary });
  const rows = [...new Set([...primary, ...secondary])].filter((m) => PLACES[m]).map((m) => {
    const [label, x, y] = PLACES[m];
    return { label, x, y, quiet: !primary.includes(m) };
  });
  draw(container, rows);
}

// The week's muscle groups (Progress): the closer to the plan, the fuller the colour. A group the plan leaves out
// has no name; it shows its colour once trained.
const GROUPS = {
  Core: [['abdominals', 'obliques', 'lower back'], 110, 150], Neck: [['neck'], 104, 62], Quads: [['quadriceps'], 118, 232],
  Hamstrings: [['hamstrings'], 283, 241], Glutes: [['glutes'], 284, 193], 'Upper back': [['lats', 'middle back', 'traps'], 282, 122],
  Chest: [['chest'], 118, 90], Shoulders: [['shoulders'], 132, 87], Arms: [['biceps', 'triceps', 'forearms'], 141, 122],
};

export async function renderNamedWeek(container, groups) {
  await renderMuscleMap(container, {});
  groups.forEach(({ label, share }) => (GROUPS[label]?.[0] ?? []).forEach((muscle) => {
    container.querySelectorAll(`[data-muscle="${muscle}"]`).forEach((region) => {
      if (!(share > 0)) return;
      region.classList.add('is-share');
      region.style.setProperty('--share', `${Math.round(20 + 80 * share ** 2)}%`);
    });
  }));
  draw(container, groups.filter((g) => g.planned && GROUPS[g.label])
    .map(({ label }) => ({ label, x: GROUPS[label][1], y: GROUPS[label][2] })));
}
