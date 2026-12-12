// Activities: week totals, and each activity marked as matched to the plan or extra.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { $, $$, renderList } from '../utils/dom.js';

export async function init(root, params = []) {
  const weeks = await api.getActivityWeeks();
  // Opened from Progress (#/activities/progress): the back link returns there instead of to Me.
  if (params[0] === 'progress') {
    const back = $(root, '.back-link');
    back.href = '#/progress';
    $(back, 'span').textContent = 'Progress';
  }
  const container = $(root, '[data-region="weeks"]');

  const render = (filter) => renderList(container, 'tpl-feed-week', weeks, (weekEl, week) => {
    const items = week.items.filter((a) => filter === 'all' || a.kind === filter);
    renderList($(weekEl, '[data-region="items"]'), 'tpl-feed-item',
      items.map((a) => ({ ...a, matchLabel: a.matched ? 'In plan' : 'Extra' })),
      (el, a) => {
        $(el, '.feed__icon').classList.add(`feed__icon--${a.kind}`);
        if (!a.matched) el.classList.add('is-extra');
        const link = $(el, '.feed__item');
        if (a.href) link.href = a.href;
        else link.addEventListener('click', () => showToast('There are no details to show for this activity.'));
      });
  });
  render('all');

  $$(root, '[data-filter]').forEach((chip) => chip.addEventListener('click', () => {
    $$(root, '[data-filter]').forEach((c) => c.classList.toggle('is-selected', c === chip));
    render(chip.dataset.filter);
  }));
  $(root, '[data-action="sync"]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api.syncGarmin();
      showToast('Import started. New activities appear here in a minute.');
    } catch (error) {
      showToast(error.message || 'Could not start the import. Connect Garmin in Settings first.');
    } finally {
      button.disabled = false;
    }
  });
  $(root, '[data-action="upload"]').addEventListener('click', () => showToast('Uploading a FIT file by hand is not built yet. Garmin import works from Settings.'));
}
