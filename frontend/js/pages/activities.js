// Activities (opened from Progress): week totals, and each activity marked as matched to the plan or extra.
// Your own fixed classes and sports count on the days already past, as on the Plan.
import { api } from '../api.js';
import { busy } from '../components/busy.js';
import { healthConnectedHere, healthMessage, syncHealth } from '../components/health-sync.js';
import { swipeToDelete } from '../components/swipe-row.js';
import { showEmpty } from '../components/states.js';
import { showToast } from '../components/toast.js';
import { setIcon } from '../utils/kind-icon.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

export async function init(root) {
  let [weeks, integrations] = await Promise.all([api.getActivityWeeks(), api.getIntegrations()]);
  const garmin = integrations.find((i) => i.id === 'garmin');
  const health = integrations.find((i) => i.id === 'health_connect');
  const healthHere = Boolean(health?.ok) && await healthConnectedHere();
  const status = [garmin, health].filter((i) => i?.ok).map((i) => `${i === garmin ? 'Garmin' : 'Health Connect'}: ${i.detail || i.status}`);
  fill(root, { syncStatus: status.join(' · ') || 'Connect Garmin or Health Connect in Settings › Connections, or upload a FIT file.' });
  $(root, '[data-action="sync"]').hidden = !garmin?.ok && !healthHere;
  const container = $(root, '[data-region="weeks"]');

  let shown = 'all';
  const leaving = new Set(); // deleted here, still within Undo: not shown again when the list is drawn anew
  const render = (filter) => {
    shown = filter;
    const empty = $(root, '[data-region="feed-empty"]');
    empty.hidden = true;
    container.hidden = !weeks.some((w) => w.items.length);
    $(root, '[data-region="filter"]').hidden = container.hidden;
    if (!weeks.some((w) => w.items.length)) {
      showEmpty(empty, { title: 'Your first session starts it all', link: ['Go to Training', '#/today'],
        text: 'What you log here, recordings from your watch and uploaded files all show up in this list.' });
    }
    renderWeeks(filter);
  };
  const renderWeeks = (filter) => renderList(container, 'tpl-feed-week', weeks, (weekEl, week) => {
    const items = week.items.filter((a) => !leaving.has(a.id)).filter((a) => filter === 'all' || a.kind === filter);
    renderList($(weekEl, '[data-region="items"]'), 'tpl-feed-item',
      items.map((a) => {
        const [main, ...rest] = a.detail.split(' · ');
        return { ...a, main, meta: [a.when, ...rest, a.matched ? '' : 'extra'].filter(Boolean).join(' · ') };
      }),
      (el, a) => {
        $(el, '.kind').classList.add(`kind--${a.kind}`);
        setIcon($(el, '.kind'), a);
        const link = $(el, '.feed__item');
        if (a.href) link.href = a.href;
        else link.addEventListener('click', () => showToast('There are no details to show for this activity.'));
        // Your own fixed classes have no id: they belong to your week (Me › Sports and classes), not to this list.
        if (!a.id) { $(el, '.swipe__delete').remove(); return; }
        swipeToDelete(el, {
          name: a.title,
          onStart: () => leaving.add(a.id),
          onUndo: () => { leaving.delete(a.id); render(shown); },
          remove: async () => { await api.deleteActivity(a.id); if (root.isConnected) await reload(); },
        });
      });
  });
  const reload = async () => { weeks = await api.getActivityWeeks(); render(shown); };
  render('all');

  $$(root, '[data-filter]').forEach((chip) => chip.addEventListener('click', () => {
    $$(root, '[data-filter]').forEach((c) => c.classList.toggle('is-selected', c === chip));
    render(chip.dataset.filter);
  }));
  $(root, '[data-action="sync"]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    try {
      if (healthHere) {
        const result = await busy(button, syncHealth);
        if (result?.imported.length) await reload();
        if (result) showToast(healthMessage(result));
      }
      if (!garmin?.ok) return;
      await busy(button, () => api.syncGarmin(), { done: 'Started' });
      showToast('Import started. New activities appear here in a minute.');
    } catch (error) {
      showToast(error.message || 'Could not start the import.');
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
