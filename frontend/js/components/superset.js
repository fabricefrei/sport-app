// Supersets on the screen: the line that joins exercises done in turns in every list of them, and the window that finds
// a partner for one (the owner's pick of 2027-01-02). The rules are in js/utils/supersets.js.
import { bindStepper } from './stepper.js';
import { renderPickRows } from './exercise-picker.js';
import { handSheet } from './hand-sheet.js';
import { muscleName } from './named-map.js';
import { $, clone, fill } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';
import { MOST, blocksOf, disturbs, roundsOf } from '../utils/supersets.js';

export const loadSupersets = () => loadPartial('superset');

const roundsText = (n) => `${n} round${n > 1 ? 's' : ''}`;

// Joins the rows of a list: rows[i] shows items[i]. `tools` ({ onRounds(block, n), onThird(block), onSplit(block) },
// block: the exercises) makes the line above them one that folds open. Needs loadSupersets() before.
export function joinRows(rows, items, tools = null) {
  blocksOf(items).filter((block) => block.length > 1).forEach((places) => {
    const block = places.map((i) => items[i]);
    const head = fill(clone(tools ? 'tpl-superset-edit' : 'tpl-superset-head'), { rounds: roundsText(roundsOf(block)) });
    rows[places[0]].before(head);
    places.forEach((i) => rows[i].classList.add('in-superset'));
    rows[places.at(-1)].classList.add('is-last');
    if (!tools) return;
    head.dataset.superset = block[0].id;
    bindStepper($(head, '[data-region="rounds"]'), { value: roundsOf(block), min: 1, max: 10, label: 'rounds', onChange: (n) => {
      fill(head, { rounds: roundsText(n) });
      tools.onRounds(block, n);
    } });
    const third = $(head, '[data-action="third"]');
    third.hidden = block.length >= MOST;
    third.addEventListener('click', () => tools.onThird(block));
    $(head, '[data-action="split"]').addEventListener('click', () => tools.onSplit(block));
  });
}

const low = (muscle) => muscleName(muscle).toLowerCase();

// block: the exercises that get a partner (one, or the two of a superset). free: the exercises of this workout that can
// be it. muscles(id): { primary, secondary }. onPick(exercise) gets one of `free`; onLibrary() leads to the library.
export async function findPartner({ block, free, muscles, onPick, onLibrary }) {
  await loadSupersets();
  const mine = block.map((x) => muscles(x.id));
  const fits = free.filter((x) => !mine.some((m) => disturbs(m, muscles(x.id))));
  const main = mine[0].primary?.[0];
  const reason = (x) => {
    if (!fits.includes(x)) return 'Same muscles: harder, fewer reps';
    const its = muscles(x.id).primary?.[0];
    return [its && muscleName(its), main && `${low(main)} can rest`].filter(Boolean).join(' · ');
  };
  const sheet = await handSheet({ name: block.length > 1 ? 'Add a third' : 'Superset with', when: block.map((x) => x.name).join(' + '),
    template: 'superset' }, (root) => {
    [['fits', fits], ['others', free.filter((x) => !fits.includes(x))]].forEach(([region, list]) => {
      $(root, `[data-region="${region}"]`).hidden = !list.length;
      renderPickRows($(root, `[data-region="${region}-list"]`), list.map((x) => ({ id: x.id, name: x.name, meta: reason(x) })), (row) => {
        sheet.close();
        onPick(free.find((x) => x.id === row.id));
      });
    });
    $(root, '[data-action="library"]').addEventListener('click', () => { sheet.close(); onLibrary(); });
  });
}

export const madeText = (minutes) => (minutes > 0 ? `Superset made, about ${minutes} min shorter.` : 'Superset made.');
