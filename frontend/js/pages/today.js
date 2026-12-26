// Training (redesign 2026-12-21, Today and the week in one page): the week as seven circles (the other weeks to its left and right), the one next session
// of any kind as a hero card with a moving picture of its sport (the user's own activity on a day without training, or what to do to get a plan), then the next two; what is
// inside a session and the rest of the week fold open. The check-ins are chips in the coach's card (components/checkins.js).
import { api } from '../api.js';
import { getActive, elapsed } from '../active-session.js';
import { setCoachContext, state } from '../state.js';
import { showToast } from '../components/toast.js';
import { openAddToWeek } from '../components/add-to-week.js';
import { checkinChips } from '../components/checkins.js';
import { holdForMenu, menuButton } from '../components/workout-menu.js';
import { startPlan, waitForPlan } from '../components/plan-job.js';
import { scene, sportArt } from '../components/sport-art.js';
import { birdInto, renderSteps } from '../components/states.js';
import { $, fill, renderList } from '../utils/dom.js';
import { isOpen, loadWeekTemplates } from '../components/week.js';
import { weekStrip } from '../components/week-strip.js';
import { formatDuration, formatDay, KIND_LABEL, setupHint, startLink, targetText } from '../utils/format.js';
import { gymHint } from '../utils/equipment.js';
import { setIcon } from '../utils/kind-icon.js';

const KIND_ORDER = { strength: 0, endurance: 1, mobility: 2 };
// Today's gym or stretching session starts right from the card (the owner, 2026-12-22); a look at it, and changing it,
// is Change among its exercises. One of a later day opens that look (#/preview), with its own Start button.
const START = { strength: 'Start session', mobility: 'Start stretching' };
const OPEN = { strength: 'Open session', mobility: 'Open stretching', endurance: 'Open workout' };
const open = (s) => s.status === 'today' || s.status === 'planned';
const byKind = (x, y) => (KIND_ORDER[x.kind] ?? 3) - (KIND_ORDER[y.kind] ?? 3);
// Shows the screen again from fresh data (after planning finished) without leaving it.
const refresh = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

export async function init(root, params = []) {
  const [week, nextWeek] = await Promise.all([api.getWeek(), api.getWeek(1).catch(() => null), loadWeekTemplates()]);
  const card = $(root, '.focus__next');
  const start = $(root, '[data-region="start"]');
  const look = $(root, '[data-region="look"]');
  const planButton = $(root, '[data-action="plan"]');
  const alive = () => document.body.contains(card);
  $(root, '[data-action="add"]').addEventListener('click', () => openAddToWeek());

  // The next thing to do: today's open session (gym before endurance before stretching), else the next one this week.
  const todayAt = Math.max(0, week.days.findIndex((d) => d.today));
  let next = null;
  let nextDay = null;
  for (const day of week.days.slice(todayAt)) {
    next = day.sessions.filter((s) => s.detail && open(s)).sort(byKind)[0] ?? null;
    if (next) { nextDay = day; break; }
  }
  // One that is running comes before everything: the card's button leads back to it.
  const active = getActive();
  const runningDay = active && week.days.find((d) => d.sessions.some((s) => s.id === active.id));
  if (runningDay) { nextDay = runningDay; next = runningDay.sessions.find((s) => s.id === active.id); }
  const doneToday = week.days[todayAt].sessions.filter((s) => s.detail && s.status === 'done').sort(byKind)[0];
  // No training left today, but a class or a sport of the user's own: the card shows that, with nothing to start.
  const own = nextDay?.today || runningDay ? null : week.days[todayAt].sessions.find((s) => s.kind === 'other' && !s.detail && open(s));
  const shown = own ?? next ?? doneToday ?? null;
  const isWorkout = shown?.detail === 'workout';
  const detail = !shown?.detail ? null : isWorkout ? await api.getWorkout(shown.id) : await api.getSession(shown.id);

  const now = new Date();
  const outOfDate = week.stale && week.canPlan; // without the coach there is nothing to plan again
  fill(root, {
    date: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }),
    // Only news belongs here; the program's split is on Your program.
    weekNote: !outOfDate ? '' : week.askCoach ? 'Something changed since your program was made. See Plan.'
      : `${gymHint(week) || 'Your goal or week changed since this plan was made.'} Plan again under Plan.`,
  });
  $(root, '[data-field="weekNote"]').hidden = !outOfDate;
  // The weeks stay where they were pushed to when the page is built again (router.js).
  root.keeper = weekStrip($(root, '[data-region="weeks"]'), $(root, '[data-region="panel"]'), [week, nextWeek], params[0]);
  showUpNext(root, week, nextWeek, shown);

  const lines = $(root, '[data-region="list"]');

  // What the big card says when there is no session to show: { tag, title, summary, link: [label, href], plan: label }
  const manual = state.aiMode === 'manual';
  // What kind of training the card is about: the theme Flock gives each its bird (css/themes/flock.css).
  card.dataset.kind = 'rest';
  // The picture on top of the card: a movement of components/sport-art.js, or none.
  const showPicture = (name) => {
    const slot = $(root, '[data-region="art"]');
    card.classList.toggle('has-art', Boolean(name));
    slot.hidden = !name;
    if (name) sportArt(slot, name);
    else slot.replaceChildren();
  };
  const say = ({ tag, title, summary, link, plan, bird }) => {
    const tagEl = $(root, '[data-region="next-tag"]');
    tagEl.textContent = tag;
    tagEl.className = 'tag tag--neutral';
    fill(card, { meta: '', title, summary });
    start.hidden = !link;
    if (link) [start.textContent, start.href] = link;
    planButton.hidden = !plan;
    if (plan) planButton.textContent = plan;
    showPicture(bird ? null : 'rest');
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
    showPicture(null);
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
  } else if (own) {
    card.dataset.kind = 'other';
    showPicture(scene(own));
    const tagEl = $(root, '[data-region="next-tag"]');
    tagEl.className = 'tag tag--other';
    tagEl.textContent = 'Today';
    fill(card, { meta: '', title: own.title, summary: [own.note, own.minutes && formatDuration(own.minutes)].filter(Boolean).join(' · ') });
    start.hidden = true;
    planButton.hidden = true;
  } else {
    const isDone = shown.status === 'done';
    card.dataset.kind = shown.kind;
    showPicture(isDone ? 'done' : scene({ kind: shown.kind, sport: detail.sport, title: detail.title, exercises: detail.exercises }));
    const kind = KIND_LABEL[shown.kind] ?? 'Session';
    const tagEl = $(root, '[data-region="next-tag"]');
    tagEl.className = `tag tag--${shown.kind}`;
    tagEl.textContent = isDone ? `Done · ${kind}` : nextDay?.today ? 'Today' : nextDay.day;
    const inside = isWorkout ? [detail.steps.length, 'step'] : [detail.exercises.length, shown.kind === 'mobility' ? 'stretch' : 'exercise'];
    fill(card, {
      meta: formatDuration(detail.minutes),
      title: detail.title,
      count: `${inside[0]} ${inside[1]}${inside[0] === 1 ? '' : inside[1] === 'stretch' ? 'es' : 's'}`,
      why: detail.summary,
    });
    $(root, '[data-field="summary"]').hidden = true;
    $(root, '[data-field="why"]').hidden = !detail.summary;
    $(root, '[data-region="inside"]').hidden = !inside[0];
    renderList(lines, 'tpl-next-line', isWorkout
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

  // The "⋯" and holding the card down open the menu of what it shows, like holding a row does.
  if (shown && !running && !startsLater && active?.id !== shown.id) {
    const iso = own ? week.days[todayAt].iso : nextDay?.iso;
    holdForMenu(card, shown, iso, { skip: 'a, button, summary, .fold__body' });
    menuButton($(root, '[data-action="menu"]'), shown, iso);
  }

  // A running session (gym or stretching) shows here as Resume, with its running time, instead of a floating bar.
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
    { label: 'Less time this week', text: 'I have less time this week. Fit my training into: ' },
    { label: 'How is my week going?', text: 'How is my week going so far?' },
  ] });
}

// The next two sessions as one-line rows; the rest of the week opens below them. Next week is on Plan: only its first
// session shows here once this week has nothing left.
function showUpNext(root, week, nextWeek, shown) {
  const todayAt = Math.max(0, week.days.findIndex((d) => d.today));
  const of = (days) => days.flatMap((d) => d.sessions.filter((s) => isOpen(s) && s.id !== shown?.id).map((s) => ({
    ...s, iso: d.iso, dayLabel: d.today ? 'Today' : d.day, time: s.minutes ? formatDuration(s.minutes) : '',
  })));
  let rows = of(week.days.slice(todayAt));
  if (!rows.length && nextWeek?.planned) rows = of(nextWeek.days).slice(0, 1).map((s) => ({ ...s, time: 'Next week' }));
  const draw = (box, list) => renderList(box, 'tpl-next-row', list, (el, s) => {
    $(el, '.kind').classList.add(`kind--${s.kind}`);
    setIcon($(el, '.kind'), s);
    el.href = s.detail ? `#/${s.detail === 'session' ? 'preview' : s.detail}/${s.id}` : '#/plan';
    holdForMenu(el, s, s.iso);
  });
  draw($(root, '[data-region="upnext-list"]'), rows.slice(0, 2));
  draw($(root, '[data-region="later-list"]'), rows.slice(2));
  $(root, '[data-region="later"]').hidden = rows.length <= 2;
  fill(root, { laterTitle: `${rows.length - 2} more this week` });
  $(root, '[data-region="upnext"]').hidden = !rows.length;
}
