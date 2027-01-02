// The heart rate strap (Android app only, HeartStrap.java): the page shows what the phone hears from it. Chosen once in the
// window here, it connects by itself with every workout.
// `sport:strap` on window: a new heart rate, or the strap came or went.
import { openSheet } from './sheet.js';
import { $, clone, fill } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

let now = { state: 'none', name: '', bpm: 0, found: [] }; // state: none (no Bluetooth), denied, off, search, on

window.sportStrap = (sent) => { now = sent; window.dispatchEvent(new Event('sport:strap')); };

export const strap = () => now;
export const askStrap = () => window.SportShell?.strapAsk?.();

const SAYS = {
  denied: 'The app may not look for devices nearby. Allow it in the phone’s settings for this app.',
  off: 'Bluetooth is off.',
  search: 'Looking for it. Put the strap on, most only send while you wear them. A watch has to send its heart rate.',
  on: '',
};

export async function openStrap() {
  await loadPartial('strap');
  const shell = window.SportShell; // without the app (the screen check) the window only shows what it was told
  const draw = () => {
    const { state, name, bpm, found } = now;
    const mine = $(root, '[data-region="mine"]');
    mine.hidden = !name;
    fill(mine, { name, bpm: bpm ? `${bpm} bpm` : 'not in reach' });
    const text = state === 'search' && name ? '' : SAYS[state] ?? '';
    $(root, '[data-region="says"]').textContent = text;
    const rest = found.filter((x) => x.name !== name);
    const list = $(root, '[data-region="found"]');
    list.hidden = !rest.length;
    list.replaceChildren(...rest.map((x) => {
      const row = fill(clone('tpl-strap-row'), { name: x.name });
      row.addEventListener('click', () => shell?.strapUse(x.id));
      return row;
    }));
  };
  const { root } = openSheet('tpl-strap', { onClose: () => { window.removeEventListener('sport:strap', draw); shell?.strapSearch(false); } });
  window.addEventListener('sport:strap', draw);
  $(root, '[data-action="forget"]').addEventListener('click', () => shell?.strapForget());
  draw();
  shell?.strapSearch(true);
}
