// A workout on another day of its week, with a few taps (services/by_hand.py `move`): this week only, or every week of the
// program. What lies on the other days stays there.
import { api } from '../api.js';
import { isoDay } from '../phone-copy.js';
import { busy } from './busy.js';
import { bindSegmented, handSheet, sayDone } from './hand-sheet.js';
import { showToast } from './toast.js';
import { $, renderList } from '../utils/dom.js';
import { formatDay } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';

const at = (iso) => new Date(`${iso}T12:00:00`);
const monday = (date) => { const d = new Date(date); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };
const longDay = (iso) => at(iso).toLocaleDateString('en-GB', { weekday: 'long' });

// The days of its week a workout can still go to.
export function daysLeft(item) {
  const today = isoDay(new Date());
  const start = monday(at(item.date));
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return isoDay(d); })
    .filter((iso) => iso >= today && iso !== item.date);
}
const offsetOf = (iso) => Math.round((monday(at(iso)) - monday(at(isoDay(new Date())))) / 604800000);

export async function openMove(item, on = null) {
  let week;
  try { week = await api.getWeek(offsetOf(item.date)); } catch (error) { showToast(error.message || 'Could not load the week.'); return; }
  const open = daysLeft(item);
  const lies = (d) => d.sessions.filter((s) => !s.movedTo && s.id !== item.id && s.status !== 'skipped');
  // The nearest free day, a later one first; without one the nearest day.
  const order = [...open.filter((iso) => iso > item.date), ...open.filter((iso) => iso < item.date).reverse()];
  const free = (iso) => { const d = week.days.find((x) => x.iso === iso); return !d.off && !lies(d).length; };
  let to = order.find(free) ?? order[0];

  const sheet = await handSheet({ name: `Move ${item.title}`, when: formatDay(item.date), template: 'move', on }, (root) => {
    const often = $(root, '[data-region="often"]');
    // Only a workout of the program can move for every week of it.
    often.hidden = !week.block || week.block.past || Boolean(item.extra);
    const every = bindSegmented(often, 'every', () => show());
    const button = $(root, '[data-action="move"]');
    const list = $(root, '[data-region="days"]');
    renderList(list, 'tpl-hand-day', week.days.map((d) => ({ letter: d.day.charAt(0) })), (el, _, i) => {
      const d = week.days[i];
      const day = $(el, 'button');
      const here = lies(d)[0];
      const tile = $(el, '.hand-day__tile');
      day.dataset.day = d.iso;
      day.disabled = !open.includes(d.iso);
      day.setAttribute('aria-label', `${longDay(d.iso)}: ${lies(d).map((s) => s.title).join(', ') || (d.off ? 'day off' : 'free')}`);
      tile.classList.toggle('is-from', d.iso === item.date);
      tile.classList.toggle('is-free', !here && d.iso !== item.date);
      if (here) { setIcon(tile, here); tile.classList.add(`kind--${here.kind}`); }
      if (d.iso === item.date) setIcon(tile, item);
      day.addEventListener('click', () => { to = d.iso; show(); });
    });
    const show = () => {
      list.querySelectorAll('button').forEach((b, i) => {
        const chosen = b.dataset.day === to;
        b.setAttribute('aria-checked', String(chosen));
        const tile = $(b, '.hand-day__tile');
        tile.classList.toggle('is-to', chosen);
        const here = lies(week.days[i])[0];
        if (chosen) setIcon(tile, item);
        else if (here) setIcon(tile, here);
      });
      const day = week.days.find((d) => d.iso === to);
      const there = lies(day).map((s) => s.title);
      $(root, '[data-field="note"]').textContent = day.off ? `You marked ${longDay(to)} as a day off.`
        : there.length ? `${there.join(' and ')} ${there.length > 1 ? 'stay' : 'stays'} on ${longDay(to)} too.` : `${longDay(to)} is free.`;
      button.disabled = false;
      button.textContent = every() ? `Move to every ${longDay(to)}` : `Move to ${longDay(to)}`;
    };
    show();
    button.addEventListener('click', async () => {
      let answer;
      try {
        answer = await busy(button, () => api.movePlanned({ id: item.id, to, every: Boolean(every()) }), { done: 'Moved' });
      } catch (error) {
        showToast(error.message || 'Could not move it.');
        return;
      }
      sheet.close();
      sayDone(answer);
    });
  });
}
