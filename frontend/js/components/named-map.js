// The muscle map with names (3G3, 2026-12-22): the body map plus a label per worked muscle group between the front
// and the back figure, each with a line to its place. The exercise page names what an exercise trains, Progress
// (Strength) names the week's groups.
import { renderMuscleMap } from './muscle-map.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const NAMES = {
  neck: 'Neck', traps: 'Traps', shoulders: 'Shoulders', 'rotator cuff': 'Rotator cuff', chest: 'Chest', lats: 'Lats',
  'middle back': 'Upper back', 'lower back': 'Lower back', biceps: 'Biceps', triceps: 'Triceps', forearms: 'Forearms',
  abdominals: 'Abs', obliques: 'Side abs', serratus: 'Serratus', glutes: 'Glutes', abductors: 'Outer hips',
  adductors: 'Inner thighs', 'hip flexors': 'Hip flexors', quadriceps: 'Quads', hamstrings: 'Hamstrings', calves: 'Calves',
  shins: 'Shins',
};

export const muscleName = (muscle) => NAMES[muscle] ?? muscle;

// Where a line ends is written in the drawing, for each body its own (scripts/build_muscle_map.py).
const placesOf = (container) => JSON.parse(container.querySelector('.muscle-map__svg').dataset.places);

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
  const places = placesOf(container);
  const rows = [...new Set([...primary, ...secondary])].filter((m) => NAMES[m]).map((m) => {
    const [x, y] = places[m];
    return { label: NAMES[m], x, y, quiet: !primary.includes(m) };
  });
  draw(container, rows);
}

// The week's muscle groups (Progress): the closer to the plan, the fuller the colour. A group the plan leaves out
// has no name; it shows its colour once trained. The line points at the first muscle of the group.
const GROUPS = {
  Core: ['abdominals', 'obliques', 'lower back'], Neck: ['neck'], Quads: ['quadriceps'], Hamstrings: ['hamstrings'],
  Glutes: ['glutes'], 'Upper back': ['lats', 'middle back', 'traps'], Chest: ['chest'], Shoulders: ['shoulders', 'rotator cuff', 'serratus'],
  Arms: ['biceps', 'triceps', 'forearms'],
  // counted without a target (COUNTED_ONLY in services/progress.py)
  Calves: ['calves'], 'Inner thighs': ['adductors'], 'Outer hips': ['abductors'], 'Hip flexors': ['hip flexors'], Shins: ['shins'],
};

export async function renderNamedWeek(container, groups) {
  await renderMuscleMap(container, {});
  groups.forEach(({ label, share }) => (GROUPS[label] ?? []).forEach((muscle) => {
    container.querySelectorAll(`[data-muscle="${muscle}"]`).forEach((region) => {
      if (!(share > 0)) return;
      region.classList.add('is-share');
      region.style.setProperty('--share', `${Math.round(20 + 80 * share ** 2)}%`);
    });
  }));
  const places = placesOf(container);
  draw(container, groups.filter((g) => g.planned && GROUPS[g.label]).map(({ label }) => {
    const [x, y] = places[GROUPS[label][0]];
    return { label, x, y };
  }));
}
