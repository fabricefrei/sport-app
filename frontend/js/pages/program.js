// Your program: the multi-week plan agreed with the coach. Every week is filled from it.
import { api } from '../api.js';
import { state } from '../state.js';
import { joinRows, loadSupersets } from '../components/superset.js';
import { $, fill, renderList } from '../utils/dom.js';
import { openFolds } from '../utils/wide.js';
import { formatDuration } from '../utils/format.js';

const ask = (text) => `#/coach/ask/${encodeURIComponent(text)}`;

export async function init(root) {
  const [{ program }] = await Promise.all([api.getProgram(), loadSupersets()]);
  $(root, '[data-region="empty"]').hidden = Boolean(program);
  $(root, '[data-region="content"]').hidden = !program;
  if (!program) return;

  fill(root, {
    name: program.name,
    when: `Week ${program.week} of ${program.weeks} · ${program.period}`,
    summary: program.summary,
    splitReason: program.splitReason,
    progression: program.progression,
    nGoals: String(program.goals.length),
  });
  const bar = $(root, '[data-region="bar"]');
  const pct = Math.min(100, Math.round((program.week / program.weeks) * 100));
  bar.setAttribute('aria-valuenow', String(pct));
  bar.setAttribute('aria-label', `Week ${program.week} of ${program.weeks}`);
  $(root, '[data-region="bar-fill"]').style.width = `${pct}%`;

  $(root, '[data-region="ended"]').hidden = !program.ended;
  if (program.ended) {
    $(root, '[data-region="pending"]').hidden = !program.reviewPending;
    const link = $(root, '[data-region="ended-link"]');
    link.textContent = program.reviewPending ? 'See the suggestion' : 'Review it with the coach';
    link.href = program.reviewPending ? '#/coach' : ask('My program has ended. Review how it went and suggest the next program.');
  }
  $(root, '[data-region="change"]').href = ask('I want to change my program: ');

  renderList($(root, '[data-region="goals"]'), 'tpl-program-goal', program.goals);

  // One row per workout; a day's second one stands under the first, without the day again.
  renderList($(root, '[data-region="days"]'), 'tpl-program-workout',
    program.days.flatMap((d) => d.workouts.map((w, i) => ({ ...w, day: i ? '' : d.day }))), renderWorkout);
  openFolds($(root, '[data-region="days"]'));

  // What changes later (longer runs, a lighter last week): only the workouts that change, from which week on.
  $(root, '[data-region="later-box"]').hidden = !program.later.length;
  fill(root, { laterFrom: program.later.length ? `from week ${program.later[0].week}` : '' });
  renderList($(root, '[data-region="later"]'), 'tpl-program-stage',
    program.later.map((stage) => ({ ...stage, from: `From week ${stage.week}` })), (el, stage) => {
      renderList($(el, '[data-region="workouts"]'), 'tpl-program-later',
        stage.workouts.map((w) => ({ title: w.title, meta: state.anyDay ? formatDuration(w.minutes) : `${w.day} · ${formatDuration(w.minutes)}` })));
    });

  fill(root, { swiss: program.recommendation.value });
  renderList($(root, '[data-region="swiss-lines"]'), 'tpl-program-line', program.recommendation.lines.map((text) => ({ text })));

  $(root, '[data-region="exceptions-box"]').hidden = !program.exceptions.length;
  renderList($(root, '[data-region="exceptions"]'), 'tpl-program-exception', program.exceptions);
}

function renderWorkout(el, w) {
  el.dataset.kind = w.kind;
  el.classList.toggle('is-same-day', !w.day);
  fill(el, { minutes: formatDuration(w.minutes), summary: w.summary });
  $(el, '.fold__body > p').hidden = !w.summary;
  renderList($(el, '[data-region="exercises"]'), 'tpl-program-exercise',
    (w.exercises ?? []).map((e) => ({ name: e.name, doseWeight: [e.dose, e.weight].filter(Boolean).join(' · ') })));
  joinRows([...$(el, '[data-region="exercises"]').children], w.exercises ?? []);
  renderList($(el, '[data-region="steps"]'), 'tpl-program-step',
    (w.steps ?? []).map((s) => ({
      label: s.label,
      meta: [`${s.minutes} min`, s.zone ? `Z${s.zone}` : ''].filter(Boolean).join(' · '),
      target: s.target ?? '',
    })));
  renderList($(el, '[data-region="notes"]'), 'tpl-program-text', (w.notes ?? []).map((text) => ({ text })));
}
