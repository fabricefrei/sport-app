// One sample plan: the example week by variant (free weights, machines) and by stage (weeks 1 to 4, 5 to 8), the reasons
// folded, and the window that starts it as the user's own program. No AI call: the server fills the weeks from it.
import { api } from '../api.js';
import { navigate } from '../router.js';
import { busy } from '../components/busy.js';
import { openSheet } from '../components/sheet.js';
import { bindStepper } from '../components/stepper.js';
import { joinRows, loadSupersets } from '../components/superset.js';
import { showToast } from '../components/toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { openFolds } from '../utils/wide.js';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// A row of choices of which one is chosen; hidden when there is nothing to choose.
function choices(box, template, items, onPick) {
  box.hidden = items.length < 2;
  const mark = (index) => $$(box, 'button').forEach((button, i) => {
    button.classList.toggle('is-selected', i === index);
    button.setAttribute('aria-pressed', String(i === index));
  });
  renderList(box, template, items, (button, item, index) => {
    button.addEventListener('click', () => { mark(index); onPick(index); });
  });
  mark(0);
}

function textLine(line) {
  const p = document.createElement('p');
  if (!line.url) {
    p.textContent = line.text;
    return p;
  }
  const link = document.createElement('a');
  link.href = line.url;
  link.textContent = line.text;
  p.append(link);
  return p;
}

export async function init(root, [planId]) {
  const [plan] = await Promise.all([api.getSamplePlan(planId), loadSupersets()]);
  fill(root, { name: plan.name, who: plan.who });
  renderList($(root, '[data-region="facts"]'), 'tpl-splan-fact', plan.facts);
  let variant = plan.variants[0];

  const showDays = (stage) => {
    const days = $(root, '[data-region="days"]');
    renderList(days, 'tpl-splan-day', stage.days, (el, day) => {
      const items = $(el, '[data-region="items"]');
      renderList(items, 'tpl-splan-item', day.items, (li, item) => {
        if (item.exercise) $(li, 'a').href = `#/exercise/${item.exercise}`;
      });
      joinRows([...items.children], day.items);
    });
    openFolds(days);
  };
  const showVariant = () => {
    const many = variant.stages.length > 3; // a row of chips that slides sideways
    $(root, `[data-region="${many ? 'stages' : 'many-stages'}"]`).hidden = true;
    choices($(root, `[data-region="${many ? 'many-stages' : 'stages'}"]`), many ? 'tpl-splan-sport' : 'tpl-splan-choice',
      variant.stages, (i) => showDays(variant.stages[i]));
    showDays(variant.stages[0]);
  };
  choices($(root, '[data-region="variants"]'), 'tpl-splan-choice', plan.variants, (i) => { variant = plan.variants[i]; showVariant(); });
  showVariant();

  renderList($(root, '[data-region="texts"]'), 'tpl-splan-text', plan.texts, (el, text) => {
    $(el, '[data-region="body"]').replaceChildren(...text.lines.map(textLine));
  });
  $(root, '[data-action="start"]').addEventListener('click', () => openStart(plan, variant));
}

// Days, weeks and what happens to the program there is. The plan's own days are chosen already.
function openStart(plan, variant) {
  const { root: sheet, close } = openSheet('tpl-splan-start');
  const { weeks, sports, keep: keepLabel } = plan.start;
  const perWeek = plan.start.perWeek[variant.id];
  const chosen = new Set(plan.start.days[variant.id]);
  const go = $(sheet, '[data-action="go"]');
  const range = perWeek[0] === perWeek[1] ? perWeek[0] : `${perWeek[0]} to ${perWeek[1]}`;
  fill(sheet, { name: plan.name, daysLabel: `Choose ${range} ${perWeek[1] === 1 ? 'day' : 'days'}` });
  const check = () => { go.disabled = chosen.size < perWeek[0] || chosen.size > perWeek[1]; };
  renderList($(sheet, '[data-region="start-days"]'), 'tpl-splan-start-day', DAYS.map((d) => ({ letter: d[0] })), (li, _, index) => {
    const button = $(li, 'button');
    button.setAttribute('aria-label', DAYS[index]);
    const show = () => button.setAttribute('aria-pressed', String(chosen.has(index)));
    button.addEventListener('click', () => {
      if (chosen.has(index)) chosen.delete(index);
      else chosen.add(index);
      show();
      check();
    });
    show();
  });
  check();

  let sport = sports[0]?.id ?? '';
  $(sheet, '[data-region="sport-field"]').hidden = sports.length < 2;
  choices($(sheet, '[data-region="sports"]'), 'tpl-splan-sport', sports, (i) => { sport = sports[i].id; });
  const length = bindStepper($(sheet, '[data-region="weeks"]'), { value: weeks.value, min: weeks.min, max: weeks.max, label: 'weeks' });

  // A strength plan can join the endurance workouts of the program there is, and the other way round.
  let keep = Boolean(keepLabel);
  $(sheet, '[data-region="keep-field"]').hidden = !keepLabel;
  if (keepLabel) {
    choices($(sheet, '[data-region="keep"]'), 'tpl-splan-choice', [{ name: keepLabel }, { name: 'Replace all' }], (i) => { keep = i === 0; });
  }

  go.addEventListener('click', () => busy(go, async () => {
    await api.startSamplePlan(plan.id, { variant: variant.id, days: [...chosen].sort(), weeks: length.value, sport, keep });
    close();
    navigate('program');
  }).catch((error) => showToast(error.message)));
}
