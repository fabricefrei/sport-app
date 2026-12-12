import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { setActiveGym } from '../state.js';
import { $, renderList } from '../utils/dom.js';

export async function init(root) {
  let gyms = await api.getGyms();
  const container = $(root, '[data-region="gyms"]');

  const render = () => renderList(container, 'tpl-gym', gyms, (el, gym) => {
    const active = gym.active;
    $(el, '.gym__active').hidden = !active;
    $(el, '[data-action="activate"]').hidden = active;
    $(el, '[data-action="activate"]').addEventListener('click', async () => {
      gyms = await api.setActiveGym(gym.id);
      setActiveGym(gym.id);
      render();
      showToast(`Today’s session will fit ${gym.name}.`);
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

  render();
  const active = gyms.find((g) => g.active);
  if (active) setActiveGym(active.id);
  $(root, '[data-action="add-gym"]').addEventListener('click', () =>
    showToast('In the app you name the gym and it starts with full equipment.'));
}
