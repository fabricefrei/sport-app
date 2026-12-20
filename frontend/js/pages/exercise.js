import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { renderMuscleMap } from '../components/muscle-map.js';
import { renderExerciseVisual } from '../components/exercise-visual.js';
import { $, fill, renderList } from '../utils/dom.js';
import { CATEGORY, LEVEL, LOGGING, PATTERN, SIDES, doseText } from '../utils/exercise-info.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export async function init(root, params) {
  const id = params[0];
  const [media, details] = await Promise.all([api.getExerciseMedia(id), api.getExercise(id)]);

  fill(root, { name: media.name, eyebrow: details.equipment ? `Exercise library · ${details.equipment}` : 'Exercise library' });

  // Muscle map from the SVG template
  await renderMuscleMap($(root, '[data-region="muscle-map"]'), media);

  // The exercise's video where it has one, else the start and end drawing, crossfading: Everkinetic where it
  // exists, otherwise drawn by the coach. An exercise without any shows the muscle map and the steps only.
  const player = renderExerciseVisual($(root, '[data-region="figure"]'), media);
  if (!player) {
    $(root, '[data-region="figure-panel"]').hidden = true;
  } else {
    $(root, '[data-region="figure-caption"]').textContent = caption(player);
    const toggle = $(root, '[data-action="toggle-figure"]');
    const label = () => {
      toggle.textContent = player.paused ? 'Play' : 'Pause';
      toggle.setAttribute('aria-pressed', String(player.paused));
    };
    label();
    toggle.addEventListener('click', () => { player.toggle(); label(); });
  }

  fill(root, {
    category: CATEGORY[details.category] ?? '', pattern: PATTERN[details.pattern] ?? '—',
    equipmentText: details.equipment || 'None (body weight)', logging: LOGGING[details.logging] ?? '',
    sides: SIDES[details.sides] ?? '', level: LEVEL[details.level] ?? '', dose: doseText(details.defaults, details.sides) || '—',
  });
  renderList($(root, '[data-region="alternatives"]'), 'tpl-alternative', details.alternatives.map((a) => ({
    ...a, sub: [a.equipment || 'Body weight', a.video ? 'video' : ''].filter(Boolean).join(' · '),
  })), (el, a) => { $(el, 'a').href = `#/exercise/${encodeURIComponent(a.id)}`; });
  $(root, '[data-region="alternatives-box"]').hidden = !details.alternatives.length;

  // Own exercise: change it, or remove it (asks once more on the same button; one in a plan or a log is only
  // hidden from the library, so old sessions keep their names).
  if (details.own) {
    $(root, '[data-region="own-actions"]').hidden = false;
    $(root, '[data-region="edit-own"]').href = `#/exercises/edit/${encodeURIComponent(id)}`;
    const remove = $(root, '[data-action="delete-own"]');
    remove.addEventListener('click', async () => {
      if (remove.dataset.armed !== 'yes') {
        remove.dataset.armed = 'yes';
        remove.textContent = 'Tap again to remove';
        return;
      }
      try {
        await api.deleteExercise(id);
        location.hash = '#/exercises';
      } catch (error) {
        showToast(error.message || 'Could not remove it.');
      }
    });
  }

  renderList($(root, '[data-region="muscles"]'), 'tpl-muscle',
    [...media.primary, ...media.secondary].map((muscle) => ({ muscle })),
    (el, m) => { if (media.primary.includes(m.muscle)) el.classList.add('is-selected'); });

  // Text: what is written is shown; empty parts are left out instead of filled with placeholders.
  fill(root, { what: details.what, easier: details.easier, harder: details.harder });
  $(root, '[data-region="what"]').hidden = !details.what;
  renderList($(root, '[data-region="how"]'), 'tpl-text-item', details.how.map((text) => ({ text })));
  renderList($(root, '[data-region="mistakes"]'), 'tpl-text-item', details.mistakes.map((text) => ({ text })));
  $(root, '[data-region="mistakes-card"]').hidden = !details.mistakes.length;
  $(root, '[data-region="variants-card"]').hidden = !details.easier && !details.harder;
  $(root, '[data-region="extra"]').hidden = !details.mistakes.length && !details.easier && !details.harder;

  // Estimated max from your own logged sets: needs at least two sessions to draw a line.
  if (details.history.length >= 2) {
    const first = details.history[0].e1rm;
    const last = details.history.at(-1).e1rm;
    const diff = Math.round((last - first) * 10) / 10;
    fill(root, { trend: `${last} kg now, ${diff >= 0 ? '+' : ''}${diff} kg since ${details.history[0].label}` });
    drawChart(root, details.history);
  } else {
    $(root, '[data-region="history"]').hidden = true;
  }
}

function caption(player) {
  if (player.source === 'video') {
    const sides = { each: ' Shown on one side: do both.', alternating: ' Sides take turns.' }[player.sides] ?? '';
    return `${player.hold ? 'The hold' : 'One repetition'}. Red: main muscles, orange: also working.${sides}`;
  }
  return player.source === 'everkinetic'
    ? 'Start and end position. Worked muscles are on the map.'
    : 'Start and end position, drawn by the coach. Worked muscles are on the map.';
}

function drawChart(root, history) {
  const w = 640, h = 220, padL = 44, padR = 16, padT = 16, padB = 32;
  const values = history.map((p) => p.e1rm);
  const min = Math.floor((Math.min(...values) - 4) / 5) * 5;
  const max = Math.ceil((Math.max(...values) + 2) / 5) * 5;
  const x = (i) => padL + (i * (w - padL - padR)) / (history.length - 1);
  const y = (v) => padT + ((max - v) * (h - padT - padB)) / (max - min);

  const grid = $(root, '[data-region="grid"]');
  for (let v = min; v <= max; v += 5) {
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', padL); line.setAttribute('x2', w - padR);
    line.setAttribute('y1', y(v)); line.setAttribute('y2', y(v));
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', padL - 8); label.setAttribute('y', y(v) + 4);
    label.setAttribute('text-anchor', 'end');
    label.textContent = v;
    grid.append(line, label);
  }
  history.forEach((p, i) => {
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', x(i)); label.setAttribute('y', h - 8);
    label.setAttribute('text-anchor', 'middle');
    label.textContent = p.label;
    grid.append(label);
  });

  $(root, '[data-region="line"]').setAttribute('points', history.map((p, i) => `${x(i)},${y(p.e1rm)}`).join(' '));

  const dots = $(root, '[data-region="dots"]');
  history.forEach((p, i) => {
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(p.e1rm)); dot.setAttribute('r', 4);
    dot.setAttribute('class', 'chart__dot');
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = `${p.label}: ${p.e1rm} kg`;
    dot.append(title);
    dots.append(dot);
  });
}
