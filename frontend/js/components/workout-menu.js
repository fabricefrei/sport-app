// What can be done with a planned workout by hand (the owner, 2026-12-26): move it, less time, lighter, delete it; for
// everything else the coach. Opened by the "⋯" on Training and on the workout's page, and by holding its row or card
// down. An own activity can only be deleted on a day: it is a fixed point.
import { getActive } from '../active-session.js';
import { state } from '../state.js';
import { isoDay } from '../phone-copy.js';
import { openCoach } from './coach-card.js';
import { askDelete, canDelete } from './delete-planned.js';
import { handSheet, rows } from './hand-sheet.js';
import { openLessTime } from './less-time.js';
import { onLongPress } from './long-press.js';
import { daysLeft, openMove } from './move-workout.js';
import { showToast } from './toast.js';
import { $ } from '../utils/dom.js';
import { formatDay, formatDuration } from '../utils/format.js';

// s: an item of /plan/week, iso: its day.
const itemOf = (s, iso) => ({ id: s.id, title: s.title, date: iso, kind: s.kind, sport: s.sport, minutes: s.minutes, own: s.fixed, extra: s.extra });

export function holdForMenu(el, s, iso, options) {
  if (canDelete(s, iso)) onLongPress(el, () => openMenu(itemOf(s, iso)), options);
}

// The "⋯" of a card or page. options as for openMenu.
export function menuButton(button, s, iso, options) {
  button.hidden = !canDelete(s, iso);
  button.onclick = () => openMenu(itemOf(s, iso), options);
}

// leave(): goes to the screen before when the workout's own page is in view and it is deleted.
// before(): what the page still has to save first.
export async function openMenu(item, { leave = null, before = null } = {}) {
  if (getActive()?.id === item.id) { showToast('This session is running. Finish or stop it first.'); return; }
  await before?.();
  if (item.own) { askDelete(item, { leave }); return; }
  const today = isoDay(new Date());
  const isToday = item.date === today;
  const toDo = item.date >= today;
  const list = [
    !state.anyDay && daysLeft(item).length && { icon: 'calendar', label: 'Move', note: 'another day', run: () => openMove(item, on) },
    toDo && { icon: 'clock-hour-4', label: 'Less time', note: item.minutes ? `now ${formatDuration(item.minutes)}` : '', run: () => openLessTime(item, { on }) },
    toDo && item.kind !== 'mobility' && { icon: 'minus', label: isToday && !state.anyDay ? 'Lighter today' : 'Lighter',
      note: item.kind === 'strength' ? 'fewer sets' : 'a third less', run: () => openLessTime(item, { on, lighter: true }) },
  ].filter(Boolean);
  if (!list.length) { askDelete(item, { leave }); return; } // a week that is over
  let on = null;
  on = await handSheet({ name: item.title, when: state.anyDay ? '' : formatDay(item.date), template: 'menu' }, (root) => rows($(root, '[data-region="rows"]'), [
    ...list,
    { icon: 'sparkles', label: 'Ask the coach', note: 'sore, pain, more', ai: true,
      run: () => { on.close(); openCoach(['ask', `“${item.title}”${state.anyDay ? '' : ` on ${formatDay(item.date)}`}: `]); } },
    { icon: 'x', label: 'Delete', danger: true, run: () => askDelete(item, { leave, on }) },
  ]));
}
