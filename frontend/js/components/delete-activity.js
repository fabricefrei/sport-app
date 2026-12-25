// Deletes something that was done, from its row (swipe-row.js) or from its own page: it is gone from the list at once, a
// toast offers Undo, and only then is anything deleted on the server.
import { api } from '../api.js';
import { replaceWith } from '../router.js';
import { askTwice } from './ask-twice.js';
import { showToast } from './toast.js';

const UNDO_MS = 6500;
export const leaving = new Set(); // ids deleted here, still within Undo or gone: no list shows them

const showAgain = () => { if (location.hash.startsWith('#/activities')) window.dispatchEvent(new Event('sport:refresh')); };

// onUndo runs after Undo and when the server refused; onGone once it is deleted.
export function deleteActivity({ id, title }, { onUndo = showAgain, onGone = showAgain } = {}) {
  leaving.add(id);
  const back = () => { leaving.delete(id); onUndo(); };
  const timer = setTimeout(async () => {
    try { await api.deleteActivity(id); onGone(); } catch (error) { showToast(error.message || 'Could not delete it.'); back(); }
  }, UNDO_MS);
  showToast(`${title} deleted.`, { action: 'Undo', onAction: () => { clearTimeout(timer); back(); } });
}

// The Delete button at the end of a page about one activity; hidden without an id.
export function offerDelete(button, activity) {
  button.hidden = !activity.id;
  if (!activity.id) return;
  askTwice(button, () => { deleteActivity(activity); replaceWith('#/activities'); }, { question: 'Tap again to delete' });
}
