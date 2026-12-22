import { api } from '../api.js';
import { state } from '../state.js';
import { startActive, saveTicked, clearActive, elapsed, getActive, resumeActive } from '../active-session.js';
import { pickExercise, entryFor, perSet, planBody } from '../components/exercise-picker.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { busy } from '../components/busy.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { formatWeight, setsText } from '../utils/format.js';
import { renderMuscleMap } from '../components/muscle-map.js';

let timerHandle;
// Set ticks, swaps and finish are sent in order, so a quick Finish never overtakes the last set.
let writes = Promise.resolve();
const enqueue = (task) => { writes = writes.then(task, task); return writes; };

export async function init(root, params) {
  const session = await api.getSession(params[0]);
  // `#/session/<id>/fix`: a finished gym session opened from its summary to correct the logged sets
  const fixing = params[1] === 'fix' && session.status === 'done' && session.kind === 'strength';
  if (session.status === 'done' && session.kind === 'strength' && !fixing) {
    location.replace(`#/done/${session.id}`); // finished: never start the clock on it again
    return;
  }
  const isGym = session.kind === 'strength';
  const showMeta = () => fill(root, {
    meta: isGym ? `${session.minutes} min · ${session.exercises.length} exercises` : `${session.minutes} min · stretching`,
  });

  fill(root, { day: session.day, title: session.title, summary: session.summary });
  showMeta();

  const list = $(root, '[data-region="exercises"]');
  // Changes to the plan while it runs: sent in order with the sets, the server's answer replaces the list.
  const editable = session.status !== 'done';
  const savePlan = async () => {
    try {
      const fresh = await enqueue(() => api.editSession(session.id, planBody(session.exercises)));
      session.exercises = fresh.exercises;
      return true;
    } catch (error) {
      showToast(error.message || 'Could not save the change.');
      session.exercises = (await api.getSession(session.id)).exercises; // show what is saved
      return false;
    } finally {
      showMeta();
    }
  };
  const view = { root, session, list, editable, fixing, savePlan };
  if (isGym) await renderGym(view);
  else renderMobility(view);
  const gyms = isGym && !fixing ? await setupGymSelect(root, session) : [];
  $(root, '[data-region="gym"]').hidden = !isGym || !gyms.length;

  const add = $(root, '[data-action="add"]');
  add.hidden = !editable;
  $(root, '[data-region="add-label"]').textContent = isGym ? 'Add exercise' : 'Add stretch';
  add.addEventListener('click', async () => {
    const row = await pickExercise({ isGym, taken: new Set(session.exercises.map((x) => x.id)) });
    if (!row || !root.isConnected) return;
    session.exercises = [...session.exercises, entryFor(row)];
    const ok = await savePlan();
    await view.redraw(ok ? row.id : null);
    if (ok) showToast(`${row.name} added.`);
  });

  if (fixing) {
    // Correcting a finished session: no clock, no Stop; Save goes back to its summary.
    $(root, '[data-action="stop"]').hidden = true;
    $(root, '[data-region="timer"]').textContent = 'Correct';
    $(root, '[data-region="fix-hint"]').hidden = false;
    const save = $(root, '[data-action="finish"]');
    save.textContent = 'Save';
    save.addEventListener('click', async () => {
      save.disabled = true;
      await writes.catch(() => {});
      location.replace(`#/done/${session.id}`);
    });
    updateProgress(root);
    return;
  }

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
  if (!isGym) restoreTicked(list, getActive()?.ticked ?? []);
  updateProgress(root);
  startTimer(root, active);

  // Stop asks on itself (X5). Stopping then waits a few seconds behind Undo before the server discards anything.
  askTwice($(root, '[data-action="stop"]'), () => {
    clearInterval(timerHandle);
    const kept = getActive();
    clearActive();
    let undone = false;
    const discard = setTimeout(() => {
      if (!undone) enqueue(() => api.stopSession(session.id)).catch(() => { /* already finished or gone */ });
    }, 6500);
    showToast('Session stopped. Nothing was recorded.', {
      action: 'Undo',
      onAction: () => {
        undone = true;
        clearTimeout(discard);
        if (kept) resumeActive(kept);
        location.hash = `#/session/${session.id}`;
      },
    });
    location.hash = '#/today';
  }, { question: 'Tap again to stop' });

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
    try {
      // Mobility has no timer worth recording: the server then uses the planned minutes.
      const durationSeconds = isGym ? Math.round((Date.now() - active.startedAt) / 1000) : undefined;
      await busy(button, () => enqueue(() => api.finishSession(session.id, { durationSeconds })), { done: 'Saved' });
    } catch {
      showToast('Could not save the session. Try again.');
      return;
    }
    clearInterval(timerHandle);
    clearActive();
    showToast(state.aiMode === 'manual' ? 'Session saved. Set next week’s weights in the plan when you like.' : 'Session saved. The coach sets next week’s weights from what you logged.');
    location.hash = isGym ? `#/done/${session.id}` : '#/today';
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

async function renderGym(view) {
  const { root, session, list, editable, fixing, savePlan } = view;
  let media = {};
  const extra = {}; // correcting a finished session: rows added for sets done beyond the plan (not saved to it)

  // Redrawing after a change keeps what is typed but not ticked yet, and which cards are open.
  view.redraw = async (openId = null) => {
    const typed = {};
    $$(list, '.exercise-card').forEach((card) => {
      $$(card, '.sets__row').forEach((row, i) => {
        if (!row.classList.contains('is-done')) {
          typed[`${card.dataset.id}:${i + 1}`] = [$(row, '[data-input="weight"]').value, $(row, '[data-input="reps"]').value];
        }
      });
    });
    const open = new Set($$(list, '.exercise-card').filter((c) => $(c, '.exercise-card__fold').open).map((c) => c.dataset.id));
    if (openId) open.add(openId);
    await draw();
    $$(list, '.exercise-card').forEach((card) => {
      if (open.has(card.dataset.id)) $(card, '.exercise-card__fold').open = true;
      $$(card, '.sets__row').forEach((row, i) => {
        const kept = typed[`${card.dataset.id}:${i + 1}`];
        if (kept && !row.classList.contains('is-done')) [$(row, '[data-input="weight"]').value, $(row, '[data-input="reps"]').value] = kept;
      });
    });
    updateProgress(root);
  };

  const draw = async () => {
    const wanted = session.exercises.map((ex) => ex.id).filter((x) => !media[x]);
    const [more, log] = await Promise.all([wanted.length ? api.getAllExerciseMedia(wanted) : {}, api.getSessionLog(session.id)]);
    media = { ...media, ...more };
    drawCards(log);
  };

  // A hold (plank) has seconds instead of kg and reps. A weight of null means there is none to suggest yet:
  // bodyweight, or the first time with this exercise. On pull-ups, dips and the like the weight is added on top.
  const load = (ex) => (weight) => {
    if (ex.load === 'none') return '';
    if (ex.load === 'added' || (!ex.load && ex.bodyweight)) return weight ? `bodyweight + ${formatWeight(weight)}` : 'bodyweight';
    return weight != null ? formatWeight(weight) : 'find your weight';
  };

  // A planned exercise with n sets: added sets copy the last one, removed ones go from the end.
  const withSets = (ex, n) => (perSet(ex)
    ? { ...ex, sets: n, targets: n > ex.targets.length ? [...ex.targets, { ...ex.targets[ex.targets.length - 1] }] : ex.targets.slice(0, n) }
    : { ...ex, sets: n });

  const drawCards = (log) => renderList(list, 'tpl-strength-exercise', session.exercises.map((ex) => ({
    ...ex,
    target: ex.hold ?? setsText(ex, load(ex)),
  })), (card, ex, index) => {
    card.dataset.id = ex.id;
    $(card, '[data-region="how"]').href = `#/exercise/${ex.id}`;
    $(card, '[data-region="last-line"]').hidden = !ex.last;
    $(card, '[data-region="first"]').hidden = !ex.first || ex.load === 'none';
    const timed = Boolean(ex.hold && ex.seconds);
    if (ex.hold) card.classList.add('is-hold');
    if (ex.load === 'none') card.classList.add('is-unloaded');
    if (timed) $(card, '[data-region="reps-head"]').textContent = 'Seconds';
    const m = media[ex.id] ?? {};
    renderMuscleMap($(card, '[data-region="map"]'), { primary: m.primary ?? [], secondary: m.secondary ?? [] });

    // One row per planned set, each filled with its own target (sets can differ: top set and back-offs).
    // Sets logged beyond the plan (corrected after the finish) get their rows too.
    const mine = log.sets.filter((x) => x.exercise === ex.id);
    const planned = ex.targets?.length || ex.sets;
    const count = Math.max(planned, ...mine.map((x) => x.set)) + (extra[ex.id] ?? 0);
    const lastSets = parseLast(ex.last);
    const rows = Array.from({ length: count }, (_, i) => ({ num: i + 1, lastSet: lastSets[i] ?? '–' }));
    renderList($(card, '[data-region="sets"]'), 'tpl-set-row', rows, (row, { num }) => {
      const weight = $(row, '[data-input="weight"]');
      const reps = $(row, '[data-input="reps"]');
      const target = ex.targets?.[num - 1] ?? ex.targets?.[ex.targets.length - 1] ?? { reps: ex.reps, weight: ex.weight };
      weight.value = ex.load === 'none' ? '' : target.weight ?? '';
      if (ex.load === 'added' || (!ex.load && ex.bodyweight)) {
        weight.placeholder = '+0';
        weight.setAttribute('aria-label', 'Weight added to your body weight, in kg');
      }
      reps.value = (timed ? ex.seconds : target.reps) ?? '';
      if (timed) reps.setAttribute('aria-label', 'Seconds');
      const logged = mine.find((x) => x.set === num);
      const button = $(row, '.sets__check');
      const save = () => enqueue(() => api.logSet(session.id, {
        exercise: ex.id, set: num, weight: Number(weight.value) || 0, reps: Number(reps.value) || 0,
      }));
      if (logged) {
        weight.value = logged.weight || (ex.load === 'none' ? '' : logged.weight);
        reps.value = logged.reps;
        markDone(button, row, true);
      }
      button.addEventListener('click', async () => {
        const done = !row.classList.contains('is-done');
        markDone(button, row, done);
        if (done && card.classList.contains('is-complete') && !fixing) moveOn(card);
        syncCardActions();
        try {
          await (done ? save() : enqueue(() => api.deleteSet(session.id, ex.id, num)));
        } catch {
          markDone(button, row, !done);
          syncCardActions();
          showToast('Could not save that set. Try again.');
        }
      });
      // A correction after ticking is saved too.
      [weight, reps].forEach((input) => input.addEventListener('change', () => {
        if (row.classList.contains('is-done')) save().catch(() => showToast('Could not save that set.'));
      }));
    });

    // Changing the plan while it runs: a set more or less, the exercise out. What is ticked stays.
    const addSet = $(card, '[data-action="add-set"]');
    const removeSet = $(card, '[data-action="remove-set"]');
    const remove = $(card, '[data-action="remove"]');
    $(card, '[data-region="set-actions"]').hidden = !editable && !fixing;
    removeSet.hidden = fixing;
    remove.hidden = !editable;
    const syncCardActions = () => {
      const all = $$(card, '.sets__row');
      const ticked = all.some((r) => r.classList.contains('is-done'));
      addSet.disabled = all.length >= 10;
      removeSet.disabled = all.length <= 1 || all[all.length - 1].classList.contains('is-done');
      remove.disabled = ticked || session.exercises.length <= 1;
    };
    syncCardActions();
    addSet.addEventListener('click', async () => {
      if (fixing) { extra[ex.id] = (extra[ex.id] ?? 0) + 1; await view.redraw(ex.id); return; }
      session.exercises = session.exercises.map((x, i) => (i === index ? withSets(x, count + 1) : x));
      await savePlan();
      await view.redraw(ex.id);
    });
    removeSet.addEventListener('click', async () => {
      if (count <= 1 || count <= Math.max(0, ...mine.map((x) => x.set))) return;
      session.exercises = session.exercises.map((x, i) => (i === index ? withSets(x, count - 1) : x));
      await savePlan();
      await view.redraw(ex.id);
    });
    remove.addEventListener('click', async () => {
      if (session.exercises.length <= 1) { showToast('A session needs at least one exercise.'); return; }
      const removed = session.exercises[index];
      session.exercises = session.exercises.filter((_, i) => i !== index);
      if (!await savePlan()) { await view.redraw(); return; }
      await view.redraw();
      showToast(`${ex.name} removed.`, { action: 'Undo', onAction: async () => {
        if (!root.isConnected || session.exercises.some((x) => x.id === removed.id)) return;
        session.exercises = [...session.exercises.slice(0, index), removed, ...session.exercises.slice(index)];
        await savePlan();
        await view.redraw(removed.id);
      } });
    });

    const swapped = log.swaps[ex.id];
    if (swapped) showSwapped(card, ex, swapped);
    $(card, '[data-action="swap"]').addEventListener('click', () => openSwap(card, ex, session.id));
  });

  await draw();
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

function renderMobility(view) {
  const { root, session, list, editable, savePlan } = view;
  const ticked = () => (getActive()?.id === session.id ? getActive().ticked ?? [] : tickedIndexes(list));
  // Stretches are ticked by their place in the list: a stretch taken out or put back moves the later ticks along.
  const shift = (from, by) => {
    const now = ticked().filter((i) => by > 0 || i !== from).map((i) => (i >= from + (by < 0 ? 1 : 0) ? i + by : i));
    saveTicked(session.id, now);
    return now;
  };
  view.redraw = (_openId, keep = ticked()) => {
    draw();
    restoreTicked(list, keep);
    updateProgress(root);
  };
  const draw = () => renderList(list, 'tpl-mobility-exercise', session.exercises, (card, ex, index) => {
    $(card, '[data-region="how"]').href = `#/exercise/${ex.id}`;
    $(card, '.sets__check').addEventListener('click', (event) => {
      markDone(event.currentTarget, card, !card.classList.contains('is-done'));
      saveTicked(session.id, tickedIndexes(list));
    });
    const remove = $(card, '[data-action="remove"]');
    remove.hidden = !editable;
    remove.addEventListener('click', async () => {
      if (session.exercises.length <= 1) { showToast('A session needs at least one stretch.'); return; }
      const removed = session.exercises[index];
      const wasTicked = card.classList.contains('is-done');
      session.exercises = session.exercises.filter((_, i) => i !== index);
      if (!await savePlan()) { view.redraw(); return; }
      view.redraw(null, shift(index, -1));
      showToast(`${ex.name} removed.`, { action: 'Undo', onAction: async () => {
        if (!root.isConnected) return;
        session.exercises = [...session.exercises.slice(0, index), removed, ...session.exercises.slice(index)];
        if (!await savePlan()) { view.redraw(); return; }
        const keep = shift(index, 1);
        if (wasTicked) keep.push(index);
        saveTicked(session.id, keep);
        view.redraw(null, keep);
      } });
    });
  });
  draw();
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

// Last time per set, from the summary line "80 kg × 6, 6, 6, 5", "80 × 6, 82.5 × 5", "+10 kg × 6, 6" or "8, 8 reps":
// ["80×6", "80×6", …] for the set table's Last column (redesign 2026-12-20).
export function parseLast(text) {
  if (!text) return [];
  if (text.endsWith(' reps')) return text.slice(0, -5).split(', ');
  let weight = '';
  return text.split(', ').map((token) => {
    const [w, r] = token.split(' × ');
    if (r === undefined) return weight ? `${weight}×${token}` : token;
    weight = w.replace(' kg', '');
    return `${weight}×${r}`;
  });
}
