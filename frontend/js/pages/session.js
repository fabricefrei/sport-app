import { api, ApiError } from '../api.js';
import { state } from '../state.js';
import { replaceWith } from '../router.js';
import { startActive, saveTicked, clearActive, elapsed, getActive, resumeActive, saveEnd } from '../active-session.js';
import { dropCopy, dropSets, isOffline, lastSetAt, sendSets, waiting, withCopy } from '../offline-sets.js';
import { pickExercise, entryFor, planBody } from '../components/exercise-picker.js';
import { renderGymList } from '../components/gym-list.js';
import { resumeRest, stopRest } from '../components/rest-timer.js';
import { renderShare, shareInfo } from '../components/share-workout.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { icon } from '../components/states.js';
import { buzz } from '../components/press.js';
import { busy } from '../components/busy.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

let timerHandle;
// Set ticks, swaps and finish are sent in order, so a quick Finish never overtakes the last set.
let writes = Promise.resolve();
const enqueue = (task) => { writes = writes.then(task, task); return writes; };

export async function init(root, params) {
  const session = await withCopy(params[0], 'session', () => api.getSession(params[0])).catch((error) => {
    // A new plan took its place: nothing to resume any more.
    if (error.status === 404 && getActive()?.id === params[0]) { clearActive(); dropCopy(); dropSets(params[0]); }
    throw error;
  });
  // `#/session/<id>/fix`: a finished gym session opened from its summary to correct the logged sets
  const fixing = params[1] === 'fix' && session.status === 'done' && session.kind === 'strength';
  if (session.status === 'done' && session.kind === 'strength' && !fixing) {
    replaceWith(`#/done/${session.id}`); // finished: never start the clock on it again
    return;
  }
  const isGym = session.kind === 'strength';
  fill(root, { title: session.title, summary: session.summary });
  // The gym session is all sets; what the session is about was on its preview.
  $(root, '[data-region="summary"]').hidden = isGym || !session.summary;

  const list = $(root, '[data-region="exercises"]');
  // Changes to the plan while it runs: sent in order with the sets, the server's answer replaces the list.
  const editable = session.status !== 'done';
  const savePlan = async () => {
    try {
      const fresh = await enqueue(() => api.editSession(session.id, planBody(session.exercises)));
      session.exercises = fresh.exercises;
      await withCopy(session.id, 'session', () => ({ ...session, exercises: fresh.exercises }));
      return true;
    } catch (error) {
      showToast(error.message || 'Could not save the change.');
      session.exercises = (await withCopy(session.id, 'session', () => api.getSession(session.id))).exercises; // show what is saved
      return false;
    }
  };
  const view = { root, session, list, editable, fixing, savePlan, enqueue,
    onProgress: (done, total) => showProgress(root, done, total, 'sets') };
  // Before the list, which it sits on: nothing may move down afterwards. One gym is no choice.
  const gyms = isGym && !fixing ? await setupGymSelect(root, session) : [];
  $(root, '[data-region="gym"]').hidden = gyms.length < 2;
  if (isGym) loadPartial('number-pad').catch(() => {}); // the pad and the rest capsule must be there without a connection
  if (isGym) await renderGymList(view);
  else renderMobility(view);
  watchConnection(root);

  const add = $(root, '[data-action="add"]');
  add.hidden = !editable;
  $(root, '[data-region="add-label"]').textContent = isGym ? 'Add exercise' : 'Add stretch';
  add.addEventListener('click', async () => {
    const row = await pickExercise({ isGym, session, taken: new Set(session.exercises.map((x) => x.id)) });
    if (!row || !root.isConnected) return;
    session.exercises = [...session.exercises, entryFor(row)];
    const ok = await savePlan();
    await view.redraw(ok ? row.id : null);
    if (!ok) return;
    if (isGym) window.scrollTo({ top: 0, behavior: 'smooth' }); // the new exercise is the open one
    showToast(`${row.name} added.`);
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
      replaceWith(`#/done/${session.id}`);
    });
    updateProgress(root);
    return;
  }

  if (session.status === 'done') {
    // A finished stretching session is shown as it was, without a clock or a Finish button.
    $$(root, '.exercise-card--mobility').forEach((card) => {
      card.classList.add('is-done');
      $(card, '.set__check').disabled = true;
    });
    updateProgress(root);
    $(root, '[data-action="stop"]').hidden = true;
    $(root, '[data-action="finish"]').hidden = true;
    $(root, '[data-action="leave"]').hidden = false;
    $(root, '[data-region="timer"]').textContent = 'Done';
    renderShare($(root, '[data-region="share"]'), await shareInfo(session.id));
    return;
  }

  // Gym and stretching both keep running when you leave the screen: the clock, Resume and the ticked stretches.
  const active = startActive(session);
  if (!isGym) restoreTicked(list, getActive()?.ticked ?? []);
  updateProgress(root);
  startTimer(root, active);
  if (isGym) resumeRest(root, session.id);

  // Stop asks on itself (X5). Stopping then waits a few seconds behind Undo before the server discards anything.
  askTwice($(root, '[data-action="stop"]'), () => {
    clearInterval(timerHandle);
    stopRest();
    const kept = getActive();
    clearActive();
    let undone = false;
    const discard = setTimeout(() => {
      if (undone) return;
      dropSets(session.id);
      dropCopy();
      enqueue(() => api.stopSession(session.id)).catch(() => { /* already finished or gone */ });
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
    let fresh;
    try {
      fresh = await enqueue(() => api.setSessionGym(session.id, gym.id));
    } catch (error) {
      event.target.value = gyms.find((g) => g.name === session.gym)?.id ?? '';
      showToast(isOffline(error) ? 'No connection. Choose the gym again once you are online.' : 'Could not change the gym. Try again.');
      return;
    }
    session.gym = fresh.gym;
    // what to do instead depends on the gym; the sets and weights in view stay as they are
    session.exercises.forEach((x) => { x.swaps = fresh.exercises.find((f) => f.id === x.id)?.swaps ?? x.swaps; });
    withCopy(session.id, 'session', async () => session);
    const lacks = session.exercises.filter((x) => gym.missing.includes(x.equipment)).map((x) => x.name);
    showToast(lacks.length ? `Not possible at ${gym.name}: ${lacks.join(', ')}. Swap ${lacks.length > 1 ? 'them' : 'it'}.` : `Training at ${gym.name} today.`);
  });

  // With sets still open Finish asks on itself first: one tap too early would end the session for good.
  const finish = $(root, '[data-action="finish"]');
  askTwice(finish, async () => {
    // Finished without a connection: the time stops now, whenever the tap that gets through comes.
    const endedAt = getActive()?.endedAt;
    const end = endedAt > lastSetAt() ? endedAt : Date.now();
    try {
      // Mobility has no timer worth recording: the server then uses the planned minutes.
      const durationSeconds = isGym ? Math.round((end - active.startedAt) / 1000) : undefined;
      await busy(finish, () => enqueue(async () => {
        if (isGym && !await sendSets()) throw new ApiError(0, '');
        return api.finishSession(session.id, { durationSeconds, endedSecondsAgo: Math.max(0, Math.round((Date.now() - end) / 1000)) });
      }), { done: 'Saved' });
    } catch (error) {
      if (isOffline(error)) saveEnd(end);
      showToast(isOffline(error) ? 'No connection. Everything is kept on your phone; tap Finish again once you are online.'
        : 'Could not save the session. Try again.');
      return;
    }
    clearInterval(timerHandle);
    stopRest();
    clearActive();
    dropCopy();
    buzz(260);
    if (isGym) sessionStorage.setItem('sport-app-just-finished', session.id); // its summary plays once
    showToast(state.aiMode === 'manual' ? 'Session saved. Set next week’s weights in the plan when you like.' : 'Session saved. The coach sets next week’s weights from what you logged.');
    // The summary takes the place of the running session: back must not lead into a session that is over.
    if (isGym) replaceWith(`#/done/${session.id}`);
    else if (await shareInfo(session.id)) window.dispatchEvent(new HashChangeEvent('hashchange')); // this page, finished: share it or not
    else location.hash = '#/today';
  }, { question: 'Finish early?', when: () => !finish.classList.contains('is-ready') });
}

// A quiet line while sets wait on the phone; once they are sent it says so for a moment.
function watchConnection(root) {
  const line = $(root, '[data-region="offline"]');
  let hide;
  const show = () => {
    if (!line.isConnected) { window.removeEventListener('sport:sets', show); return; }
    clearTimeout(hide);
    const off = waiting();
    if (!off && line.hidden) return;
    line.hidden = false;
    line.classList.toggle('is-saved', !off);
    fill(line, { offlineText: off ? 'Offline. Your sets are kept.' : 'All saved' });
    icon(line, off ? 'wifi-off' : 'check');
    if (!off) hide = setTimeout(() => { line.hidden = true; }, 2500);
  };
  window.addEventListener('sport:sets', show);
  show();
}

// Gym picker: the user's gyms, the session's own gym preselected. Missing equipment feeds the swap sheet.
async function setupGymSelect(root, session) {
  const gyms = await withCopy(session.id, 'gyms', api.getGyms);
  const select = $(root, '#gym-select');
  select.replaceChildren(...gyms.map((g) => new Option(g.name, g.id)));
  select.value = (gyms.find((g) => g.name === session.gym) ?? gyms.find((g) => g.active) ?? gyms[0])?.id ?? '';
  return gyms;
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
    $(card, '.set__check').addEventListener('click', (event) => {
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
    if (ticked.includes(i)) markDone($(card, '.set__check'), card, true);
  });
}

function markDone(button, item, done) {
  item.classList.toggle('is-done', done);
  button.setAttribute('aria-pressed', String(done));
  updateProgress(document.getElementById('view'));
}

function showProgress(root, done, total, unit) {
  $(root, '[data-region="progress-text"]').textContent = `${done} of ${total} ${unit}`;
  $(root, '[data-region="progress-bar"]').style.width = `${total ? (done / total) * 100 : 0}%`;
  $(root, '[data-action="finish"]').classList.toggle('is-ready', total > 0 && done === total);
}

function updateProgress(root) {
  const cards = $$(root, '.exercise-card--mobility');
  if (cards.length) showProgress(root, cards.filter((el) => el.classList.contains('is-done')).length, cards.length, 'stretches');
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
