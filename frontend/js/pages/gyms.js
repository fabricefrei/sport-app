import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { setActiveGym } from '../state.js';
import { $, renderList } from '../utils/dom.js';

export async function init(root) {
  let gyms = await api.getGyms();
  const container = $(root, '[data-region="gyms"]');

  const opened = new Set(); // stays open when the list is drawn anew
  const lacks = (gym) => (gym.missing.length ? `${gym.missing.length} missing` : '');
  const render = () => renderList(container, 'tpl-gym', gyms.map((gym) => ({
    ...gym, state: [gym.active ? 'You train here' : '', lacks(gym)].filter(Boolean).join(' · '),
  })), (el, gym) => {
    const active = gym.active;
    el.open = gyms.length === 1 || opened.has(gym.id);
    el.addEventListener('toggle', () => { if (el.open) opened.add(gym.id); else opened.delete(gym.id); });
    $(el, '[data-field="note"]').hidden = !gym.note;
    $(el, '[data-region="lacks"]').hidden = !gym.missing.length;
    $(el, '.gym__full').hidden = gym.missing.length > 0;
    const remove = $(el, '[data-action="remove"]');
    // Removing asks on the same button (X5), so a slip of the thumb does nothing.
    askTwice(remove, async () => {
      try {
        gyms = await api.removeGym(gym.id);
      } catch (error) {
        showToast(error.message || 'Could not remove the gym. Try again.');
        return;
      }
      show();
      showToast(`Removed ${gym.name}.`);
    });
    $(el, '[data-action="activate"]').hidden = active;
    $(el, '[data-action="activate"]').addEventListener('click', async () => {
      gyms = await api.setActiveGym(gym.id);
      show();
      showToast(`You train at ${gym.name} now.`);
    });

    renderList($(el, '[data-region="missing"]'), 'tpl-missing', gym.missing.map((item) => ({ item })), (chip, m) => {
      chip.setAttribute('aria-label', `${m.item}: mark as available again`);
      chip.addEventListener('click', async () => {
        gyms = await api.readdEquipment(gym.id, m.item);
        render();
        showToast(`${m.item} is available again at ${gym.name}.`);
      });
    });
  });

  const show = () => {
    render();
    $(root, '[data-region="gyms-empty"]').hidden = gyms.length > 0;
    container.hidden = !gyms.length;
    const active = gyms.find((g) => g.active);
    if (active) setActiveGym(active.id);
  };
  show();

  const form = $(root, '[data-region="gym-form"]');
  const name = $(root, '#gym-name');
  const note = $(root, '#gym-note');
  $(root, '[data-action="add-gym"]').addEventListener('click', () => { form.hidden = false; name.focus(); });
  $(root, '[data-action="cancel-gym"]').addEventListener('click', () => { form.hidden = true; form.reset(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = name.value.trim();
    if (!value) { name.focus(); return; }
    try {
      gyms = await api.addGym(value, note.value.trim());
    } catch (error) {
      showToast(error.message || 'Could not save the gym. Try again.');
      return;
    }
    form.reset();
    form.hidden = true;
    show();
    showToast(`${value} added with full equipment.`);
  });
}
