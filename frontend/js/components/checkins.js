// Check-ins for today's open session, offered as chips in the coach's card on Training (redesign 2026-12-21: no
// coach entries inside the pages). Strong and Weak adjust at once; Short on time and Sore ask in a small sheet
// first; No time today asks the coach to change the week. The sheets are in pages/partials/checkins.html.
import { api } from '../api.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { $, $$ } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

const loadTemplates = () => loadPartial('checkins');

// One chip per check-in. card.ask(label) shows what you said, card.answer(result) the coach's change with Undo.
export function checkinChips() {
  const send = (card, label, option, note) => {
    const waiting = card.ask(label);
    api.submitCheckin(option, note)
      .then((result) => card.answer(waiting, result, () => api.undoCheckin()))
      .catch((error) => card.fail(waiting, error.message));
  };
  return [
    { label: 'I feel strong', run: (card) => send(card, 'I feel strong today.', 'strong') },
    { label: 'I feel weak', run: (card) => send(card, 'I feel weak today.', 'weak') },
    { label: 'Short on time', run: async (card) => { await loadTemplates(); askTime((minutes) => send(card, `I only have ${minutes} minutes today.`, 'short', `${minutes} minutes available`)); } },
    { label: 'I am sore', run: async (card) => {
      await loadTemplates();
      askSoreness(({ groups, level, text }) => send(card, `I am sore: ${[groups.join(', '), level, text].filter(Boolean).join(' · ')}.`, 'sore',
        [groups.join(', '), level, text].filter(Boolean).join(' · ').slice(0, 200)));
    } },
    // No time at all: that is a question for the whole week, so it goes to the coach as a message.
    { label: 'No time today', text: 'I cannot train today. Please fit it into the rest of my week.' },
  ];
}

function askTime(onDone) {
  const { root: sheet, close } = openSheet('tpl-time-sheet');
  let minutes = 40;
  const chips = $$(sheet, '[data-minutes]');
  const select = (chip) => chips.forEach((c) => {
    c.classList.toggle('is-selected', c === chip);
    c.setAttribute('aria-checked', String(c === chip));
  });
  chips.forEach((chip) => chip.addEventListener('click', () => { minutes = Number(chip.dataset.minutes); select(chip); }));
  // A window overrides the chips: minutes between the two times.
  const times = [$(sheet, '#time-from'), $(sheet, '#time-to')];
  chips.forEach((chip) => chip.addEventListener('click', () => times.forEach((t) => { t.value = ''; })));
  const span = () => {
    const [from, to] = times.map((t) => { const [h, m] = t.value.split(':').map(Number); return h * 60 + m; });
    return to - from;
  };
  times.forEach((t) => t.addEventListener('change', () => { if (t.value) select(null); }));
  $(sheet, '[data-action="fit-time"]').addEventListener('click', () => {
    if (times.some((t) => t.value)) {
      if (times.some((t) => !t.value)) { showToast('Give both times, or pick the minutes.'); return; }
      if (span() < 5) { showToast('The second time has to be later than the first.'); return; }
      minutes = span();
    }
    close();
    onDone(minutes);
  });
}

function askSoreness(onDone) {
  const { root: sheet, close } = openSheet('tpl-sore-sheet');
  $$(sheet, '[data-group]').forEach((chip) => chip.addEventListener('click', () => {
    const on = chip.getAttribute('aria-pressed') !== 'true';
    chip.setAttribute('aria-pressed', String(on));
    chip.classList.toggle('is-selected', on);
  }));
  const level = $(sheet, '[data-region="level"]');
  level.querySelectorAll('button').forEach((btn) => btn.addEventListener('click', () =>
    level.querySelectorAll('button').forEach((b) => b.classList.toggle('is-selected', b === btn))));
  $(sheet, '[data-action="submit-sore"]').addEventListener('click', () => {
    const groups = $$(sheet, '[data-group].is-selected').map((c) => c.dataset.group);
    const text = $(sheet, '#sore-text').value.trim();
    if (!groups.length && !text) {
      showToast('Pick a muscle group or write a line.');
      return;
    }
    close();
    onDone({ groups, level: $(level, '.is-selected').dataset.value, text });
  });
}
