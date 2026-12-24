// Body weight card on Progress: the latest weight with its line, and a sheet to add, edit or
// delete entries. Fully optional: without entries the card only explains what it is for.
import { api } from '../api.js';
import { change } from '../outbox.js';
import { renderLines } from './lines.js';
import { openSheet } from './sheet.js';
import { askTwice } from './ask-twice.js';
import { busy } from './busy.js';
import { showToast } from './toast.js';
import { $, renderList } from '../utils/dom.js';
import { readNumber } from '../utils/number.js';

const kgText = (kg) => `${Number.isInteger(kg) ? kg : kg.toFixed(1)} kg`;
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function renderCard(card, view) {
  const has = Boolean(view.latest);
  $(card, '[data-region="bw-lines"]').hidden = !has;
  $(card, '[data-region="bw-empty"]').hidden = has;
  $(card, '[data-action="bw-open"]').textContent = has ? 'Add or edit' : 'Add';
  if (!has) return;
  const when = view.latest.date === todayIso() ? 'Today' : view.latest.label;
  renderLines($(card, '[data-region="bw-lines"]'), [{
    title: 'Body weight', value: kgText(view.latest.kg), note: [when, view.latest.change].filter(Boolean).join(' · '),
    points: [...view.entries].reverse().map((e) => ({ label: e.label, value: e.kg, text: kgText(e.kg) })),
  }]);
}

function openEditor(card, state) {
  const { root } = openSheet('tpl-bw-sheet');
  const form = $(root, '[data-region="bw-form"]');
  const kg = $(form, '[data-input="kg"]');
  const date = $(form, '[data-input="date"]');
  const error = $(root, '[data-region="bw-error"]');
  const submit = $(root, '[data-region="bw-submit"]');
  const cancel = $(root, '[data-action="bw-cancel"]');
  let editing = null;
  const yearsAgo = new Date().getFullYear() - 20; // the server takes nothing older
  date.min = `${yearsAgo + 1}-01-01`;

  const reset = () => {
    editing = null;
    kg.value = '';
    date.value = todayIso();
    date.max = todayIso();
    submit.textContent = 'Save';
    cancel.hidden = true;
    error.hidden = true;
  };
  const update = (view) => {
    state.view = view;
    renderCard(card, view);
    renderList($(root, '[data-region="bw-list"]'), 'tpl-bw-entry', view.entries.map((e) => ({ ...e, kgText: kgText(e.kg) })), (row, entry) => {
      // Not on the server yet: the same day entered again replaces it.
      if (String(entry.id).startsWith('new-')) row.querySelectorAll('[data-action]').forEach((b) => { b.hidden = true; });
      $(row, '[data-action="edit"]').addEventListener('click', () => {
        editing = entry.id;
        kg.value = entry.kg;
        date.value = entry.date;
        submit.textContent = 'Save change';
        cancel.hidden = false;
        kg.focus();
      });
      // Asks on the same button (X5); Undo puts the entry back with its day.
      askTwice($(row, '[data-action="delete"]'), async () => {
        try {
          update(await api.deleteBodyWeight(entry.id));
          if (editing === entry.id) reset();
          showToast(`Deleted ${kgText(entry.kg)}.`, {
            action: 'Undo',
            onAction: async () => {
              try { update(await change('weight', { kg: entry.kg, date: entry.date })); } catch { showToast('Could not put it back.'); }
            },
          });
        } catch (err) {
          error.textContent = err.detail ?? 'Could not delete that entry.';
          error.hidden = false;
        }
      });
    });
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = readNumber(kg);
    if (!(value >= 25 && value <= 300)) {
      error.textContent = 'A body weight between 25 and 300 kg, please.';
      error.hidden = false;
      kg.focus();
      return;
    }
    error.hidden = true;
    const entry = { kg: value, date: date.value || todayIso() };
    try {
      update(await busy(submit, () => (editing ? api.updateBodyWeight(editing, entry) : change('weight', entry)), { done: 'Saved' }));
      reset();
    } catch (err) {
      error.textContent = err.detail ?? 'Could not save that. Try again.';
      error.hidden = false;
    }
  });
  cancel.addEventListener('click', reset);
  reset();
  update(state.view);
  kg.focus();
}

export async function renderBodyWeight(card) {
  const state = { view: await api.getBodyWeight() };
  renderCard(card, state.view);
  $(card, '[data-action="bw-open"]').addEventListener('click', () => openEditor(card, state));
}
