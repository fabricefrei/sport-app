// Changing a gym or stretching session's exercises: the library picker sheet, a new entry for a picked exercise,
// and the body for PUT /sessions/{id}/plan. Used by the preview (before the start) and the running session.
import { api } from '../api.js';
import { renderThumb } from './exercise-thumb.js';
import { openSheet } from './sheet.js';
import { $, renderList } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

const HOLD = /plank|wall sit|hollow hold|dead hang|\bhold\b/i;

const loadTemplates = () => loadPartial('exercise-picker');

// Reps and weights go set by set (`per_set`); a hold or a stretch has sets and seconds (or reps) only.
export const perSet = (x) => !x.hold && Boolean(x.targets?.length);

// `why` goes along so an exercise put back with Undo keeps the coach's note (the server uses it only for one it
// does not have in the session any more).
export function planBody(exercises) {
  return exercises.map((x) => ({ ...(x.why ? { why: x.why.slice(0, 600) } : {}),
    id: x.id, sets: perSet(x) ? x.targets.length : x.sets ?? 2, reps: x.reps ?? null, seconds: x.seconds ?? null,
    weight: x.weight ?? null, ...(perSet(x) ? { per_set: x.targets.map((t) => ({ reps: t.reps, weight: t.weight ?? null })) } : {}),
  }));
}

// A picked library row as a planned exercise. A swap keeps the sets (and reps or seconds) of the one it replaces.
export function entryFor(row, current = null) {
  // a stretch or a hold (plank, wall sit) is planned in seconds, everything else in reps
  const hold = row.logging ? row.logging === 'seconds' : row.kind === 'mobility' || HOLD.test(row.name);
  const base = hold ? { sets: current?.sets ?? 2, seconds: current?.seconds ?? 30 } : { sets: current?.sets ?? 3, reps: current?.reps ?? 10 };
  return { id: row.id, name: row.name, logging: row.logging, sides: row.sides, load: row.load, ...base, weight: null,
    ...(hold ? {} : { targets: Array.from({ length: base.sets }, () => ({ reps: base.reps, weight: null })) }) };
}

// Library rows to pick from, each with its picture. `box` holds the list and, below it, the credit for the drawings.
export async function renderPickRows(box, list, rows, onPick) {
  await loadTemplates();
  const thumbs = [];
  renderList(list, 'tpl-pick-option', rows.map((r) => ({
    ...r, meta: [(r.primary ?? []).slice(0, 2).join(', '), r.equipment || 'Bodyweight'].filter(Boolean).join(' · '),
  })), (row, r) => {
    thumbs.push([$(row, '[data-region="thumb"]'), r.id]);
    $(row, 'button').addEventListener('click', (event) => onPick(r, event.currentTarget));
  });
  const credit = $(box, '[data-region="credit"]');
  credit.hidden = true;
  if (!rows.length) return;
  const media = await api.getAllExerciseMedia(rows.map((r) => r.id)).catch(() => ({})); // the names are enough without
  const shown = await Promise.all(thumbs.map(([el, id]) => media[id] && el.isConnected && renderThumb(el, media[id])));
  if (thumbs[0][0].isConnected) credit.hidden = !shown.includes('everkinetic');
}

// Opens the library sheet. Resolves with the picked library row, or null when the sheet is closed.
// A swap (`current`) starts with what fits best instead; typing searches the whole library.
export async function pickExercise({ isGym, taken, session, current = null }) {
  await loadTemplates();
  return new Promise((resolve) => {
    let picked = null;
    const { root: sheet, close } = openSheet('tpl-pick-sheet', { tall: true, onClose: () => resolve(picked) });

    $(sheet, '[data-region="pick-title"]').textContent = current ? `Swap ${current.name}` : (isGym ? 'Add exercise' : 'Add stretch');
    const intro = $(sheet, '[data-region="pick-intro"]');
    const options = $(sheet, '[data-region="pick-options"]');
    const kind = isGym ? 'strength' : 'mobility';

    let asked = 0;
    const show = async (find) => {
      asked += 1;
      const mine = asked;
      const found = await find();
      if (mine !== asked) return; // a newer search is on its way
      const rows = found.filter((r) => !taken.has(r.id) && (isGym || r.kind === 'mobility')).slice(0, 12);
      intro.hidden = rows.length > 0;
      renderPickRows(sheet, options, rows, (r) => { picked = r; close(); });
    };

    const any = () => api.searchExercises({ kind });
    const start = current ? async () => { const best = await api.getSwaps(session.id, current.id).catch(() => []); return best.length ? best : any(); } : any;
    const input = $(sheet, '[data-input="q"]');
    let wait;
    input.addEventListener('input', () => {
      clearTimeout(wait);
      const q = input.value.trim();
      wait = setTimeout(() => show(q ? () => api.searchExercises({ q, kind: isGym ? '' : kind }) : start), 250);
    });
    show(start);
  });
}
