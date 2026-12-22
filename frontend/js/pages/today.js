// Training (redesign 2026-12-21, Today and the week in one page): the week as seven circles, the one next session
// of any kind as a hero card with its first exercises (or what to do to get a plan), then what comes next this week
// and next week; what is done folds away. The check-ins are chips in the coach's card (components/checkins.js).
import { api } from '../api.js';
import { getActive, elapsed } from '../active-session.js';
import { setCoachContext, state } from '../state.js';
import { showToast } from '../components/toast.js';
import { checkinChips } from '../components/checkins.js';
import { startPlan, waitForPlan } from '../components/plan-job.js';
import { birdInto, renderSteps } from '../components/states.js';
import { $, fill, renderList } from '../utils/dom.js';
import { dayPanel, isOpen, loadWeekTemplates, renderSessions } from '../components/week.js';
import { formatDay, KIND_LABEL, setupHint, startLink, targetText } from '../utils/format.js';

const KIND_ORDER = { strength: 0, endurance: 1, mobility: 2 };
// Today's gym or stretching session starts right from the card (the owner, 2026-12-22); a look at it, and changing it,
// is the button below. One of a later day opens that look (#/preview), with its own Start button.
const START = { strength: 'Start session', mobility: 'Start stretching' };
const OPEN = { strength: 'Open session', mobility: 'Open stretching', endurance: 'Open workout' };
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
  const look = $(root, '[data-region="look"]');
  const planButton = $(root, '[data-action="plan"]');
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
  const say = ({ tag, title, summary, link, plan, bird }) => {
    const tagEl = $(root, '[data-region="next-tag"]');
    tagEl.textContent = tag;
    tagEl.className = 'tag tag--neutral';
    fill(card, { meta: '', title, summary });
    renderList(lines, 'tpl-next-line', []);
    start.hidden = !link;
    if (link) [start.textContent, start.href] = link;
    planButton.hidden = !plan;
    if (plan) planButton.textContent = plan;
    $(root, '[data-region="rest"]').toggleAttribute('hidden', Boolean(bird)); // an SVG has no .hidden property
    const perch = $(root, '[data-region="bird"]');
    perch.hidden = !bird;
    if (bird) birdInto(perch);
  };
  const planning = (now) => {
    const steps = $(root, '[data-region="steps"]');
    say({ tag: 'Coach', title: now?.steps?.length ? 'Writing your program' : 'Planning your week from your program',
      summary: 'This takes a minute or two. You can leave this page; the plan shows up here when it is ready.' });
    card.classList.toggle('is-busy', !now?.steps?.length);
    renderSteps(steps, now?.steps);
    $(root, '[data-region="rest"]').setAttribute('hidden', '');
    waitForPlan(alive, (running) => renderSteps(steps, running.steps)).then((job) => { if (job) refresh(); });
  };
  planButton.addEventListener('click', async () => {
    planButton.disabled = true;
    try {
      planning(await startPlan('this'));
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
    planning(job);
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
    say({ tag: 'Welcome', title: 'Your first session starts it all', bird: true,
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
      const startsHere = shown.detail === 'session' && nextDay?.today;
      start.textContent = (startsHere ? START : OPEN)[shown.kind] ?? 'Open';
      start.href = `#/${shown.detail === 'session' && !startsHere ? 'preview' : shown.detail}/${shown.id}`;
      look.hidden = !startsHere;
      look.href = `#/preview/${shown.id}`;
    }
  }

  // A running session (gym or stretching) shows here as Resume, with its running time, instead of a floating bar.
  const active = getActive();
  if (active) {
    start.hidden = false;
    look.hidden = true;
    start.href = `#/session/${active.id}`;
    const tickResume = () => { start.textContent = `Resume session · ${elapsed(active)}`; };
    tickResume();
    const h = setInterval(() => { if (!document.body.contains(start)) clearInterval(h); else tickResume(); }, 1000);
  }

  // P1: the Start of the hero card comes back above the tab bar once it has scrolled out of sight (not for a
  // finished session's summary link).
  const mini = $(root, '[data-region="mini"]');
  const offerMini = (away) => {
    const on = away && !start.hidden && !/^#\/done\//.test(start.getAttribute('href') ?? '') && !(shown?.status === 'done' && !active);
    mini.classList.toggle('is-shown', on);
    mini.tabIndex = on ? 0 : -1;
    mini.setAttribute('aria-hidden', String(!on));
    if (!on) return;
    mini.href = start.getAttribute('href');
    fill(mini, { miniAction: start.textContent, miniTitle: $(card, '[data-field="title"]').textContent });
  };
  new IntersectionObserver(([entry]) => offerMini(!entry.isIntersecting && entry.boundingClientRect.top < 0))
    .observe(start);

  // The coach's card on this page offers the check-ins, for today's open session only.
  const canCheckIn = Boolean(shown) && shown.status !== 'done' && Boolean(nextDay?.today);
  setCoachContext(root, { label: 'Training', chips: canCheckIn ? checkinChips() : [
    { label: 'What should I do today?', text: 'What should I do today?' },
    { label: 'How is my week going?', text: 'How is my week going so far?' },
  ] });
}

// What comes after the hero card: the open sessions of this week from today, then next week's, all in one card
// with the day small in each row (G1, 2026-12-21). Done ones fold away under one line.
function showUpNext(root, week, nextWeek, shown) {
  const todayAt = Math.max(0, week.days.findIndex((d) => d.today));
  const rows = [];
  week.days.slice(todayAt).forEach((d) => {
    d.sessions.filter((s) => isOpen(s) && s.id !== shown?.id)
      .forEach((s) => rows.push({ ...s, dayLabel: d.today ? 'Later today' : `${d.day} ${d.date}`, dayToday: d.today }));
  });
  // Next week only as far as its first two training days; the rest is on Plan.
  const nextDays = (nextWeek?.planned ? nextWeek.days : []).filter((d) => d.sessions.some(isOpen));
  nextDays.slice(0, NEXT_WEEK_DAYS).forEach((d) => {
    d.sessions.filter(isOpen).forEach((s) => rows.push({ ...s, dayLabel: `${d.day} ${d.date} · next week` }));
  });
  const list = $(root, '[data-region="upnext-list"]');
  renderSessions(list, rows, { quietToday: true });
  list.hidden = !rows.length;
  $(root, '[data-region="more"]').hidden = nextDays.length <= NEXT_WEEK_DAYS;
  const done = week.days.flatMap((d) => d.sessions.filter((s) => s.status === 'done').map((s) => ({ ...s, dayName: d.day })));
  $(root, '[data-region="done"]').hidden = !done.length;
  fill(root, { doneTitle: `Done this week: ${done.length}` });
  renderSessions($(root, '[data-region="done-sessions"]'), done, { withDay: true });
  $(root, '[data-region="upnext"]').hidden = !rows.length && !done.length;
}
