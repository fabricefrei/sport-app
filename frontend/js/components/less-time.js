// Less time, or a lighter day (js/utils/shorten.js): the window shows at once what is left, and one tap does it. No
// coach and no connection needed; the changed workout goes the way of every change by hand (js/outbox.js).
import { api } from '../api.js';
import { change } from '../outbox.js';
import { isoDay } from '../phone-copy.js';
import { busy } from './busy.js';
import { handSheet, pickOne, refresh } from './hand-sheet.js';
import { showToast } from './toast.js';
import { $, renderList } from '../utils/dom.js';
import { formatDuration, targetText } from '../utils/format.js';
import { applyMinutes, applySets, lighterExercises, lighterSteps, setsOf, shortenExercises, shortenSteps, shorterThan, stepLines } from '../utils/shorten.js';

// An exercise before and after: "3" crossed out, then "2 × 8 · 80 kg".
const exerciseLines = (before, parts) => before.map((x, i) => {
  const [after] = applySets([x], [parts[i]]);
  const same = parts[i] === setsOf(x);
  return { label: x.name, before: same ? '' : after ? String(setsOf(x)) : targetText(x), after: after ? targetText(after) : '' };
});

// item: { id, title, date, kind }
export async function openLessTime(item, { on = null, lighter = false } = {}) {
  const isWorkout = item.kind === 'endurance' || item.kind === 'other';
  let detail;
  try {
    detail = await (isWorkout ? api.getWorkout(item.id) : api.getSession(item.id));
  } catch (error) { showToast(error.message || 'Could not load the workout.'); return; }
  const before = isWorkout ? detail.steps : detail.exercises;
  const isToday = item.date === isoDay(new Date());
  const lengths = shorterThan(detail.minutes);
  if (!lighter && !lengths.length) { showToast('This is as short as it gets.'); return; }
  const day = isToday ? 'today' : `on ${new Date(`${item.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long' })}`;

  const save = (list, minutes) => change(...(isWorkout ? ['steps', { session: item.id, steps: list }]
    : ['edit', { session: item.id, exercises: list, minutes }]));

  const sheet = await handSheet({ name: lighter ? `Lighter ${day}` : `Less time ${day}`, when: `${detail.title} · ${formatDuration(detail.minutes)}`,
    template: 'less', on }, (root) => {
    const button = $(root, '[data-action="apply"]');
    let left = null;
    const show = (goal) => {
      left = lighter ? (isWorkout ? lighterSteps(before) : lighterExercises(before, detail.minutes))
        : isWorkout ? shortenSteps(before, goal) : shortenExercises(before, detail.minutes, goal);
      renderList($(root, '[data-region="lines"]'), 'tpl-hand-line', isWorkout ? stepLines(before, left.parts) : exerciseLines(before, left.parts), (el, line) => {
        el.classList.toggle('is-out', !line.after);
        $(el, 's').hidden = !line.before || line.before === line.after;
      });
      $(root, '[data-field="note"]').textContent = [isWorkout ? '' : 'Same weights, fewer sets.',
        !lighter && left.minutes > goal * 1.1 ? 'Shorter than this makes little sense.' : ''].filter(Boolean).join(' ');
      button.textContent = lighter ? `Do it lighter, ${formatDuration(left.minutes)}` : `Do it in ${formatDuration(left.minutes)}`;
    };
    const chosen = lengths.reduce((a, b) => (Math.abs(b - detail.minutes * 0.65) <= Math.abs(a - detail.minutes * 0.65) ? b : a), lengths[0]);
    $(root, '[data-region="lengths"]').hidden = lighter;
    if (!lighter) pickOne($(root, '[data-region="lengths"]'), lengths.map((m) => [formatDuration(m), m]), chosen, show);
    show(chosen);
    button.addEventListener('click', async () => {
      const list = isWorkout ? applyMinutes(before, left.parts) : applySets(before, left.parts);
      try {
        await busy(button, () => save(list, left.minutes));
      } catch (error) {
        showToast(error.message || 'Could not save the change.');
        return;
      }
      sheet.close();
      refresh();
      showToast(`${detail.title}: ${formatDuration(left.minutes)} ${day}.`, { action: 'Undo', onAction: async () => {
        try {
          await save(isWorkout ? applyMinutes(before, before.map((s) => s.minutes)) : before, detail.minutes);
        } catch (error) { showToast(error.message || 'Could not take it back.'); }
        refresh();
      } });
    });
  });
}
