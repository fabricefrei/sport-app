// "Already done": something trained without a watch, today or on a past day. One line such as "Hike yesterday, 3 h, easy"
// is read by plain rules (utils/activity-text.js); the sport, the day, the length and how hard it was can all be tapped too.
// It is then a workout of that day like the others, and in the Android app its calories can go to Health Connect.
import { api } from '../api.js';
import { isoDay } from '../phone-copy.js';
import { busy } from './busy.js';
import { handSheet, pickOne, refresh } from './hand-sheet.js';
import { lengthPicker } from './length-picker.js';
import { renderShare, shareInfo } from './share-workout.js';
import { showToast } from './toast.js';
import { readActivity } from '../utils/activity-text.js';
import { $, clone, fill } from '../utils/dom.js';
import { formatDay, formatDuration } from '../utils/format.js';
import { setIcon } from '../utils/kind-icon.js';
import { loadPartial } from '../utils/partials.js';
import { allSports, commonSports, findSport, suggestSports } from '../utils/sports.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HARD = [['Easy', 'easy'], ['Moderate', 'moderate'], ['Hard', 'hard']];
const FIRST = 8; // sports shown before anything is typed
const back = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); };

// on: the window that is open already; sport: its name, when it is known from the start.
export async function openLogActivity(on = null, sport = '') {
  let date = back(0);
  await loadPartial('add-activity'); // the card that says what was understood
  const sheet = await handSheet({ name: 'What did you do?', template: 'log', on }, (root) => {
    const input = $(root, '[data-input="text"]');
    const other = $(root, '[data-input="date"]');
    const box = $(root, '[data-region="understood"]');
    const chips = $(root, '[data-region="sports"]');
    const button = $(root, '[data-action="save"]');
    other.max = back(0);
    other.min = back(60);

    let read = { title: null, minutes: null, intensity: null };
    let fromText = false; // the day comes from the line, not from a chip
    let minutes = null; // from the line or a chip, whichever came last
    let hard = 'moderate';
    let all = false; // every sport is shown

    const days = () => pickOne($(root, '[data-region="days"]'), [['Today', back(0)], ['Yesterday', back(1)], ['Another day', '']],
      [back(0), back(1)].includes(date) ? date : '', (value) => {
        other.hidden = Boolean(value);
        fromText = false;
        if (value) date = value; else { other.value = date; other.showPicker?.(); }
        show();
      });
    const lengths = lengthPicker($(root, '[data-region="length"]'), { onPick: (m) => { minutes = m; show(); } });
    const hardness = () => pickOne($(root, '[data-region="hard"]'), HARD, hard, (value) => { hard = value; show(); });

    const show = () => {
      button.disabled = !read.title || !minutes;
      box.hidden = !read.title;
      if (!read.title) return;
      const sport = findSport(read.title);
      const tile = $(box, '.kind');
      tile.className = `kind kind--${sport?.kind ?? 'other'}`;
      setIcon(tile, { kind: sport?.kind ?? 'other', sport: sport?.key, title: read.title });
      fill(box, { title: read.title, meta: [formatDay(date), read.time, minutes && formatDuration(minutes),
        read.distanceKm && `${read.distanceKm} km`, hard].filter(Boolean).join(' · ') });
    };

    // Sports to tap: the common ones first, then what fits the typed words.
    const pick = ({ label, word }) => {
      const text = input.value;
      const old = read.title && read.title.split(' ').length <= 2 ? read.title : word;
      const at = old ? text.toLowerCase().indexOf(old.toLowerCase()) : -1;
      input.value = at < 0 ? `${label} ${text}`.trim() : text.slice(0, at) + label + text.slice(at + old.length);
      all = false;
      readLine();
      input.blur();
    };
    const sports = () => {
      const found = findSport(read.title);
      const list = all ? allSports().map((sport) => ({ sport, label: sport.name })) : read.title ? suggestSports(read.title)
        : commonSports().slice(0, FIRST).map((sport) => ({ sport, label: sport.name }));
      const settled = !all && list.length === 1 && list[0].sport === found;
      chips.replaceChildren(...(settled ? [] : list).map((item) => {
        const chip = fill(clone('tpl-sport-chip'), { label: item.label });
        chip.classList.toggle('is-selected', item.sport === found);
        setIcon(chip, { kind: item.sport.kind, sport: item.sport.key });
        chip.addEventListener('click', () => pick(item));
        return chip;
      }));
      if (!read.title || (!found && !list.length)) {
        const more = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: all ? 'Fewer' : 'All sports' });
        more.addEventListener('click', () => { all = !all; sports(); });
        chips.append(more);
      }
      chips.hidden = !chips.childElementCount;
    };

    const readLine = () => {
      const before = read;
      read = readActivity(input.value);
      if (read.title !== before.title) all = false;
      if (read.minutes && read.minutes !== before.minutes) { minutes = read.minutes; lengths.show(minutes); }
      if (read.intensity && read.intensity !== before.intensity) { hard = read.intensity; hardness(); }
      // "on Sunday" is the last one, today counts
      const said = read.ago ?? (read.days.length ? (new Date().getDay() - DAYS.indexOf(read.days.at(-1)) + 7) % 7 : null);
      if (said !== null || fromText) { date = back(said ?? 0); other.value = date; other.hidden = (said ?? 0) < 2; days(); }
      fromText = said !== null;
      sports();
      show();
    };
    input.addEventListener('input', readLine);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
    other.addEventListener('change', () => { if (other.value) { date = other.value; show(); } });
    button.addEventListener('click', async () => {
      let answer;
      try {
        answer = await busy(button, () => api.logActivity({ title: read.title, sport: findSport(read.title)?.key ?? null, date, time: read.time,
          minutes, distanceKm: read.distanceKm, intensity: hard }), { done: 'Saved' });
      } catch (error) {
        showToast(error.message || 'Could not save it.');
        return;
      }
      refresh();
      await saved(sheet, answer, read.title, date);
    });
    // A tap on a chip leaves the keyboard as it is: closing it would move the chip away from under the finger.
    root.addEventListener('mousedown', (event) => { if (event.target.closest('.chip')) event.preventDefault(); });
    days();
    hardness();
    input.value = sport;
    if (sport) readLine(); else sports();
  });
}

// The first one of its kind in the Android app: whether such workouts go to Health Connect, asked in the same window.
async function saved(sheet, answer, title, date) {
  const share = await shareInfo(answer.session);
  const said = () => showToast(answer.message, { action: 'Undo', onAction: async () => {
    try { await api.deleteActivity(answer.id); } catch (error) { showToast(error.message || 'Could not take it back.'); }
    refresh();
  } });
  if (share && !share.workout.rule && share.workout.state !== 'recorded') {
    sheet.onClose = said; // over the question it would hide the answers
    await handSheet({ name: title, when: `Saved, ${formatDay(date)}`, template: 'share', on: sheet },
      (root) => renderShare($(root, '[data-region="share"]'), share));
    return;
  }
  sheet.close();
  said();
}
