// Check-ins for today's open session, offered as chips in the coach's card on Training (redesign 2026-12-21: no
// coach entries inside the pages). Strong and Weak adjust at once; Short on time and Sore ask in a small sheet
// first. The sheets are in pages/partials/checkins.html.
import { api } from '../api.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { $, $$ } from '../utils/dom.js';

let templatesLoaded = null;
function loadTemplates() {
  templatesLoaded ??= fetch('pages/partials/checkins.html')
    .then((res) => res.text())
    .then((html) => {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      holder.querySelectorAll('template').forEach((tpl) => document.body.appendChild(tpl));
    });
  return templatesLoaded;
}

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
  const fromWindow = () => {
    const [fh, fm] = $(sheet, '#time-from').value.split(':').map(Number);
    const [th, tm] = $(sheet, '#time-to').value.split(':').map(Number);
    const span = (th * 60 + tm) - (fh * 60 + fm);
    if (span > 0) { minutes = span; select(null); }
  };
  $(sheet, '#time-from').addEventListener('change', fromWindow);
  $(sheet, '#time-to').addEventListener('change', fromWindow);
  $(sheet, '[data-action="fit-time"]').addEventListener('click', () => { close(); onDone(minutes); });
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
