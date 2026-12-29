// "Focus and complaints" (Me): every note with a cross to drop it, and one line to add another. Typed in directly; they
// reach every plan until dropped. `onChange` gets the notes as they are now after each change.
import { api } from '../api.js';
import { state } from '../state.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';
import { askTwice } from './ask-twice.js';
import { busy } from './busy.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';

const EXAMPLE = { focus: 'e.g. More work for legs', complaint: 'e.g. Neck hurts on the bike' };

// What hurts comes first.
export const inOrder = (notes) => [...notes].sort((a, b) => (b.kind === 'complaint') - (a.kind === 'complaint'));

export async function openFocusNotes({ notes, constraints, onChange }) {
  await loadPartial('focus-notes');
  const { root } = openSheet('tpl-focus-notes');
  fill(root, { constraints: constraints ? `Constraints: ${constraints}` : '' });
  $(root, '[data-field="constraints"]').hidden = !constraints;

  const show = (all) => renderList($(root, '[data-region="list"]'), 'tpl-focus-note',
    inOrder(all).map((n) => ({ ...n, label: n.kind === 'complaint' ? 'Complaint' : 'Focus' })), (el, n) => {
      const remove = $(el, 'button');
      remove.setAttribute('aria-label', `Drop “${n.text}”`);
      askTwice(remove, async () => {
        try {
          changed((await api.dropFocusNote(n.id)).focusNotes);
        } catch {
          showToast('Could not drop that note. Try again.');
          return;
        }
        showToast(`Dropped “${n.text}”. It no longer shapes the plan.`);
      });
    });
  const changed = (all) => { show(all); onChange(all); };
  show(notes);

  const input = $(root, '#focus-note-text');
  const kinds = $$(root, '[data-kind]');
  let kind = 'focus';
  const pick = (chosen) => {
    kind = chosen;
    kinds.forEach((b) => {
      b.classList.toggle('is-selected', b.dataset.kind === kind);
      b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    });
    input.placeholder = EXAMPLE[kind];
  };
  kinds.forEach((b) => b.addEventListener('click', () => pick(b.dataset.kind)));
  pick(kind);
  const save = $(root, '[type="submit"]');
  $(root, 'form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    try {
      await busy(save, async () => changed((await api.addFocusNote(kind, text)).focusNotes));
    } catch (error) {
      showToast(error.message || 'Could not save the note. Try again.');
      return;
    }
    input.value = '';
    showToast(state.aiMode === 'manual' ? 'Saved.' : 'Saved. The coach uses it from the next plan.');
  });
}
