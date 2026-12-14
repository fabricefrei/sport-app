// Your program: the multi-week plan agreed with the coach. Every week is filled from it.
import { api } from '../api.js';
import { $, fill, renderList, clone } from '../utils/dom.js';

const KIND = { strength: 'Gym', mobility: 'Stretch' };
const kindLabel = (w) => KIND[w.kind] ?? (w.sport ? w.sport.charAt(0).toUpperCase() + w.sport.slice(1) : 'Endurance');
const ask = (text) => `#/coach/ask/${encodeURIComponent(text)}`;

export async function init(root) {
  const { program } = await api.getProgram();
  $(root, '[data-region="empty"]').hidden = Boolean(program);
  $(root, '[data-region="content"]').hidden = !program;
  if (!program) return;

  fill(root, {
    name: program.name,
    when: `Week ${program.week} of ${program.weeks} · ${program.period}`,
    summary: program.summary,
    split: program.split,
    splitReason: program.splitReason,
    progression: program.progression,
    restLine: restLine(program),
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

  const trainingDays = program.days.filter((d) => d.workouts.length);
  renderList($(root, '[data-region="days"]'), 'tpl-program-day', trainingDays, (el, d) => {
    renderList($(el, '[data-region="workouts"]'), 'tpl-program-workout', d.workouts, (w, workout) => renderWorkout(w, workout));
  });

  $(root, '[data-region="exceptions-box"]').hidden = !program.exceptions.length;
  renderList($(root, '[data-region="exceptions"]'), 'tpl-program-exception', program.exceptions);
}

function restLine(program) {
  const rest = program.days.filter((d) => !d.workouts.length).map((d) => d.day);
  const parts = [];
  if (program.restDays != null) parts.push(`${program.restDays} rest ${program.restDays === 1 ? 'day' : 'days'} a week`);
  if (rest.length) parts.push(`Rest: ${rest.join(', ')}`);
  return parts.join(' · ');
}

function renderWorkout(el, w) {
  el.dataset.kind = w.kind;
  fill(el, { title: w.title, kindLabel: kindLabel(w), minutes: `${w.minutes} min`, summary: w.summary });
  $(el, '.program__body > p').hidden = !w.summary;
  renderList($(el, '[data-region="exercises"]'), 'tpl-program-exercise',
    (w.exercises ?? []).map((e) => ({ name: e.name, doseWeight: [e.dose, e.weight].filter(Boolean).join(' · '), why: e.why })));
  renderList($(el, '[data-region="steps"]'), 'tpl-program-step',
    (w.steps ?? []).map((s) => ({
      label: s.label,
      meta: [`${s.minutes} min`, s.zone ? `Z${s.zone}` : ''].filter(Boolean).join(' · '),
      target: s.target ?? '',
    })));
  renderList($(el, '[data-region="notes"]'), 'tpl-program-text', (w.notes ?? []).map((text) => ({ text })));
}
