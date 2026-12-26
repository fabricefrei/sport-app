// How long something was: chips for the usual lengths, and "Other" for any other one in hours and minutes.
import { $, clone } from '../utils/dom.js';
import { formatDuration } from '../utils/format.js';
import { readNumber } from '../utils/number.js';
import { pickOne } from './hand-sheet.js';

const LENGTHS = [30, 45, 60, 90, 120, 180, 240, 360];
const OTHER = 'other';

// onPick(minutes) runs with null while what is typed is no length. `typed`: the event that counts in the two fields
// ("input": every letter, "change": when the field is left). Returns { show(minutes) }.
export function lengthPicker(box, { minutes = null, typed = 'input', onPick }) {
  const el = clone('tpl-length');
  const own = $(el, '[data-region="own"]');
  const wrong = $(el, '[data-region="wrong"]');
  const hours = $(el, '[data-input="hours"]');
  const mins = $(el, '[data-input="minutes"]');

  const write = (m) => {
    hours.value = m >= 60 ? String(Math.floor(m / 60)) : '';
    mins.value = m && m % 60 ? String(m % 60) : '';
  };
  const show = (m, other = m !== null && !LENGTHS.includes(m)) => {
    pickOne($(el, '[data-region="chips"]'), [...LENGTHS.map((n) => [formatDuration(n), n]), ['Other', OTHER]], other ? OTHER : m, (picked) => {
      own.hidden = picked !== OTHER;
      wrong.hidden = true;
      if (picked !== OTHER) { onPick(picked); return; }
      write(m);
      hours.focus();
      hours.select(); // typing replaces what stood there
      onPick(m);
    });
    // the keyboard stays, except for the chip that needs it itself
    el.querySelectorAll('.chip').forEach((chip) => chip.addEventListener('mousedown', (event) => event.preventDefault()));
    own.hidden = !other;
    wrong.hidden = true;
    if (other) write(m);
  };
  const read = () => {
    const [h, m] = [readNumber(hours) ?? 0, readNumber(mins) ?? 0];
    const all = Math.round(h * 60 + m);
    const fits = all >= 5 && all <= 1440;
    wrong.hidden = fits || all === 0;
    onPick(fits ? all : null);
  };
  [hours, mins].forEach((input) => {
    input.addEventListener(typed, read);
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
  });
  show(minutes);
  box.replaceChildren(el);
  return { show };
}
