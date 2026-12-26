// "+ Add" at the top of Training and Plan: what a week can take besides its plan, all by hand.
import { openAddActivity } from './add-activity.js';
import { openDaysOff } from './days-off.js';
import { handSheet, rows } from './hand-sheet.js';
import { openLogActivity } from './log-activity.js';
import { openTrainNow } from './train-now.js';
import { loadPartial } from '../utils/partials.js';
import { $ } from '../utils/dom.js';

export async function openAddToWeek() {
  await loadPartial('add-activity'); // the card of "Already done" comes from there
  const on = await handSheet({ name: 'Add to your week', template: 'menu' }, (root) => rows($(root, '[data-region="rows"]'), [
    { icon: 'player-play', label: 'Train now', note: 'from your program or empty', run: () => openTrainNow(on) },
    { icon: 'check', label: 'Already done', note: 'without a watch', run: () => openLogActivity(on) },
    { icon: 'calendar', label: 'Fixed activity', note: 'class, team, hike', run: () => { on.close(); openAddActivity(); } },
    { icon: 'sun', label: 'Days off', note: 'holiday, trip, ill', run: () => openDaysOff(on) },
  ]));
}
