// A training day switched on or off (Me). With a program the plan follows at once: switching a day off asks where its
// workouts go, another training day or out of the program (services/by_hand.py `training_day`).
import { api } from '../api.js';
import { busy } from './busy.js';
import { handSheet, pickOne, sayDone } from './hand-sheet.js';
import { showToast } from './toast.js';
import { $, renderList } from '../utils/dom.js';
import { setIcon } from '../utils/kind-icon.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LONG = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

// days: [{ day, on }], program: as in GET /api/program, or null.
export async function switchTrainingDay(day, on, days, program) {
  const of = (d) => program?.days.find((x) => x.day === d)?.workouts ?? [];
  const losing = on ? [] : of(day);
  if (!losing.length) { sayDone(await api.setTrainingDay({ day, on, workouts: [] })); return; }

  const others = days.filter((d) => d.on && d.day !== day).map((d) => d.day);
  // The best other day: no second workout of the kind on it or right beside it, little else on it, not far away.
  const apart = (a, b) => { const n = Math.abs(DAYS.indexOf(a) - DAYS.indexOf(b)); return Math.min(n, 7 - n); };
  const strain = (d, w) => DAYS.filter((x) => x !== day && of(x).some((o) => o.kind === w.kind))
    .reduce((sum, x) => sum + ([3, 2][apart(d, x)] ?? 0), 0) + of(d).filter((o) => o.kind !== 'mobility').length + apart(d, day) / 10;
  const taken = new Set(); // two workouts of one day do not start on the same other day
  const goes = losing.map((w) => {
    const best = others.filter((d) => !taken.has(d)).sort((a, b) => strain(a, w) - strain(b, w))[0] ?? null;
    if (best) taken.add(best);
    return best;
  });
  const sheet = await handSheet({ name: `${LONG[day]} stays free`, when: 'Where should its training go?', template: 'training-day' }, (root) => {
    renderList($(root, '[data-region="workouts"]'), 'tpl-hand-goes', losing, (el, w, i) => {
      $(el, '.kind').classList.add(`kind--${w.kind}`);
      setIcon($(el, '.kind'), w);
      const chips = $(el, '[data-region="chips"]');
      chips.setAttribute('aria-label', w.title);
      const note = () => {
        const there = goes[i] ? of(goes[i]).map((x) => x.title) : [];
        $(el, '[data-field="note"]').textContent = !goes[i] ? 'It is no longer in your program.'
          : there.length ? `${LONG[goes[i]]} has ${there.join(' and ')} too.` : `${LONG[goes[i]]} is free.`;
      };
      pickOne(chips, [...others.map((d) => [d, d]), ['Leave out', null]], goes[i], (to) => { goes[i] = to; note(); });
      note();
    });
    const button = $(root, '[data-action="save"]');
    button.addEventListener('click', async () => {
      let answer;
      try {
        answer = await busy(button, () => api.setTrainingDay({ day, on, workouts: losing.map((w, i) => ({ kind: w.kind, title: w.title, to: goes[i] })) }), { done: 'Saved' });
      } catch (error) {
        showToast(error.message || 'Could not save that day. Try again.');
        return;
      }
      sheet.close();
      sayDone(answer);
    });
  });
}
