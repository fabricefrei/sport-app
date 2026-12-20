// Plan (redesign 2026-12-20): the week as seven circles in one card, then only what comes next (this week from
// today, then next week); what is done folds away. The week title opens the list of weeks (#/plan/<offset> shows
// one whole week day by day). The coach plans a week that has none, or plans again after the goal or days changed.
import { api } from '../api.js';
import { state } from '../state.js';
import { showToast } from '../components/toast.js';
import { openSheet } from '../components/sheet.js';
import { openAddActivity } from '../components/add-activity.js';
import { startPlan, waitForPlan } from '../components/plan-job.js';
import { $, fill, renderList } from '../utils/dom.js';
import { formatDay, formatDuration, KIND_LABEL, setupHint, startLink, weeksAfter } from '../utils/format.js';

const STATUS = { done: ['Done', 'status--done'], today: ['Today', 'status--today'], skipped: ['Moved', 'status--skipped'], planned: ['', ''] };
const OLDEST = -26;
const FURTHEST = 26; // a program block is planned up front; the screen browses as far as weeks are planned
const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const isOpen = (s) => !s.movedTo && (s.status === 'today' || s.status === 'planned');
const whichWeek = (o) => (o === 0 ? 'This week' : o === 1 ? 'Next week' : o === -1 ? 'Last week'
  : o > 1 ? `In ${o} weeks` : `${-o} weeks ago`);
const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d;
};
const shortDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// One session as a row: kind colour, title, length and notes, status; opens its screen.
function renderSessions(list, sessions, withDay = false, quietToday = false) {
  renderList(list, 'tpl-tl-session', sessions.map((s) => ({
    ...s,
    // fit: how a finished session compares with its plan (as planned, shorter, longer)
    meta: [withDay ? s.dayName : '', KIND_LABEL[s.kind], s.minutes ? formatDuration(s.minutes) : '', s.fit ?? '', s.fixed ? 'Yours, fixed' : '',
      s.garmin === 'synced' ? 'Garmin: synced' : '', s.note ?? ''].filter(Boolean).join(' · '),
    statusLabel: quietToday && s.status === 'today' ? '' : STATUS[s.status]?.[0] ?? '',
  })), (el, s) => {
    const link = $(el, '.timeline__session');
    link.classList.add(`timeline__session--${s.kind}`);
    if (s.status === 'skipped') link.classList.add('is-skipped');
    if (s.status === 'done') link.classList.add('is-done');
    if (STATUS[s.status]?.[1] && !(quietToday && s.status === 'today')) $(el, '.status').classList.add(STATUS[s.status][1]);
    // A session to do opens its preview first; it starts only from there (a started one opens the session).
    if (s.detail) link.href = `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}`;
    else if (s.fixed) link.addEventListener('click', () => showToast(`${s.title} is your own activity. The coach plans around it and never moves it.`));
    else link.addEventListener('click', () => showToast('There are no details to show for this session.'));
  });
}

// #/plan shows this week and what comes next, #/plan/1 the next week, #/plan/-1 the last one; #/plan/0/thu opens that day.
export async function init(root, params = []) {
  const offset = Math.max(OLDEST, Math.min(FURTHEST, Number.parseInt(params[0], 10) || 0));
  const week = await api.getWeek(offset);
  const newest = Math.max(1, week.ahead ?? 0); // next week always (planned on Sunday), else as far as planned
  const nextWeek = offset === 0 && week.planned ? await api.getWeek(1).catch(() => null) : null;

  // The same count as Today's, from the backend: stretching and own activities in, a moved session once.
  const count = week.count.total ? `${week.count.done} of ${week.count.total} done` : 'Nothing planned';
  fill(root, {
    weekWhich: whichWeek(offset),
    weekLabel: `${week.label} · ${count}`,
  });
  showBlock(root, week.block);
  showCircles(root, week, params[1]);

  const named = (day) => (day.today ? 'Today' : `${day.day} ${day.date}`);
  const daysEl = $(root, '[data-region="days"]');
  const addDay = (day, sessions, notes = [], quiet = false) => {
    const dayEl = document.getElementById('tpl-tl-day').content.firstElementChild.cloneNode(true);
    if (day.today) dayEl.classList.add('is-today');
    fill(dayEl, { when: named(day) });
    const list = $(dayEl, '[data-region="sessions"]');
    if (sessions.length) renderSessions(list, sessions, false, quiet);
    notes.forEach((text) => {
      const note = document.getElementById('tpl-tl-note').content.firstElementChild.cloneNode(true);
      note.textContent = text;
      list.append(note);
    });
    daysEl.append(dayEl);
  };
  const addBreak = (text) => {
    const el = document.getElementById('tpl-tl-break').content.firstElementChild.cloneNode(true);
    el.textContent = text;
    daysEl.append(el);
  };
  daysEl.replaceChildren();

  if (offset === 0) {
    // Only what comes: open sessions from today on, then next week's.
    const todayAt = Math.max(0, week.days.findIndex((d) => d.today));
    week.days.slice(todayAt).forEach((d) => { const open = d.sessions.filter(isOpen); if (open.length) addDay(d, open, [], true); });
    const nextDays = nextWeek?.planned ? nextWeek.days.filter((d) => d.sessions.some(isOpen)) : [];
    if (nextDays.length) {
      addBreak(`Next week · ${nextWeek.label}`);
      nextDays.forEach((d) => addDay({ ...d, today: false }, d.sessions.filter(isOpen)));
    }
    $(root, '[data-region="empty"]').hidden = daysEl.children.length > 0 || !week.planned;
    // What is done this week folds away under one line.
    const done = week.days.flatMap((d) => d.sessions.filter((s) => s.status === 'done').map((s) => ({ ...s, dayName: d.day })));
    $(root, '[data-region="done"]').hidden = !done.length;
    fill(root, { doneTitle: `Done this week: ${done.length}` });
    renderSessions($(root, '[data-region="done-sessions"]'), done, true);
  } else {
    fill(root, { listTitle: 'Day by day' });
    week.days.forEach((d) => {
      const real = d.sessions.filter((s) => !s.movedTo);
      const notes = d.sessions.filter((s) => s.movedTo).map((s) => `${s.title} moved to ${s.movedTo}`);
      if (!real.length && !notes.length) notes.push(week.planned ? 'Rest day' : 'Nothing planned');
      addDay(d, real, notes);
    });
  }

  // The week title opens the list of weeks: as far back as you like to look, as far ahead as planned.
  $(root, '[data-action="pick-week"]').addEventListener('click', () => {
    const { root: sheet } = openSheet('tpl-week-sheet');
    const thisStart = week.weekStart && addDays(week.weekStart, -7 * offset);
    const block = week.block;
    const rows = [];
    for (let o = Math.min(newest, FURTHEST); o >= Math.max(OLDEST, -4); o -= 1) {
      const start = addDays(thisStart.toLocaleDateString('en-CA'), 7 * o);
      const programWeek = block && !block.past ? block.current + o : null;
      rows.push({
        o,
        title: whichWeek(o),
        meta: [`${shortDate(start)} – ${shortDate(addDays(start.toLocaleDateString('en-CA'), 6))}`,
          programWeek >= 1 && programWeek <= block.weeks ? `Program week ${programWeek} of ${block.weeks}` : ''].filter(Boolean).join(' · '),
      });
    }
    renderList($(sheet, '[data-region="weeks"]'), 'tpl-week-row', rows, (el, r) => {
      const link = $(el, 'a');
      link.href = r.o === 0 ? '#/plan' : `#/plan/${r.o}`;
      if (r.o === offset) link.classList.add('is-current');
    });
  });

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

  // An empty tools row would only leave a gap.
  $(root, '.timeline__tools').hidden = replan.hidden;
  $(root, '[data-action="add-activity"]').addEventListener('click', () => openAddActivity());
  $(root, '[data-action="add-session"]').addEventListener('click', () => showToast('Adding one session to a single week is not built yet. Change your normal week in Your program.'));
}

// The program line on top of the week card: "Base and VO2max · Week 3 of 6"; opens Your program.
// How lifts and fitness changed is on Progress.
function showBlock(root, block) {
  const box = $(root, '[data-region="block"]');
  box.hidden = !block;
  if (!block) return;
  fill(box, { blockLine: `${block.name} · ${block.past ? `Week ${block.week}` : `Week ${block.week} of ${block.weeks}`}` });
}

// Seven circles: filled in the colour of the day's main session when it is done, a ring while it is planned,
// faded when the day passed without it, a small dot for a rest day. Tapping a day shows its sessions above the list.
function showCircles(root, week, openDay) {
  const list = $(root, '[data-region="circles"]');
  const panel = $(root, '[data-region="panel"]');
  const todayAt = week.days.findIndex((d) => d.today);
  const pastWeek = todayAt < 0 && week.offset < 0;
  let openAt = -1;
  const show = (i) => {
    openAt = openAt === i ? -1 : i;
    list.querySelectorAll('.timeline__circle-btn').forEach((b, j) => b.setAttribute('aria-pressed', String(j === openAt)));
    panel.hidden = openAt < 0;
    if (openAt < 0) return;
    const day = week.days[openAt];
    fill(panel, { panelTitle: day.today ? `Today, ${day.day} ${day.date}` : `${day.day} ${day.date}` });
    const real = day.sessions.filter((s) => !s.movedTo);
    const sessionsEl = $(panel, '[data-region="panel-sessions"]');
    renderSessions(sessionsEl, real);
    day.sessions.filter((s) => s.movedTo).forEach((s) => {
      const note = document.getElementById('tpl-tl-note').content.firstElementChild.cloneNode(true);
      note.textContent = `${s.title} moved to ${s.movedTo}`;
      sessionsEl.append(note);
    });
    if (!day.sessions.length) {
      const note = document.getElementById('tpl-tl-note').content.firstElementChild.cloneNode(true);
      note.textContent = week.planned ? 'Rest day' : 'Nothing planned';
      sessionsEl.append(note);
    }
  };
  $(root, '[data-action="close-panel"]').addEventListener('click', () => show(openAt));
  renderList(list, 'tpl-circle', week.days.map((d) => ({ ...d, letter: d.day.charAt(0) })), (el, d, i) => {
    const real = d.sessions.filter((s) => !s.movedTo && s.status !== 'skipped');
    const over = pastWeek || (todayAt >= 0 && i < todayAt);
    // The day's main session gives the colour: the first one still to do, else the first one done.
    const main = real.find((s) => s.status !== 'done' && s.kind !== 'mobility') ?? real.find((s) => s.status !== 'done')
      ?? real.find((s) => s.kind !== 'mobility') ?? real[0];
    const circle = $(el, '.timeline__circle');
    if (!main) circle.classList.add('is-rest');
    else {
      const allDone = real.every((s) => s.status === 'done');
      circle.classList.add(`timeline__circle--${main.kind}`, allDone ? 'is-done' : over ? 'is-missed' : 'is-planned');
      if (real.length > 1) circle.dataset.more = String(real.length);
    }
    if (d.today) el.classList.add('is-today');
    const doneCount = real.filter((s) => s.status === 'done').length;
    const button = $(el, 'button');
    button.setAttribute('aria-label', real.length
      ? `${d.day} ${d.date}: ${doneCount} of ${real.length} done` : `${d.day} ${d.date}: rest day`);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => show(i));
  });
  // Opened for one day (#/plan/0/thu): show it.
  const at = week.days.findIndex((d) => d.id === openDay);
  if (at >= 0) show(at);
}
