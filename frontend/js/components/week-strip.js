// The weeks on Training side by side (the owner, 2026-12-26): a finger pushes the row of seven circles on to the weeks
// before and after, one week at a time; the rest of the page stays. The browser scrolls (css/pages/today.css), this
// module only fills the weeks near the one in view and shows the day that is open below. "Today" leads back.
import { api } from '../api.js';
import { addNote, dayBlock, isList, notesOf, onDay, renderCircles, weekDays, workoutsOf } from './week.js';
import { openBlock } from './week-list.js';
import { unfold } from './unfold.js';
import { $, clone, fill } from '../utils/dom.js';
import { wide } from '../utils/wide.js';

const FURTHEST = 26; // weeks, each way
const NEAR = 2; // weeks on both sides that are ready before a finger asks for them
const FRESH_MS = 60000;
// This long without a movement is standing still: a moment in browsers without `scrollend`, else only in case it gets lost.
const REST_MS = 'onscrollend' in window ? 1000 : 120;
const still = matchMedia('(prefers-reduced-motion: reduce)');

let changes = 0; // counts what was saved: a week loaded before that is asked for again
window.addEventListener('sport:changed', () => { changes += 1; });

const plusDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d + n); };
const two = (n) => String(n).padStart(2, '0');
const isoOf = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const monthOf = (date) => date.toLocaleDateString('en-GB', { month: 'long' }).slice(0, 3);

// A week that is still on its way: its dates, nothing on them.
function emptyWeek(thisMonday, offset) {
  const dates = Array.from({ length: 7 }, (_, i) => plusDays(thisMonday, offset * 7 + i));
  const [first, last] = [dates[0], dates[6]];
  const month = first.getMonth() === last.getMonth() ? '' : ` ${monthOf(first)}`;
  return {
    waiting: true, offset, label: `${first.getDate()}${month} – ${last.getDate()} ${monthOf(last)}`,
    days: dates.map((date) => ({
      id: '', day: date.toLocaleDateString('en-GB', { weekday: 'short' }), date: String(date.getDate()), iso: isoOf(date), sessions: [],
    })),
  };
}

// The count comes from the backend, so Training and Plan always say the same.
function headOf(week, failed) {
  const { offset, block, count, label } = week;
  const inProgram = block && !block.past ? `Week ${block.week} of ${block.weeks}` : '';
  if (offset === 0 && week.anyDay && count.total) return { name: inProgram || 'This week', about: count.done < count.total ? `${count.total - count.done} still to do` : 'All done' };
  if (offset === 0) return { name: inProgram || 'This week', about: count.total ? `${count.done} of ${count.total} done` : 'Nothing planned yet' };
  const name = inProgram || { '-1': 'Last week', 1: 'Next week' }[offset] || label;
  const about = [name === label ? '' : label, failed ? 'No connection' : offset < 0 && count?.total ? `${count.done} of ${count.total}` : '', week.anyDay && offset > 0 && count?.total ? workoutsOf(count.total) : ''];
  return { name, about: about.filter(Boolean).join(' · ') };
}

const listOf = (week) => Object.assign(document.createElement('ol'), { className: 'timeline__days card folds' }).appendChild(openBlock(week)).parentElement;

// strip: the list the weeks go into; panel: where an opened day shows; given: this week and next week (or null);
// openDay: the day of this week that is open from the start ("wed"). Returns the page's keeper (router.js).
export function weekStrip(strip, panel, given, openDay) {
  const now = given[0];
  const first = -Math.min(FURTHEST, now.behind ?? 0);
  const last = Math.min(FURTHEST, Math.max(1, now.ahead ?? 0));
  const weeks = new Map(); // offset -> { week, changes, at, failed, asking }
  let at = 0; // the week in view
  let open = now.days.findIndex((d) => d.id === openDay); // the weekday open below, -1: none
  let moving = false;
  let timer = 0;
  let waiting = []; // who wants to know when it stands still

  strip.replaceChildren(...Array.from({ length: last - first + 1 }, (_, i) => {
    const el = document.createElement('li');
    el.className = 'week-strip__week';
    el.classList.toggle('is-now', i + first === 0);
    return el;
  }));

  const draw = (offset) => {
    const { week, failed } = weeks.get(offset);
    const el = strip.children[offset - first];
    const inside = fill(clone('tpl-wk-slide'), headOf(week, failed));
    renderCircles($(inside, '[data-region="circles"]'), week, (i) => { open = open === i ? -1 : i; showDay(); });
    $(inside, '[data-action="this-week"]').addEventListener('click', home);
    el.classList.toggle('is-waiting', Boolean(week.waiting));
    el.setAttribute('aria-label', week.label);
    el.replaceChildren(inside);
    mark(el, offset - first);
  };
  const mark = (el, i) => {
    const list = weeks.has(i + first) && isList(weeks.get(i + first).week); // its circles are workouts, not days
    el.querySelectorAll('.timeline__circle-btn').forEach((b, day) => b.setAttribute('aria-pressed', String(!list && day === open)));
  };

  // The open weekday of the week in view. Moving on to another week keeps the weekday, so nothing folds away.
  const showDay = () => {
    [...strip.children].forEach(mark);
    const { week, failed } = weeks.get(at);
    if (open < 0 && wide.matches) { // room for all of it: the whole week, day by day
      if (week.waiting && !failed) return; // the week before stays until this one is there
      const days = Object.assign(document.createElement('ol'), { className: 'timeline__days' });
      if (failed) addNote(days, 'No connection');
      else weekDays(days, week, { brief: true });
      unfold(panel, true, () => panel.replaceChildren(days));
      return;
    }
    if (open >= 0 && isList(week)) { unfold(panel, true, () => panel.replaceChildren(listOf(week))); return; }
    if (open < 0) { unfold(panel, false, () => panel.replaceChildren()); return; }
    const day = week.days[open];
    const real = onDay(day);
    const notes = notesOf(day);
    if (week.waiting) notes.push(failed ? 'No connection' : 'Loading …');
    else if (!real.length && !notes.length) notes.push(!week.planned ? 'Nothing planned' : !week.anyDay ? 'Rest day' : day.iso < isoOf(new Date()) ? 'Nothing done' : 'Nothing yet');
    const block = dayBlock(day, real, { notes, label: day.today ? `Today, ${day.day} ${day.date}` : `${day.day} ${at ? `${day.date} ${monthOf(plusDays(day.iso, 0))}` : day.date}` });
    unfold(panel, true, () => panel.replaceChildren(block));
  };

  // Below the circles there is something to draw again when the week in view changes.
  const shows = () => open >= 0 || wide.matches;
  // A mouse has no finger to push the weeks with: two arrows on a wide screen.
  const arrows = [[-1, 'week-back'], [1, 'week-on']].map(([way, action]) => {
    const button = $(strip.parentElement, `[data-action="${action}"]`);
    button.addEventListener('click', () => strip.scrollTo({ left: strip.clientWidth * (at + way - first), behavior: still.matches ? 'auto' : 'smooth' }));
    return { button, way };
  });
  const showArrows = () => arrows.forEach(({ button, way }) => { button.disabled = at + way < first || at + way > last; });

  const put = (offset, week) => {
    const before = weeks.get(offset);
    weeks.set(offset, { week, changes, at: Date.now(), failed: false });
    if (before && JSON.stringify(before.week) === JSON.stringify(week)) return;
    draw(offset);
    if (offset === at && shows()) showDay();
  };
  const ask = async (offset) => {
    const entry = weeks.get(offset);
    if (entry.asking || (!entry.failed && !entry.week.waiting && entry.changes === changes && Date.now() - entry.at < FRESH_MS)) return;
    entry.asking = true;
    const asked = changes;
    try {
      put(offset, await api.getWeek(offset));
      weeks.get(offset).changes = asked;
    } catch {
      entry.asking = false;
      if (!entry.week.waiting || entry.failed) return; // what is there stays
      entry.failed = true;
      draw(offset);
      if (offset === at && shows()) showDay();
    }
  };
  // The weeks around the one in view get their circles, and with `load` what is on them, the one in view first.
  const fillNear = (load) => {
    const near = Array.from({ length: NEAR * 2 + 1 }, (_, i) => at + i - NEAR).filter((o) => o >= first && o <= last)
      .sort((a, b) => Math.abs(a - at) - Math.abs(b - at));
    near.forEach((o) => {
      if (weeks.has(o)) return;
      weeks.set(o, { week: emptyWeek(now.weekStart, o), changes: -1, at: 0, failed: false });
      draw(o);
    });
    if (load) near.filter((o) => o !== 0).forEach(ask); // this week belongs to the page, which looks after it itself
  };

  const place = () => { strip.scrollLeft = strip.clientWidth * (at - first); };
  const rests = () => {
    clearTimeout(timer);
    moving = false;
    const width = strip.clientWidth;
    if (width) { // not while it is out of the page
      const seen = Math.min(last, Math.max(first, Math.round(strip.scrollLeft / width) + first));
      if (seen !== at) {
        at = seen;
        fillNear(true);
        showArrows();
        if (shows()) showDay();
      }
    }
    waiting.splice(0).forEach((done) => done());
  };
  strip.addEventListener('scroll', () => {
    moving = true;
    clearTimeout(timer);
    timer = setTimeout(rests, REST_MS);
  }, { passive: true });
  strip.addEventListener('scrollend', rests);

  function home() {
    if (at === 0) return;
    if (open >= 0) open = now.days.findIndex((d) => d.today);
    // From far away only the last bit is a movement: the weeks between are not drawn.
    if (Math.abs(at) > NEAR) strip.scrollLeft = strip.clientWidth * (Math.sign(at) * NEAR - first);
    strip.scrollTo({ left: strip.clientWidth * -first, behavior: still.matches ? 'auto' : 'smooth' });
  }

  given.forEach((week, offset) => { if (week) weeks.set(offset, { week, changes, at: Date.now(), failed: false }); });
  weeks.forEach((_, offset) => draw(offset));
  fillNear(false);
  showDay();
  showArrows();
  place();

  return {
    monday: now.weekStart,
    get state() { return { at, open, weeks }; },
    attached: place,
    still: () => fillNear(true),
    home,
    atRest: () => (moving ? new Promise((resolve) => { waiting.push(resolve); }) : Promise.resolve()),
    takeOver(before) {
      if (before.monday !== now.weekStart) return;
      const was = before.state;
      was.weeks.forEach((entry, offset) => {
        if (offset < first || offset > last || (weeks.has(offset) && !weeks.get(offset).week.waiting)) return;
        weeks.set(offset, { ...entry, asking: false });
        draw(offset);
      });
      at = Math.min(last, Math.max(first, was.at));
      open = was.open;
      fillNear(false);
      showDay();
      showArrows();
      place();
    },
  };
}
