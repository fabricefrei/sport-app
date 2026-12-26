// "Your fixed activities" (owner's pick of 2026-12-22, no form): habits the recordings show are kept with one tap, and
// anything else is written in one line that plain rules read (utils/activity-text.js, no AI). What is missing is
// asked for with chips. Saving marks the week as out of date, so it can be planned around the activity.
import { api } from '../api.js';
import { busy } from './busy.js';
import { openSheet } from './sheet.js';
import { lengthPicker } from './length-picker.js';
import { showToast } from './toast.js';
import { readActivity } from '../utils/activity-text.js';
import { $, clone, fill, renderList } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';
import { loadPartial } from '../utils/partials.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LONG = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const EXAMPLE = 'Yoga on Fridays 18:00, 60 min';

// The next such day, as the server dates a single activity (today counts).
function nextDate(day) {
  const date = new Date();
  date.setDate(date.getDate() + ((DAYS.indexOf(day) - ((date.getDay() + 6) % 7) + 7) % 7));
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

const save = async (activity) => {
  const { ownActivities } = await api.addOwnActivity(activity);
  return ownActivities.reduce((a, b) => (Number(a.id) > Number(b.id) ? a : b)).id; // the newest one
};

export async function openAddActivity(onSaved = () => {}) {
  await loadPartial('add-activity');
  let changed = false;
  const { root: sheet, close } = openSheet('tpl-add-activity', { onClose: () => {
    if (!changed) return;
    onSaved();
    window.dispatchEvent(new Event('sport:refresh'));
  } });
  const input = $(sheet, '#own-add-text');
  input.placeholder = EXAMPLE;

  api.getActivitySuggestions().then((found) => {
    if (!found.length || !sheet.isConnected) return;
    $(sheet, '[data-region="seen"]').hidden = false;
    $(sheet, '[data-region="intro"]').hidden = true;
    renderList($(sheet, '[data-region="suggestions"]'), 'tpl-own-suggestion',
      found.map((s) => ({ ...s, meta: `${s.seen} · ${formatDuration(s.minutes)}` })), (row, s) => {
        $(row, '.kind').classList.add(`kind--${s.kind}`);
        setIcon($(row, '.kind'), s);
        const button = $(row, '[data-action="keep"]');
        let id = null;
        button.setAttribute('aria-label', `Keep ${s.title} on ${LONG[s.day]}s`);
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            if (id === null) {
              id = await save({ title: s.title, repeat: 'weekly', day: s.day, time: s.time, minutes: s.minutes, intensity: 'moderate' });
            } else {
              await api.removeOwnActivity(id);
              id = null;
            }
            changed = true;
            button.textContent = id === null ? 'Keep' : 'Kept';
            button.classList.toggle('is-kept', id !== null);
            button.setAttribute('aria-pressed', String(id !== null));
          } catch (error) {
            showToast(error.message);
          }
          button.disabled = false;
        });
      });
  }).catch(() => { /* only the line to write in, then */ });

  // The line, read again with every letter. Answers given with a chip fill what the line does not say.
  let answers = {};
  const box = $(sheet, '[data-region="understood"]');
  const show = () => {
    const said = readActivity(input.value);
    if (!said.title) { box.replaceChildren(); return; }
    const days = said.days.length ? said.days : answers.days ?? [];
    const minutes = said.minutes ?? answers.minutes ?? null;
    // "Hike on Sunday" is one Sunday; a day picked with a chip is meant for every week until "Once" is tapped.
    const weekly = said.weekly || (answers.weekly ?? !said.days.length);
    const time = said.time ?? answers.time ?? null;
    const card = clone('tpl-own-understood');
    $(card, '.kind').classList.add('kind--other');
    setIcon($(card, '.kind'), { kind: 'other', title: said.title });
    const when = !days.length ? '' : weekly ? `Every ${days.map((d) => LONG[d]).join(' and ')}` : `Once, ${nextDate(days[0])}`;
    fill(card, { title: said.title,
      meta: [when, time, minutes && formatDuration(minutes), said.intensity ?? 'moderate'].filter(Boolean).join(' · ') });

    const ask = (question, options, chosen) => {
      $(card, '[data-region="ask"]').hidden = false;
      fill(card, { question });
      $(card, '[data-region="answers"]').replaceChildren(...options.map(([label, answer]) => {
        const chip = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: label });
        chip.classList.toggle('is-selected', label === chosen);
        chip.addEventListener('mousedown', (event) => event.preventDefault()); // the keyboard stays
        chip.addEventListener('click', () => { answers = { ...answers, ...answer }; show(); });
        return chip;
      }));
    };
    if (!days.length) ask('Which day?', DAYS.map((d) => [d, { days: [d] }]));
    else if (minutes === null) {
      ask('How long?', []);
      lengthPicker($(card, '[data-region="answers"]'), { typed: 'change', onPick: (m) => { if (m) { answers = { ...answers, minutes: m }; show(); } } });
    }
    else if (!said.weekly) ask('How often?', [['Every week', { weekly: true }], ['Once', { weekly: false }]], weekly ? 'Every week' : 'Once');

    // The start is optional: a field for it once the rest is clear.
    const start = $(card, '[data-region="start"]');
    start.hidden = Boolean(said.time) || !days.length || minutes === null;
    const clock = $(start, 'input');
    clock.value = answers.time ?? '';
    clock.addEventListener('change', () => { answers = { ...answers, time: clock.value || null }; show(); });

    const button = $(card, '[data-action="save"]');
    button.disabled = !days.length || minutes === null;
    button.addEventListener('click', async () => {
      try {
        await busy(button, async () => {
          for (const day of days) {
            await save({ title: said.title, repeat: weekly ? 'weekly' : 'once', day, time, minutes, intensity: said.intensity ?? 'moderate' });
            changed = true;
          }
        }, { done: 'Kept free' });
      } catch (error) {
        showToast(error.message);
        return;
      }
      close();
      showToast(`${said.title} is fixed in your week.`);
    });
    box.replaceChildren(card);
  };
  input.addEventListener('input', show);
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
}
