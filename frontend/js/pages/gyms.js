import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { setActiveGym } from '../state.js';
import { $, renderList } from '../utils/dom.js';

export async function init(root) {
  let gyms = await api.getGyms();
  const container = $(root, '[data-region="gyms"]');

  const render = () => renderList(container, 'tpl-gym', gyms, (el, gym) => {
    $(root, '[data-region="gyms-empty"]').hidden = true;
    const active = gym.active;
    $(el, '.gym__full').hidden = gym.missing.length > 0;
    const remove = $(el, '[data-action="remove"]');
    // Removing asks once more on the same button, so a slip of the thumb does nothing.
    remove.addEventListener('click', async () => {
      if (remove.dataset.armed !== 'yes') {
        remove.dataset.armed = 'yes';
        remove.textContent = 'Tap again to remove';
        return;
      }
      try {
        gyms = await api.removeGym(gym.id);
      } catch (error) {
        showToast(error.message || 'Could not remove the gym. Try again.');
        return;
      }
      show();
      showToast(`Removed ${gym.name}.`);
    });
    $(el, '.gym__active').hidden = !active;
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
