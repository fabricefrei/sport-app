// Corrects something that was done (the owner, 2026-12-26): its name, sport, day, length, distance, how hard it was. The
// server says what of it can change (`can`): a recording keeps its start, a workout of the plan its name. Only what is
// different is sent; Undo sends the values from before. The sets of a gym session are corrected in the session itself
// (pages/session.js, #/session/<id>/fix).
import { api } from '../api.js';
import { isoDay } from '../phone-copy.js';
import { busy } from './busy.js';
import { handSheet, pickOne, refresh } from './hand-sheet.js';
import { lengthPicker } from './length-picker.js';
import { showToast } from './toast.js';
import { $, clone, fill } from '../utils/dom.js';
import { formatDay, formatDuration } from '../utils/format.js';
import { numberBetween } from '../utils/number.js';
import { setIcon } from '../utils/kind-icon.js';
import { loadPartial } from '../utils/partials.js';
import { commonSports, findSport, sportByKey, suggestSports } from '../utils/sports.js';

const HARD = [['Easy', 'easy'], ['Moderate', 'moderate'], ['Hard', 'hard']];
const COMMON = 8; // sports to tap before anything is typed
const back = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return isoDay(d); };

// on: the window that is open already. onSaved(): shows the new values, also after Undo.
export async function openEditDone(id, { on = null, onSaved = refresh } = {}) {
  let was;
  try { [was] = await Promise.all([api.getActivity(id), loadPartial('add-activity')]); } catch (error) { showToast(error.message || 'Could not open it.'); return; }
  const now = { ...was };
  const can = (field) => was.can.includes(field);

  const sheet = await handSheet({ name: 'Edit workout', when: `${was.title}, ${formatDay(was.date)}`, template: 'edit', on }, (root) => {
    was.can.forEach((field) => { $(root, `[data-part="${field}"]`).hidden = false; });
    $(root, '[data-region="numbers"]').hidden = !can('distanceKm') && !can('avgHr');
    const button = $(root, '[data-action="save"]');
    const name = $(root, '[data-input="title"]');
    name.value = was.title;

    const chips = $(root, '[data-region="sports"]');
    const search = $(root, '[data-input="sport"]');
    const chip = (label, sport, run) => {
      const el = fill(clone('tpl-sport-chip'), { label });
      setIcon(el, { kind: sport?.kind ?? now.kind, sport: sport?.key, title: label });
      el.addEventListener('click', run);
      return el;
    };
    const showSport = () => {
      const sport = sportByKey(now.sport);
      const mine = chip(sport?.name ?? (was.sportName || 'Not known'), sport, () => {});
      mine.classList.add('is-selected');
      const other = Object.assign(document.createElement('button'), { type: 'button', className: 'chip', textContent: 'Other sport' });
      other.addEventListener('click', () => { search.hidden = false; search.value = ''; showChoice(); search.focus(); });
      chips.replaceChildren(mine, other);
      search.hidden = true;
    };
    const showChoice = () => {
      const list = search.value.trim() ? suggestSports(search.value, COMMON) : commonSports().slice(0, COMMON).map((sport) => ({ sport, label: sport.name }));
      chips.replaceChildren(...list.map(({ sport, label }) => chip(label, sport, () => {
        const old = sportByKey(now.sport);
        // A name that only says the sport goes along: "Hike" becomes "Football", "Hike with Anna" stays.
        if (can('title') && old && [old.name, old.de].some((x) => x?.toLowerCase() === name.value.trim().toLowerCase())) name.value = label;
        now.sport = sport.key;
        showSport();
      })));
    };
    search.addEventListener('input', showChoice);
    search.addEventListener('keydown', (event) => { if (event.key === 'Enter') $(chips, '.chip')?.click(); });
    if (can('sport')) showSport();

    const date = $(root, '[data-input="date"]');
    date.max = back(0);
    date.min = was.date < back(60) ? was.date : back(60);
    date.value = was.date;
    const days = [['Today', back(0)], ['Yesterday', back(1)]];
    if (!days.some(([, day]) => day === was.date)) days.push([formatDay(was.date).split(' ').map((x) => x.slice(0, 3)).join(' '), was.date]);
    const showDay = () => pickOne($(root, '[data-region="days"]'), [...days, ['Another day', '']],
      days.some(([, day]) => day === now.date) ? now.date : '', (value) => {
        date.hidden = Boolean(value);
        if (value) now.date = value; else { date.value = now.date; date.showPicker?.(); }
      });
    date.addEventListener('change', () => { if (date.value) now.date = date.value; });
    showDay();

    const cuts = $(root, '[data-field="cuts"]');
    lengthPicker($(root, '[data-region="length"]'), { minutes: was.minutes, onPick: (minutes) => {
      now.minutes = minutes;
      button.disabled = !minutes;
      const less = was.recorded && minutes ? was.minutes - minutes : 0;
      cuts.hidden = less <= 0;
      fill(root, { cuts: less > 0 ? `The last ${formatDuration(less)} of the recording will not count${now.distanceKm ? ', and the distance gets shorter with it' : ''}.` : '' });
    } });
    const km = $(root, '[data-input="km"]');
    const hr = $(root, '[data-input="hr"]');
    km.value = was.distanceKm ?? '';
    hr.value = was.avgHr ?? '';
    pickOne($(root, '[data-region="hard"]'), HARD, was.intensity, (value) => { now.intensity = value; });
    // A tap on a chip leaves the keyboard as it is: closing it would move the chip away from under the finger.
    root.addEventListener('mousedown', (event) => { if (event.target.closest('.chip')) event.preventDefault(); });

    button.addEventListener('click', async () => {
      try {
        if (can('title')) {
          now.title = name.value.trim();
          if (!now.title) { name.focus(); throw new Error('The name is missing.'); }
        }
        // One typed as before is no change, however many decimals the field shows.
        if (can('distanceKm')) now.distanceKm = km.value === String(was.distanceKm ?? '') ? was.distanceKm : numberBetween(km, 'Distance', 0, 1000, { unit: 'km', optional: true });
        if (can('avgHr')) now.avgHr = numberBetween(hr, 'Avg heart rate', 30, 250, { whole: true, optional: true });
        const changed = was.can.filter((field) => now[field] !== was[field]);
        // Renamed after another sport ("Football") without touching the chips: that sport is meant.
        if (changed.includes('title') && !changed.includes('sport') && can('sport')) {
          const said = findSport(now.title);
          if (said && said.key !== was.sport && said.name.toLowerCase() === now.title.toLowerCase()) { now.sport = said.key; changed.push('sport'); }
        }
        const pick = (from) => Object.fromEntries(changed.map((field) => [field, from[field]]));
        if (changed.length) await busy(button, () => api.editActivity(id, pick(now)), { done: 'Saved' });
        sheet.close();
        if (!changed.length) return;
        onSaved();
        showToast('Workout changed.', { action: 'Undo', onAction: async () => {
          try { await api.editActivity(id, pick(was)); } catch (error) { showToast(error.message || 'Could not take it back.'); }
          onSaved();
        } });
      } catch (error) {
        showToast(error.message || 'Could not save it.');
      }
    });
  });
}

// The Edit button of a page about something done; hidden without an id.
export function offerEdit(button, id, options) {
  button.hidden = !id;
  if (id) button.onclick = () => openEditDone(id, options);
}
