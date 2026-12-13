// Sheet to add one of the user's own activities (class, team sport, hike).
// With AI on, the coach then proposes how the rest of the week shifts; nothing
// changes until the user applies it. In manual mode the activity is just added.
import { api } from '../api.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { state } from '../state.js';

const EXAMPLES = {
  volleyball: { name: 'Volleyball', day: 'Tuesday', time: '19:30', minutes: 90, intensity: 'hard', repeat: 'weekly' },
  dance: { name: 'Dance class', day: 'Monday', time: '18:00', minutes: 60, intensity: 'moderate', repeat: 'weekly' },
  hike: { name: 'Hike', day: 'Sunday', time: '09:00', minutes: 240, intensity: 'moderate', repeat: 'once' },
  climbing: { name: 'Climbing', day: 'Thursday', time: '18:30', minutes: 120, intensity: 'moderate', repeat: 'weekly' },
};

let templatesLoaded = null;

function loadTemplates() {
  templatesLoaded ??= fetch('pages/partials/add-activity.html')
    .then((res) => res.text())
    .then((html) => {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      holder.querySelectorAll('template').forEach((tpl) => document.body.appendChild(tpl));
    });
  return templatesLoaded;
}

function bindSegmented(group) {
  group.querySelectorAll('button').forEach((btn) => btn.addEventListener('click', () => selectSegment(group, btn.dataset.value)));
}

function selectSegment(group, value) {
  group.querySelectorAll('button').forEach((btn) => {
    const on = btn.dataset.value === value;
    btn.classList.toggle('is-selected', on);
    btn.setAttribute('aria-checked', String(on));
  });
}

export async function openAddActivity(onSaved) {
  await loadTemplates();
  const { root: sheet, close } = openSheet('tpl-add-activity');
  const repeat = $(sheet, '[data-region="repeat"]');
  const intensity = $(sheet, '[data-region="intensity"]');
  bindSegmented(repeat);
  bindSegmented(intensity);

  $$(sheet, '[data-example]').forEach((chip) => chip.addEventListener('click', () => {
    const ex = EXAMPLES[chip.dataset.example];
    $$(sheet, '[data-example]').forEach((c) => c.classList.toggle('is-selected', c === chip));
    $(sheet, '#activity-name').value = ex.name;
    $(sheet, '#activity-day').value = ex.day;
    $(sheet, '#activity-time').value = ex.time;
    $(sheet, '#activity-minutes').value = ex.minutes;
    selectSegment(repeat, ex.repeat);
    selectSegment(intensity, ex.intensity);
  }));

  $(sheet, '[data-action="save-activity"]').addEventListener('click', async () => {
    const name = $(sheet, '#activity-name').value.trim();
    if (!name) {
      showToast('Give it a name, for example Volleyball.');
      return;
    }
    if (!$(sheet, '#activity-day').value) {
      showToast('Pick the day it happens on.');
      $(sheet, '#activity-day').focus();
      return;
    }
    const activity = {
      title: name,
      repeat: $(repeat, '.is-selected')?.dataset.value ?? 'weekly',
      day: $(sheet, '#activity-day').value,
      time: $(sheet, '#activity-time').value || null,
      minutes: Number($(sheet, '#activity-minutes').value) || 60,
      intensity: $(intensity, '.is-selected')?.dataset.value ?? 'moderate',
    };
    try {
      if (state.aiMode === 'manual') {
        await api.addOwnActivity(activity);
        close();
        showToast(`${name} added to your plan.`);
        onSaved?.();
        return;
      }
      const proposal = await api.proposeActivity(activity);
      close();
      showProposal({ ...proposal, title: `${name}: how your week changes` }, onSaved);
    } catch {
      showToast('Could not save that. Check the fields and try again.');
    }
  });
}

export async function showProposal(proposal, onApplied) {
  await loadTemplates();
  const { root: sheet, close } = openSheet('tpl-activity-proposal');
  fill(sheet, { title: proposal.title ?? 'How your week changes', intro: proposal.intro });
  renderList($(sheet, '[data-region="changes"]'), 'tpl-activity-change', proposal.changes);
  $(sheet, '[data-action="apply-activity"]').addEventListener('click', async () => {
    await api.confirmActivityProposal();
    close();
    showToast('Plan updated. Your activity stays fixed.');
    onApplied?.();
  });
  $(sheet, '[data-action="decline-activity"]').addEventListener('click', () => api.declineActivityProposal());
}
