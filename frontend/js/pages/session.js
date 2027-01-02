import { api } from '../api.js';
import { state } from '../state.js';
import { replaceWith } from '../router.js';
import { startActive, saveStretches, clearActive, elapsed, getActive, resumeActive, screenOf } from '../active-session.js';
import { offerEdit } from '../components/edit-done.js';
import { handSheet, refresh, rows } from '../components/hand-sheet.js';
import { change, changesWaiting, dropSets, isOffline, waiting } from '../outbox.js';
import { pickExercise, entryFor, planBody } from '../components/exercise-picker.js';
import { planText, runStretches } from '../components/stretch-run.js';
import { renderGymList } from '../components/gym-list.js';
import { resumeRest, stopRest } from '../components/rest-timer.js';
import { renderShare, shareInfo } from '../components/share-workout.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { birdInto, icon } from '../components/states.js';
import { buzz } from '../components/press.js';
import { busy } from '../components/busy.js';
import { $, fill, renderList } from '../utils/dom.js';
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
  const other = getActive();
  if (other?.run) { // only one thing runs at a time, and its clock would be lost
    showToast(`“${other.title}” is running. Finish or stop it first.`);
    replaceWith(screenOf(other));
    return;
  }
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
  // What the session is about was on its preview: while it runs only what is needed now is in view.
  $(root, '[data-region="summary"]').hidden = session.status !== 'done' || isGym || !session.summary;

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
  else if (session.status === 'done') showStretches(list, session);
  else { startActive(session); renderMobility(view); }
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
    return;
  }

  if (session.status === 'done') {
    // A finished stretching session is shown as it was, without a clock or a Finish button.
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
  if (isGym) startTimer(root, active); // stretching shows the time left instead
  if (isGym) resumeRest(root, session.id);

  // Stop asks on itself (X5). Stopping then waits a few seconds behind Undo before the server discards anything.
  view.stop = () => {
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
  };
  askTwice($(root, '[data-action="stop"]'), view.stop, { question: 'Tap again to stop' });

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
  view.finish = async () => {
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
    showToast(changesWaiting() ? 'Saved on your phone. Your server gets it once you are online.' : !isGym ? 'Session saved.' : state.aiMode === 'manual' ? 'Session saved. Set next week’s weights in the plan when you like.' : 'Session saved. The coach sets next week’s weights from what you logged.');
    // The summary takes the place of the running session: back must not lead into a session that is over.
    if (isGym) replaceWith(`#/done/${session.id}`);
    else if (await shareInfo(session.id)) window.dispatchEvent(new HashChangeEvent('hashchange')); // this page, finished: share it or not
    else location.hash = '#/today';
  };
  askTwice(finish, view.finish, { question: 'Finish early?', when: () => !finish.classList.contains('is-ready') });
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

// Stretching runs by itself (components/stretch-run.js); here is what happens to the plan and what is remembered.
function renderMobility(view) {
  const { root, session, list, editable, savePlan } = view;
  const remove = async (index) => {
    const removed = session.exercises[index];
    const before = run.ticked;
    session.exercises = session.exercises.filter((_, k) => k !== index);
    if (!await savePlan()) { run.redraw(); return; }
    // Stretches are ticked by their place in the list: taking one out moves the later ticks along, Undo moves them back.
    run.redraw({ ticked: before.filter((k) => k !== index).map((k) => (k > index ? k - 1 : k)), at: Math.min(index, session.exercises.length - 1) });
    showToast(`${removed.name} removed.`, { action: 'Undo', onAction: async () => {
      if (!root.isConnected) return;
      const now = run.ticked;
      session.exercises = [...session.exercises.slice(0, index), removed, ...session.exercises.slice(index)];
      if (!await savePlan()) { run.redraw(); return; }
      run.redraw({ ticked: [...now.map((k) => (k >= index ? k + 1 : k)), ...(before.includes(index) ? [index] : [])], at: index });
    } });
  };
  const active = getActive()?.id === session.id ? getActive() : null;
  const run = runStretches({ list, session, editable, ticked: active?.ticked, place: active?.place, onRemove: remove,
    onLeft: (text) => { $(root, '[data-region="left"]').textContent = text; },
    onChange: ({ ticked, place }) => {
      saveStretches(session.id, { ticked, place });
      showProgress(root, ticked.length, session.exercises.length, 'stretches');
      // It goes on by itself: Finish is in the menu while it runs, and stands under the tick once it is over.
      const finish = $(root, '[data-action="finish"]');
      const home = $(root, place?.end ? '.stretch__stage' : '.session__end');
      if (finish.parentElement !== home) home.append(finish);
    } });
  // No bar and nothing below the list, so that the page fits the screen: back and the menu lie over the picture.
  $(list, '.stretch__stage').prepend($(root, '.session__top'));
  $(list, '.stretch__list').append($(root, '[data-action="add"]')); // at the end of the list it adds to
  $(root, '.session__end').hidden = true;
  const menu = $(root, '[data-action="menu"]');
  menu.hidden = false;
  loadPartial('by-hand').catch(() => {}); // it must be there without a connection
  menu.addEventListener('click', async () => {
    const goOn = run.wait();
    const sheet = await handSheet({ name: session.title, template: 'menu' }, (box) => rows($(box, '[data-region="rows"]'), [
      ...($(root, '.stretch').dataset.phase === 'end' ? [] : [
        { icon: 'check', label: 'Finish early', note: 'counts as done', run: () => { sheet.onClose = null; sheet.close(); view.finish(); } }]),
      { icon: 'x', label: 'Stop session', note: 'nothing is saved', danger: true, run: () => { sheet.onClose = null; sheet.close(); view.stop(); } },
    ]));
    sheet.onClose = goOn;
  });
  view.redraw = () => run.redraw();
}

// A finished stretching session: what was in it.
function showStretches(list, session) {
  const card = document.createElement('li');
  card.className = 'card folds';
  const rows = document.createElement('ol');
  rows.className = 'stretch__rows';
  renderList(rows, 'tpl-stretch-row', session.exercises.map((x) => ({ name: x.name, plan: planText(x) })), (row, _x, k) => {
    row.classList.add('is-done');
    $(row, 'button').addEventListener('click', () => { location.hash = `#/exercise/${session.exercises[k].id}`; });
  });
  card.append(rows);
  list.replaceChildren(card);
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
