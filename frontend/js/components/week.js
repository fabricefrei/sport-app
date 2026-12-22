// A week as Training and Plan show it (redesign 2026-12-21): seven circles, sessions as rows, a day as a list.
// The templates are in pages/partials/week.html; call loadWeekTemplates() before rendering.
import { showToast } from './toast.js';
import { $, clone, fill, renderList } from '../utils/dom.js';
import { formatDuration, KIND_LABEL } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';

let templatesLoaded = null;

export function loadWeekTemplates() {
  templatesLoaded ??= fetch('pages/partials/week.html')
    .then((res) => res.text())
    .then((html) => {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      holder.querySelectorAll('template').forEach((tpl) => document.body.appendChild(tpl));
    });
  return templatesLoaded;
}

const STATUS = { done: ['Done', 'status--done'], today: ['Today', 'status--today'], skipped: ['Moved', 'status--skipped'], planned: ['', ''] };

export const isOpen = (s) => !s.movedTo && (s.status === 'today' || s.status === 'planned');

// Sessions as rows: icon in the kind's colour, title, length and notes, status; each opens its screen (a session to do opens
// its preview first, it starts only from there). withDay puts the weekday in front of the title; a session's
// dayLabel shows small above it (Training's Up next: one list over several days).
export function renderSessions(list, sessions, { withDay = false, quietToday = false } = {}) {
  renderList(list, 'tpl-wk-session', sessions.map((s) => ({
    ...s,
    title: withDay && s.dayName ? `${s.dayName} · ${s.title}` : s.title,
    dayLabel: s.dayLabel ?? '',
    // fit: how a finished session compares with its plan (as planned, shorter, longer)
    meta: [KIND_LABEL[s.kind], s.minutes ? formatDuration(s.minutes) : '', s.fit ?? '', s.fixed ? 'Yours, fixed' : '',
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
    if (s.detail) link.href = `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}`;
    else if (s.fixed) link.addEventListener('click', () => showToast(`${s.title} is your own activity. The coach plans around it and never moves it.`));
    else link.addEventListener('click', () => showToast('There are no details to show for this session.'));
  });
}

export function addNote(list, text) {
  const note = clone('tpl-wk-note');
  note.textContent = text;
  list.append(note);
}

// One day as a dated block of rows ("Today", "Thu 24"), with notes for moved sessions or a rest day.
export function dayBlock(day, sessions, { notes = [], quietToday = false, label } = {}) {
  const el = clone('tpl-wk-day');
  if (day.today) el.classList.add('is-today');
  fill(el, { when: label ?? (day.today ? 'Today' : `${day.day} ${day.date}`) });
  const list = $(el, '[data-region="sessions"]');
  if (sessions.length) renderSessions(list, sessions, { quietToday });
  notes.forEach((text) => addNote(list, text));
  return el;
}

// The whole week day by day: moved sessions as a note, an empty day as rest (or nothing planned).
export function weekDays(container, week) {
  container.replaceChildren(...week.days.map((d) => {
    const real = d.sessions.filter((s) => !s.movedTo);
    const notes = d.sessions.filter((s) => s.movedTo).map((s) => `${s.title} moved to ${s.movedTo}`);
    if (!real.length && !notes.length) notes.push(week.planned ? 'Rest day' : 'Nothing planned');
    return dayBlock(d, real, { notes });
  }));
}

// Seven circles: each with the icon of the day's main session. Filled in its colour when done, only the icon
// coloured while planned, faded when the day passed without it, empty for a rest day. onDay(i) runs when a day is tapped.
export function renderCircles(list, week, onDay) {
  const todayAt = week.days.findIndex((d) => d.today);
  const pastWeek = todayAt < 0 && week.offset < 0;
  renderList(list, 'tpl-wk-circle', week.days.map((d) => ({ ...d, letter: d.day.charAt(0) })), (el, d, i) => {
    const real = d.sessions.filter((s) => !s.movedTo && s.status !== 'skipped');
    const over = pastWeek || (todayAt >= 0 && i < todayAt);
    // The day's main session gives the colour: the first one still to do, else the first one done.
    const main = real.find((s) => s.status !== 'done' && s.kind !== 'mobility') ?? real.find((s) => s.status !== 'done')
      ?? real.find((s) => s.kind !== 'mobility') ?? real[0];
    const circle = $(el, '.timeline__circle');
    if (!main) circle.classList.add('is-rest');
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
      ? `${d.day} ${d.date}: ${doneCount} of ${real.length} done` : `${d.day} ${d.date}: rest day`);
    button.setAttribute('aria-pressed', 'false');
    if (onDay) button.addEventListener('click', () => onDay(i));
    else button.tabIndex = -1;
  });
}

// A day panel under the circles: tapping a circle shows that day, tapping it again (or Close) hides it.
export function dayPanel(list, panel, week, openDay) {
  let openAt = -1;
  const show = (i) => {
    openAt = openAt === i ? -1 : i;
    list.querySelectorAll('.timeline__circle-btn').forEach((b, j) => b.setAttribute('aria-pressed', String(j === openAt)));
    panel.hidden = openAt < 0;
    if (openAt < 0) return;
    const day = week.days[openAt];
    const real = day.sessions.filter((s) => !s.movedTo);
    const notes = day.sessions.filter((s) => s.movedTo).map((s) => `${s.title} moved to ${s.movedTo}`);
    if (!day.sessions.length) notes.push(week.planned ? 'Rest day' : 'Nothing planned');
    panel.replaceChildren(dayBlock(day, real, { notes, label: day.today ? `Today, ${day.day} ${day.date}` : `${day.day} ${day.date}` }));
  };
  renderCircles(list, week, show);
  const at = week.days.findIndex((d) => d.id === openDay);
  if (at >= 0) show(at);
}
