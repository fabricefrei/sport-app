// The max heart rate the zones come from while Garmin gives none: typed in, or estimated from the age. Asked once before the
// first endurance workout on this phone, later under Settings › Look › Body.
import { api } from '../api.js';
import { busy } from './busy.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { $ } from '../utils/dom.js';
import { numberBetween, readNumber } from '../utils/number.js';
import { loadPartial } from '../utils/partials.js';

const ASKED = 'sport-app-max-hr-asked';
const byAge = (age) => Math.round(208 - 0.7 * age); // as services/heart_rate.py

// Resolves with true when the workout may start: nothing to ask, saved, or "Not now". Closing the window is none of them.
export async function askMaxHr() {
  const asked = () => { try { return localStorage.getItem(ASKED); } catch { return 'yes'; } };
  if (asked()) return true;
  const heart = await api.getHeartRate().catch(() => null);
  if (!heart || heart.zones.length) return true;
  return openMaxHr(heart, { first: true });
}

// Resolves with true once it is saved (or put off, the first time), false when the window was closed.
export async function openMaxHr(heart, { first = false } = {}) {
  await loadPartial('max-hr');
  return new Promise((resolve) => {
    let answer = false;
    const { root, close } = openSheet('tpl-max-hr', { onClose: () => resolve(answer) });
    const end = (value) => { answer = value; if (value) { try { localStorage.setItem(ASKED, 'yes'); } catch { /* asked again */ } } close(); };
    const max = $(root, '#max-hr');
    const age = $(root, '#max-hr-age');
    const swap = $(root, '[data-action="swap"]');
    const guess = $(root, '[data-region="guess"]');
    let guessing = heart.from === 'age';
    const show = () => {
      $(root, '[data-region="max"]').hidden = guessing;
      $(root, '[data-region="age"]').hidden = !guessing;
      swap.textContent = guessing ? 'I know my max heart rate' : 'I don’t know it';
      const years = readNumber(age);
      guess.textContent = years >= 10 && years <= 100 ? `About ${byAge(years)} bpm. Yours can be 10 or more away from it.` : 'It is only used for this estimate and not saved.';
    };
    if (heart.max && !guessing) max.value = heart.max;
    $(root, '[data-action="later"]').hidden = !first;
    $(root, '[data-action="later"]').addEventListener('click', () => end(true));
    swap.addEventListener('click', () => { guessing = !guessing; show(); (guessing ? age : max).focus(); });
    age.addEventListener('input', show);
    $(root, 'form').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const body = guessing ? { age: numberBetween(age, 'Your age', 10, 100, { whole: true }) }
          : { max: numberBetween(max, 'Max heart rate', 120, 230, { whole: true, unit: 'bpm' }) };
        await busy($(root, '[data-action="save"]'), () => api.saveHeartRate(body));
        end(true);
      } catch (error) { showToast(error.message || 'Could not save. Try again.'); }
    });
    show();
  });
}
