import { api } from '../api.js';
import { state } from '../state.js';
import { replaceWith } from '../router.js';
import { startActive, saveTicked, clearActive, elapsed, getActive, resumeActive } from '../active-session.js';
import { offerEdit } from '../components/edit-done.js';
import { refresh } from '../components/hand-sheet.js';
import { change, changesWaiting, dropSets, isOffline, waiting } from '../outbox.js';
import { pickExercise, entryFor, planBody } from '../components/exercise-picker.js';
import { renderGymList } from '../components/gym-list.js';
import { resumeRest, stopRest } from '../components/rest-timer.js';
import { renderShare, shareInfo } from '../components/share-workout.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { birdInto, icon } from '../components/states.js';
import { buzz } from '../components/press.js';
import { busy } from '../components/busy.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

let timerHandle;
// Set ticks, swaps and finish are sent in order, so a quick Finish never overtakes the last set.
let writes = Promise.resolve();
const enqueue = (task) => { writes = writes.then(task, task); return writes; };
// The finished session whose sets or exercises were just corrected: once the user is through with it, the server brings
// the next weights up to date. A look at an exercise's page in between does not end it.
let correcting = null;
async function correctionDone() {
  const session = correcting;
  correcting = null;
  if (session) await enqueue(() => change('corrected', { session })).catch(() => { /* the sets are saved */ });
}
window.addEventListener('hashchange', () => { if (correcting && !/^#\/(session|exercise)\//.test(location.hash)) correctionDone(); });

export async function init(root, params) {
  if (params[0] === 'new') { await beginEmpty(root); return; }
  const session = await api.getSession(params[0]).catch((error) => {
    // A new plan took its place: nothing to resume any more.
    if (error.status === 404 && getActive()?.id === params[0]) { clearActive(); dropSets(params[0]); }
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
    if (fixing) { correcting = session.id; view.fitToLog(); }
    try {
      const fresh = await enqueue(() => change('edit', { session: session.id, exercises: session.exercises }));
      session.exercises = fresh.exercises;
      return true;
    } catch (error) {
      showToast(error.message || 'Could not save the change.');
      session.exercises = (await api.getSession(session.id)).exercises; // show what is saved
      return false;
    }
  };
  const view = { root, session, list, editable, fixing, savePlan,
    enqueue: (task) => { if (fixing) correcting = session.id; return enqueue(task); },
    onProgress: (done, total) => showProgress(root, done, total, 'sets') };
  // Before the list, which it sits on: nothing may move down afterwards. One gym is no choice.
  const gyms = isGym && !fixing ? await setupGymSelect(root, session) : [];
  $(root, '[data-region="gym"]').hidden = gyms.length < 2;
  if (isGym) loadPartial('number-pad').catch(() => {}); // the pad and the rest capsule must be there without a connection
  if (isGym) await renderGymList(view);
  else renderMobility(view);
  watchConnection(root);

  const add = $(root, '[data-action="add"]');
  add.hidden = !editable && !fixing;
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
    // Correcting a finished session: no clock, no Stop; Save goes back to its summary. Its day and length are one row.
    const { when, duration, activityId } = await api.getSessionResult(session.id);
    const day = $(root, '[data-action="when"]');
    fill(day, { when: [when.split(' · ')[0], duration].join(' · ') });
    offerEdit(day, activityId);
    $(root, '[data-action="stop"]').hidden = true;
    $(root, '[data-region="timer"]').textContent = 'Edit';
    $(root, '[data-region="fix-hint"]').hidden = false;
    const save = $(root, '[data-action="finish"]');
    save.textContent = 'Save';
    save.dataset.save = 'true';
    save.classList.add('btn--primary');
    save.addEventListener('click', async () => {
      save.disabled = true;
      await writes.catch(() => {});
      await correctionDone();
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
    offerEdit($(root, '[data-action="edit"]'), session.doneId);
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
      if (undone || getActive()?.id === session.id) return; // started again meanwhile
      dropSets(session.id);
      enqueue(() => change('stop', { session: session.id }))
        .then(() => { if (session.unplanned && /^#\/(today|plan)\b/.test(location.hash)) refresh(); }) // it is gone from the week
        .catch(() => { /* nothing to discard */ });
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
    const lacks = session.exercises.filter((x) => gym.missing.includes(x.equipment)).map((x) => x.name);
    showToast(lacks.length ? `Not possible at ${gym.name}: ${lacks.join(', ')}. Swap ${lacks.length > 1 ? 'them' : 'it'}.` : `Training at ${gym.name} today.`);
  });

  // With sets still open Finish asks on itself first: one tap too early would end the session for good.
  const finish = $(root, '[data-action="finish"]');
  askTwice(finish, async () => {
    try {
      // Mobility has no timer worth recording: the server then uses the planned minutes.
      const seconds = isGym ? Math.round((Date.now() - active.startedAt) / 1000) : undefined;
      await busy(finish, () => enqueue(() => change('finish', { session: session.id, seconds })), { done: 'Saved' });
    } catch {
      showToast('Could not save the session. Try again.');
      return;
    }
    clearInterval(timerHandle);
    stopRest();
    clearActive();
    buzz(260);
    if (isGym) sessionStorage.setItem('sport-app-just-finished', session.id); // its summary plays once
    showToast(changesWaiting() ? 'Saved on your phone. Your server gets it once you are online.' : state.aiMode === 'manual' ? 'Session saved. Set next week’s weights in the plan when you like.' : 'Session saved. The coach sets next week’s weights from what you logged.');
    // The summary takes the place of the running session: back must not lead into a session that is over.
    if (isGym) replaceWith(`#/done/${session.id}`);
    else if (await shareInfo(session.id)) window.dispatchEvent(new HashChangeEvent('hashchange')); // this page, finished: share it or not
    else location.hash = '#/today';
  }, { question: 'Finish early?', when: () => !finish.classList.contains('is-ready') });
}

// `#/session/new`: a gym session nobody planned. The clock runs at once; the session itself is made with its first
// exercise and takes the clock along, so leaving before that leaves nothing behind.
async function beginEmpty(root) {
  const title = 'Gym session';
  const startedAt = Date.now();
  const isHere = () => root.isConnected && location.hash === '#/session/new';
  fill(root, { title });
  startTimer(root, { startedAt });
  $(root, '[data-action="finish"]').hidden = true; // nothing to finish yet
  $(root, '[data-region="empty"]').hidden = false;
  await birdInto($(root, '[data-region="bird"]'));

  const add = $(root, '[data-action="add-first"]');
  add.addEventListener('click', async () => {
    const row = await pickExercise({ isGym: true, taken: new Set() });
    if (!row || !isHere()) return;
    try {
      await busy(add, async () => {
        const { id } = await api.trainNow({ title, exercises: planBody([entryFor(row)]) });
        if (!isHere()) { api.stopSession(id).catch(() => { /* it can be deleted from the plan */ }); return; } // left meanwhile
        startActive({ id, title }, startedAt);
        replaceWith(`#/session/${id}`);
      });
    } catch (error) {
      showToast(isOffline(error) ? 'No connection. The clock keeps running, add it once you are online.' : error.message || 'Could not add it.');
    }
  });
  $(root, '[data-action="stop"]').addEventListener('click', () => { location.hash = '#/today'; });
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
  const gyms = await api.getGyms();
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
  $(root, '[data-region="progress-bar"]').style.translate = `${total ? (done / total) * 100 - 100 : -100}% 0`;
  // Quiet while there is something left to do: the next set is the main thing then (Save, when correcting, stays strong).
  const finish = $(root, '[data-action="finish"]');
  const ready = total > 0 && done === total;
  finish.classList.toggle('is-ready', ready);
  if (!finish.dataset.save) finish.classList.toggle('btn--primary', ready);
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
