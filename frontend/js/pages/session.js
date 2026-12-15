import { api } from '../api.js';
import { state } from '../state.js';
import { startActive, saveTicked, clearActive, elapsed } from '../active-session.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { formatWeight, setsText } from '../utils/format.js';
import { renderMuscleMap } from '../components/muscle-map.js';

let timerHandle;
// Set ticks, swaps and finish are sent in order, so a quick Finish never overtakes the last set.
let writes = Promise.resolve();
const enqueue = (task) => { writes = writes.then(task, task); return writes; };

export async function init(root, params) {
  const session = await api.getSession(params[0]);
  if (session.status === 'done' && session.kind === 'strength') {
    location.replace(`#/done/${session.id}`); // finished: never start the clock on it again
    return;
  }
  const isGym = session.kind === 'strength';

  fill(root, {
    day: session.day,
    title: session.title,
    meta: isGym ? `${session.minutes} min · ${session.exercises.length} exercises` : `${session.minutes} min · stretching`,
    summary: session.summary,
  });

  const list = $(root, '[data-region="exercises"]');
  if (isGym) await renderGym(list, session);
  else renderMobility(list, session);
  const gyms = isGym ? await setupGymSelect(root, session) : [];
  $(root, '[data-region="gym"]').hidden = !isGym || !gyms.length;

  if (session.status === 'done') {
    // A finished stretching session is shown as it was, without a clock or a Finish button.
    $$(root, '.exercise-card--mobility').forEach((card) => {
      card.classList.add('is-done');
      $(card, '.sets__check').disabled = true;
    });
    updateProgress(root);
    $(root, '[data-action="stop"]').hidden = true;
    $(root, '[data-action="finish"]').hidden = true;
    $(root, '[data-region="timer"]').textContent = 'Done';
    return;
  }

  // Gym and stretching both keep running when you leave the screen: the clock, Resume and the ticked stretches.
  const active = startActive(session);
  if (!isGym) restoreTicked(list, active.ticked ?? []);
  updateProgress(root);
  startTimer(root, active);

  $(root, '[data-action="stop"]').addEventListener('click', () => {
    const sheet = openSheet('tpl-stop-sheet');
    $(sheet.root, '[data-action="discard"]').addEventListener('click', async () => {
      sheet.close();
      clearInterval(timerHandle);
      try {
        await enqueue(() => api.stopSession(session.id));
      } catch { /* already finished or gone: nothing left to discard */ }
      clearActive();
      showToast('Session stopped. Nothing was recorded.');
      location.hash = '#/today';
    });
  });

  $(root, '#gym-select').addEventListener('change', async (event) => {
    const gym = gyms.find((g) => g.id === event.target.value);
    if (!gym) return;
    await api.setActiveGym(gym.id);
    showToast(gym.missing.length
      ? `${gym.name} has no ${gym.missing.join(', ').toLowerCase()}: those exercises would need swaps.`
      : `Training at ${gym.name}.`);
  });

  $(root, '[data-action="finish"]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      // Mobility has no timer worth recording: the server then uses the planned minutes.
      const durationSeconds = isGym ? Math.round((Date.now() - active.startedAt) / 1000) : undefined;
      await enqueue(() => api.finishSession(session.id, { durationSeconds }));
    } catch {
      button.disabled = false;
      showToast('Could not save the session. Try again.');
      return;
    }
    clearInterval(timerHandle);
    clearActive();
    showToast(state.aiMode === 'manual' ? 'Session saved. Set next week’s weights in the plan when you like.' : 'Session saved. The coach sets next week’s weights from what you logged.');
    setTimeout(() => { location.hash = isGym ? `#/done/${session.id}` : '#/today'; }, 900);
  });
}

// Gym picker: the user's gyms, the session's own gym preselected. Missing equipment feeds the swap sheet.
async function setupGymSelect(root, session) {
  const gyms = await api.getGyms();
  const select = $(root, '#gym-select');
  select.replaceChildren(...gyms.map((g) => new Option(g.name, g.id)));
  select.value = (gyms.find((g) => g.name === session.gym) ?? gyms.find((g) => g.active) ?? gyms[0])?.id ?? '';
  return gyms;
}

async function renderGym(list, session) {
  const [media, log] = await Promise.all([api.getAllExerciseMedia(session.exercises.map((ex) => ex.id)), api.getSessionLog(session.id)]);
  // A hold (plank) has seconds instead of kg and reps. A weight of null means there is none to suggest yet:
  // bodyweight, or the first time with this exercise. On pull-ups, dips and the like the weight is added on top.
  const load = (ex) => (weight) => {
    if (ex.bodyweight) return weight ? `bodyweight + ${formatWeight(weight)}` : 'bodyweight';
    return weight != null ? formatWeight(weight) : 'find your weight';
  };
  renderList(list, 'tpl-strength-exercise', session.exercises.map((ex) => ({
    ...ex,
    target: ex.hold ?? setsText(ex, load(ex)),
  })), (card, ex) => {
    card.dataset.id = ex.id;
    $(card, '[data-region="how"]').href = `#/exercise/${ex.id}`;
    $(card, '[data-region="last-line"]').hidden = !ex.last;
    $(card, '[data-region="first"]').hidden = !ex.first;
    const timed = Boolean(ex.hold && ex.seconds);
    if (ex.hold) card.classList.add('is-hold');
    if (timed) $(card, '[data-region="reps-head"]').textContent = 'Seconds';
    const m = media[ex.id] ?? {};
    renderMuscleMap($(card, '[data-region="map"]'), { primary: m.primary ?? [], secondary: m.secondary ?? [] });

    // One row per planned set, each filled with its own target (sets can differ: top set and back-offs).
    const rows = Array.from({ length: ex.targets?.length || ex.sets }, (_, i) => ({ num: i + 1 }));
    renderList($(card, '[data-region="sets"]'), 'tpl-set-row', rows, (row, { num }) => {
      const weight = $(row, '[data-input="weight"]');
      const reps = $(row, '[data-input="reps"]');
      const planned = ex.targets?.[num - 1] ?? { reps: ex.reps, weight: ex.weight };
      weight.value = planned.weight ?? '';
      if (ex.bodyweight) {
        weight.placeholder = '+0';
        weight.setAttribute('aria-label', 'Weight added to your body weight, in kg');
      }
      reps.value = (timed ? ex.seconds : planned.reps) ?? '';
      if (timed) reps.setAttribute('aria-label', 'Seconds');
      const logged = log.sets.find((x) => x.exercise === ex.id && x.set === num);
      const button = $(row, '.sets__check');
      const save = () => enqueue(() => api.logSet(session.id, {
        exercise: ex.id, set: num, weight: Number(weight.value) || 0, reps: Number(reps.value) || 0,
      }));
      if (logged) {
        weight.value = logged.weight;
        reps.value = logged.reps;
        markDone(button, row, true);
      }
      button.addEventListener('click', async () => {
        const done = !row.classList.contains('is-done');
        markDone(button, row, done);
        if (done && card.classList.contains('is-complete')) moveOn(card);
        try {
          await (done ? save() : enqueue(() => api.deleteSet(session.id, ex.id, num)));
        } catch {
          markDone(button, row, !done);
          showToast('Could not save that set. Try again.');
        }
      });
      // A correction after ticking is saved too.
      [weight, reps].forEach((input) => input.addEventListener('change', () => {
        if (row.classList.contains('is-done')) save().catch(() => showToast('Could not save that set.'));
      }));
    });

    const swapped = log.swaps[ex.id];
    if (swapped) showSwapped(card, ex, swapped);
    $(card, '[data-action="swap"]').addEventListener('click', () => openSwap(card, ex, session.id));
  });
}

// The last set of an exercise is ticked: fold it away and open the next one that still has sets to do.
function moveOn(card) {
  $(card, '.exercise-card__fold').open = false;
  const cards = $$(card.parentElement, '.exercise-card');
  const next = [...cards.slice(cards.indexOf(card) + 1), ...cards].find((c) => !c.classList.contains('is-complete'));
  if (!next) { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return; }
  $(next, '.exercise-card__fold').open = true;
  next.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function showSwapped(card, exercise, name) {
  fill(card, { name, swappedLabel: `Instead of ${exercise.name}` });
  $(card, '.exercise-card__swapped').hidden = false;
}

function renderMobility(list, session) {
  renderList(list, 'tpl-mobility-exercise', session.exercises, (card, ex) => {
    $(card, '[data-region="how"]').href = `#/exercise/${ex.id}`;
    $(card, '.sets__check').addEventListener('click', (event) => {
      markDone(event.currentTarget, card, !card.classList.contains('is-done'));
      saveTicked(session.id, tickedIndexes(list));
    });
  });
}

// Stretches are remembered by their place in the list (the same stretch can be planned twice).
function tickedIndexes(list) {
  return $$(list, '.exercise-card--mobility').flatMap((card, i) => (card.classList.contains('is-done') ? [i] : []));
}

function restoreTicked(list, ticked) {
  $$(list, '.exercise-card--mobility').forEach((card, i) => {
    if (ticked.includes(i)) markDone($(card, '.sets__check'), card, true);
  });
}

function markDone(button, item, done) {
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
function openSwap(card, exercise, sessionId) {
  const { root: sheet, close } = openSheet('tpl-swap-sheet');
  const gym = document.getElementById('gym-select').selectedOptions[0]?.text ?? '';
  const missing = $(sheet, '[data-input="missing"]');
  // Only equipment can be missing: a bodyweight exercise, or no gym at all, has nothing to mark.
  missing.closest('label').hidden = !exercise.equipment || !gym;

  $(sheet, '[data-region="swap-intro"]').textContent =
    'Machine taken or not here? Pick what you do instead. Same training effect, and the log records what you actually did.';
  $(sheet, '[data-region="missing-label"]').textContent = `${gym} has no ${(exercise.equipment ?? '').toLowerCase()}: don’t plan it here again`;

  const apply = async (newName) => {
    try {
      await enqueue(() => api.swapExercise(sessionId, { exercise: exercise.id, name: newName, missing: missing.checked }));
    } catch {
      showToast('Could not save the swap. Try again.');
      return;
    }
    showSwapped(card, exercise, newName);
    close();
    showToast(missing.checked
      ? `Noted: no ${exercise.equipment.toLowerCase()} at ${gym}. Logging ${newName}.`
      : `Swapped to ${newName} for today.`);
  };

  renderList($(sheet, '[data-region="swap-options"]'), 'tpl-swap-option',
    (exercise.swaps ?? []).map((name) => ({ name })),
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
