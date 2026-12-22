// Plan (redesign 2026-12-21): this week day by day, the program as the hero card (week n of N, the block as bars,
// Goals, split and why), the weeks ahead as rows with seven circles that open day by day, earlier weeks folded away, and the normal week
// the program repeats. #/plan/<offset> opens that week's row. The coach plans a week that has none, or plans again
// after the goal or days changed; with a program every week comes from it.
import { api } from '../api.js';
import { setCoachContext, state } from '../state.js';
import { showToast } from '../components/toast.js';
import { openAddActivity } from '../components/add-activity.js';
import { startPlan, waitForPlan } from '../components/plan-job.js';
import { renderSteps } from '../components/states.js';
import { loadWeekTemplates, renderCircles, weekDays } from '../components/week.js';
import { setIcon } from '../utils/kind-icon.js';
import { $, clone, fill, renderList } from '../utils/dom.js';
import { formatDay, formatDuration, setupHint, startLink, weeksAfter } from '../utils/format.js';

const FURTHEST = 26; // a program block is planned up front; the list reaches as far as weeks are planned
const EARLIER = 4;
const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const DAY_NAME = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

export async function init(root, params = [], { first = false } = {}) {
  setCoachContext(root, { label: 'Plan', chips: [
    { label: 'Next week lighter', text: 'Please make next week a bit lighter.' },
    { label: 'I am away next week', text: 'I am away next week. Please adjust that week: ' },
    { label: 'What comes after this program?', text: 'What comes after my current program?' },
  ] });
  const wanted = Number.parseInt(params[0], 10) || 0;
  const [week, programData] = await Promise.all([api.getWeek(0), api.getProgram().catch(() => ({ program: null })), loadWeekTemplates()]);
  const program = programData.program;
  const newest = Math.min(FURTHEST, Math.max(1, week.ahead ?? 0)); // next week always (planned on Sunday), else as far as planned
  const manual = state.aiMode === 'manual';

  showProgram(root, program, week, manual);

  // This week, then every planned week after it. Opened for the first time the page shows this week at once
  // and the others take their places as they arrive; a fresh copy of a page in view waits for all of them.
  const rows = [weekRow(week)];
  const places = Array.from({ length: newest }, () => clone('tpl-week-wait'));
  $(root, '[data-region="this-week"]').replaceChildren(rows[0].el);
  $(root, '[data-region="weeks"]').replaceChildren(...places);
  const ahead = Promise.all(places.map(async (place, i) => {
    const w = await api.getWeek(i + 1).catch(() => null);
    if (!w) { place.remove(); return; }
    const row = weekRow(w);
    rows.push(row);
    place.replaceWith(row.el);
  }));
  if (!first || wanted > 0) await ahead;
  const open = rows.find((r) => r.offset === wanted) ?? rows[0];
  open.toggle(true);
  if (wanted > 0) requestAnimationFrame(() => open.el.scrollIntoView({ block: 'start' }));

  // Earlier weeks load when they are opened.
  const earlier = $(root, '[data-region="earlier-box"]');
  let loaded = false;
  const loadEarlier = async () => {
    if (loaded) return;
    loaded = true;
    const past = (await Promise.all(Array.from({ length: EARLIER }, (_, i) => api.getWeek(-(i + 1)).catch(() => null)))).filter(Boolean);
    $(root, '[data-region="earlier"]').replaceChildren(...past.map((w) => weekRow(w).el));
  };
  earlier.addEventListener('toggle', () => { if (earlier.open) loadEarlier(); });
  if (wanted < 0) { earlier.open = true; }

  showNormalWeek(root, program);
  planBox(root, week, newest, manual);

  $(root, '[data-action="add-activity"]').addEventListener('click', () => openAddActivity());
  $(root, '[data-action="add-session"]').addEventListener('click', () => showToast('Adding one session to a single week is not built yet. Change your normal week in Your program.'));
}

// The program card: name, week n of N, one bar per week of the block (done, this one partly, still to come).
function showProgram(root, program, week, manual) {
  const box = $(root, '[data-region="program"]');
  const none = $(root, '[data-region="no-program"]');
  box.hidden = !program;
  none.hidden = Boolean(program);
  if (!program) {
    fill(none, { noProgramText: manual
      ? 'Write a normal week that repeats for a few weeks, and every week is planned from it.'
      : week.setupDone ? 'The coach writes one from your goal and your week; it lasts several weeks.' : setupHint(week.setupMissing, manual) });
    const link = $(none, '[data-region="no-program-link"]');
    if (manual || !week.setupDone) {
      link.hidden = false;
      [link.textContent, link.href] = manual ? ['Write your program', '#/program-edit'] : startLink(manual);
    }
    return;
  }
  fill(box, {
    programTag: program.ended ? 'Your program · ended' : `Your program · Week ${program.week} of ${program.weeks}`,
    programName: program.name,
    programSummary: program.summary,
  });
  $(box, '[data-field="programSummary"]').hidden = !program.summary;
  const blocks = $(box, '[data-region="blocks"]');
  blocks.replaceChildren(...Array.from({ length: program.weeks }, (_, i) => {
    const bar = document.createElement('i');
    const n = i + 1;
    if (program.ended || n < program.week) bar.className = 'is-done';
    else if (n === program.week) {
      bar.className = 'is-now';
      const { done, total } = week.count;
      bar.style.setProperty('--part', `${total ? Math.round((done / total) * 100) : 0}%`);
    }
    return bar;
  }));
}

// The program's week number of a week, when it lies inside the program.
const programWeekOf = (w) => (w.block && !w.block.past && w.block.week >= 1 && w.block.week <= w.block.weeks ? w.block.week : null);

const weekTitle = (w) => {
  const o = w.offset;
  const n = programWeekOf(w);
  const name = o === 0 ? 'This week' : o === 1 ? 'Next week' : o === -1 ? 'Last week'
    : n ? `Week ${n}` : o > 1 ? `In ${o} weeks` : `${-o} weeks ago`;
  return `${name} · ${w.label}`;
};

// The row of next week has its own button when it is not planned yet.
async function planWeek(button) {
  button.disabled = true;
  try {
    await startPlan(button.dataset.target);
    showToast('Planning that week. It shows up here when it is ready.');
    waitForPlan(() => document.body.contains(button)).then((job) => { if (job) refresh(); });
  } catch (error) {
    button.disabled = false;
    showToast(error.message);
  }
}

// One week as a row: title, count, seven circles; tapping it shows the week day by day.
function weekRow(w) {
  const el = clone('tpl-week-row');
  const o = w.offset;
  const programWeek = programWeekOf(w);
  const count = !w.planned ? (o === 1 ? 'Not planned yet · planned on Sunday evening' : 'Nothing planned')
    : o > 0 ? `${w.count.total} planned` : `${w.count.done} of ${w.count.total} done`;
  const last = programWeek && programWeek === w.block.weeks && o >= 0 ? 'last week of the program' : '';
  fill(el, { title: weekTitle(w), meta: [count, last].filter(Boolean).join(' · ') });
  if (o === 0) el.classList.add('is-now');
  const head = $(el, '.plan__week-head');
  const body = $(el, '[data-region="body"]');
  const toggle = (on = body.hidden) => {
    body.hidden = !on;
    head.setAttribute('aria-expanded', String(on));
    el.classList.toggle('is-open', on);
  };
  head.dataset.keep = `week-${o}`; // stays open when the page is refreshed (router.js)
  head.addEventListener('click', () => toggle());
  renderCircles($(el, '[data-region="circles"]'), w, () => toggle(true));
  weekDays($(el, '[data-region="days"]'), w);
  const planThis = $(el, '[data-action="plan-this"]');
  if (o === 1 && !w.planned && w.canPlan) {
    planThis.hidden = false;
    planThis.textContent = 'Plan next week now';
    planThis.dataset.target = 'next';
    planThis.addEventListener('click', () => planWeek(planThis));
  }
  return { el, offset: o, toggle };
}

// The normal week of the program, one row per workout; each opens Your program.
function showNormalWeek(root, program) {
  const days = program?.days?.filter((d) => d.workouts.length) ?? [];
  $(root, '[data-region="normal-box"]').hidden = !days.length;
  const rows = days.flatMap((d) => d.workouts.map((w) => ({
    kind: w.kind,
    title: `${DAY_NAME[d.day] ?? d.day} · ${w.title}`,
    meta: [w.exercises?.length ? w.exercises.slice(0, 4).map((e) => e.name).join(', ') : w.summary, formatDuration(w.minutes)]
      .filter(Boolean).join(' · '),
  })));
  renderList($(root, '[data-region="normal"]'), 'tpl-normal-row', rows, (el, r) => {
    $(el, '.kind').classList.add(`kind--${r.kind}`);
    setIcon($(el, '.kind'), r);
  });
}

// The planning box: says what state this week is in, and offers the one fitting action.
function planBox(root, week, newest, manual) {
  const box = $(root, '[data-region="planbox"]');
  const boxText = $(root, '[data-region="planbox-text"]');
  const planButton = $(root, '[data-action="plan-week"]');
  const replan = $(root, '[data-action="replan"]');
  const alive = () => document.body.contains(box);
  const forThisScreen = week.job && week.job.weekStart === week.weekStart; // the last planning run was for this week

  const showBox = (text, action) => {
    box.hidden = false;
    boxText.textContent = text;
    planButton.hidden = !action;
    if (action) planButton.textContent = action;
  };
  const planning = (now) => {
    const steps = $(root, '[data-region="planbox-steps"]');
    showBox(`${now?.steps?.length ? 'The coach is writing your program.' : 'Planning your week from your program.'} This takes a minute or two; you can leave this page.`);
    box.classList.toggle('is-busy', !now?.steps?.length);
    renderSteps(steps, now?.steps);
    replan.hidden = true;
    waitForPlan(alive, (running) => renderSteps(steps, running.steps)).then((job) => { if (job) refresh(); });
  };
  const go = async (button) => {
    button.disabled = true;
    try {
      planning(await startPlan('this'));
    } catch (error) {
      button.disabled = false;
      showToast(error.message);
    }
  };
  planButton.addEventListener('click', () => go(planButton));
  replan.addEventListener('click', () => go(replan));

  // With a program every week comes from it: nothing to re-plan unless something changed (the stale box below).
  replan.hidden = !(week.canPlan && week.planned && !week.block);
  const setupLink = () => {
    const link = $(root, '[data-region="planbox-link"]');
    link.hidden = false;
    [link.textContent, link.href] = startLink(manual);
  };
  // An empty week before the first planned one (the plan starts next week): say when, not "set up".
  const startsLater = !week.planned && week.planStarts && week.planStarts > week.weekStart;
  if (forThisScreen && week.job.status === 'running') {
    planning(week.job);
  } else if (startsLater) {
    const at = weeksAfter(week.weekStart, week.planStarts);
    showBox(`Your plan starts on ${formatDay(week.planStarts)}.${week.setupDone ? '' : ` ${setupHint(week.setupMissing, manual)}`}`);
    const later = $(root, '[data-region="planbox-later"]');
    later.hidden = at > newest;
    later.href = `#/plan/${at}`;
    later.textContent = at === 1 ? 'See next week' : 'See that week';
    if (!week.setupDone) { later.classList.remove('btn--primary'); setupLink(); }
  } else if (!week.setupDone) {
    // the program card already says what is missing and links to it
  } else if (manual) {
    if (!week.planned) showBox('No plan for this week. Write your program, or change it, and every week is planned from it.');
  } else if (!week.planned) {
    const failed = forThisScreen && week.job.status === 'error';
    showBox(failed ? `Planning did not work: ${week.job.message}` : 'There is no plan for this week yet.',
      week.canPlan ? (failed ? 'Try again' : 'Plan this week') : null);
  } else if (week.stale) {
    showBox(week.block
      ? 'Your goal, your days or your notes changed after this week was planned. Planning again fills this week and the rest of your program from it.'
      : 'Your goal, your days or your notes changed after this week was planned.', week.canPlan ? 'Plan again' : null);
    replan.hidden = true;
  }
}
