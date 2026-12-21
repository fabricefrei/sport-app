// Training (redesign 2026-12-21, Today and the week in one page): the week as seven circles, the one next session
// of any kind as a hero card with its first exercises (or what to do to get a plan), the check-ins folded behind
// "Feel different than planned?", then what comes next this week and next week; what is done folds away.
// Strong and Weak adjust at once; Short on time and Sore open a small sheet first.
import { api } from '../api.js';
import { getActive, elapsed } from '../active-session.js';
import { state } from '../state.js';
import { showToast } from '../components/toast.js';
import { openSheet } from '../components/sheet.js';
import { startPlan, waitForPlan } from '../components/plan-job.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { dayBlock, dayPanel, isOpen, loadWeekTemplates, renderSessions } from '../components/week.js';
import { formatDay, KIND_LABEL, setupHint, startLink, targetText } from '../utils/format.js';

const MOODS = [
  { id: 'strong', label: 'Strong', icon: '↑' },
  { id: 'weak', label: 'Weak', icon: '↓' },
  { id: 'short', label: 'Short on time', icon: '20' },
  { id: 'sore', label: 'Sore', icon: '!' },
];

const KIND_ORDER = { strength: 0, endurance: 1, mobility: 2 };
// Opens a look at the session first (#/preview): it starts only from there, with its own Start button.
const START = { strength: 'Open session', mobility: 'Open stretching', endurance: 'Open workout' };
const open = (s) => s.status === 'today' || s.status === 'planned';
const byKind = (x, y) => (KIND_ORDER[x.kind] ?? 3) - (KIND_ORDER[y.kind] ?? 3);
// Shows the screen again from fresh data (after planning finished) without leaving it.
const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

// The hero card shows the first exercises or steps; the rest is one "+ n more" line.
const LINES = 4;
const NEXT_WEEK_DAYS = 2;

export async function init(root, params = []) {
  const [week] = await Promise.all([api.getWeek(), loadWeekTemplates()]);
  const nextWeek = week.planned ? await api.getWeek(1).catch(() => null) : null;
  const card = $(root, '.focus__next');
  const start = $(root, '[data-region="start"]');
  const planButton = $(root, '[data-action="plan"]');
  const checkin = $(root, '.focus__checkin');
  const alive = () => document.body.contains(card);

  // The next thing to do: today's open session (gym before endurance before stretching), else the next one this week.
  const todayAt = Math.max(0, week.days.findIndex((d) => d.today));
  let next = null;
  let nextDay = null;
  for (const day of week.days.slice(todayAt)) {
    next = day.sessions.filter((s) => s.detail && open(s)).sort(byKind)[0] ?? null;
    if (next) { nextDay = day; break; }
  }
  const doneToday = week.days[todayAt].sessions.filter((s) => s.detail && s.status === 'done').sort(byKind)[0];
  const shown = next ?? doneToday ?? null;
  const isWorkout = shown?.detail === 'workout';
  const detail = !shown ? null : isWorkout ? await api.getWorkout(shown.id) : await api.getSession(shown.id);

  // The week's count comes from the backend, so Training and Plan always say the same.
  const { done, total } = week.count;
  const now = new Date();
  const block = week.block && !week.block.past ? week.block : null;
  fill(root, {
    date: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
    weekName: block ? `Week ${block.week} of ${block.weeks}` : 'This week',
    weekDone: total ? `${done} of ${total} done` : 'Nothing planned yet',
    // Only news belongs here; the program's split is on Your program.
    weekNote: week.stale ? 'Your goal or week changed since this plan was made. Plan again under Plan.' : '',
  });
  $(root, '[data-field="weekNote"]').hidden = !week.stale;
  dayPanel($(root, '[data-region="circles"]'), $(root, '[data-region="panel"]'), week, params[0]);
  showUpNext(root, week, nextWeek, shown);

  const lines = $(root, '[data-region="list"]');
  const showLines = (items) => {
    const shownItems = items.slice(0, LINES);
    if (items.length > LINES) shownItems.push({ name: `+ ${items.length - LINES} more`, target: '' });
    renderList(lines, 'tpl-next-line', shownItems);
  };

  // What the big card says when there is no session to show: { tag, title, summary, link: [label, href], plan: label }
  const manual = state.aiMode === 'manual';
  const say = ({ tag, title, summary, link, plan }) => {
    const tagEl = $(root, '[data-region="next-tag"]');
    tagEl.textContent = tag;
    tagEl.className = 'tag tag--neutral';
    fill(card, { meta: '', title, summary });
    renderList(lines, 'tpl-next-line', []);
    start.hidden = !link;
    if (link) [start.textContent, start.href] = link;
    planButton.hidden = !plan;
    if (plan) planButton.textContent = plan;
    checkin.hidden = true;
    $(root, '[data-region="rest"]').removeAttribute('hidden'); // an SVG has no .hidden property
  };
  const planning = () => {
    say({ tag: 'Coach', title: 'Planning your week from your program',
      summary: 'The first time, the coach writes the program; that takes a minute or two. You can leave this screen; the plan shows up here when it is ready.' });
    card.classList.add('is-busy');
    $(root, '[data-region="rest"]').setAttribute('hidden', '');
    waitForPlan(alive).then((job) => { if (job) refresh(); });
  };
  planButton.addEventListener('click', async () => {
    planButton.disabled = true;
    try {
      await startPlan('this');
      planning();
    } catch (error) {
      planButton.disabled = false;
      showToast(error.message);
    }
  });

  const job = week.job?.weekStart === week.weekStart ? week.job : null; // the last planning run, if it was for this week
  const running = job?.status === 'running';
  // Nothing this week, but a plan starts later (planned through the coach, for example): say when.
  const startsLater = !week.planned && week.planStarts;
  if (running) {
    planning();
  } else if (startsLater) {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toLocaleDateString('en-CA') === week.planStarts;
    say({ tag: 'Rest', title: tomorrow ? 'Your plan starts tomorrow' : `Your plan starts on ${formatDay(week.planStarts)}`,
      summary: week.setupDone ? 'Nothing is planned until then. Enjoy the rest.' : setupHint(week.setupMissing, manual),
      link: week.setupDone ? ['See your plan', '#/plan/1'] : startLink(manual) });
  } else if (!week.setupDone && week.setupMissing?.length === 1) {
    say({ tag: 'Almost there', title: 'A little more to plan your week',
      summary: setupHint(week.setupMissing, manual), link: startLink(manual) });
  } else if (!week.setupDone) {
    // A new user: no form to fill first. Everything can be explored; planning starts with the coach.
    say({ tag: 'Welcome', title: 'Welcome! Have a look around',
      summary: manual
        ? 'Everything is still empty, and that is fine. When you are ready, write your program: a normal week that repeats for a few weeks.'
        : 'It is all still empty, and that is fine. When you are ready, the coach plans with you: just talk to it.',
      link: startLink(manual) });
  } else if (!week.planned && state.aiMode === 'manual') {
    say({ tag: 'No plan', title: 'No plan for this week',
      summary: 'You plan without the coach. Write your program, or change it, and every week is planned from it.',
      link: startLink(true) });
  } else if (!week.planned) {
    const failed = job?.status === 'error';
    say({ tag: failed ? 'Planning did not work' : 'No plan yet', title: failed ? 'The coach could not plan your week' : 'No plan for this week yet',
      summary: failed ? job.message : 'Your goal and your days are saved. Let the coach plan the rest of this week.',
      plan: failed ? 'Try again' : 'Plan my week' });
  } else if (!shown) {
    say({ tag: 'This week', title: 'Nothing left this week',
      summary: 'No more sessions are planned for this week. Next week is planned on Sunday evening, or earlier if you ask for it.',
      link: ['See next week', '#/plan/1'] });
  } else {
    const isDone = shown.status === 'done';
    const kind = KIND_LABEL[shown.kind] ?? 'Session';
    const tagEl = $(root, '[data-region="next-tag"]');
    tagEl.className = `tag tag--${shown.kind}`;
    tagEl.textContent = isDone ? `Done · ${kind}` : nextDay?.today ? `Today · ${kind}` : `Next · ${nextDay.day} · ${kind}`;
    fill(card, {
      meta: `${detail.minutes} min${detail.gym ? ` · ${detail.gym}` : ''}`,
      title: detail.title,
      summary: detail.summary,
    });
    showLines(isWorkout
      ? detail.steps.map((x) => ({ name: x.label, target: `${x.minutes} min${x.zone ? ` · Z${x.zone}` : ''}` }))
      : detail.exercises.map((e) => ({ name: e.name, target: targetText(e) })));
    planButton.hidden = true;
    start.hidden = false;
    if (isDone) {
      // Today's session is finished: show it as done instead of offering to start it again.
      start.textContent = shown.detail === 'done' ? 'See summary' : 'Look at it again';
      start.href = `#/${shown.detail}/${shown.id}`;
    } else {
      start.textContent = START[shown.kind] ?? 'Open';
      start.href = `#/${shown.detail === 'session' ? 'preview' : shown.detail}/${shown.id}`;
    }
    // A check-in adjusts today's session; it makes no sense for tomorrow's or for a finished one.
    checkin.hidden = isDone || !nextDay?.today;
  }

  // A running session (gym or stretching) shows here as Resume, with its running time, instead of a floating bar.
  const active = getActive();
  if (active) {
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
    moods.hidden = false;
    $(root, '.focus').classList.add('is-adjusted');
    showToast('The coach adjusted today’s session.');
  };

  const feel = $(root, '[data-action="feel"]');
  const moods = $(root, '[data-region="moods"]');
  feel.addEventListener('click', () => {
    moods.hidden = !moods.hidden;
    feel.setAttribute('aria-expanded', String(!moods.hidden));
  });

  renderList(moods, 'tpl-mood', MOODS, (el, mood) => {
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

// What comes after the hero card: the open sessions of this week from today, then next week's. Done ones fold
// away under one line.
function showUpNext(root, week, nextWeek, shown) {
  const daysEl = $(root, '[data-region="days"]');
  const todayAt = Math.max(0, week.days.findIndex((d) => d.today));
  const blocks = [];
  week.days.slice(todayAt).forEach((d) => {
    const open = d.sessions.filter((s) => isOpen(s) && s.id !== shown?.id);
    if (open.length) blocks.push(dayBlock(d, open, { quietToday: true, label: d.today ? 'Later today' : undefined }));
  });
  // Next week only as far as its first two training days; the rest is on Plan.
  const nextDays = (nextWeek?.planned ? nextWeek.days : []).filter((d) => d.sessions.some(isOpen));
  nextDays.slice(0, NEXT_WEEK_DAYS).forEach((d) => {
    blocks.push(dayBlock({ ...d, today: false }, d.sessions.filter(isOpen), { label: `${d.day} ${d.date} · next week` }));
  });
  daysEl.replaceChildren(...blocks);
  $(root, '[data-region="more"]').hidden = nextDays.length <= NEXT_WEEK_DAYS;
  const done = week.days.flatMap((d) => d.sessions.filter((s) => s.status === 'done').map((s) => ({ ...s, dayName: d.day })));
  $(root, '[data-region="done"]').hidden = !done.length;
  fill(root, { doneTitle: `Done this week: ${done.length}` });
  renderSessions($(root, '[data-region="done-sessions"]'), done, { withDay: true });
  $(root, '[data-region="upnext"]').hidden = !blocks.length && !done.length;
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
