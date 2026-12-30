// Deleting a workout from the plan (the owner, 2026-12-25): the app asks whether only this one goes or the rest of the
// week is adapted to it. Opened from a workout's menu (workout-menu.js) and by Delete at the end of its page.
// Adapting is the coach's work: it suggests the changed week, and nothing changes before Apply. Without the coach the
// app fits the workout into the days left (services/delete_planned.py). An own activity goes on that one date only.
import { api } from '../api.js';
import { state } from '../state.js';
import { openCoach } from './coach-card.js';
import { handSheet } from './hand-sheet.js';
import { settled } from './page-motion.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { $, fill } from '../utils/dom.js';
import { formatDay, formatDuration } from '../utils/format.js';
import { loadPartial } from '../utils/partials.js';

const refresh = () => window.dispatchEvent(new Event('sport:refresh'));

// Whether this item of a week can go: a workout still to do or missed, an own activity on any day.
export const canDelete = (s, iso) => Boolean(iso) && (Boolean(s.fixed) || (Boolean(s.detail) && ['today', 'planned'].includes(s.status)));

function weekIsOver(iso) {
  const day = new Date(`${iso}T12:00:00`);
  day.setDate(day.getDate() + 7 - ((day.getDay() + 6) % 7)); // the Monday after it
  day.setHours(0, 0, 0, 0);
  return new Date() >= day;
}

// item: { id, title, date, own }. leave() goes to the screen before, when the one in view is the workout's own page.
// on: the open window (the workout's menu) that shows the question instead of its rows.
export async function askDelete(item, { leave = null, on = null } = {}) {
  const manual = state.aiMode === 'manual';
  const noDay = state.anyDay && !item.own; // it stands on no day, so without the coach there is nothing to move it to
  const { root, close } = await handSheet({ name: `Delete “${item.title}”?`, when: noDay ? '' : formatDay(item.date), template: 'delete', on });
  fill(root, {
    only: item.own ? 'Only on this day.' : 'Nothing else changes.',
    rework: manual ? 'What matters most moves to the days left.' : 'The coach suggests how. You decide before anything changes.',
  });
  if (item.own && !manual) fill(root, { rework: 'It goes now. The coach suggests the rest.' });
  const rework = $(root, '[data-action="rework"]');
  rework.hidden = weekIsOver(item.date) || (item.own && manual) || (noDay && manual); // without the coach nothing is lost with an own activity
  $(root, '[data-action="only"]').addEventListener('click', () => { close(); remove(item, { leave }); });
  rework.addEventListener('click', async () => {
    close();
    if (manual) { remove(item, { leave, rework: true }); return; }
    if (item.own && !await remove(item, { leave, quiet: true })) return;
    if (!item.own) await leave?.();
    await settled();
    const what = `“${item.title}”${noDay ? '' : ` on ${formatDay(item.date)}`}`;
    openCoach(['send', `${item.own ? `I deleted ${what}. Please` : `Please delete ${what} and`} adapt the rest of that week so that the training still makes sense.`]);
  });
}

async function remove(item, { leave, rework = false, quiet = false }) {
  const what = { id: item.id, date: item.own ? item.date : undefined };
  let message;
  try {
    ({ message } = await api.deletePlanned({ ...what, rework }));
  } catch (error) {
    showToast(error.message || 'Could not delete it.');
    return false;
  }
  if (leave) await leave(); else refresh();
  if (quiet) return true;
  showToast(message, { action: 'Undo', onAction: async () => {
    try { await api.restorePlanned(what); refresh(); } catch (error) { showToast(error.message || 'Could not bring it back.'); }
  } });
  return true;
}

// The Delete button at the end of a workout's page. Afterwards the page before it is shown (leavePage).
export const leavePage = (root) => () => new Promise((resolve) => {
  window.addEventListener('hashchange', () => setTimeout(resolve, 60), { once: true });
  location.hash = $(root, '[data-back]').getAttribute('href');
});
export function offerDeletePlanned(root, w) {
  const button = $(root, '[data-action="delete-planned"]');
  button.hidden = w.status !== 'planned' || !w.date;
  button.addEventListener('click', () => askDelete({ id: w.id, title: w.title, date: w.date }, { leave: leavePage(root) }));
}

// A tap on an own activity in a week.
export async function showOwnDay(s, iso) {
  await loadPartial('delete-planned');
  const { root, close } = openSheet('tpl-own-day');
  fill(root, { name: s.title, when: [iso && formatDay(iso), s.note, s.minutes && formatDuration(s.minutes)].filter(Boolean).join(' · ') });
  const button = $(root, '[data-action="delete"]');
  button.hidden = !iso;
  button.addEventListener('click', () => { close(); askDelete({ id: s.id, title: s.title, date: iso, own: true }); });
}
