// Plan: the week as a day-by-day list with daily load and the weekly mix.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { openAddActivity } from '../components/add-activity.js';
import { $, fill, renderList } from '../utils/dom.js';
import { formatDuration, KIND_LABEL } from '../utils/format.js';

const STATUS = { done: ['Done', 'status--done'], today: ['Today', 'status--today'], skipped: ['Moved', 'status--skipped'], planned: ['Planned', ''] };

export async function init(root) {
  const [week, next] = await Promise.all([api.getWeek(), api.getNextWeek()]);
  const planned = week.days.flatMap((d) => d.sessions).filter((s) => s.status !== 'skipped');
  const done = planned.filter((s) => s.status === 'done');
  const minutes = (list) => list.reduce((sum, s) => sum + s.minutes, 0);

  fill(root, {
    weekLabel: week.label,
    doneCount: `${done.length} of ${planned.length} sessions done`,
    doneTime: `${formatDuration(minutes(done))} of ${formatDuration(minutes(planned))}`,
    splitWhy: week.splitWhy,
  });
  $(root, '[data-region="progress-fill"]').style.setProperty('--done', String(done.length / planned.length));

  renderList($(root, '[data-region="days"]'), 'tpl-tl-day', week.days, (dayEl, day) => {
    if (day.today) dayEl.classList.add('is-today');
    if (day.sessions.every((s) => s.status === 'done') && day.sessions.length) dayEl.classList.add('is-done');
    const list = $(dayEl, '[data-region="sessions"]');
    if (!day.sessions.length) {
      list.append(document.getElementById('tpl-tl-rest').content.firstElementChild.cloneNode(true));
      return;
    }
    renderList(list, 'tpl-tl-session', day.sessions.map((s) => ({
      ...s,
      kindLabel: KIND_LABEL[s.kind],
      meta: [formatDuration(s.minutes), s.fixed ? 'Yours, fixed' : '', s.garmin === 'synced' ? 'Garmin: synced' : '', s.note ?? ''].filter(Boolean).join(' · '),
      statusLabel: STATUS[s.status][0],
    })), (el, s) => {
      const link = $(el, '.timeline__session');
      link.classList.add(`timeline__session--${s.kind}`);
      if (s.status === 'skipped') link.classList.add('is-skipped');
      if (STATUS[s.status][1]) $(el, '.status').classList.add(STATUS[s.status][1]);
      if (s.detail) link.href = `#/${s.detail}/${s.id}`;
      else if (s.fixed) link.addEventListener('click', () => showToast(`${s.title} is your own activity. The coach plans around it and never moves it.`));
      else link.addEventListener('click', () => showToast('There are no details to show for this session.'));
    });
  });

  renderList($(root, '[data-region="next"]'), 'tpl-tl-next', next);

  $(root, '[data-action="prev-week"]').addEventListener('click', () => showToast('Looking back at earlier weeks is not built yet. Past workouts are under Progress.'));
  $(root, '[data-action="next-week"]').addEventListener('click', () => showToast('Next week is listed at the bottom of this screen.'));
  $(root, '[data-action="replan"]').addEventListener('click', () => { location.hash = `#/coach/ask/${encodeURIComponent('Please re-plan the rest of this week from my logs and notes.')}`; });
  $(root, '[data-action="add-activity"]').addEventListener('click', () => openAddActivity());
  $(root, '[data-action="add-session"]').addEventListener('click', () => showToast('Building sessions yourself comes with manual mode, in a later version.'));
}
