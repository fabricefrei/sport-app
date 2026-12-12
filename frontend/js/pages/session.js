import { api } from '../api.js';
import { state } from '../state.js';
import { startActive, clearActive, elapsed } from '../active-session.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { formatWeight } from '../utils/format.js';
import { renderMuscleMap } from '../components/muscle-map.js';

let timerHandle;

export async function init(root, params) {
  const session = await api.getSession(params[0]);
  const isGym = session.kind === 'strength';

  fill(root, {
    day: session.day,
    title: session.title,
    meta: isGym ? `${session.minutes} min · ${session.exercises.length} exercises` : `${session.minutes} min · stretching`,
    summary: session.summary,
  });
  $(root, '[data-region="gym"]').hidden = !isGym;

  const list = $(root, '[data-region="exercises"]');
  if (isGym) await renderGym(list, session);
  else renderMobility(list, session);

  updateProgress(root);
  const active = isGym ? startActive(session) : { startedAt: Date.now() };
  startTimer(root, active);

  $(root, '[data-action="stop"]').addEventListener('click', () => {
    const sheet = openSheet('tpl-stop-sheet');
    $(sheet.root, '[data-action="discard"]').addEventListener('click', () => {
      sheet.close();
      clearInterval(timerHandle);
      clearActive();
      showToast('Session stopped. Nothing was recorded.');
      location.hash = '#/today';
    });
  });

  $(root, '#gym-select').addEventListener('change', (event) => {
    showToast(event.target.value === 'home'
      ? 'At Home there is no barbell or cable: squats, rows and face pulls would need swaps.'
      : 'Back at City Gym.');
  });

  $(root, '[data-action="finish"]').addEventListener('click', () => {
    clearInterval(timerHandle);
    clearActive();
    showToast(state.aiMode === 'manual' ? 'Session saved. Set next week’s weights in the plan when you like.' : 'Session saved. The coach sets next week’s weights from what you logged.');
    setTimeout(() => { location.hash = isGym ? `#/done/${session.id}` : '#/today'; }, 900);
  });
}

async function renderGym(list, session) {
  const media = await api.getAllExerciseMedia();
  renderList(list, 'tpl-strength-exercise', session.exercises.map((ex) => ({
    ...ex,
    target: `${ex.sets} × ${ex.reps}${ex.perSide ? '/side' : ''} · ${formatWeight(ex.weight)}`,
  })), (card, ex) => {
    card.dataset.id = ex.id;
    $(card, '[data-region="how"]').href = `#/exercise/${ex.id}`;
    const m = media[ex.id] ?? {};
    renderMuscleMap($(card, '[data-region="map"]'), { primary: m.primary ?? [], secondary: m.secondary ?? [] });

    const rows = Array.from({ length: ex.sets }, (_, i) => ({ num: i + 1 }));
    renderList($(card, '[data-region="sets"]'), 'tpl-set-row', rows, (row) => {
      $(row, '[data-input="weight"]').value = ex.weight;
      $(row, '[data-input="reps"]').value = ex.reps;
      $(row, '.sets__check').addEventListener('click', (event) => toggleDone(event.currentTarget, row));
    });

    $(card, '[data-action="swap"]').addEventListener('click', () => openSwap(card, ex));
  });
}

function renderMobility(list, session) {
  renderList(list, 'tpl-mobility-exercise', session.exercises, (card) => {
    $(card, '.sets__check').addEventListener('click', (event) => toggleDone(event.currentTarget, card));
  });
}

function toggleDone(button, item) {
  const done = !item.classList.contains('is-done');
  item.classList.toggle('is-done', done);
  button.classList.toggle('btn--primary', done);
  button.setAttribute('aria-pressed', String(done));
  updateProgress(document.getElementById('view'));
}

function updateProgress(root) {
  const items = $$(root, '.sets__row').length ? $$(root, '.sets__row') : $$(root, '.exercise-card--mobility');
  const done = items.filter((el) => el.classList.contains('is-done')).length;
  const unit = $$(root, '.sets__row').length ? 'sets' : 'exercises';
  $(root, '[data-region="progress-text"]').textContent = `${done} of ${items.length} ${unit}`;
  $$(root, '.exercise-card').forEach((card) => {
    const rows = $$(card, '.sets__row');
    if (!rows.length) return;
    const n = rows.filter((el) => el.classList.contains('is-done')).length;
    fill(card, { done: n === rows.length ? 'All sets done' : `${n} of ${rows.length} sets done` });
    card.classList.toggle('is-complete', n === rows.length);
  });
  $(root, '[data-region="progress-bar"]').style.width = `${items.length ? (done / items.length) * 100 : 0}%`;
}

// One way in: pick what you did instead. Tick the box when the gym simply lacks the equipment,
// so future plans leave it out there.
function openSwap(card, exercise) {
  const { root: sheet, close } = openSheet('tpl-swap-sheet');
  const gym = document.getElementById('gym-select').selectedOptions[0].text;
  const missing = $(sheet, '[data-input="missing"]');

  $(sheet, '[data-region="swap-intro"]').textContent =
    'Machine taken or not here? Pick what you do instead. Same training effect, and the log records what you actually did.';
  $(sheet, '[data-region="missing-label"]').textContent = `${gym} has no ${exercise.equipment.toLowerCase()}: don’t plan it here again`;

  const apply = (newName) => {
    fill(card, { name: newName, swappedLabel: `Instead of ${exercise.name}` });
    $(card, '.exercise-card__swapped').hidden = false;
    close();
    showToast(missing.checked
      ? `Noted: no ${exercise.equipment.toLowerCase()} at ${gym}. Logging ${newName}.`
      : `Swapped to ${newName} for today.`);
  };

  renderList($(sheet, '[data-region="swap-options"]'), 'tpl-swap-option',
    exercise.swaps.map((name) => ({ name })),
    (btn, option) => btn.addEventListener('click', () => apply(option.name)));

  $(sheet, '[data-action="swap-other"]').addEventListener('click', () => {
    const value = $(sheet, '#swap-other').value.trim();
    if (value) apply(value);
    else showToast('Type what you did instead.');
  });
}

// The clock runs from when the session was started, so it keeps counting after you leave the page.
function startTimer(root, active) {
  clearInterval(timerHandle);
  const out = $(root, '[data-region="timer"]');
  const show = () => { out.textContent = elapsed(active); };
  show();
  timerHandle = setInterval(() => {
    if (!document.body.contains(out)) { clearInterval(timerHandle); return; }
    show();
  }, 1000);
}
