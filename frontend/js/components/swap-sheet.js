// Swapping an exercise during a session (2G3, 2026-12-22): one good suggestion with its picture, "Another" for the
// next one, "Search" turns the same window into the library search. The log records what was actually done. Ticking
// "not here" also marks the equipment as missing in this gym, so it is not planned there again.
import { api } from '../api.js';
import { change } from '../outbox.js';
import { renderExerciseVisual } from './exercise-visual.js';
import { renderMuscleMap } from './muscle-map.js';
import { renderPickRows } from './exercise-picker.js';
import { openSheet } from './sheet.js';
import { sayDone } from './hand-sheet.js';
import { showToast } from './toast.js';
import { busy } from './busy.js';
import { $, fill } from '../utils/dom.js';

const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : '');

// fixing: a finished session is corrected, so it is about what was done and not about the gym or the plan.
export async function openSwap({ exercise, session, enqueue, onSwapped, fixing = false }) {
  const gym = session.gym ?? '';
  const taken = session.exercises.map((x) => x.id);
  const { root: sheet, close, step } = openSheet('tpl-swap-sheet');
  fill(sheet, { swapTitle: `Swap ${exercise.name}` });
  const missing = $(sheet, '[data-input="missing"]');
  // Only equipment can be missing: a bodyweight exercise, or no gym at all, has nothing to mark.
  missing.closest('label').hidden = fixing || !exercise.equipment || !gym;
  fill(sheet, { missingLabel: `${gym} has no ${(exercise.equipment ?? '').toLowerCase()}: don’t plan it here again` });

  const apply = async (name, button, row) => {
    const noKit = missing.checked;
    try {
      await busy(button, () => enqueue(() => change('swap', { session: session.id, exercise: exercise.id, name, missing: noKit, row: row && { id: row.id, logging: row.logging, load: row.load } })), { done: 'Swapped' });
    } catch {
      showToast('Could not save the swap. Try again.');
      return;
    }
    close();
    onSwapped();
    if (fixing) { showToast(`Changed to ${name}.`); return; }
    if (noKit) { showToast(`Noted: no ${exercise.equipment.toLowerCase()} at ${gym}. Logging ${name}.`); return; }
    // For today only, or for every week of the program when it has this workout.
    const known = row && await api.getSession(session.id).catch(() => null);
    showToast(`Swapped to ${name} for today.`, known?.everyWeek ? { action: 'Every week', onAction: async () => {
      try { sayDone(await api.everyWeek(session.id, exercise.id)); } catch (error) { showToast(error.message || 'Could not take it over.'); }
    } } : {});
  };

  const one = $(sheet, '[data-region="one"]');
  const search = $(sheet, '[data-region="search"]');
  const use = $(sheet, '[data-action="use"]');
  const another = $(sheet, '[data-action="another"]');
  let options = [];
  let i = 0;

  const show = async () => {
    const pick = options[i];
    const m = (await api.getAllExerciseMedia([pick.id]).catch(() => ({})))[pick.id];
    const stage = $(sheet, '[data-region="picture"]');
    if (m && !renderExerciseVisual(stage, { ...m, name: pick.name })) await renderMuscleMap(stage, m);
    stage.hidden = !m;
    fill(sheet, { pickName: pick.name,
      pickNote: [pick.same ? 'Same movement' : '', (m?.primary ?? pick.primary ?? []).slice(0, 2).map((x, n) => (n ? x : capital(x))).join(' and '), pick.equipment || 'body weight']
        .filter(Boolean).join(' · ') });
  };

  const openSearch = () => step(async () => {
    one.hidden = true;
    search.hidden = false;
    const input = $(sheet, '#swap-q');
    const list = $(sheet, '[data-region="results"]');
    const own = $(sheet, '[data-action="own-words"]');
    const find = async () => {
      const q = input.value.trim();
      const rows = q ? (await api.searchExercises({ q }).catch(() => [])).filter((r) => !taken.includes(r.id)).slice(0, 12) : options;
      if (q !== input.value.trim()) return;
      renderPickRows(search, list, rows, (r, button) => apply(r.name, button, r));
      own.hidden = !q || rows.some((r) => r.name.toLowerCase() === q.toLowerCase());
      own.textContent = `Log “${q}”`;
    };
    let wait;
    input.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(find, 250); });
    own.addEventListener('click', () => apply(input.value.trim(), own));
    await find();
    input.focus({ preventScroll: true });
  });

  $(sheet, '[data-action="search"]').addEventListener('click', openSearch);
  use.addEventListener('click', () => apply(options[i].name, use, options[i]));
  another.addEventListener('click', () => step(async () => { i = (i + 1) % options.length; await show(); }));

  options = await api.getSwaps(session.id, exercise.id).catch(() => []); // the closest first
  if (!sheet.isConnected) return;
  if (!options.length) { openSearch(); return; }
  another.hidden = options.length < 2;
  await step(async () => {
    await show();
    one.classList.remove('is-loading');
  });
}
