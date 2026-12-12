// Today: one fixed phone screen. Week ring, the next session, and a check-in row.
// Strong and Weak adjust at once; Short on time and Sore open a small sheet first.
import { api } from '../api.js';
import { getActive, elapsed } from '../active-session.js';
import { state } from '../state.js';
import { showToast } from '../components/toast.js';
import { openSheet } from '../components/sheet.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

const MOODS = [
  { id: 'strong', label: 'Strong', icon: '↑' },
  { id: 'weak', label: 'Weak', icon: '↓' },
  { id: 'short', label: 'Short on time', icon: '20' },
  { id: 'sore', label: 'Sore', icon: '!' },
];

export async function init(root) {
  const [week, profile, me] = await Promise.all([api.getWeek(), api.getProfile(), api.getMe()]);

  // Today's gym session; on a day without one, the next planned gym session this week.
  const todayAt = Math.max(0, week.days.findIndex((d) => d.today));
  const next = week.days.slice(todayAt).flatMap((d) => d.sessions)
    .find((s) => s.kind === 'strength' && (s.status === 'today' || s.status === 'planned'))
    ?? week.days[todayAt].sessions.find((s) => s.kind === 'strength');
  const session = next ? await api.getSession(next.id) : null;

  const all = week.days.flatMap((d) => d.sessions.filter((s) => s.kind !== 'mobility'));
  const done = all.filter((s) => s.status === 'done').length;
  const now = new Date();
  const hour = now.getHours();
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
  fill(root, {
    date: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
    greeting: `Good ${part}, ${me.user.displayName}`,
    weekDone: `${done} of ${all.length} sessions done`,
    weekNote: week.split,
    meta: session ? `${session.minutes} min${session.gym ? ` · ${session.gym}` : ''}` : '',
    title: session ? session.title : 'No gym session planned',
    summary: session ? session.summary : 'Nothing to do in the gym today. Enjoy the rest.',
    list: session ? session.exercises.map((e) => e.name).join(' · ') : '',
  });
  const start0 = $(root, '[data-region="start"]');
  if (session && next.status === 'done') {
    // Today's session is finished: show it as done, with its summary, instead of offering to start it again.
    $(root, '[data-region="next-tag"]').textContent = 'Done · Gym';
    start0.textContent = 'See summary';
    start0.href = `#/done/${session.id}`;
    $(root, '.focus__checkin').hidden = true;
  } else if (session) start0.href = `#/session/${session.id}`;
  else {
    start0.hidden = true;
    $(root, '.focus__checkin').hidden = true;
  }
  $(root, '[data-region="ring-fill"]').style.setProperty('--done', String(Math.round((done / all.length) * 100)));
  $(root, '[data-region="ring"]').setAttribute('aria-label', `${done} of ${all.length} sessions done this week`);

  renderList($(root, '[data-region="strip"]'), 'tpl-strip-day', week.days, (el, day) => {
    if (day.today) el.classList.add('is-today');
    const main = day.sessions.find((s) => s.kind !== 'mobility') ?? day.sessions[0];
    const dot = $(el, '.focus__day-dot');
    if (main) dot.classList.add(`focus__day-dot--${main.kind}`, `is-${main.status}`);
    else dot.classList.add('focus__day-dot--rest');
    el.title = day.sessions.map((s) => s.title).join(', ') || 'Rest';
  });

  // Start session opens the session page, the hub for all exercises; one set at a time starts from there.
  // A minimised session shows here as Resume, with its running time, instead of a floating bar.
  const active = getActive();
  if (active) {
    const start = start0;
    start.hidden = false;
    start.href = `#/session/${active.id}`;
    const tickResume = () => { start.textContent = `Resume session · ${elapsed(active)}`; };
    tickResume();
    const h = setInterval(() => { if (!document.body.contains(start)) clearInterval(h); else tickResume(); }, 1000);
  }

  const showAdjusted = (el, result) => {
    root.querySelectorAll('.focus__mood').forEach((m) => m.classList.toggle('is-selected', m === el));
    const region = $(root, '[data-region="adjusted"]');
    fill(region, { adjustedTitle: result.title, adjustedWhy: result.why ?? '' });
    renderList($(region, '[data-region="changes"]'), 'tpl-change-item', result.changes.map((text) => ({ text })));
    region.hidden = false;
    $(root, '.focus').classList.add('is-adjusted');
    showToast('The coach adjusted today’s session.');
  };

  renderList($(root, '[data-region="moods"]'), 'tpl-mood', MOODS, (el, mood) => {
    el.addEventListener('click', async () => {
      // Tapping the selected check-in again takes it back.
      if (el.classList.contains('is-selected')) {
        $(root, '[data-action="undo"]').click();
        showToast('Check-in removed. Today is back to the plan.');
        return;
      }
      // The coach can take a while, or fail (no key, no connection): say so instead of doing nothing.
      const send = (option, note) => {
        api.submitCheckin(option, note)
          .then((result) => showAdjusted(el, result))
          .catch((error) => showToast(error.message));
      };
      if (mood.id === 'short') askTime((minutes) => send('short', `${minutes} minutes available`));
      else if (mood.id === 'sore') askSoreness(({ groups, level, text }) => send('sore',
        [groups.join(', '), level, text].filter(Boolean).join(' · ').slice(0, 200)));
      else send(mood.id);
    });
  });
  $(root, '[data-action="undo"]').addEventListener('click', () => {
    api.undoCheckin().catch((error) => showToast(error.message));
    $(root, '[data-region="adjusted"]').hidden = true;
    $(root, '.focus').classList.remove('is-adjusted');
    root.querySelectorAll('.focus__mood').forEach((m) => m.classList.remove('is-selected'));
  });
}

function askTime(onDone) {
  const { root: sheet, close } = openSheet('tpl-time-sheet');
  let minutes = 40;
  const chips = $$(sheet, '[data-minutes]');
  const select = (chip) => chips.forEach((c) => {
    c.classList.toggle('is-selected', c === chip);
    c.setAttribute('aria-checked', String(c === chip));
  });
  chips.forEach((chip) => chip.addEventListener('click', () => { minutes = Number(chip.dataset.minutes); select(chip); }));
  // A window overrides the chips: minutes between the two times.
  const fromWindow = () => {
    const [fh, fm] = $(sheet, '#time-from').value.split(':').map(Number);
    const [th, tm] = $(sheet, '#time-to').value.split(':').map(Number);
    const span = (th * 60 + tm) - (fh * 60 + fm);
    if (span > 0) { minutes = span; select(null); }
  };
  $(sheet, '#time-from').addEventListener('change', fromWindow);
  $(sheet, '#time-to').addEventListener('change', fromWindow);
  $(sheet, '[data-action="fit-time"]').addEventListener('click', () => { close(); onDone(minutes); });
}

function askSoreness(onDone) {
  const { root: sheet, close } = openSheet('tpl-sore-sheet');
  $$(sheet, '[data-group]').forEach((chip) => chip.addEventListener('click', () => {
    const on = chip.getAttribute('aria-pressed') !== 'true';
    chip.setAttribute('aria-pressed', String(on));
    chip.classList.toggle('is-selected', on);
  }));
  const level = $(sheet, '[data-region="level"]');
  level.querySelectorAll('button').forEach((btn) => btn.addEventListener('click', () =>
    level.querySelectorAll('button').forEach((b) => b.classList.toggle('is-selected', b === btn))));
  $(sheet, '[data-action="submit-sore"]').addEventListener('click', () => {
    const groups = $$(sheet, '[data-group].is-selected').map((c) => c.dataset.group);
    const text = $(sheet, '#sore-text').value.trim();
    if (!groups.length && !text) {
      showToast('Pick a muscle group or write a line.');
      return;
    }
    close();
    onDone({ groups, level: $(level, '.is-selected').dataset.value, text });
  });
}
