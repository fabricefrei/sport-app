// Setup: the goal in your own words and the days you can train. Shown first to a new user, and
// opened again from Me to change either. With the coach on, saving also plans the week.
import { api } from '../api.js';
import { state } from '../state.js';
import { showToast } from '../components/toast.js';
import { $, fill, renderList } from '../utils/dom.js';

const DAY_NAMES = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

export async function init(root) {
  const [profile, availability, gyms] = await Promise.all([api.getProfile(), api.getAvailability(), api.getGyms()]);
  const first = !profile.setupDone;
  const withCoach = state.aiMode !== 'manual';
  const form = $(root, '[data-region="form"]');
  const goal = $(root, '#setup-goal');
  const save = $(root, '[data-region="save"]');
  const error = $(root, '[data-region="error"]');

  fill(root, {
    eyebrow: first ? 'First steps' : 'Your goal and your week',
    heading: first ? 'Set up your training' : 'Change your goal or week',
  });
  goal.value = profile.statement;
  $(root, '[data-region="gym-card"]').hidden = gyms.length > 0;
  const saveLabel = withCoach ? (first ? 'Save and plan my week' : 'Save and plan again') : 'Save';
  save.textContent = saveLabel;

  const days = availability.days.map((d) => ({ ...d, name: DAY_NAMES[d.day] }));
  renderList($(root, '[data-region="days"]'), 'tpl-setup-day', days, (el, d) => {
    const toggle = $(el, '.setup__toggle');
    const minutes = $(el, '[data-input="minutes"]');
    const selectId = `setup-minutes-${d.day}`;
    minutes.id = selectId;
    const label = $(el, '[data-region="minutes-label"]');
    label.htmlFor = selectId;
    label.textContent = `Time limit on ${d.name}`;
    if (d.minutes && ![...minutes.options].some((o) => Number(o.value) === d.minutes)) {
      minutes.add(new Option(`Max ${d.minutes} min`, String(d.minutes)));
    }
    minutes.value = String(d.minutes || 0); // 0: no limit, the coach decides
    const show = () => {
      toggle.setAttribute('aria-pressed', String(d.on));
      minutes.disabled = !d.on;
    };
    show();
    toggle.addEventListener('click', () => { d.on = !d.on; show(); });
    minutes.addEventListener('change', () => { d.minutes = Number(minutes.value); });
    d.read = () => ({ day: d.day, on: d.on, ...(d.on ? { minutes: Number(minutes.value) } : {}) });
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const statement = goal.value.trim();
    const chosen = days.map((d) => d.read());
    const problem = !statement ? 'Write a sentence or two about what you want from your training.'
      : !chosen.some((d) => d.on) ? 'Switch on at least one day you can train.' : '';
    error.hidden = !problem;
    error.textContent = problem;
    if (problem) return;

    save.disabled = true;
    save.textContent = 'Saving…';
    try {
      await api.saveProfile(statement);
      await api.saveAvailability(chosen);
      const gym = $(root, '#setup-gym').value.trim();
      if (gym && !gyms.length) await api.addGym(gym);
      if (withCoach) {
        // Planning runs in the background; Today shows it and the plan when it is ready.
        await api.generatePlan('this').catch((e) => showToast(e.message));
      }
    } catch (e) {
      save.disabled = false;
      save.textContent = saveLabel;
      error.hidden = false;
      error.textContent = e.message || 'Could not save. Try again.';
      return;
    }
    location.hash = '#/today';
  });
}
