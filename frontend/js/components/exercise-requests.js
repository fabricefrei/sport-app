// Exercises the library lacks: the window to ask for one (or to go on and create it yourself), and the folded list in
// the Exercise library. The first account sees there what the server collected from everyone and exports it as the
// entries data/seed takes (services/exercise_requests.py), others see what they asked for.
import { api } from '../api.js';
import { askTwice } from './ask-twice.js';
import { busy } from './busy.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { copyText } from '../utils/copy.js';
import { $, fill, renderList } from '../utils/dom.js';

let draft = null; // what was typed in the window before "Create it yourself"
export function takeDraft() {
  const typed = draft;
  draft = null;
  return typed;
}

export function askForExercise(root, name = '') {
  const { root: sheet, close } = openSheet('tpl-request-sheet');
  const field = (key) => sheet.elements.namedItem(key);
  field('wish').value = name;
  $(sheet, '[data-action="create"]').addEventListener('click', () => {
    draft = { name: field('wish').value.trim(), note: field('note').value.trim() };
    location.hash = '#/exercises/new';
  });
  sheet.addEventListener('submit', async (event) => {
    event.preventDefault();
    const wish = field('wish').value.trim();
    try {
      const list = await busy($(sheet, '[data-action="send"]'), () => api.addExerciseRequest(wish, field('note').value.trim()), { done: 'Requested' });
      close();
      render(root, list);
    } catch (error) {
      showToast(error.message || 'Could not send the request.');
    }
  });
  if (!name) field('wish').focus({ preventScroll: true });
}

export async function showRequests(root) {
  const list = await api.getExerciseRequests().catch(() => null); // needs a connection; the library does not
  if (!list) return;
  render(root, list);
  $(root, '[data-action="copy-requests"]').addEventListener('click', (event) => run(event.currentTarget, async () => {
    if (!await copyText(await exported())) throw new Error('Copying did not work here. Save it as a file instead.');
  }, 'Copied'));
  const save = $(root, '[data-action="save-requests"]');
  save.hidden = Boolean(window.SportShell); // the Android app cannot save a file from a page
  save.addEventListener('click', () => run(save, async () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([await exported()], { type: 'application/json' }));
    link.download = 'exercise-requests.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, 'Saved'));
}

const exported = async () => `${JSON.stringify(await api.exportExerciseRequests(), null, 1)}\n`;

const run = (button, job, done) => busy(button, job, { done }).catch((error) => showToast(error.message || 'Could not load the list.'));

const FROM = { request: 'Requested', own: 'Own exercise', swap: 'Logged in a swap' };

function render(root, { admin, items }) {
  $(root, '[data-region="requests"]').hidden = !items.length;
  $(root, '[data-region="request-export"]').hidden = !admin;
  fill(root, { requestCount: items.length });
  renderList($(root, '[data-region="request-list"]'), 'tpl-request-row', items.map((r) => ({
    ...r,
    sub: admin ? [r.from.map((f, i) => (i ? FROM[f].toLowerCase() : FROM[f])).join(', '), r.by.join(', '), r.equipment,
      r.times ? `used ${r.times}×` : ''].filter(Boolean).join(' · ') : '',
  })), (el, r) => {
    askTwice($(el, '[data-action="remove"]'), () => api.removeExerciseRequest(r.key)
      .then((list) => render(root, list))
      .catch((error) => showToast(error.message || 'Could not remove it.')), { question: 'Remove?' });
  });
}
