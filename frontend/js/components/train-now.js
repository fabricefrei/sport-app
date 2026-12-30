// Training that was not planned for today: a workout still open this week (it moves to today), another one of the
// program (a copy on top of the plan), or an empty gym session. That one runs at once (`#/session/new`) and is filled on
// the way; nothing else starts before its own Start button.
import { api } from '../api.js';
import { getActive } from '../active-session.js';
import { handSheet, rows } from './hand-sheet.js';
import { showToast } from './toast.js';
import { isOpen } from './week.js';
import { $ } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';

const screen = (s) => `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}`;

export async function openTrainNow(on = null) {
  let week;
  let next;
  try {
    [week, next] = await Promise.all([api.getWeek(), api.getWeek(1).catch(() => null)]);
  } catch (error) { showToast(error.message || 'Could not load your week.'); return; }
  const open = week.open?.filter((s) => s.detail) ?? week.days.flatMap((d) => d.sessions.filter((s) => s.detail && isOpen(s)).map((s) => ({ ...s, day: d })));
  // The program's other workouts as next week has them, with its weights.
  const titles = new Set(open.map((s) => s.title));
  const more = (next?.block && !next.block.past ? [...next.days, { sessions: next.open ?? [] }] : []).flatMap((d) => d.sessions)
    .filter((s) => s.detail && isOpen(s) && !titles.has(s.title) && titles.add(s.title));

  const go = async (row, job) => {
    row.disabled = true;
    try {
      const to = await job();
      sheet.close();
      window.dispatchEvent(new Event('sport:changed'));
      location.hash = to;
    } catch (error) {
      row.disabled = false;
      showToast(error.message || 'Could not add it.');
    }
  };
  const bring = (s) => (row) => go(row, async () => {
    if (s.day && !s.day.today) {
      const { undo } = await api.movePlanned({ id: s.id, to: week.days.find((d) => d.today).iso, every: false });
      setTimeout(() => showToast(`${s.title} moved from ${s.day.day} to today.`, { action: 'Undo', onAction: async () => {
        try { await api.undoChange(undo); } catch (error) { showToast(error.message); }
        window.dispatchEvent(new Event('sport:refresh'));
      } }), 400);
    }
    return screen(s);
  });
  const sheet = await handSheet({ name: 'Train now', template: 'train', on }, (root) => {
    rows($(root, '[data-region="open"]'), open.map((s) => ({ workout: s, label: s.title, note: !s.day ? formatDuration(s.minutes) : s.day.today ? 'today' : s.day.day, run: bring(s) })));
    rows($(root, '[data-region="program"]'), more.map((s) => ({ workout: s, label: s.title, note: formatDuration(s.minutes),
      run: (row) => go(row, async () => screen(await api.trainNow({ copy_of: s.id }))) })));
    $(root, '[data-region="open-title"]').hidden = !open.length;
    $(root, '[data-region="program-title"]').hidden = !more.length;
    rows($(root, '[data-region="empty"]'), [{ icon: 'plus', label: 'Empty gym session', note: 'starts now', run: () => {
      const running = getActive();
      if (running) { showToast(`“${running.title}” is running. Finish or stop it first.`); return; }
      sheet.close();
      location.hash = '#/session/new';
    } }]);
  });
}
