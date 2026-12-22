// Progress: each card answers "am I getting closer to what I asked for?" The overview shows the program's goals and
// four tiles; #/progress/<section> shows the cards behind one tile. Look of 2026-12-22: curves in the colour of
// their area, goals as a way from A to B, rings and a named body map for the week's sets.
import { api } from '../api.js';
import { setCoachContext } from '../state.js';
import { renderBodyWeight } from '../components/body-weight.js';
import { renderLines, spark } from '../components/lines.js';
import { showEmpty } from '../components/states.js';
import { renderNamedWeek } from '../components/named-map.js';
import { setIcon } from '../utils/kind-icon.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

const STATUS = { reached: 'Reached', on_track: 'On track', behind: 'Behind' };
const SECTIONS = {
  strength: 'Strength', endurance: 'Endurance', consistency: 'Consistency', body: 'Body', muscles: 'Sets this week',
  review: 'Coach’s weekly check',
};
const number = (n) => String(Math.round(n * 10) / 10);
const clamp = (n) => `${Math.max(0, Math.min(100, n))}%`;

export async function init(root, params = []) {
  setCoachContext(root, { label: 'Progress', chips: [
    { label: 'How am I doing?', text: 'How am I doing against my goals?' },
    { label: 'Why is this lift flat?', text: 'Which of my lifts are stalled, and why?' },
    { label: 'What comes next?', text: 'What comes after my current program?' },
  ] });
  const section = SECTIONS[params[0]] ? params[0] : null;
  const [g, p, weeks, bw] = await Promise.all([api.getProgressGoals(), api.getProgress(), api.getActivityWeeks(),
    api.getBodyWeight().catch(() => ({ latest: null, entries: [] }))]);
  $$(root, '[data-home]').forEach((el) => { el.hidden = Boolean(section); });
  $(root, '[data-detail]').hidden = !section;
  $$(root, '[data-sec]').forEach((el) => { el.hidden = !section || !el.dataset.sec.split(' ').includes(section); });
  fill(root, { detailTitle: SECTIONS[section] ?? '', reviewDate: p.review.date });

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
  if (section === 'muscles' || section === 'strength') await showMuscles(root, g.muscles);
  if (section === 'strength') await showLifts(root, g.lifts);
  if (section === 'endurance') await showEndurance(root, g);
  if (section === 'consistency') { showWeeks(root, g); showPast(root, weeks); }
  if (section === 'body') await renderBodyWeight($(root, '[data-region="body-weight"]'));
  if (section === 'review') {
    const points = p.review.points.length ? p.review.points
      : ['No weekly check yet. The coach writes one on Sunday evening for the week that ends.'];
    renderList($(root, '[data-region="review"]'), 'tpl-goal-point', points.map((text) => ({ text })));
  }
}

// The program's goals: from the start to the target, a knob where you stand and a mark for the time passed. A goal
// the app can't place on such a way shows its words and the last value.
function showGoals(root, goals) {
  $(root, '[data-region="pgoals-card"]').hidden = !goals.length;
  renderList($(root, '[data-region="pgoals"]'), 'tpl-pgoal', goals.map((pg) => {
    const unit = pg.unit.replace(' (estimated max)', '');
    const way = pg.pct !== null && pg.pct !== undefined;
    return { ...pg, statusText: STATUS[pg.status] ?? '',
      startText: way && pg.start !== null ? number(pg.start) : '',
      nowText: way ? `${number(pg.value)} ${unit}` : pg.now,
      targetText: way && pg.target !== null ? number(pg.target) : '' };
  }), (el, pg) => {
    const way = pg.pct !== null && pg.pct !== undefined;
    $(el, '[data-region="way"]').hidden = !way;
    $(el, '[data-region="ends"]').hidden = !way && !pg.now;
    $(el, '[data-region="measure"]').hidden = way || !pg.measure;
    if (!way) return;
    el.classList.add(`pgoal--${pg.status}`);
    el.style.setProperty('--fill', clamp(pg.pct));
    el.style.setProperty('--expected', clamp(pg.expected));
    $(el, '[data-region="way"]').title = `The mark: ${pg.expected} % of the program has passed`;
  });
}

// The four tiles of the overview: one number, its curve and a short line; the screen behind has the details.
function showTiles(root, g, p, bw) {
  const tile = (id) => g.goals.find((x) => x.id === id);
  const strength = tile('strength');
  const endurance = tile('vo2') ?? tile('ftp');
  const trend = g.endurance?.trends?.[0];
  const gained = strength ? Math.round(Number(strength.value) - 100) : 0;
  const [doneText, ...rest] = (g.consistency || '').split(' in ');
  const planned = g.muscles.filter((m) => m.planned !== 0);
  const enough = planned.filter((m) => m.sets >= m.min).length;
  fill(root, {
    strengthValue: strength ? `${gained > 0 ? '+' : gained < 0 ? '−' : ''}${Math.abs(gained)} %` : '–',
    strengthNote: strength ? strength.note : 'Shows after a few gym sessions',
    enduranceValue: endurance ? endurance.value : trend ? trend.value : '–',
    enduranceNote: endurance ? `${endurance.label}, ${endurance.change} ${endurance.note.toLowerCase()}`.replace(/since (\w)/, (_, c) => `since ${c.toUpperCase()}`)
      : trend ? trend.meaning : 'Shows with recorded workouts',
    consistencyValue: g.streak >= 2 ? `${g.streak} weeks` : doneText || '–',
    consistencyNote: g.streak >= 2 ? 'in a row with most of the plan done' : rest.length ? `sessions in ${rest.join(' in ')}` : 'sessions done',
    bodyValue: bw.latest ? `${number(bw.latest.kg)} kg` : '–',
    bodyNote: bw.latest ? (bw.latest.change || bw.latest.label) : 'Optional: add your weight',
    musclesNote: !g.muscles.length ? 'Comes with your first plan' : !g.muscles.some((m) => m.sets) ? 'No gym sets logged yet'
      : planned.length ? `${enough} of ${planned.length} muscle groups done` : 'Sets per muscle group',
    reviewNote: p.review.points.length ? p.review.date : 'Comes on Sunday evening',
  });
  const line = (id, values, options) => {
    if (values.length > 1) $(root, `[data-region="${id}-spark"]`).append(spark(values, options));
  };
  line('strength', (strength?.points ?? []).map((x) => x.value));
  if (endurance) line('endurance', endurance.points.map((x) => x.value));
  else if (trend) line('endurance', trend.points, { lowerBetter: trend.lowerBetter });
  line('consistency', g.weeks.slice(0, -1).filter((w) => w.planned).map((w) => w.done / w.planned));
  line('body', [...bw.entries].reverse().map((e) => e.kg));
}

// The week's sets against the plan: the body map with names, fuller the closer to it, and the rings with the numbers.
async function showMuscles(root, muscles) {
  const goal = (m) => m.planned ?? m.min;
  const done = (m) => goal(m) > 0 && m.sets >= goal(m);
  fill(root, {
    setsGoal: muscles.some((m) => 'planned' in m) ? 'against your plan' : '',
    focusNote: !muscles.length ? 'Comes with your first plan.' : !muscles.some((m) => m.sets) ? 'No gym sets logged this week yet.' : '',
  });
  const note = $(root, '[data-region="focus-note"]');
  note.hidden = !note.textContent;
  $(root, '[data-region="week-map"]').hidden = !muscles.length;
  if (muscles.length) {
    await renderNamedWeek($(root, '[data-region="week-map"]'), muscles.map((m) => ({
      label: m.label, planned: goal(m) > 0, share: goal(m) ? Math.min(1, m.sets / goal(m)) : m.sets ? 1 : 0 })));
  }
  renderList($(root, '[data-region="muscles"]'), 'tpl-ring', muscles.map((m) => ({
    label: m.label, count: m.sets, of: !goal(m) || done(m) ? `${m.sets} sets` : `${m.sets} of ${goal(m)}`,
  })), (el, _, i) => {
    const m = muscles[i];
    el.classList.toggle('is-done', done(m));
    el.classList.toggle('is-empty', !m.sets || !goal(m));
    el.style.setProperty('--done', goal(m) ? Math.min(100, (m.sets / goal(m)) * 100) : 0);
  });
}

async function showLifts(root, lifts) {
  $(root, '[data-region="lifts-empty"]').hidden = lifts.length > 0;
  if (!lifts.length) return;
  await renderLines($(root, '[data-region="lift-lines"]'), lifts.map((x) => ({
    title: x.name, value: `${number(x.points.at(-1).value)} kg`, note: x.note || 'Estimated max',
    points: x.points.map((pt) => ({ ...pt, text: `${number(pt.value)} kg` })),
  })));
}

// VO2max and FTP, then a line per kind of recorded workout; below them easy / moderate / hard minutes a week.
async function showEndurance(root, g) {
  const e = g.endurance ?? { trends: [], weeks: [] };
  const items = [
    ...['vo2', 'ftp'].map((id) => g.goals.find((x) => x.id === id)).filter(Boolean).map((x) => ({
      title: x.label, value: x.id === 'ftp' ? `${x.value} ${x.unit}` : x.value, note: `${x.change} since ${x.note.replace(/^Since /, '')}`,
      points: x.points.map((pt) => ({ ...pt, text: x.id === 'ftp' ? `${number(pt.value)} ${x.unit}` : number(pt.value) })),
    })),
    ...e.trends.map((t) => ({ title: t.title, value: t.value, note: t.note, lowerBetter: t.lowerBetter,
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
