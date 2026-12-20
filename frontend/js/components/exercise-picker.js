// Changing a gym or stretching session's exercises: the library picker sheet, a new entry for a picked exercise,
// and the body for PUT /sessions/{id}/plan. Used by the preview (before the start) and the running session.
import { api } from '../api.js';
import { openSheet } from './sheet.js';
import { $, renderList } from '../utils/dom.js';

const HOLD = /plank|wall sit|hollow hold|dead hang|\bhold\b/i;

let templatesLoaded = null;

function loadTemplates() {
  templatesLoaded ??= fetch('pages/partials/exercise-picker.html')
    .then((res) => res.text())
    .then((html) => {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      holder.querySelectorAll('template').forEach((tpl) => document.body.appendChild(tpl));
    });
  return templatesLoaded;
}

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
  return { id: row.id, name: row.name, logging: row.logging, sides: row.sides, ...base, weight: null,
    ...(hold ? {} : { targets: Array.from({ length: base.sets }, () => ({ reps: base.reps, weight: null })) }) };
}

// Opens the library sheet. Resolves with the picked library row, or null when the sheet is closed.
// A swap (`current`) starts with exercises for the same main muscle (`muscle`); typing searches the whole library.
export async function pickExercise({ isGym, taken, current = null, muscle = '' }) {
  await loadTemplates();
  return new Promise((resolve) => {
    const { root: sheet, close } = openSheet('tpl-pick-sheet');
    let picked = null;
    const observer = new MutationObserver(() => {
      if (!sheet.isConnected) { observer.disconnect(); resolve(picked); }
    });
    observer.observe(document.body, { childList: true });

    $(sheet, '[data-region="pick-title"]').textContent = current ? `Swap ${current.name}` : (isGym ? 'Add exercise' : 'Add stretch');
    const intro = $(sheet, '[data-region="pick-intro"]');
    const options = $(sheet, '[data-region="pick-options"]');
    const kind = isGym ? 'strength' : 'mobility';

    const show = async (query) => {
      const rows = (await api.searchExercises(query)).filter((r) => !taken.has(r.id) && (isGym || r.kind === 'mobility')).slice(0, 12);
      intro.textContent = rows.length ? '' : 'Nothing found. Try another word.';
      renderList(options, 'tpl-pick-option', rows.map((r) => ({
        ...r, meta: [(r.primary ?? []).slice(0, 2).join(', '), r.equipment || 'Bodyweight'].filter(Boolean).join(' · '),
      })), (button, r) => button.addEventListener('click', () => { picked = r; close(); }));
    };

    const start = muscle ? { muscle, kind } : { kind };
    const input = $(sheet, '[data-input="q"]');
    let wait;
    input.addEventListener('input', () => {
      clearTimeout(wait);
      wait = setTimeout(() => show(input.value.trim() ? { q: input.value.trim(), kind: isGym ? '' : kind } : start), 250);
    });
    show(start);
  });
}
