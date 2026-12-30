// Progress: each card answers "am I getting closer to what I asked for?" The overview shows the program's goals, four
// tiles (icon, number, curve) and the weekly check; #/progress/<section> shows the cards behind one tile. Look of 2026-12-22: curves in the colour of
// their area, goals as a way from A to B, rings and a named body map for the week's sets.
import { api } from '../api.js';
import { setCoachContext } from '../state.js';
import { renderBodyWeight } from '../components/body-weight.js';
import { bars, renderLines, spark } from '../components/lines.js';
import { showEmpty } from '../components/states.js';
import { renderNamedWeek } from '../components/named-map.js';
import { replaceWith } from '../router.js';
import { setIcon } from '../utils/kind-icon.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';

const STATUS = { reached: 'Reached', on_track: 'On track', behind: 'Behind' };
const SECTIONS = {
  strength: 'Strength', endurance: 'Endurance', consistency: 'Consistency', body: 'Body',
};
const OLD = { muscles: '#/progress/strength', review: '#/progress' }; // screens of their own until 2026-12-22
// The unit after a goal's number; ml/kg/min says nothing next to "VO2max".
const UNIT = { kg: ' kg', 'kg (estimated max)': ' kg', W: ' W' };
const number = (n) => String(Math.round(n * 10) / 10);
const clamp = (n) => `${Math.max(0, Math.min(100, n))}%`;

export async function init(root, params = []) {
  setCoachContext(root, 'Progress');
  if (OLD[params[0]]) { replaceWith(OLD[params[0]]); return; }
  const section = SECTIONS[params[0]] ? params[0] : null;
  const [g, p, weeks, bw] = await Promise.all([api.getProgressGoals(), api.getProgress(), api.getActivityWeeks(),
    api.getBodyWeight().catch(() => ({ latest: null, entries: [] }))]);
  $$(root, '[data-home]').forEach((el) => { el.hidden = Boolean(section); });
  $(root, '[data-detail]').hidden = !section;
  $$(root, '[data-sec]').forEach((el) => { el.hidden = !section || !el.dataset.sec.split(' ').includes(section); });
  fill(root, { detailTitle: SECTIONS[section] ?? '' });

  if (!section) {
    showGoals(root, g.programGoals ?? []);
    showTiles(root, g, p, bw);
    // Nothing done yet: the bird instead of dashes. Body stays, it is the way to add a weight.
    const nothing = !g.lifts.length && !g.goals.length && !g.endurance?.trends?.length && !g.weeks.some((w) => w.done)
      && !weeks.some((w) => w.items.length);
    const empty = $(root, '[data-region="empty"]');
    empty.hidden = true; // [data-home] was shown above
    if (nothing) {
      await showEmpty(empty, { title: 'Your first session starts it all', text: 'After that you see here what changes.', link: ['Go to Training', '#/today'] });
      $$(root, '.goals__tile:not([data-tile="body"])').forEach((el) => { el.hidden = true; });
      $(root, '[data-tile="body"]').classList.add('is-alone');
    }
  }
  if (section === 'strength') { await showMuscles(root, g.muscles); await showLifts(root, g.lifts); }
  if (section === 'endurance') await showEndurance(root, g);
  if (section === 'consistency') { showWeeks(root, g); showPast(root, weeks); }
  if (section === 'body') await renderBodyWeight($(root, '[data-region="body-weight"]'));
}

// The program's goals: where you stand and the target, on a bar filled to you with a mark for the time passed. A
// goal that is behind has the bar in the warning colour and says so. A goal the app can't place on such a way shows its last value.
function showGoals(root, goals) {
  $(root, '[data-region="pgoals-card"]').hidden = !goals.length;
  renderList($(root, '[data-region="pgoals"]'), 'tpl-pgoal', goals.map((pg) => {
    const unit = UNIT[pg.unit] ?? '';
    const target = pg.target !== null && pg.target !== undefined ? `/ ${number(pg.target)}${unit}` : '';
    return { goal: pg.goal, statusText: STATUS[pg.status] ?? '', targetText: target,
      nowText: typeof pg.value === 'number' ? `${number(pg.value)}${target ? '' : unit}` : target ? '–' : '' };
  }), (el, _, i) => {
    const pg = goals[i];
    const way = pg.pct !== null && pg.pct !== undefined;
    $(el, '[data-region="way"]').hidden = !way;
    $(el, '[data-region="behind"]').hidden = pg.status !== 'behind';
    if (!way) return;
    const kind = { exercise: 'strength', vo2max: 'endurance', ftp: 'endurance' }[pg.track];
    if (kind) el.classList.add(`pgoal--${kind}`);
    el.classList.add(`pgoal--${pg.status}`);
    el.style.setProperty('--fill', clamp(pg.pct));
    el.style.setProperty('--expected', clamp(pg.expected));
    $(el, '[data-region="way"]').title = `The mark: ${pg.expected} % of the program has passed`;
  });
}

// The four tiles of the overview: one number and its curve; only a tile without a number says what it needs.
function showTiles(root, g, p, bw) {
  const tile = (id) => g.goals.find((x) => x.id === id);
  const strength = tile('strength');
  const endurance = tile('vo2') ?? tile('ftp');
  const trend = g.endurance?.trends?.[0];
  const gained = strength ? Math.round(Number(strength.value) - 100) : 0;
  const [doneText] = (g.consistency || '').split(' in ');
  fill(root, {
    strengthValue: strength ? `${gained > 0 ? '+' : gained < 0 ? '−' : ''}${Math.abs(gained)} %` : '–',
    strengthNote: strength ? '' : 'After a few gym sessions',
    enduranceValue: endurance ? endurance.value : trend ? trend.value : '–',
    enduranceNote: endurance || trend ? '' : 'With recorded workouts',
    consistencyValue: g.streak >= 2 ? `${g.streak} weeks` : doneText || '–',
    bodyValue: bw.latest ? `${number(bw.latest.kg)} kg` : '–',
    bodyNote: bw.latest ? '' : 'Add your weight',
    reviewNote: p.review.points.length ? p.review.date.replace('Weekly check, ', '') : '',
  });
  const line = (id, values, options) => {
    if (values.length > 1) $(root, `[data-region="${id}-spark"]`).append(spark(values, options));
  };
  line('strength', (strength?.points ?? []).map((x) => x.value));
  if (endurance) line('endurance', endurance.points.map((x) => x.value));
  else if (trend) line('endurance', trend.points, { lowerBetter: trend.lowerBetter });
  const weeksDone = g.weeks.slice(0, -1).filter((w) => w.planned).map((w) => w.done / w.planned);
  if (weeksDone.length > 1) $(root, '[data-region="consistency-spark"]').append(bars(weeksDone));
  line('body', [...bw.entries].reverse().map((e) => e.kg));

  const points = p.review.points.length ? p.review.points : ['The coach writes one on Sunday evening for the week that ends.'];
  renderList($(root, '[data-region="review"]'), 'tpl-goal-point', points.map((text) => ({ text })));
}

// The week's sets against the plan: the body map with names, fuller the closer to it, and a ring for every group with a
// target. What was trained without one is only coloured on the map (the owner, 2026-12-30: a ring is there to be filled).
async function showMuscles(root, muscles) {
  const goal = (m) => m.planned ?? m.min;
  const done = (m) => m.sets >= goal(m);
  fill(root, {
    focusNote: !muscles.length ? 'Comes with your first plan.' : !muscles.some((m) => m.sets) ? 'No gym sets logged this week yet.' : '',
  });
  const note = $(root, '[data-region="focus-note"]');
  note.hidden = !note.textContent;
  $(root, '[data-region="week-map"]').hidden = !muscles.length;
  if (muscles.length) {
    await renderNamedWeek($(root, '[data-region="week-map"]'), muscles.map((m) => ({
      label: m.label, planned: goal(m) > 0, share: goal(m) ? Math.min(1, m.sets / goal(m)) : m.sets ? 1 : 0 })));
  }
  const tracked = muscles.filter((m) => goal(m) > 0);
  renderList($(root, '[data-region="muscles"]'), 'tpl-ring', tracked.map((m) => ({
    label: m.label, count: m.sets, of: done(m) ? `${m.sets} sets` : `${m.sets} of ${goal(m)}`,
  })), (el, _, i) => {
    const m = tracked[i];
    el.classList.toggle('is-done', done(m));
    el.classList.toggle('is-empty', !m.sets);
    el.style.setProperty('--done', Math.min(100, (m.sets / goal(m)) * 100));
  });
}

// Your lifts, folded: the ones that changed first; those that stayed the same wait behind one line.
async function showLifts(root, lifts) {
  $(root, '[data-region="lifts-empty"]').hidden = lifts.length > 0;
  $(root, '[data-region="lifts-fold"]').hidden = !lifts.length;
  if (!lifts.length) return;
  const same = (x) => !x.note || x.note.startsWith('The same');
  // The ways of one movement stand together under its name, where the first of them would. Each keeps its own line:
  // the kilograms of a machine and of a barbell say nothing about each other.
  const ways = (x) => (x.family ? lifts.filter((y) => y.family === x.family) : [x]);
  const movements = lifts.filter((x) => ways(x)[0] === x).map(ways);
  const changed = movements.filter((group) => !group.every(same)).flat();
  const unchanged = movements.filter((group) => group.every(same)).flat();
  const stronger = lifts.filter((x) => !same(x)).filter((x) => x.note.startsWith('+')).length;
  fill(root, { liftsNote: stronger ? `${stronger} of ${lifts.length} stronger` : String(lifts.length) });
  const list = $(root, '[data-region="lift-lines"]');
  await renderLines(list, [...changed, ...unchanged].map((x) => ({
    group: ways(x).length > 1 ? x.family : '', title: x.name, value: `${number(x.points.at(-1).value)} kg`, note: same(x) ? 'Same' : x.note.replace(/ since.*/, ''),
    points: x.points.map((pt) => ({ ...pt, text: `${number(pt.value)} kg` })),
  })));
  if (!changed.length || unchanged.length < 2) return;
  const all = [...$(list, '.lines__rows').children];
  const rest = all.slice(all.indexOf($$(list, '.lines__row')[changed.length - 1].closest('li')) + 1);
  rest.forEach((el) => { el.hidden = true; });
  const more = clone('tpl-lifts-same');
  fill(more, { text: `${unchanged.length} unchanged` });
  $(more, 'button').addEventListener('click', () => { rest.forEach((el) => { el.hidden = false; }); more.remove(); });
  $(list, '.lines__rows').append(more);
}

// VO2max and FTP, then a line per kind of recorded workout; below them easy / moderate / hard minutes a week.
async function showEndurance(root, g) {
  const e = g.endurance ?? { trends: [], weeks: [] };
  const items = [
    ...['vo2', 'ftp'].map((id) => g.goals.find((x) => x.id === id)).filter(Boolean).map((x) => ({
      title: x.label, value: x.id === 'ftp' ? `${x.value} ${x.unit}` : x.value, note: x.change,
      points: x.points.map((pt) => ({ ...pt, text: x.id === 'ftp' ? `${number(pt.value)} ${x.unit}` : number(pt.value) })),
    })),
    ...e.trends.map((t) => ({ title: t.title, value: t.value, note: t.note.split(' since')[0], lowerBetter: t.lowerBetter,
      points: t.points.map((value, i) => ({ value, label: t.labels[i], text: t.texts[i] })) })),
  ];
  $(root, '[data-region="trends-empty"]').hidden = items.length > 0;
  if (items.length) await renderLines($(root, '[data-region="endurance-lines"]'), items);

  $(root, '[data-region="eweeks"]').hidden = !e.weeks.length;
  const total = (w) => w.easy + w.moderate + w.hard;
  const most = Math.max(...e.weeks.map(total), 1);
  renderList($(root, '[data-region="eweek-list"]'), 'tpl-eweek', e.weeks.map((w) => ({ ...w, time: `${total(w)} min` })), (el, w) => {
    el.title = `${w.easy} easy, ${w.moderate} moderate, ${w.hard} hard`;
    $$(el, '.eweeks__part').forEach((part, i) => {
      const minutes = [w.easy, w.moderate, w.hard][i];
      part.hidden = !minutes;
      part.style.setProperty('--share', `${(minutes / most) * 100}%`);
    });
  });
}

// One capsule per week: as tall as its plan, filled as far as it was done. A tap shows that week's number.
function showWeeks(root, g) {
  const most = Math.max(...g.weeks.map((w) => w.planned), 1);
  const bars = $(root, '[data-region="cons-weeks"]');
  const last = g.weeks.length - 1;
  const show = (i) => {
    const w = g.weeks[i];
    fill(root, { weekCount: w.planned ? `${w.done} of ${w.planned}` : 'Nothing planned',
      weekName: i === last ? 'this week' : i === last - 1 ? 'last week' : `week of ${w.label}` });
    $$(bars, '.weekbar').forEach((b, n) => b.classList.toggle('is-selected', n === i));
  };
  renderList(bars, 'tpl-week-bar', g.weeks.map((w, i) => ({ short: i === last ? 'Now' : w.label.split(' ')[0] })), (el, _, i) => {
    const w = g.weeks[i];
    el.setAttribute('aria-label', `Week of ${w.label}: ${w.done} of ${w.planned}`);
    el.style.setProperty('--height', `${(w.planned / most) * 82}%`);
    el.style.setProperty('--fill', w.planned ? clamp((w.done / w.planned) * 100) : '0%');
    el.addEventListener('click', () => show(i));
  });
  show(last);
  fill(root, { consistency: g.streak >= 2 ? `${g.streak} weeks in a row with most of the plan done` : g.consistency });
}

// The last three workouts; "See all" opens the full history (Activities).
function showPast(root, weeks) {
  const past = weeks.flatMap((w) => w.items.map((it) => ({ ...it,
    when: `${it.when}${w.label === 'This week' ? '' : `, ${w.label.toLowerCase()}`}`, main: it.detail.split(' · ')[0] }))).slice(0, 3);
  $(root, '[data-region="past-empty"]').hidden = past.length > 0;
  renderList($(root, '[data-region="past"]'), 'tpl-past', past, (el, it) => {
    $(el, '.kind').classList.add(`kind--${it.kind}`);
    setIcon($(el, '.kind'), it);
    if (it.href) el.firstElementChild.href = it.href;
  });
}
