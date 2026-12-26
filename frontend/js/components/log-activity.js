// "Already done": something trained without a watch, today or on a past day. One line such as "Hike yesterday, 3 h, easy"
// is read by plain rules (utils/activity-text.js); chips ask for what is missing.
import { api } from '../api.js';
import { isoDay } from '../phone-copy.js';
import { busy } from './busy.js';
import { handSheet, pickOne, refresh } from './hand-sheet.js';
import { showToast } from './toast.js';
import { readActivity } from '../utils/activity-text.js';
import { $, clone, fill } from '../utils/dom.js';
import { formatDay, formatDuration } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';

const LENGTHS = [30, 45, 60, 90, 120];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const back = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); };

export async function openLogActivity(on = null) {
  let date = back(0);
  let length = null; // from a chip, when the line does not say it
  const sheet = await handSheet({ name: 'What did you do?', template: 'log', on }, (root) => {
    const input = $(root, '[data-input="text"]');
    const other = $(root, '[data-input="date"]');
    const box = $(root, '[data-region="understood"]');
    const button = $(root, '[data-action="save"]');
    other.max = back(0);
    other.min = back(60);

    const days = () => pickOne($(root, '[data-region="days"]'), [['Today', back(0)], ['Yesterday', back(1)], ['Another day', '']],
      [back(0), back(1)].includes(date) ? date : '', (value) => {
        other.hidden = Boolean(value);
        fromText = false;
        if (value) date = value; else { other.value = date; other.showPicker?.(); }
        show();
      });
    let read = { title: null };
    let fromText = false; // the day comes from the line, not from a chip
    const show = () => {
      const minutes = read.minutes ?? length;
      button.disabled = !read.title || !minutes;
      if (!read.title) { box.replaceChildren(); return; }
      const card = clone('tpl-own-understood');
      $(card, '.kind').classList.add('kind--other');
      setIcon($(card, '.kind'), { kind: 'other', title: read.title });
      fill(card, { title: read.title, meta: [formatDay(date), read.time, minutes && formatDuration(minutes),
        read.distanceKm && `${read.distanceKm} km`, read.intensity ?? 'moderate'].filter(Boolean).join(' · ') });
      $(card, '[data-action="save"]').remove(); // this window has its own
      $(card, '[data-region="start"]').remove();
      if (!read.minutes) {
        $(card, '[data-region="ask"]').hidden = false;
        fill(card, { question: 'How long?' });
        pickOne($(card, '[data-region="answers"]'), LENGTHS.map((m) => [formatDuration(m), m]), length, (m) => { length = m; show(); });
        card.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('mousedown', (event) => event.preventDefault())); // the keyboard stays
      }
      box.replaceChildren(card);
    };
    input.addEventListener('input', () => {
      read = readActivity(input.value);
      // "on Sunday" is the last one, today counts
      const said = read.ago ?? (read.days.length ? (new Date().getDay() - DAYS.indexOf(read.days.at(-1)) + 7) % 7 : null);
      if (said !== null || fromText) { date = back(said ?? 0); other.value = date; other.hidden = (said ?? 0) < 2; days(); }
      fromText = said !== null;
      show();
    });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
    other.addEventListener('change', () => { if (other.value) { date = other.value; show(); } });
    button.addEventListener('click', async () => {
      let answer;
      try {
        answer = await busy(button, () => api.logActivity({ title: read.title, date, time: read.time, minutes: read.minutes ?? length,
          distanceKm: read.distanceKm, intensity: read.intensity ?? 'moderate' }), { done: 'Saved' });
      } catch (error) {
        showToast(error.message || 'Could not save it.');
        return;
      }
      sheet.close();
      refresh();
      showToast(answer.message, { action: 'Undo', onAction: async () => {
        try { await api.deleteActivity(answer.id); } catch (error) { showToast(error.message || 'Could not take it back.'); }
        refresh();
      } });
    });
    days();
  });
}
