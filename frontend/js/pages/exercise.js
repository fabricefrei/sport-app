import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { muscleName, renderNamedMuscles } from '../components/named-map.js';
import { renderLines } from '../components/lines.js';
import { renderExerciseVisual } from '../components/exercise-visual.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { MUSCLE_DOES } from '../utils/muscles-list.js';
import { CATEGORY, LEVEL, LOGGING, PATTERN, SIDES, doseText } from '../utils/exercise-info.js';

export async function init(root, params) {
  const id = params[0];
  const [media, details] = await Promise.all([api.getExerciseMedia(id), api.getExercise(id)]);

  // The helping muscles are orange in the video and named under Muscles.
  const primary = media.primary.map((m, i) => (i ? muscleName(m).toLowerCase() : muscleName(m))).join(', ');
  fill(root, { name: media.name, primary });
  // Beside the muscles stands what each main one does, beside the movement only their names.
  renderList($(root, '[data-region="does"]'), 'tpl-muscle-does', media.primary.map((m) => ({ name: muscleName(m), does: MUSCLE_DOES[m] ?? '' })));

  await renderNamedMuscles($(root, '[data-region="muscle-map"]'), media);

  // The exercise's video. The switch below the stage changes to the muscles; an exercise without a video shows only those.
  const player = renderExerciseVisual($(root, '[data-region="figure"]'), media);
  const stage = $(root, '[data-region="stage"]');
  const toggle = $(root, '[data-action="toggle-figure"]');
  const show = (what) => {
    stage.dataset.show = what;
    root.firstElementChild.classList.toggle('shows-muscles', what === 'muscles');
    toggle.hidden = what === 'muscles';
    $$(root, '[data-show]').forEach((b) => {
      if (b === stage) return;
      b.classList.toggle('is-selected', b.dataset.show === what);
      b.setAttribute('aria-pressed', String(b.dataset.show === what));
    });
  };
  show(player ? 'movement' : 'muscles');
  $(root, '[data-region="switch"]').hidden = !player;
  $(root, '[data-region="figure-caption"]').hidden = !player;
  if (player) {
    $(root, '[data-region="figure-caption"]').textContent = caption(player);
    $$(root, 'button[data-show]').forEach((b) => b.addEventListener('click', () => show(b.dataset.show)));
    const label = () => {
      toggle.setAttribute('aria-label', player.paused ? 'Play' : 'Pause');
      $(toggle, 'use').setAttribute('href', `#i-player-${player.paused ? 'play' : 'pause'}`);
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
    askTwice(remove, async () => {
      try {
        await api.deleteExercise(id);
        location.hash = '#/exercises';
      } catch (error) {
        showToast(error.message || 'Could not remove it.');
      }
    });
  }

  // Text: what is written is shown; empty parts are left out instead of filled with placeholders.
  fill(root, { what: details.what, easier: details.easier, harder: details.harder });
  $(root, '[data-region="what"]').hidden = !details.what;
  $(root, '[data-region="how-fold"]').hidden = !details.what && !details.how.length && !player;
  renderList($(root, '[data-region="how"]'), 'tpl-text-item', details.how.map((text) => ({ text })));
  renderList($(root, '[data-region="mistakes"]'), 'tpl-text-item', details.mistakes.map((text) => ({ text })));
  $(root, '[data-region="mistakes-card"]').hidden = !details.mistakes.length;
  $(root, '[data-region="variants-card"]').hidden = !details.easier && !details.harder;

  // Estimated max from your own logged sets: needs at least two sessions to draw a line.
  if (details.history.length >= 2) {
    const first = details.history[0].e1rm;
    const last = details.history.at(-1).e1rm;
    const diff = Math.round((last - first) * 10) / 10;
    fill(root, { trend: `${last} kg` });
    await renderLines($(root, '[data-region="chart"]'), [{
      title: 'Estimated max', value: `${last} kg`, note: `${diff >= 0 ? '+' : '−'}${Math.abs(diff)} kg since ${details.history[0].label}`,
      points: details.history.map((x) => ({ label: x.label, value: x.e1rm, text: `${x.e1rm} kg` })),
    }]);
  } else {
    $(root, '[data-region="history"]').hidden = true;
  }
}

function caption(player) {
  const sides = { each: ' Shown on one side: do both.', alternating: ' Sides take turns.' }[player.sides] ?? '';
  return `${player.hold ? 'The hold' : 'One repetition'}. Red: main muscles, orange: also working.${sides}`;
}
