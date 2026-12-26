// A week on a wide screen (Plan): seven columns with the workouts of each day, instead of circles that open. Templates in
// pages/partials/week.html; what a workout's row does on a phone its tile does here (a right click opens its menu).
import { notesOf, onDay, sessionLink } from './week.js';
import { $, clone, renderList } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';

export function renderBoard(list, week) {
  const todayAt = week.days.findIndex((d) => d.today);
  renderList(list, 'tpl-wk-column', week.days, (el, d, i) => {
    el.classList.toggle('is-today', Boolean(d.today));
    const over = todayAt < 0 ? week.offset < 0 : i < todayAt;
    const items = $(el, '[data-region="items"]');
    renderList(items, 'tpl-wk-tile', onDay(d).map((s) => ({ ...s, time: s.minutes ? formatDuration(s.minutes) : '' })), (li, s) => {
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
