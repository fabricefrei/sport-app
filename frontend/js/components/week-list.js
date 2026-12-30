// The week without fixed days (Settings › Coach › Training days: Any day; the owner, 2026-12-30: roughly plan a week, then
// work through it at one's own pace): how much of each kind is done, and what is still open as one list, in the
// program's order. /plan/week then has `anyDay`, `open` (no day) and `amounts` (the rough plan). Templates in pages/partials/week.html.
import { api } from '../api.js';
import { showOwnDay } from './delete-planned.js';
import { handSheet, sayDone } from './hand-sheet.js';
import { bindStepper } from './stepper.js';
import { showToast } from './toast.js';
import { holdForMenu } from './workout-menu.js';
import { $, clone, fill, renderList } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';

const KINDS = [['strength', 'Strength'], ['endurance', 'Endurance'], ['mobility', 'Stretching'], ['other', 'Your activities']];
const DOTS = 7;
const isOpen = (s) => !s.movedTo && (s.status === 'today' || s.status === 'planned');

// The user's own activities keep their day: those still to come this week.
export const ownAhead = (week) => week.days.flatMap((d) => d.sessions
  .filter((s) => s.kind === 'other' && isOpen(s)).map((s) => ({ ...s, iso: d.iso, when: [d.today ? 'Today' : d.day, s.note].filter(Boolean).join(', ') })));

// Everything of a week that is still to do.
export const toDo = (week) => [...week.open, ...ownAhead(week)];

// One line per kind of training: a dot per workout, filled when it is done.
export function renderSums(list, week) {
  const all = [...week.days.flatMap((d) => d.sessions), ...week.open].filter((s) => s.status !== 'skipped' && !s.movedTo);
  const sums = KINDS.map(([kind, name]) => {
    const of = all.filter((s) => s.kind === kind || (kind === 'other' && !KINDS.some(([k]) => k === s.kind)));
    return { kind, name, total: of.length, done: of.filter((s) => s.status === 'done').length, look: of.find((s) => s.status !== 'done') ?? of[0] };
  }).filter((x) => x.total);
  renderList(list, 'tpl-wk-sum', sums.map((x) => ({ name: x.name, count: `${x.done} of ${x.total}` })), (el, _, i) => {
    const x = sums[i];
    el.classList.add(`kind--${x.kind}`);
    setIcon($(el, '.kind'), x.look);
    $(el, '.kind').classList.add(`kind--${x.kind}`);
    $(el, '.sums__dots').append(...Array.from({ length: Math.min(DOTS, x.total) }, (_d, n) => {
      const dot = document.createElement('i');
      dot.classList.toggle('is-done', n < x.done);
      return dot;
    }));
  });
}

// Workouts as rows without a day; the user's own activities say theirs.
export function renderOpen(box, items) {
  renderList(box, 'tpl-wk-open', items.map((s) => ({ ...s, time: s.when ?? (s.minutes ? formatDuration(s.minutes) : '') })), (el, s) => {
    $(el, '.kind').classList.add(`kind--${s.kind}`);
    setIcon($(el, '.kind'), s);
    const at = s.date ?? s.iso;
    if (s.detail) el.href = `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}`;
    else if (s.fixed) el.addEventListener('click', () => showOwnDay(s, at));
    holdForMenu(el, s, at);
  });
}

// "Change": how often each workout comes in this one week. The program stays as it is.
export async function openAmounts(week) {
  const n = new Map(week.amounts.map((a) => [a, a.n]));
  await handSheet({ name: week.offset ? 'Plan this week' : 'Your week', when: week.label, template: 'amounts' }, (root) => {
    const save = $(root, '[data-action="save"]');
    const say = () => {
      const count = [...n.values()].reduce((a, b) => a + b, 0);
      const minutes = [...n].reduce((sum, [a, times]) => sum + times * a.minutes, 0);
      fill(root, { sum: `${count} workout${count === 1 ? '' : 's'}${minutes ? ` · ${formatDuration(minutes)}` : ''}` });
      save.disabled = [...n].every(([a, times]) => a.n === times);
    };
    renderList($(root, '[data-region="rows"]'), 'tpl-hand-amount', week.amounts.map((a) => ({ title: a.title, time: formatDuration(a.minutes) })), (el, _, i) => {
      const a = week.amounts[i];
      $(el, '.kind').classList.add(`kind--${a.kind}`);
      setIcon($(el, '.kind'), a);
      const show = (times) => { n.set(a, times); el.classList.toggle('is-out', !times); say(); };
      bindStepper($(el, '.stepper'), { value: a.n, min: a.done, max: 7, label: a.title, onChange: show });
      el.classList.toggle('is-out', !a.n);
    });
    say();
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        const said = await api.setAmounts({ week: week.weekStart,
          amounts: [...n].filter(([a, times]) => times !== a.n).map(([a, times]) => ({ kind: a.kind, title: a.title, n: times })) });
        $(root, '[data-close]').click();
        sayDone(said);
      } catch (error) {
        save.disabled = false;
        showToast(error.message || 'Could not save it. Try again.');
      }
    });
  });
}

// "Change" on a week that can still be planned.
export function amountsButton(button, week) {
  button.hidden = !week.amounts?.length;
  button.onclick = () => openAmounts(week);
}

// The open workouts of a week below its days (Plan): still to do, to come, or what was not done.
export function openBlock(week) {
  const el = fill(clone('tpl-wk-list'), { name: week.offset < 0 ? 'Not done' : week.offset ? '' : 'Still open' });
  $(el, '[data-field="name"]').hidden = week.offset > 0;
  renderOpen($(el, '[data-region="rows"]'), week.offset > 0 ? toDo(week) : week.open);
  return el;
}
