// Something logged by hand on top of the plan (log-activity.js), opened from its row in a week: what it was, sharing it with
// Health Connect (Android app only), Edit and Delete.
import { askTwice } from './ask-twice.js';
import { deleteActivity } from './delete-activity.js';
import { openEditDone } from './edit-done.js';
import { handSheet, refresh } from './hand-sheet.js';
import { renderShare, shareInfo } from './share-workout.js';
import { $ } from '../utils/dom.js';
import { formatDay, formatDuration } from '../utils/format.js';

// s: an item of /plan/week, iso: its day.
export async function openLogged(s, iso) {
  const share = await shareInfo(s.id);
  const when = [formatDay(iso), formatDuration(s.minutes), s.distanceKm && `${s.distanceKm} km`, s.intensity].filter(Boolean).join(' · ');
  const sheet = await handSheet({ name: s.title, when, template: 'logged' }, (root) => {
    renderShare($(root, '[data-region="share"]'), share);
    const edit = $(root, '[data-action="edit"]');
    edit.hidden = !s.activityId;
    edit.addEventListener('click', () => openEditDone(s.activityId, { on: sheet }));
    const button = $(root, '[data-action="delete"]');
    button.hidden = !s.activityId;
    askTwice(button, () => {
      sheet.close();
      deleteActivity({ id: s.activityId, title: s.title }, { onUndo: refresh, onGone: refresh });
      refresh();
    }, { question: 'Tap again to delete' });
  });
}
