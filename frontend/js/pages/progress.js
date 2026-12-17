// Progress: each card answers "am I getting closer to what I asked for?"
import { api } from '../api.js';
import { renderBodyWeight } from '../components/body-weight.js';
import { renderMuscleMap } from '../components/muscle-map.js';
import { $, fill, renderList } from '../utils/dom.js';

// Muscle groups in the plan → muscle names on the map.
const MAP_MUSCLES = {
  Core: ['abdominals', 'obliques', 'lower back'], Neck: ['neck', 'traps'], Quads: ['quadriceps'], Hamstrings: ['hamstrings'],
  Glutes: ['glutes', 'abductors'], 'Upper back': ['middle back', 'lats'], Chest: ['chest'], Shoulders: ['shoulders'],
  Arms: ['biceps', 'triceps', 'forearms'],
};

export async function init(root) {
  const [g, p, weeks] = await Promise.all([api.getProgressGoals(), api.getProgress(), api.getActivityWeeks()]);

  renderBodyWeight($(root, '[data-region="body-weight"]'));

  renderList($(root, '[data-region="goals"]'), 'tpl-goal', g.goals, (el, goal) => {
    if (goal.good) el.classList.add('is-good');
  });

  // One shared scale for all muscles, so bar lengths compare across groups. With a plan for the week a group's
  // box starts at the sets the plan has for it; a group the plan leaves out (planned 0) has no box.
  const hasBox = (m) => m.planned !== 0;
  const state = (m) => (!hasBox(m) ? 'free' : m.sets < m.min ? 'under' : m.sets > m.max ? 'over' : 'good');
  const scale = Math.max(1, ...g.muscles.map((m) => Math.max(m.sets, m.max))) + 1;
  const pct = (v) => `${((v / scale) * 100).toFixed(1)}%`;

  // Week figure: each muscle in the colour of its group's goal status (below, in range, over).
  const status = {};
  g.muscles.forEach((m) => {
    if (!m.sets || !hasBox(m)) return; // not trained yet, or no target: the muscle stays uncoloured
    (MAP_MUSCLES[m.label] ?? []).forEach((mu) => { status[mu] = state(m); });
  });
  renderMuscleMap($(root, '[data-region="week-map"]'), { status });
  renderList($(root, '[data-region="muscles"]'), 'tpl-muscle-bar', g.muscles.map((m) => ({ ...m })), (el, m) => {
    el.style.setProperty('--fill', pct(m.sets));
    el.style.setProperty('--min', pct(m.min));
    el.style.setProperty('--max', pct(m.max));
    el.title = hasBox(m) ? `${m.label}: ${m.sets} sets done, goal ${m.min}–${m.max} this week`
      : `${m.label}: ${m.sets} sets done, not in this week's plan`;
    const st = state(m);
    if (st === 'free') el.classList.add('is-free');
    else if (m.sets && st === 'under') el.classList.add('is-under');
    else if (st === 'over') el.classList.add('is-over');
    if (m.focus) el.classList.add('is-focus');
  });
  // One short line: the bars already show each muscle group.
  const targeted = g.muscles.filter(hasBox);
  const inRange = targeted.filter((m) => state(m) === 'good').length;
  const overCount = targeted.filter((m) => state(m) === 'over').length;
  const anySets = g.muscles.some((m) => m.sets > 0);
  const fromPlan = g.muscles.some((m) => 'planned' in m);
  fill(root, {
    setsGoal: fromPlan ? 'Goal: the sets in your plan' : 'Goal: every bar in its box',
    focusNote: !g.muscles.length ? 'Ranges come with your first plan.'
      : !anySets ? 'No gym sets logged this week yet.'
        : `${inRange} of ${targeted.length} muscle groups in range${overCount ? ` · ${overCount} over` : ''}.`,
    consistency: g.consistency,
    reviewDate: p.review.date,
  });

  // A day can hold several sessions (e.g. gym plus stretching): each gets its own slice of the cell.
  const LABEL = { strength: 'gym', endurance: 'endurance', mobility: 'stretching', other: 'your sport', planned: 'planned', missed: 'missed', moved: 'moved' };
  renderList($(root, '[data-region="calendar"]'), 'tpl-cal-day', g.calendar.flat().map((day) => ({ kinds: [day ?? []].flat() })), (el, d) => {
    if (!d.kinds.length) { el.classList.add('goals__day--rest'); el.title = 'rest'; return; }
    el.classList.add('goals__day--split');
    d.kinds.forEach((kind) => {
      const part = document.createElement('span');
      part.className = `goals__day-part goals__day--${kind}`;
      el.append(part);
    });
    el.title = d.kinds.map((k) => LABEL[k] ?? k).join(' + ');
  });

  renderEndurance(root, g.endurance ?? { trends: [], weeks: [] });

  // The weekly check only shows once there is one.
  $(root, '[data-region="review-card"]').hidden = !p.review.points.length;
  renderList($(root, '[data-region="review"]'), 'tpl-goal-point', p.review.points.map((text) => ({ text })));

  // The last few workouts; "See all" opens the full history.
  const past = weeks.flatMap((w) => w.items.map((it) => ({ ...it, when: `${it.when}${w.label === 'This week' ? '' : `, ${w.label.toLowerCase()}`}` }))).slice(0, 5);
  $(root, '[data-region="past-empty"]').hidden = past.length > 0;
  renderList($(root, '[data-region="past"]'), 'tpl-past', past, (el, it) => {
    el.firstElementChild.classList.add(`goals__past-item--${it.kind}`);
    if (it.href) el.firstElementChild.href = it.href;
  });
}

// Endurance: one line per kind of workout with its last value, the change and a small line of its points;
// below it easy / moderate / hard minutes of the last four weeks.
function renderEndurance(root, e) {
  $(root, '[data-region="trends-empty"]').hidden = e.trends.length > 0;
  renderList($(root, '[data-region="trends"]'), 'tpl-etrend', e.trends, (el, t) => {
    el.classList.add(`is-${t.status}`);
    const lo = Math.min(...t.points), hi = Math.max(...t.points);
    const span = hi - lo || 1;
    const pts = t.points.map((v, i) => {
      const x = t.points.length > 1 ? (i / (t.points.length - 1)) * 100 : 50;
      const up = t.lowerBetter ? (hi - v) / span : (v - lo) / span; // up always means better
      return `${x.toFixed(1)},${(29 - up * 26).toFixed(1)}`;
    });
    el.querySelector('polyline').setAttribute('points', pts.join(' '));
  });
  const weeks = e.weeks ?? [];
  $(root, '[data-region="eweeks"]').hidden = !weeks.length;
  const most = Math.max(...weeks.map((w) => w.easy + w.moderate + w.hard), 1);
  renderList($(root, '[data-region="eweek-list"]'), 'tpl-eweek',
    weeks.map((w) => ({ ...w, time: `${w.easy} / ${w.moderate} / ${w.hard} min` })), (el, w) => {
      el.querySelectorAll('.eweeks__part').forEach((part, i) => {
        part.style.setProperty('--share', `${([w.easy, w.moderate, w.hard][i] / most) * 100}%`);
      });
    });
}
