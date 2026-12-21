// Progress: each card answers "am I getting closer to what I asked for?" Redesign 2026-12-20: the overview shows
// the program's goals and four tiles; #/progress/<section> shows the cards behind one tile.
import { api } from '../api.js';
import { setCoachContext } from '../state.js';
import { renderBodyWeight } from '../components/body-weight.js';
import { $, fill, renderList } from '../utils/dom.js';

// The tile that measures the same thing as a program goal is marked.
const TILE_OF_TRACK = { vo2max: 'vo2', ftp: 'ftp' };

const STATUS = { reached: 'Reached', on_track: 'On track', behind: 'Behind' };

function goalStatus(pg) {
  if (pg.pct === null || pg.pct === undefined) return '';
  const to = pg.target !== null ? ` of the way to ${pg.target} ${pg.unit.replace(' (estimated max)', '')}` : '';
  return `${STATUS[pg.status] ?? ''} · ${pg.pct} %${to}`;
}

const SECTIONS = {
  strength: 'Strength', endurance: 'Endurance', consistency: 'Consistency', body: 'Body', muscles: 'Sets this week',
  review: 'Coach’s weekly check',
};
// Which of the small number tiles each screen shows.
const TILES_OF = { strength: ['strength'], endurance: ['vo2', 'ftp'] };

export async function init(root, params = []) {
  setCoachContext(root, { label: 'Progress', chips: [
    { label: 'How am I doing?', text: 'How am I doing against my goals?' },
    { label: 'Why is this lift flat?', text: 'Which of my lifts are stalled, and why?' },
    { label: 'What comes next?', text: 'What comes after my current program?' },
  ] });
  const section = SECTIONS[params[0]] ? params[0] : null;
  const [g, p, weeks, bw] = await Promise.all([api.getProgressGoals(), api.getProgress(), api.getActivityWeeks(),
    api.getBodyWeight().catch(() => ({ latest: null, entries: [] }))]);
  root.querySelectorAll('[data-home]').forEach((el) => { el.hidden = Boolean(section); });
  $(root, '[data-detail]').hidden = !section;
  root.querySelectorAll('[data-sec]').forEach((el) => { el.hidden = !section || !el.dataset.sec.split(' ').includes(section); });
  fill(root, { detailTitle: SECTIONS[section] ?? '' });
  showTiles(root, g, p, bw);

  // The program's goals first: each with its number now, where the app can measure it.
  const pgoals = g.programGoals ?? [];
  $(root, '[data-region="pgoals-card"]').hidden = Boolean(section) || !pgoals.length;
  renderList($(root, '[data-region="pgoals"]'), 'tpl-pgoal', pgoals.map((pg) => ({ ...pg, statusText: goalStatus(pg) })), (el, pg) => {
    $(el, '[data-region="now"]').hidden = !pg.now;
    // With a start, a target and a value: how far along, against how much of the program has passed.
    const way = pg.pct !== null && pg.pct !== undefined;
    $(el, '[data-region="way"]').hidden = !way;
    if (!way) return;
    el.classList.add(`pgoal--${pg.status}`);
    el.style.setProperty('--fill', `${Math.max(0, Math.min(100, pg.pct))}%`);
    el.style.setProperty('--expected', `${Math.max(0, Math.min(100, pg.expected))}%`);
    $(el, '.pgoal__bar').title = `The mark: ${pg.expected} % of the program has passed`;
  });
  const goalTiles = new Set(pgoals.map((pg) => TILE_OF_TRACK[pg.track]).filter(Boolean));

  renderBodyWeight($(root, '[data-region="body-weight"]'));

  renderList($(root, '[data-region="goals"]'), 'tpl-goal', g.goals.filter((x) => (TILES_OF[section] ?? []).includes(x.id)), (el, goal) => {
    if (goal.good) el.classList.add('is-good');
    if (goalTiles.has(goal.id)) el.classList.add('is-program-goal');
  });

  // One shared scale for all muscles, so bar lengths compare across groups. With a plan for the week a group's
  // box starts at the sets the plan has for it; a group the plan leaves out (planned 0) has no box.
  const hasBox = (m) => m.planned !== 0;
  const state = (m) => (!hasBox(m) ? 'free' : m.sets < m.min ? 'under' : m.sets > m.max ? 'over' : 'good');
  const scale = Math.max(1, ...g.muscles.map((m) => Math.max(m.sets, m.max))) + 1;
  const pct = (v) => `${((v / scale) * 100).toFixed(1)}%`;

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
  // The bars say it all; a line only when there is nothing to show yet.
  const anySets = g.muscles.some((m) => m.sets > 0);
  const fromPlan = g.muscles.some((m) => 'planned' in m);
  fill(root, {
    setsGoal: fromPlan ? 'Goal: the sets in your plan' : 'Goal: every bar in its box',
    focusNote: !g.muscles.length ? 'Ranges come with your first plan.' : !anySets ? 'No gym sets logged this week yet.' : '',
    consistency: g.consistency,
    reviewDate: p.review.date,
  });
  $(root, '[data-region="focus-note"]').hidden = !$(root, '[data-region="focus-note"]').textContent;

  // One line per week, newest first: what was done of what was planned (a planned day still to come counts as planned).
  const WEEK_NAMES = ['This week', 'Last week', '2 weeks ago', '3 weeks ago', '4 weeks ago', '5 weeks ago'];
  // Counted in days (the calendar gives each day its kinds): a day with anything done counts as done.
  const weeksDone = g.calendar.map((days) => {
    const kinds = days.map((d) => [d ?? []].flat().filter((k) => k !== 'moved'));
    const done = kinds.filter((k) => k.some((x) => !['planned', 'missed'].includes(x))).length;
    return { done, total: kinds.filter((k) => k.length).length };
  }).reverse();
  renderList($(root, '[data-region="cons-weeks"]'), 'tpl-cons-week', weeksDone.map((w, i) => ({
    ...w, label: WEEK_NAMES[i] ?? '', count: w.total ? `${w.done} of ${w.total} days` : "Nothing planned",
  })), (el, w) => {
    $(el, '.pbar__fill').style.width = `${w.total ? Math.round((w.done / w.total) * 100) : w.done ? 100 : 0}%`;
  });

  renderEndurance(root, g.endurance ?? { trends: [], weeks: [] });

  // The weekly check only shows once there is one.
  if (section === 'review' && !p.review.points.length) {
    renderList($(root, '[data-region="review"]'), 'tpl-goal-point', [{ text: 'No weekly check yet. The coach writes one on Sunday evening for the week that ends.' }]);
    return;
  }
  renderList($(root, '[data-region="review"]'), 'tpl-goal-point', p.review.points.map((text) => ({ text })));

  // The last three workouts; "See all" opens the full history (Activities).
  const past = weeks.flatMap((w) => w.items.map((it) => ({ ...it, when: `${it.when}${w.label === 'This week' ? '' : `, ${w.label.toLowerCase()}`}` }))).slice(0, 3);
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

// The four tiles of the overview: one number each and a short line; the screen behind has the details.
function showTiles(root, g, p, bw) {
  const tile = (id) => g.goals.find((x) => x.id === id);
  const strength = tile('strength');
  const vo2 = tile('vo2');
  const ftp = tile('ftp');
  const endurance = vo2 ?? ftp;
  const [consistencyMain, ...consistencyRest] = (g.consistency || '').split(' in ');
  const anySets = g.muscles.some((m) => m.sets > 0);
  const inBox = g.muscles.filter((m) => m.planned !== 0 && m.sets >= m.min && m.sets <= m.max).length;
  const boxed = g.muscles.filter((m) => m.planned !== 0).length;
  fill(root, {
    strengthValue: strength ? strength.value : '–',
    strengthNote: strength ? [strength.change, strength.unit].filter(Boolean).join(' · ') : 'Shows after a few gym sessions',
    enduranceValue: endurance ? `${endurance.value} ${endurance.label === 'VO2max' ? 'VO2max' : endurance.unit}` : '–',
    enduranceNote: endurance ? [endurance.change, ftp && vo2 ? `FTP ${ftp.value} ${ftp.unit}` : ''].filter(Boolean).join(' · ') : 'Shows with recorded workouts',
    consistencyValue: consistencyMain || '–',
    consistencyNote: consistencyRest.length ? `in ${consistencyRest.join(' in ')}` : 'sessions done',
    bodyValue: bw.latest ? `${Number.isInteger(bw.latest.kg) ? bw.latest.kg : bw.latest.kg.toFixed(1)} kg` : '–',
    bodyNote: bw.latest ? (bw.latest.change || bw.latest.label) : 'Optional: add your weight',
    musclesNote: !g.muscles.length ? 'Comes with your first plan' : !anySets ? 'No gym sets logged yet'
      : boxed ? `${inBox} of ${boxed} muscle groups in range` : 'Sets per muscle group',
    reviewNote: p.review.points.length ? p.review.date : 'Comes on Sunday evening',
  });
  root.querySelectorAll('[data-tile]').forEach((el) => el.classList.toggle('is-good',
    { strength: strength?.good, endurance: endurance?.good }[el.dataset.tile] ?? false));
}
