// Plan: one week as a day-by-day list, with the program block it belongs to. Browse the planned weeks, and let
// the coach plan a week that has none or plan again after the goal or days changed.
import { api } from '../api.js';
import { state } from '../state.js';
import { showToast } from '../components/toast.js';
import { openAddActivity } from '../components/add-activity.js';
import { startPlan, waitForPlan } from '../components/plan-job.js';
import { $, fill, renderList } from '../utils/dom.js';
import { formatDay, formatDuration, KIND_LABEL, setupHint, startLink, weeksAfter } from '../utils/format.js';

const STATUS = { done: ['Done', 'status--done'], today: ['Today', 'status--today'], skipped: ['Moved', 'status--skipped'], planned: ['Planned', ''] };
const OLDEST = -26;
const FURTHEST = 26; // a program block is planned up front; the screen browses as far as weeks are planned
const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

// #/plan shows this week, #/plan/1 the next one, #/plan/-1 the last one; #/plan/0/thu scrolls to that day.
export async function init(root, params = []) {
  const offset = Math.max(OLDEST, Math.min(FURTHEST, Number.parseInt(params[0], 10) || 0));
  const week = await api.getWeek(offset);
  const newest = Math.max(1, week.ahead ?? 0); // next week always (planned on Sunday), else as far as planned
  const which = offset === 0 ? 'This week' : offset === 1 ? 'Next week' : offset === -1 ? 'Last week' : '';

  // The same count as Today's ring, from the backend: stretching and own activities in, a moved session once.
  const count = week.count.total ? `${week.count.done} of ${week.count.total} done` : '';
  fill(root, {
    weekLabel: week.label,
    weekWhich: [which, count].filter(Boolean).join(' · '),
  });
  showBlock(root, week.block);

  renderList($(root, '[data-region="days"]'), 'tpl-tl-day', week.days, (dayEl, day) => {
    if (day.today) dayEl.classList.add('is-today');
    if (day.sessions.every((s) => s.status === 'done') && day.sessions.length) dayEl.classList.add('is-done');
    const list = $(dayEl, '[data-region="sessions"]');
    // A session moved to another day leaves one quiet line here; its card is on the new day.
    const moved = day.sessions.filter((s) => s.movedTo);
    const real = day.sessions.filter((s) => !s.movedTo);
    if (!real.length && !moved.length) {
      const rest = document.getElementById('tpl-tl-rest').content.firstElementChild.cloneNode(true);
      if (!week.planned) rest.textContent = 'Nothing planned';
      list.append(rest);
      return;
    }
    renderList(list, 'tpl-tl-session', real.map((s) => ({
      ...s,
      kindLabel: KIND_LABEL[s.kind],
      // fit: how a finished session compares with its plan (as planned, shorter, longer)
      meta: [formatDuration(s.minutes), s.fit ?? '', s.fixed ? 'Yours, fixed' : '', s.garmin === 'synced' ? 'Garmin: synced' : '', s.note ?? ''].filter(Boolean).join(' · '),
      statusLabel: STATUS[s.status][0],
    })), (el, s) => {
      const link = $(el, '.timeline__session');
      link.classList.add(`timeline__session--${s.kind}`);
      if (s.status === 'skipped') link.classList.add('is-skipped');
      if (STATUS[s.status][1]) $(el, '.status').classList.add(STATUS[s.status][1]);
      // A session to do opens its preview first; it starts only from there (a started one opens the session).
      if (s.detail) link.href = `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}`;
      else if (s.fixed) link.addEventListener('click', () => showToast(`${s.title} is your own activity. The coach plans around it and never moves it.`));
      else link.addEventListener('click', () => showToast('There are no details to show for this session.'));
    });
    moved.forEach((s) => {
      const note = document.getElementById('tpl-tl-moved').content.firstElementChild.cloneNode(true);
      note.textContent = `${s.title} moved to ${s.movedTo}`;
      list.append(note);
    });
  });

  showDayDots(root, week);
  // Opened from a day on Today's strip: scroll to that day.
  if (params[1]) root.querySelectorAll('.timeline__day')[week.days.findIndex((d) => d.id === params[1])]?.scrollIntoView({ block: 'start' });

  // Week navigation: real weeks, as far as the coach plans ahead.
  const prev = $(root, '[data-action="prev-week"]');
  const next = $(root, '[data-action="next-week"]');
  prev.disabled = offset <= OLDEST;
  next.disabled = offset >= newest;
  prev.addEventListener('click', () => { location.hash = `#/plan/${offset - 1}`; });
  next.addEventListener('click', () => { location.hash = offset + 1 === 0 ? '#/plan' : `#/plan/${offset + 1}`; });
  $(root, '[data-action="this-week"]').hidden = offset === 0;

  // The planning box: says what state the week is in, and offers the one fitting action.
  const box = $(root, '[data-region="planbox"]');
  const boxText = $(root, '[data-region="planbox-text"]');
  const planButton = $(root, '[data-action="plan-week"]');
  const replan = $(root, '[data-action="replan"]');
  const alive = () => document.body.contains(box);
  const target = offset === 1 ? 'next' : 'this'; // later weeks are planned again from this week on
  const forThisScreen = week.job && week.job.weekStart === week.weekStart; // the last planning run was for this week

  const showBox = (text, action) => {
    box.hidden = false;
    boxText.textContent = text;
    planButton.hidden = !action;
    if (action) planButton.textContent = action;
  };
  const planning = () => {
    showBox('Planning your week from your program. The first time, the coach writes the program; that takes a minute or two. The week appears here when it is ready.');
    box.classList.add('is-busy');
    replan.hidden = true;
    waitForPlan(alive).then((job) => { if (job) refresh(); });
  };
  const go = async (button) => {
    button.disabled = true;
    try {
      await startPlan(target);
      planning();
    } catch (error) {
      button.disabled = false;
      showToast(error.message);
    }
  };
  planButton.addEventListener('click', () => go(planButton));
  replan.addEventListener('click', () => go(replan));

  // With a program every week comes from it: nothing to re-plan unless something changed (the stale box below).
  replan.hidden = !(week.canPlan && week.planned && offset >= 0 && !week.block);
  const manual = state.aiMode === 'manual';
  const setupLink = () => {
    const link = $(root, '[data-region="planbox-link"]');
    link.hidden = false;
    [link.textContent, link.href] = startLink(manual);
  };
  // An empty week before the first planned one (the plan starts next week): say when, not "set up".
  const startsLater = !week.planned && week.planStarts && week.planStarts > week.weekStart && offset >= 0;
  if (forThisScreen && week.job.status === 'running') {
    planning();
  } else if (startsLater) {
    const ahead = offset + weeksAfter(week.weekStart, week.planStarts);
    showBox(`Your plan starts on ${formatDay(week.planStarts)}.${week.setupDone ? '' : ` ${setupHint(week.setupMissing, manual)}`}`);
    const later = $(root, '[data-region="planbox-later"]');
    later.hidden = ahead > newest;
    later.href = `#/plan/${ahead}`;
    later.textContent = ahead === 1 ? 'See next week' : 'See that week';
    if (!week.setupDone) { later.classList.remove('btn--primary'); setupLink(); }
  } else if (!week.setupDone) {
    showBox(setupHint(week.setupMissing, manual));
    setupLink();
  } else if (offset < 0) {
    if (!week.planned) showBox('There was no plan in this week.');
  } else if (state.aiMode === 'manual') {
    if (!week.planned) {
      showBox('No plan for this week. Write your program, or change it, and every week is planned from it.');
      setupLink();
    }
  } else if (!week.planned) {
    const failed = forThisScreen && week.job.status === 'error';
    showBox(failed ? `Planning did not work: ${week.job.message}`
      : offset === 1 ? 'Next week is planned on Sunday evening. You can also have it planned now.'
      : 'There is no plan for this week yet.', week.canPlan ? (failed ? 'Try again' : offset === 1 ? 'Plan next week now' : 'Plan this week') : null);
  } else if (week.stale) {
    showBox(week.block
      ? 'Your goal, your days or your notes changed after this week was planned. Planning again fills this week and the rest of your program from it.'
      : 'Your goal, your days or your notes changed after this week was planned.', week.canPlan ? 'Plan again' : null);
    replan.hidden = true;
  }

  // An empty tools row would only leave a gap under the legend.
  $(root, '.timeline__tools').hidden = replan.hidden && $(root, '[data-action="this-week"]').hidden;
  $(root, '[data-action="add-activity"]').addEventListener('click', () => openAddActivity());
  $(root, '[data-action="add-session"]').addEventListener('click', () => showToast('Adding one session to a single week is not built yet. Change your normal week in Me › Your program.'));
}

// The program strip above the week: its name, one dot per week (done, this week, the week shown) and
// "Week 3/6". Tapping it opens Me › Your program. How lifts and fitness changed is on Progress.
function showBlock(root, block) {
  const box = $(root, '[data-region="block"]');
  box.hidden = !block;
  if (!block) return;
  fill(box, {
    blockName: block.name,
    blockWeek: block.past ? `Week ${block.week}` : `Week ${block.week}/${block.weeks}`,
  });
  const dots = $(box, '[data-region="block-dots"]');
  dots.hidden = block.past;
  dots.replaceChildren(...Array.from({ length: block.weeks }, (_, i) => {
    const dot = document.createElement('i');
    if (i < block.done) dot.classList.add('is-done');
    if (i + 1 === block.current) dot.classList.add('is-now');
    if (i + 1 === block.week && block.week !== block.current) dot.classList.add('is-shown');
    return dot;
  }));
}

// A small bar per day: one block per session in its training type's colour, as tall as it is long (the
// longest day fills the height). Solid when done, pale with a coloured edge while planned, faded when the day
// passed without it; a short line for a rest day. Tapping a day scrolls to it.
const BAR_PX = 56;
const MIN_BLOCK_PX = 5;
function showDayDots(root, week) {
  const list = $(root, '[data-region="day-dots"]');
  const dayEls = [...root.querySelectorAll('.timeline__day')];
  const todayAt = week.days.findIndex((d) => d.today);
  const pastWeek = todayAt < 0 && week.offset < 0;
  const shown = (d) => d.sessions.filter((s) => s.status !== 'skipped');
  const longest = Math.max(1, ...week.days.map((d) => shown(d).reduce((sum, s) => sum + (s.minutes || 0), 0)));
  renderList(list, 'tpl-day-dot', week.days.map((d) => ({ ...d, letter: d.day.charAt(0) })), (el, d, i) => {
    const real = shown(d);
    const over = pastWeek || (todayAt >= 0 && i < todayAt);
    const bars = $(el, '.timeline__bars');
    if (!real.length) bars.append(Object.assign(document.createElement('i'), { className: 'timeline__block is-rest' }));
    real.forEach((s) => {
      const block = document.createElement('i');
      const state = s.status === 'done' ? 'done' : over ? 'missed' : 'planned';
      block.className = `timeline__block timeline__block--${s.kind} is-${state}`;
      block.style.setProperty('--h', `${Math.max(MIN_BLOCK_PX, Math.round(((s.minutes || 0) / longest) * BAR_PX))}px`);
      bars.append(block);
    });
    if (d.today) el.classList.add('is-today');
    const doneCount = real.filter((s) => s.status === 'done').length;
    $(el, 'button').setAttribute('aria-label', real.length
      ? `${d.day} ${d.date}: ${doneCount} of ${real.length} done` : `${d.day} ${d.date}: rest day`);
    $(el, 'button').addEventListener('click', () => dayEls[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  });
}
