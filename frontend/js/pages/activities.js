// Activities: week totals, and each activity marked as matched to the plan or extra.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

export async function init(root, params = []) {
  let [weeks, integrations] = await Promise.all([api.getActivityWeeks(), api.getIntegrations()]);
  const garmin = integrations.find((i) => i.id === 'garmin');
  fill(root, { garminStatus: garmin?.ok ? `Garmin: ${garmin.detail || garmin.status}` : 'Garmin is not connected. Connect it in Settings, or upload a FIT file.' });
  $(root, '[data-action="sync"]').hidden = !garmin?.ok;
  // Opened from Progress (#/activities/progress): the back link returns there instead of to Me.
  if (params[0] === 'progress') {
    const back = $(root, '.back-link');
    back.href = '#/progress';
    $(back, 'span').textContent = 'Progress';
  }
  const container = $(root, '[data-region="weeks"]');

  let shown = 'all';
  const render = (filter) => {
    shown = filter;
    $(root, '[data-region="feed-empty"]').hidden = weeks.some((w) => w.items.length);
    renderWeeks(filter);
  };
  const renderWeeks = (filter) => renderList(container, 'tpl-feed-week', weeks, (weekEl, week) => {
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
  // A FIT file from the watch or bike computer (or the ZIP Garmin Connect exports), read on the server.
  const file = $(root, '[data-region="file"]');
  const uploadButton = $(root, '[data-action="upload"]');
  uploadButton.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const picked = file.files[0];
    file.value = '';
    if (!picked) return;
    uploadButton.disabled = true;
    uploadButton.textContent = 'Reading…';
    try {
      const result = await api.uploadActivityFile(picked);
      showToast(result.message);
      weeks = await api.getActivityWeeks();
      render(shown);
    } catch (error) {
      showToast(error.message || 'Could not read that file.');
    } finally {
      uploadButton.disabled = false;
      uploadButton.textContent = 'Upload FIT';
    }
  });
}
