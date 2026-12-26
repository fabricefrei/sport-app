import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { busy } from '../components/busy.js';
import { isOffline } from '../outbox.js';
import { setActiveGym } from '../state.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { EQUIPMENT, EQUIPMENT_GROUPS, shortName } from '../utils/equipment.js';
import { wide } from '../utils/wide.js';

const failed = (error, text) => showToast(isOffline(error) ? 'No connection. Gyms can be changed once you are online.' : error.message || text);

// A gym with a few gaps says what is missing, a small home setup what is there.
function kitText({ missing }) {
  if (!missing.length) return '';
  const there = EQUIPMENT.filter((item) => !missing.includes(item)).length;
  return there < EQUIPMENT.length / 2 ? `${there} of ${EQUIPMENT.length} items` : `${missing.length} missing`;
}
const stateText = (gym) => [gym.active ? 'You train here' : '', kitText(gym)].filter(Boolean).join(' · ');

export async function init(root) {
  let gyms = await api.getGyms();
  const container = $(root, '[data-region="gyms"]');
  const opened = new Set(); // stays open when the list is drawn anew
  if (wide.matches) gyms.filter((g) => g.active).forEach((g) => opened.add(g.id)); // room for the one you train at
  // Named in a session ("this gym has no …") but not one of the usual items: listed for as long as the page is open,
  // so a tick put back by mistake can be taken away again.
  const others = new Map();

  // Ticks go out one after the other, in the order they were tapped; the list on the page is ahead of the server.
  let sending = Promise.resolve();
  let waiting = 0;
  const send = (call) => {
    waiting += 1;
    sending = sending.then(async () => {
      try {
        const fresh = await call();
        if (waiting === 1) gyms = fresh;
      } catch (error) {
        failed(error, 'Could not save that. Try again.');
        if (waiting === 1) {
          gyms = await api.getGyms().catch(() => gyms);
          show();
        }
      } finally { waiting -= 1; }
    });
    return sending;
  };

  function renderKit(el, gym) {
    const extra = others.get(gym.id) ?? new Set();
    gym.missing.filter((item) => !EQUIPMENT.includes(item)).forEach((item) => extra.add(item));
    others.set(gym.id, extra);
    const groups = [...EQUIPMENT_GROUPS, ...(extra.size ? [['Other', [...extra]]] : [])];

    const showState = () => {
      fill($(el, '[data-field="state"]'), { state: stateText(gym) });
      $$(el, '.kit').forEach((row) => row.setAttribute('aria-checked', String(!gym.missing.includes(row.dataset.item))));
      $(el, '[data-action="all"]').hidden = !gym.missing.length;
      $(el, '[data-action="none"]').hidden = EQUIPMENT.every((item) => gym.missing.includes(item));
    };
    // The gym's object may be replaced by the server's answer meanwhile: always change the one in the list.
    const setMissing = (missing) => {
      gym.missing = missing;
      gyms = gyms.map((g) => (g.id === gym.id ? { ...g, missing } : g));
      showState();
    };

    renderList($(el, '[data-region="groups"]'), 'tpl-kit-group', groups.map(([title, items]) => ({ title, items })), (box, group) => {
      box.setAttribute('aria-label', group.title);
      renderList($(box, '[data-region="items"]'), 'tpl-kit', group.items.map((item) => ({ item, label: shortName(item, group.title) })), (row, { item }) => {
        row.dataset.item = item;
        row.addEventListener('click', () => {
          const has = !gym.missing.includes(item);
          setMissing(has ? [...gym.missing, item] : gym.missing.filter((x) => x !== item));
          send(() => (has ? api.markEquipmentMissing(gym.id, item) : api.readdEquipment(gym.id, item)));
        });
      });
    });

    // All at once (a home gym starts from nothing), with a way back to the ticks there were.
    const setAll = (missing, text) => {
      const before = gym.missing;
      const save = (list) => { setMissing(list); return send(() => api.changeGym(gym.id, { missing: list })); };
      save(missing);
      showToast(text, { action: 'Undo', onAction: () => save(before) });
    };
    $(el, '[data-action="all"]').addEventListener('click', () => setAll([], `${gym.name} has everything.`));
    $(el, '[data-action="none"]').addEventListener('click', () => setAll([...EQUIPMENT, ...extra], 'Nothing ticked. Tap what is there.'));
    showState();
  }

  function renderEdit(el, gym) {
    const form = $(el, '[data-region="edit"]');
    const actions = $(el, '[data-region="actions"]');
    const note = $(el, '[data-field="note"]');
    const editing = (on) => { form.hidden = !on; actions.hidden = on; note.hidden = on || !gym.note; };
    editing(false);
    $(el, '[data-action="edit"]').addEventListener('click', () => {
      form.elements.name.value = gym.name;
      form.elements.note.value = gym.note;
      editing(true);
      form.elements.name.focus();
    });
    $(el, '[data-action="cancel-edit"]').addEventListener('click', () => editing(false));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const name = form.elements.name.value.trim();
      if (!name) { form.elements.name.focus(); return; }
      await sending;
      try {
        gyms = await busy($(form, '[type="submit"]'), () => api.changeGym(gym.id, { name, note: form.elements.note.value.trim() }), { done: 'Saved' });
      } catch (error) { failed(error, 'Could not save the gym. Try again.'); return; }
      show();
    });
  }

  const render = () => container.replaceChildren(...gyms.map((gym) => {
    const el = fill(clone('tpl-gym'), gym);
    el.open = gyms.length === 1 || opened.has(gym.id);
    el.addEventListener('toggle', () => { if (el.open) opened.add(gym.id); else opened.delete(gym.id); });
    renderKit(el, gym);
    renderEdit(el, gym);

    const activate = $(el, '[data-action="activate"]');
    activate.hidden = gym.active;
    activate.addEventListener('click', async () => {
      await sending;
      try { gyms = await api.setActiveGym(gym.id); } catch (error) { failed(error, 'Could not change the gym. Try again.'); return; }
      show();
      showToast(`You train at ${gym.name} now.`);
    });
    // Removing asks on the same button (X5), so a slip of the thumb does nothing.
    askTwice($(el, '[data-action="remove"]'), async () => {
      await sending;
      try { gyms = await api.removeGym(gym.id); } catch (error) { failed(error, 'Could not remove the gym. Try again.'); return; }
      show();
      showToast(`Removed ${gym.name}.`);
    });
    return el;
  }));

  function show() {
    render();
    $(root, '[data-region="gyms-empty"]').hidden = gyms.length > 0;
    container.hidden = !gyms.length;
    const active = gyms.find((g) => g.active);
    if (active) setActiveGym(active.id);
  }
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
    await sending;
    const known = new Set(gyms.map((g) => g.id));
    try { gyms = await api.addGym(value, note.value.trim()); } catch (error) { failed(error, 'Could not save the gym. Try again.'); return; }
    form.reset();
    form.hidden = true;
    gyms.filter((g) => !known.has(g.id)).forEach((g) => opened.add(g.id)); // its list is what comes next
    show();
    showToast(`${value} added with full equipment. Untick what it does not have.`);
  });
}
