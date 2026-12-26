// Deleting a workout from the plan (the owner, 2026-12-25): the app asks whether only this one goes or the rest of the
// week is adapted to it. Opened by holding its row down (Plan, Training) and by Delete at the end of its page.
// Adapting is the coach's work: it suggests the changed week, and nothing changes before Apply. Without the coach the
// app fits the workout into the days left (services/delete_planned.py). An own activity goes on that one date only.
import { api } from '../api.js';
import { state } from '../state.js';
import { openCoach } from './coach-card.js';
import { onLongPress } from './long-press.js';
import { settled } from './page-motion.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { $, fill } from '../utils/dom.js';
import { formatDay, formatDuration } from '../utils/format.js';
import { loadPartial } from '../utils/partials.js';

const refresh = () => window.dispatchEvent(new Event('sport:refresh'));

// Whether this item of a week can go: a workout still to do or missed, an own activity on any day.
export const canDelete = (s, iso) => Boolean(iso) && (Boolean(s.fixed) || (Boolean(s.detail) && ['today', 'planned'].includes(s.status)));

// s: an item of /plan/week, iso: its day.
export function holdToDelete(el, s, iso, options) {
  if (canDelete(s, iso)) onLongPress(el, () => askDelete({ id: s.id, title: s.title, date: iso, own: s.fixed }), options);
}

function weekIsOver(iso) {
  const day = new Date(`${iso}T12:00:00`);
  day.setDate(day.getDate() + 7 - ((day.getDay() + 6) % 7)); // the Monday after it
  day.setHours(0, 0, 0, 0);
  return new Date() >= day;
}

// item: { id, title, date, own }. leave() goes to the screen before, when the one in view is the workout's own page.
export async function askDelete(item, { leave = null } = {}) {
  await loadPartial('delete-planned');
  const manual = state.aiMode === 'manual';
  const { root, close } = openSheet('tpl-delete-planned');
  fill(root, {
    name: `Delete “${item.title}”?`,
    when: formatDay(item.date),
    only: item.own ? 'Only on this day.' : 'Nothing else changes.',
    rework: manual ? 'What matters most moves to the days left.' : 'The coach suggests how. You decide before anything changes.',
  });
  if (item.own && !manual) fill(root, { rework: 'It goes now. The coach suggests the rest.' });
  const rework = $(root, '[data-action="rework"]');
  rework.hidden = weekIsOver(item.date) || (item.own && manual); // without the coach nothing is lost with an own activity
  $(root, '[data-action="only"]').addEventListener('click', () => { close(); remove(item, { leave }); });
  rework.addEventListener('click', async () => {
    close();
    if (manual) { remove(item, { leave, rework: true }); return; }
    if (item.own && !await remove(item, { leave, quiet: true })) return;
    if (!item.own) await leave?.();
    await settled();
    const what = `“${item.title}” on ${formatDay(item.date)}`;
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

// The Delete button at the end of a workout's page. Afterwards the page before it is shown.
export function offerDeletePlanned(root, w) {
  const button = $(root, '[data-action="delete-planned"]');
  button.hidden = w.status !== 'planned' || !w.date;
  const leave = () => new Promise((resolve) => {
    window.addEventListener('hashchange', () => setTimeout(resolve, 60), { once: true });
    location.hash = $(root, '[data-back]').getAttribute('href');
  });
  button.addEventListener('click', () => askDelete({ id: w.id, title: w.title, date: w.date }, { leave }));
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
