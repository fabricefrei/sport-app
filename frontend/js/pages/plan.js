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

// #/plan shows this week, #/plan/1 the next one, #/plan/-1 the last one.
export async function init(root, params = []) {
  const offset = Math.max(OLDEST, Math.min(FURTHEST, Number.parseInt(params[0], 10) || 0));
  const week = await api.getWeek(offset);
  const newest = Math.max(1, week.ahead ?? 0); // next week always (planned on Sunday), else as far as planned
  const sessions = week.days.flatMap((d) => d.sessions).filter((s) => s.status !== 'skipped');
  const done = sessions.filter((s) => s.status === 'done');
  const which = offset === 0 ? 'This week' : offset === 1 ? 'Next week' : offset === -1 ? 'Last week' : '';

  fill(root, {
    weekLabel: week.label,
    weekWhich: which,
    doneCount: sessions.length ? `${done.length} of ${sessions.length} sessions done` : 'No sessions',
    splitWhy: week.splitWhy,
  });
  $(root, '[data-region="progress-fill"]').style.setProperty('--done', String(sessions.length ? done.length / sessions.length : 0));
  $(root, '.timeline__why').hidden = !week.splitWhy;
  showBlock(root, week.block);

  renderList($(root, '[data-region="days"]'), 'tpl-tl-day', week.days, (dayEl, day) => {
    if (day.today) dayEl.classList.add('is-today');
    if (day.sessions.every((s) => s.status === 'done') && day.sessions.length) dayEl.classList.add('is-done');
    const list = $(dayEl, '[data-region="sessions"]');
    if (!day.sessions.length) {
      const rest = document.getElementById('tpl-tl-rest').content.firstElementChild.cloneNode(true);
      if (!week.planned) rest.textContent = 'Nothing planned';
      list.append(rest);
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
      // A session to do opens its preview first; it starts only from there (a started one opens the session).
      if (s.detail) link.href = `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}`;
      else if (s.fixed) link.addEventListener('click', () => showToast(`${s.title} is your own activity. The coach plans around it and never moves it.`));
      else link.addEventListener('click', () => showToast('There are no details to show for this session.'));
    });
  });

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
    if (!week.planned) showBox('The coach is switched off (manual mode). Building a plan yourself is not built yet.');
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

  $(root, '[data-action="add-activity"]').addEventListener('click', () => openAddActivity());
  $(root, '[data-action="add-session"]').addEventListener('click', () => showToast('Building sessions yourself is not built yet. It comes with manual mode.'));
}

// The program block above the week: its name, "Week 3 of 6", one segment per week (done, this week, the week
// shown) and what changed since it started. Tapping it opens Me › Your program.
function showBlock(root, block) {
  const box = $(root, '[data-region="block"]');
  box.hidden = !block;
  if (!block) return;
  fill(box, {
    blockName: block.name,
    blockWeeks: block.past ? `Week ${block.week}, after the planned ${block.weeks}` : `Week ${block.week} of ${block.weeks} · ${block.done} done`,
  });
  const bar = $(box, '[data-region="block-bar"]');
  bar.replaceChildren(...Array.from({ length: block.weeks }, (_, i) => {
    const seg = document.createElement('span');
    if (i < block.done) seg.classList.add('is-done');
    if (i + 1 === block.current) seg.classList.add('is-now');
    if (i + 1 === block.week && block.week !== block.current) seg.classList.add('is-shown');
    return seg;
  }));
  bar.hidden = block.past;
  renderList($(box, '[data-region="block-stats"]'), 'tpl-block-stat', block.progress, (el, p) => {
    if (!p.good) el.classList.add('is-down');
  });
}
