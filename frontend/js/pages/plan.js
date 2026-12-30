// Plan (lean since 2026-12-22): this week as the main card, then one card with every other week as a row of seven circles
// that opens day by day, earlier weeks folded at its end, and the program as one line with its bars (opens Your program). #/plan/<offset> opens that week's row. The coach plans a week that has none, or plans again
// after the goal or days changed; with a program every week comes from it.
import { api } from '../api.js';
import { setAnyDay, setCoachContext, state } from '../state.js';
import { showToast } from '../components/toast.js';
import { openAddToWeek } from '../components/add-to-week.js';
import { startPlan, waitForPlan } from '../components/plan-job.js';
import { renderSteps } from '../components/states.js';
import { isList, loadWeekTemplates, renderCircles, weekDays, workoutsOf } from '../components/week.js';
import { amountsButton, renderOpen, toDo } from '../components/week-list.js';
import { renderBoard, renderTiles } from '../components/week-board.js';
import { unfold } from '../components/unfold.js';
import { $, clone, fill } from '../utils/dom.js';
import { gymHint } from '../utils/equipment.js';
import { wide } from '../utils/wide.js';
import { formatDay, setupHint, startLink, weeksAfter } from '../utils/format.js';

const FURTHEST = 26; // a program block is planned up front; the list reaches as far as weeks are planned
const EARLIER = 4; // weeks back, and further ones (as far as something can be logged) when they hold something
const EARLIEST = 9;
const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

export async function init(root, params = [], { first = false } = {}) {
  setCoachContext(root, 'Plan');
  const wanted = Number.parseInt(params[0], 10) || 0;
  const [week, programData] = await Promise.all([api.getWeek(0), api.getProgram().catch(() => ({ program: null })), loadWeekTemplates()]);
  setAnyDay(week.anyDay);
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
  const openCard = $(root, '[data-region="open"]');
  const still = week.anyDay && week.planned ? toDo(week) : [];
  openCard.hidden = !still.length || wide.matches; // on a wide screen they are tiles of the week
  if (!openCard.hidden) renderOpen(openCard, still);
  const ahead = Promise.all(places.map(async (place, i) => {
    const w = await api.getWeek(i + 1).catch(() => null);
    if (!w) { place.remove(); return; }
    const row = weekRow(w);
    rows.push(row);
    place.replaceWith(row.el);
  }));
  if (!first || wanted > 0) await ahead;
  const open = rows.find((r) => r.offset === wanted) ?? rows[0];
  if (wanted > 0) open.toggle(true);
  if (wanted > 0) requestAnimationFrame(() => open.el.scrollIntoView({ block: 'start' }));

  // Earlier weeks load when they are opened.
  const earlier = $(root, '[data-region="earlier-box"]');
  let loaded = false;
  const loadEarlier = async () => {
    if (loaded) return;
    loaded = true;
    const past = (await Promise.all(Array.from({ length: EARLIEST }, (_, i) => api.getWeek(-(i + 1)).catch(() => null))))
      .filter((w, i) => w && (i < EARLIER || hasLogged(w)));
    $(root, '[data-region="earlier"]').replaceChildren(...past.map((w) => weekRow(w).el));
  };
  earlier.addEventListener('toggle', () => { if (earlier.open) loadEarlier(); });
  if (wanted < 0) { earlier.open = true; }

  planBox(root, week, newest, manual);

  $(root, '[data-action="add"]').addEventListener('click', () => openAddToWeek());
}

// The program card: name, week n of N, one bar per week of the block (done, this one partly, still to come).
function showProgram(root, program, week, manual) {
  const box = $(root, '[data-region="program"]');
  const none = $(root, '[data-region="no-program"]');
  box.hidden = !program;
  none.hidden = Boolean(program);
  const now = $(root, '[data-region="this-week"]');
  now.classList.toggle('hero', Boolean(program));
  now.classList.toggle('card', !program);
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
    programTag: program.ended ? 'ended' : `Week ${program.week} of ${program.weeks}`,
    programName: program.name,
  });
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

const weekTitle = (w) => ({ 0: 'This week', 1: 'Next week' })[w.offset] ?? w.label;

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

const hasLogged = (w) => w.days.some((d) => d.sessions.some((s) => s.logged));

// One week as a row: title, count, seven circles; tapping it shows the week day by day.
function weekRow(w) {
  const el = clone('tpl-week-row');
  const o = w.offset;
  const programWeek = programWeekOf(w);
  const count = !w.planned && !hasLogged(w) ? (o === 1 ? 'Planned on Sunday evening' : 'Nothing planned')
    : o > 0 ? (isList(w) ? workoutsOf(w.count.total) : '') : `${w.count.done} of ${w.count.total}`;
  const last = programWeek && programWeek === w.block.weeks && o >= 0 ? 'last of the program' : o === 1 && w.count.total && !isList(w) ? w.label : '';
  fill(el, { title: weekTitle(w), meta: [count, last].filter(Boolean).join(' · ') });
  if (o === 0) el.classList.add('is-now');
  const head = $(el, '.plan__week-head');
  const body = $(el, '[data-region="body"]');
  const toggle = (on = head.getAttribute('aria-expanded') !== 'true') => {
    unfold(body, on);
    head.setAttribute('aria-expanded', String(on));
    el.classList.toggle('is-open', on);
  };
  if (wide.matches) { // everything of the week is in view: nothing to open
    el.classList.add('has-board');
    head.disabled = true;
    head.removeAttribute('aria-expanded');
    const board = $(el, '[data-region="circles"]');
    board.className = 'board';
    renderBoard(board, w);
    const still = $(el, '[data-region="still-open"]');
    still.hidden = !w.open?.length || isList(w);
    if (!still.hidden) { fill(still, { openName: o < 0 ? 'Not done' : 'Still open' }); renderTiles($(still, '[data-region="open-tiles"]'), w); }
  } else {
    head.dataset.keep = `week-${o}`; // stays open when the page is refreshed (router.js)
    head.addEventListener('click', () => toggle());
    renderCircles($(el, '[data-region="circles"]'), w, () => toggle(true));
    weekDays($(el, '[data-region="days"]'), w);
  }
  amountsButton($(el, '[data-action="amounts"]'), w);
  if (wide.matches && w.amounts?.length) { body.hidden = false; $(el, '[data-region="days"]').hidden = true; }
  const planThis = $(el, '[data-action="plan-this"]');
  if (o === 1 && !w.planned && w.canPlan) {
    planThis.hidden = false;
    planThis.textContent = 'Plan next week now';
    planThis.dataset.target = 'next';
    planThis.addEventListener('click', () => planWeek(planThis));
    if (wide.matches) body.hidden = false;
  }
  return { el, offset: o, toggle: wide.matches ? () => {} : toggle };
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
  } else if (week.stale && week.askCoach && week.canPlan) {
    // Planning again would only repeat the program: the coach can change it, or the user says it still fits.
    showBox('Your goal, days, notes or activities changed since your program was made. Does it still fit?');
    $(root, '[data-region="planbox-ask"]').hidden = false;
    const fits = $(root, '[data-action="still-fits"]');
    fits.addEventListener('click', async () => {
      fits.disabled = true;
      try { await api.planStillFits(); } catch (error) { fits.disabled = false; showToast(error.message); return; }
      refresh();
    });
  } else if (week.stale) {
    const gym = gymHint(week);
    showBox(gym ? `${gym} Planning again picks the exercises to match.` : week.block
      ? 'Your goal, your days or your notes changed after this week was planned. Planning again fills this week and the rest of your program from it.'
      : 'Your goal, your days or your notes changed after this week was planned.', week.canPlan ? 'Plan again' : null);
    replan.hidden = true;
  }
}
