// On the page of a finished workout, in the Android app only: share it with Health Connect or not (health-export.js).
// After the first workout of a kind (gym, stretching, each sport) it asks once: always, only this one, or no. From then
// on it is a row with a switch that stands as decided and changes this one workout; Settings › Connections › Health
// Connect changes the rule. A workout a watch or another app recorded has no switch: it never goes out twice.
import { api } from '../api.js';
import { $, $$, clone, fill } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';
import { asOnPhone, exportsHere, exportSupport, exportWorkouts, REFUSED, startExport } from './health-export.js';
import { showToast } from './toast.js';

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
  if (info.workout.rule || info.workout.state === 'recorded') drawSwitch(place, info);
  else drawQuestion(place, info);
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
  const { workout, here, needsWeight } = info;
  const card = clone('tpl-share-row');
  const button = $(card, '[role="switch"]');
  const on = here && ['on', 'waiting'].includes(workout.state);
  const recorded = workout.state === 'recorded';
  button.setAttribute('aria-checked', String(on));
  button.disabled = recorded;
  $(card, '.switch').hidden = recorded;
  const missing = on && needsWeight;
  $(card, '[data-region="weight"]').hidden = !missing;
  const estimate = workout.kcal ? `About ${workout.kcal} active kcal` : '';
  const note = recorded ? workout.note : missing ? 'Needs your body weight for the estimate' : on ? workout.note || estimate : '';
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
  const redraw = (list, here) => {
    const workout = asOnPhone(list.workouts).find((w) => w.id === id);
    if (workout) drawSwitch(place, { workout, here, needsWeight: list.needsWeight });
  };
  try {
    if (share && !info.here && !await startExport()) { showToast(REFUSED); return false; }
    const list = await api.shareWorkout(id, share, rule);
    const here = await exportsHere();
    redraw(list, here);
    // The phone may know a recording the server does not.
    if (here) exportWorkouts({ fresh: true }).then((result) => { if (result) redraw({ ...list, ...result }, here); }).catch(() => {});
    return true;
  } catch (error) {
    showToast(error.message);
    return false;
  }
}
