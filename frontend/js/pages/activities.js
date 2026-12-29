// Activities (opened from Progress): week totals, and each activity marked as matched to the plan or extra.
// Your own fixed classes and sports count on the days already past, as on the Plan.
import { api } from '../api.js';
import { askTwice } from '../components/ask-twice.js';
import { busy } from '../components/busy.js';
import { deleteActivity, leaving } from '../components/delete-activity.js';
import { openEditDone } from '../components/edit-done.js';
import { healthConnectedHere, healthMessage, syncHealth } from '../components/health-sync.js';
import { openSheet } from '../components/sheet.js';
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
  $(root, '[data-action="sync"]').hidden = !garmin?.ok && !healthHere;
  const container = $(root, '[data-region="weeks"]');
  const more = $(root, '[data-action="more"]');

  let shown = 'all';
  const render = (filter) => {
    shown = filter;
    const empty = $(root, '[data-region="feed-empty"]');
    empty.hidden = true;
    container.hidden = !weeks.some((w) => w.items.length);
    if (container.hidden) more.hidden = true;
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
        // The rest of the numbers is behind the row; an activity outside the plan says so.
        return { ...a, main: a.detail.split(' · ')[0], meta: [a.when, a.matched ? '' : 'extra'].filter(Boolean).join(' · ') };
      }),
      (el, a) => {
        $(el, '.kind').classList.add(`kind--${a.kind}`);
        setIcon($(el, '.kind'), a);
        const link = $(el, '.feed__item');
        if (a.href) link.href = a.href;
        else link.addEventListener('click', () => openActivity(a));
        // Your own fixed classes have no id: they belong to your week (Me › Sports and classes), not to this list.
        if (!a.id) { $(el, '.swipe__delete').remove(); return; }
        swipeToDelete(el, (bringBack) => remove(a, bringBack));
      });
  });
  // Two weeks at a time; the further ones stay when the list is asked for again.
  const load = async (upTo) => (await Promise.all(Array.from({ length: Math.ceil(upTo / 2) }, (_, i) => api.getActivityWeeks(i * 2)))).flat();
  const reload = async () => { weeks = await load(weeks.length); render(shown); };
  more.addEventListener('click', async () => {
    try {
      const older = await busy(more, () => api.getActivityWeeks(weeks.length));
      if (!root.isConnected) return; // left meanwhile
      more.hidden = older.length < 2;
      if (!older.length) showToast('That is all there is.');
      weeks = [...weeks, ...older];
      render(shown);
    } catch (error) { showToast(error.message || 'Could not load them.'); }
  });
  const remove = (a, bringBack) => deleteActivity(a, {
    onUndo: () => { bringBack?.(); if (root.isConnected) render(shown); },
    onGone: () => { if (root.isConnected) reload().catch(() => { /* the row is gone already; the total follows */ }); },
  });
  // One without a page of its own (outside the plan, or your own fixed class): what is known, Edit and Delete.
  const openActivity = (a) => {
    const { root: sheet, close } = openSheet('tpl-activity-sheet');
    $(sheet, '[data-action="edit"]').hidden = !a.id;
    $(sheet, '[data-action="edit"]').addEventListener('click', () => { close(); openEditDone(a.id, { onSaved: () => { if (root.isConnected) reload().catch(() => {}); } }); });
    fill(sheet, { name: a.title, day: [a.when, a.matched ? '' : 'not in the plan', a.source].filter(Boolean).join(' · ') });
    renderList($(sheet, '[data-region="facts"]'), 'tpl-activity-fact', a.detail.split(' · ').map((text) => ({ text })));
    const button = $(sheet, '[data-action="delete"]');
    button.hidden = !a.id;
    askTwice(button, () => { close(); remove(a); render(shown); }, { question: 'Tap again to delete' });
  };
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
      await reload();
    } catch (error) {
      showToast(error.message || 'Could not read that file.');
    } finally {
      uploadButton.disabled = false;
      uploadButton.textContent = 'Upload FIT';
    }
  });
}
