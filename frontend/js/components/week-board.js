// A week on a wide screen (Plan): seven columns with the workouts of each day, instead of circles that open. Templates in
// pages/partials/week.html; what a workout's row does on a phone its tile does here (a right click opens its menu).
import { isList, notesOf, onDay, sessionLink } from './week.js';
import { toDo } from './week-list.js';
import { $, clone, renderList } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';

export function renderBoard(list, week) {
  if (isList(week)) { renderTiles(list, week); return; }
  const todayAt = week.days.findIndex((d) => d.today);
  renderList(list, 'tpl-wk-column', week.days, (el, d, i) => {
    el.classList.toggle('is-today', Boolean(d.today));
    const over = todayAt < 0 ? week.offset < 0 : i < todayAt;
    const items = $(el, '[data-region="items"]');
    renderList(items, 'tpl-wk-tile', onDay(d).map(tileOf), (li, s) => {
      const done = s.status === 'done';
      const link = $(li, 'a');
      link.classList.add(done ? 'is-done' : s.status === 'skipped' || (over && !s.fixed) ? 'is-missed' : 'is-planned');
      if (done) link.setAttribute('aria-label', `${s.title}, done`);
      $(li, '.kind').classList.add(`kind--${s.kind}`);
      setIcon($(li, '.kind'), s);
      sessionLink(link, s, d.iso);
    });
    items.append(...notesOf(d).map((text) => Object.assign(clone('tpl-wk-note'), { textContent: text })));
  });
}

const tileOf = (s) => ({ ...s, time: s.minutes ? formatDuration(s.minutes) : '' });

// Without fixed days: the open workouts of a week side by side, no column says a day.
export function renderTiles(list, week) {
  renderList(list, 'tpl-wk-tile', (isList(week) ? toDo(week).map((s) => ({ ...tileOf(s), ...(s.when ? { time: s.when } : {}) })) : week.open.map(tileOf)), (li, s) => {
    const link = $(li, 'a');
    link.classList.add(week.offset < 0 ? 'is-missed' : 'is-planned');
    $(li, '.kind').classList.add(`kind--${s.kind}`);
    setIcon($(li, '.kind'), s);
    sessionLink(link, s, s.date ?? s.iso);
  });
}
