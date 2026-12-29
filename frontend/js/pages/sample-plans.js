// Sample plans (Plan › Your program › Sample plans): ready-made plans with their reasons, with and without the coach.
// On top the one that adds most to the last weeks (counted by the server, no AI), below all of them.
import { api } from '../api.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

let kind = ''; // the list shown last, kept while the app is open

export async function init(root) {
  const { plans, fit } = await api.getSamplePlans();
  const box = $(root, '[data-region="fit"]');
  box.hidden = !fit;
  if (fit) {
    fill(box, { fitName: fit.name, fitWhy: fit.why });
    box.href = `#/sample-plan/${fit.id}`;
  }
  kind ||= fit?.kind ?? 'strength';
  const show = () => {
    $$(root, '[data-kind]').forEach((button) => {
      button.classList.toggle('is-selected', button.dataset.kind === kind);
      button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    });
    $$(root, '[data-plans]').forEach((list) => list.parentElement.classList.toggle('is-chosen', list.dataset.plans === kind));
  };
  $$(root, '[data-plans]').forEach((list) => renderList(list, 'tpl-splan-row', plans.filter((p) => p.kind === list.dataset.plans),
    (row, plan) => { row.href = `#/sample-plan/${plan.id}`; }));
  $$(root, '[data-kind]').forEach((button) => button.addEventListener('click', () => { kind = button.dataset.kind; show(); }));
  show();
}
