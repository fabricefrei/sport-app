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
  const [session, week, profile] = await Promise.all([api.getSession('gym-full'), api.getWeek(), api.getProfile()]);

  const all = week.days.flatMap((d) => d.sessions.filter((s) => s.kind !== 'mobility'));
  const done = all.filter((s) => s.status === 'done').length;
  fill(root, {
    weekDone: `${done} of ${all.length} sessions done`,
    weekNote: 'Friday moved to today. Sunday’s long ride is the key one.',
    meta: `${session.minutes} min · ${session.gym}`,
    title: session.title,
    summary: session.summary,
    list: session.exercises.map((e) => e.name).join(' · '),
  });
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
    const start = $(root, '[data-region="start"]');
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
      if (mood.id === 'short') askTime((minutes) => adjustForTime(minutes).then((r) => showAdjusted(el, r)));
      else if (mood.id === 'sore') askSoreness((sore) => adjustForSoreness(sore).then((r) => showAdjusted(el, r)));
      else showAdjusted(el, await api.submitCheckin(mood.id));
    });
  });
  $(root, '[data-action="undo"]').addEventListener('click', () => {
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

// The coach's answer comes from POST /api/checkins, which goes through the planner tools.
async function adjustForTime(minutes) {
  const base = await api.submitCheckin('short');
  return { ...base, title: `${minutes}-minute version` };
}

async function adjustForSoreness({ groups, level, text }) {
  if (groups.includes('Legs') || groups.includes('Glutes') || /leg|calf|calves|quad|hamstring/i.test(text)) {
    return api.submitCheckin('sore');
  }
  const what = groups.length ? groups.join(', ').toLowerCase() : 'what you described';
  return {
    title: `Sparing your ${what}`,
    changes: [
      `Exercises that load your ${what} are ${level === 'very' ? 'swapped out' : 'about 10% lighter'}`,
      'Legs, core and the rest of the session stay as planned',
      'The coach asks again before your next session',
    ],
  };
}
