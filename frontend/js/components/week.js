// A week as Training and Plan show it (redesign 2026-12-21): seven circles, sessions as rows, a day as a list.
// The templates are in pages/partials/week.html; call loadWeekTemplates() before rendering.
import { leaving } from './delete-activity.js';
import { showOwnDay } from './delete-planned.js';
import { openLogged } from './logged-workout.js';
import { showToast } from './toast.js';
import { openBlock, toDo } from './week-list.js';
import { holdForMenu } from './workout-menu.js';
import { $, clone, fill, renderList } from '../utils/dom.js';
import { formatDuration, KIND_LABEL } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';
import { loadPartial } from '../utils/partials.js';

export const loadWeekTemplates = () => loadPartial('week');

const STATUS = { done: ['Done', 'status--done'], today: ['Today', 'status--today'], skipped: ['Moved', 'status--skipped'], planned: ['', ''] };

export const workoutsOf = (n) => `${n} workout${n === 1 ? '' : 's'}`;
export const isOpen = (s) => !s.movedTo && (s.status === 'today' || s.status === 'planned');

// Sessions as rows: icon in the kind's colour, title, length and notes, status; each opens its screen (a session to do opens
// its preview first, it starts only from there). withDay puts the weekday in front of the title; a session's
// dayLabel shows small above it (Training's Up next: one list over several days). iso: their day; holding a row down
// then opens its menu (workout-menu.js). brief: one short line under the title, the icon already says the kind.
export function renderSessions(list, sessions, { withDay = false, quietToday = false, brief = false, iso = '' } = {}) {
  renderList(list, 'tpl-wk-session', sessions.map((s) => ({
    ...s,
    title: withDay && s.dayName ? `${s.dayName} · ${s.title}` : s.title,
    dayLabel: s.dayLabel ?? '',
    // fit: how a finished session compares with its plan (as planned, shorter, longer)
    meta: brief ? [s.minutes ? formatDuration(s.minutes) : '', s.fit ?? '', s.note ?? ''].filter(Boolean).join(' · ') : [s.logged ? '' : KIND_LABEL[s.kind], s.minutes ? formatDuration(s.minutes) : '', s.fit ?? '', s.intensity ?? '', s.fixed ? 'Yours, fixed' : '',
      s.garmin === 'synced' ? 'Garmin: synced' : '', s.note ?? ''].filter(Boolean).join(' · '),
    statusLabel: quietToday && s.status === 'today' ? '' : STATUS[s.status]?.[0] ?? '',
  })), (el, s) => {
    const link = $(el, '.timeline__session');
    const tile = $(el, '.kind');
    tile.classList.add(`kind--${s.kind}`);
    setIcon(tile, s);
    if (s.status === 'skipped') link.classList.add('is-skipped');
    if (s.status === 'done') link.classList.add('is-done');
    if (s.dayToday) link.classList.add('is-today');
    if (STATUS[s.status]?.[1] && !(quietToday && s.status === 'today')) $(el, '.status').classList.add(STATUS[s.status][1]);
    sessionLink(link, s, iso);
  });
}

// What a tap on a workout does, and what holding it down or a right click does (its menu).
export function sessionLink(link, s, iso) {
  if (s.detail) link.href = `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}`;
  else if (s.logged) link.addEventListener('click', () => openLogged(s, iso));
  else if (s.fixed) link.addEventListener('click', () => showOwnDay(s, iso));
  else link.addEventListener('click', () => showToast('There are no details to show for this session.'));
  holdForMenu(link, s, iso);
}

export function addNote(list, text) {
  const note = clone('tpl-wk-note');
  note.textContent = text;
  list.append(note);
}

// One day as a dated block of rows ("Today", "Thu 24"), with notes for moved sessions or a rest day.
export function dayBlock(day, sessions, { notes = [], quietToday = false, brief = false, label } = {}) {
  const el = clone('tpl-wk-day');
  if (day.today) el.classList.add('is-today');
  fill(el, { when: label ?? `${day.day} ${day.date}` });
  const list = $(el, '[data-region="sessions"]');
  if (sessions.length) renderSessions(list, sessions, { quietToday, brief, iso: day.iso });
  notes.forEach((text) => addNote(list, text));
  return el;
}

export const notesOf = (d) => [...(d.off ? ['Day off'] : []), ...d.sessions.filter((s) => s.movedTo).map((s) => `${s.title} moved to ${s.movedTo}`)];

// What stands on a day: without a session moved away, and without something logged that is being deleted.
export const onDay = (d) => d.sessions.filter((s) => !s.movedTo && !leaving.has(s.activityId));

// The week's days that hold something, moved sessions and days off as a note. Rest days are the empty circles above.
// Without fixed days only what was done has one; the other weeks then list what is or was still to do (this week's
// list stands on the page itself).
export function weekDays(container, week, { brief = false } = {}) {
  if (isList(week)) { container.replaceChildren(openBlock(week)); return; }
  container.replaceChildren(...week.days.filter((d) => onDay(d).length || notesOf(d).length).map((d) => {
    const real = onDay(d);
    const notes = notesOf(d);
    return dayBlock(d, real, { notes, brief });
  }));
  if (week.anyDay && week.offset < 0 && week.open.length) container.append(openBlock(week));
  if (!container.childElementCount) addNote(container, week.planned ? (week.anyDay ? 'Nothing done yet' : 'Nothing on this week.') : 'Nothing planned');
}

// A week to come without fixed days: its workouts stand on no day.
export const isList = (week) => Boolean(week.anyDay && week.offset > 0 && week.planned);

// Such a week in the same row: an icon per workout, without the letters of the days.
function renderOpenCircles(list, week, onTap) {
  renderList(list, 'tpl-wk-circle', toDo(week).slice(0, 7), (el, s, i) => {
    const circle = $(el, '.timeline__circle');
    setIcon(circle, s);
    circle.classList.add(`timeline__circle--${s.kind}`, 'is-planned');
    if (i === 6 && toDo(week).length > 7) circle.dataset.more = `+${toDo(week).length - 7}`;
    $(el, '.timeline__circle-day').textContent = '';
    $(el, 'button').setAttribute('aria-label', s.title);
    if (onTap) $(el, 'button').addEventListener('click', () => onTap(i));
    else $(el, 'button').tabIndex = -1;
  });
}

// Seven circles: each with the icon of the day's main session. Filled in its colour when done, only the icon
// coloured while planned, faded when the day passed without it, empty for a rest day. onTap(i) runs when a day is tapped.
export function renderCircles(list, week, onTap) {
  if (isList(week)) { renderOpenCircles(list, week, onTap); return; }
  const todayAt = week.days.findIndex((d) => d.today);
  const pastWeek = todayAt < 0 && week.offset < 0;
  renderList(list, 'tpl-wk-circle', week.days.map((d) => ({ ...d, letter: d.day.charAt(0) })), (el, d, i) => {
    const real = onDay(d).filter((s) => s.status !== 'skipped');
    const over = pastWeek || (todayAt >= 0 && i < todayAt);
    // The day's main session gives the colour: the first one still to do, else the first one done.
    const main = real.find((s) => s.status !== 'done' && s.kind !== 'mobility') ?? real.find((s) => s.status !== 'done')
      ?? real.find((s) => s.kind !== 'mobility') ?? real[0];
    const circle = $(el, '.timeline__circle');
    if (!main && d.off) {
      circle.classList.add('is-off');
      $(circle, 'use').setAttribute('href', '#i-sun');
    } else if (!main) circle.classList.add('is-rest');
    else {
      setIcon(circle, main);
      const allDone = real.every((s) => s.status === 'done');
      circle.classList.add(`timeline__circle--${main.kind}`, allDone ? 'is-done' : over ? 'is-missed' : 'is-planned');
      if (real.length > 1) circle.dataset.more = String(real.length);
    }
    if (d.today) el.classList.add('is-today');
    const doneCount = real.filter((s) => s.status === 'done').length;
    const button = $(el, 'button');
    button.setAttribute('aria-label', real.length
      ? `${d.day} ${d.date}: ${doneCount} of ${real.length} done` : `${d.day} ${d.date}: ${d.off ? 'day off' : 'rest day'}`);
    button.setAttribute('aria-pressed', 'false');
    if (onTap) button.addEventListener('click', () => onTap(i));
    else button.tabIndex = -1;
  });
}
