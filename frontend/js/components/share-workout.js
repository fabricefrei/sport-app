// On the page of a finished workout, in the Android app only: share it with Health Connect or not (health-export.js).
// After the first workout of a kind (gym, stretching, each sport) it asks once: always, only this one, or no. From then
// on it is a row with a switch that stands as decided and changes this one workout; Settings › Connections › Health
// Connect changes the rule. A workout another app wrote with its calories has no switch: it never goes out twice.
// The row says what became of the workout: written, or why not.
import { api } from '../api.js';
import { $, $$, clone, fill } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';
import { asOnPhone, exportsHere, exportSupport, exportWorkouts, REFUSED, startExport } from './health-export.js';
import { showToast } from './toast.js';

const FIXED = ['recorded', 'small']; // nothing to choose

// What there is to say about this session's workout, or null: not in this app, or nothing logged here. Ask for it
// together with the page's other data.
export async function shareInfo(session) {
  if (exportSupport() !== 'ready') return null;
  try {
    const [list, here] = await Promise.all([api.getHealthExport(), exportsHere(), loadPartial('share')]);
    const workout = asOnPhone(list.workouts).find((w) => w.session === session);
    return workout ? { workout, here, needsWeight: list.needsWeight } : null;
  } catch {
    return null; // the workout is saved, this is only an extra
  }
}

export function renderShare(place, info) {
  if (!info) return;
  if (!info.workout.rule && !FIXED.includes(info.workout.state)) { drawQuestion(place, info); return; }
  drawSwitch(place, info);
  if (info.here && info.workout.state === 'on') write(place, info);
}

// Writes it now instead of a moment later, so that the row can say how it went.
async function write(place, info, list = {}) {
  try {
    const result = await exportWorkouts({ fresh: true });
    const workout = result?.workouts.find((w) => w.id === info.workout.id);
    if (workout) drawSwitch(place, { ...info, ...list, workout, needsWeight: result.needsWeight });
  } catch (error) {
    drawSwitch(place, { ...info, ...list, failed: `Not written: ${error.message}` });
  }
}

function drawQuestion(place, info) {
  const card = clone('tpl-share-ask');
  fill(card, { question: `Share ${info.workout.kind.toLowerCase()} with Health Connect?` });
  const buttons = $$(card, '[data-answer]');
  buttons.forEach((button) => button.addEventListener('click', async () => {
    const answer = button.dataset.answer;
    buttons.forEach((b) => { b.disabled = true; });
    const saved = await save(place, info, answer !== 'no', answer === 'always' ? 'always' : 'manual');
    if (!saved) buttons.forEach((b) => { b.disabled = false; });
    else showToast(answer === 'always' ? 'From now on they are shared by themselves.' : 'From now on you decide after each one.');
  }));
  place.replaceChildren(card);
}

function drawSwitch(place, info) {
  const { workout, here, needsWeight, failed } = info;
  const card = clone('tpl-share-row');
  const button = $(card, '[role="switch"]');
  const on = here && workout.state === 'on';
  const fixed = FIXED.includes(workout.state);
  button.setAttribute('aria-checked', String(on));
  button.disabled = fixed;
  $(card, '.switch').hidden = fixed;
  const missing = on && needsWeight;
  $(card, '[data-region="weight"]').hidden = !missing;
  const estimate = workout.kcal && !workout.theirs ? `about ${workout.kcal} active kcal` : '';
  let note = '';
  if (fixed) note = workout.note;
  else if (missing) note = 'Needs your body weight for the estimate';
  else if (on) note = failed || [workout.note || 'Writing …', estimate].filter(Boolean).join(', ');
  else if (workout.state === 'on') note = 'This phone does not share yet';
  fill(card, { note });
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.setAttribute('aria-checked', String(!on)); // at once; it goes back when it could not be saved
    if (await save(place, info, !on)) return;
    button.disabled = false;
    button.setAttribute('aria-checked', String(on));
  });
  place.replaceChildren(card);
}

// Sharing needs this phone's permission first. False when nothing was changed.
async function save(place, info, share, rule) {
  const { id } = info.workout;
  try {
    if (share && !info.here && !await startExport()) { showToast(REFUSED); return false; }
    const list = await api.shareWorkout(id, share, rule);
    const here = await exportsHere();
    const workout = list.workouts.find((w) => w.id === id);
    if (!workout) return true;
    const now = { workout, here, needsWeight: list.needsWeight };
    drawSwitch(place, now);
    if (here) write(place, now); // also when switched off: then it is taken out again
    return true;
  } catch (error) {
    showToast(error.message);
    return false;
  }
}
