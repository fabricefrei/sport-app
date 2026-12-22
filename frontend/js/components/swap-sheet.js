// Swapping an exercise during a session (2G3, 2026-12-22): one good suggestion with its picture, "Another" for the
// next one, "Search" turns the same window into the library search. The log records what was actually done. Ticking
// "not here" also marks the equipment as missing in this gym, so it is not planned there again.
import { api } from '../api.js';
import { renderExerciseVisual } from './exercise-visual.js';
import { renderMuscleMap } from './muscle-map.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { busy } from './busy.js';
import { $, fill, renderList } from '../utils/dom.js';

const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : '');

// What to suggest: the exercise's own alternatives (names), then others from the library for the same main muscle.
async function suggestions(exercise, taken, muscle) {
  const byName = await Promise.all((exercise.swaps ?? []).map(async (name) => (
    (await api.searchExercises({ q: name }).catch(() => [])).find((r) => r.name === name) ?? { id: null, name, primary: [] })));
  const same = muscle ? await api.searchExercises({ muscle, kind: 'strength' }).catch(() => []) : [];
  const seen = new Set([exercise.id, ...taken]);
  return [...byName, ...same].filter((r) => {
    const key = r.id ?? r.name;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => !a.id - !b.id).slice(0, 12); // the ones with a picture first
}

export async function openSwap({ exercise, session, enqueue, media, onSwapped }) {
  const gym = document.getElementById('gym-select')?.selectedOptions[0]?.text ?? '';
  const main = media[exercise.id]?.primary?.[0] ?? '';
  const taken = session.exercises.map((x) => x.id);
  const { root: sheet, close, step } = openSheet('tpl-swap-sheet');
  fill(sheet, { swapTitle: `Swap ${exercise.name}` });
  const missing = $(sheet, '[data-input="missing"]');
  // Only equipment can be missing: a bodyweight exercise, or no gym at all, has nothing to mark.
  missing.closest('label').hidden = !exercise.equipment || !gym;
  fill(sheet, { missingLabel: `${gym} has no ${(exercise.equipment ?? '').toLowerCase()}: don’t plan it here again` });

  const apply = async (name, button) => {
    const noKit = missing.checked;
    try {
      await busy(button, () => enqueue(() => api.swapExercise(session.id, { exercise: exercise.id, name, missing: noKit })), { done: 'Swapped' });
    } catch {
      showToast('Could not save the swap. Try again.');
      return;
    }
    close();
    onSwapped(name);
    showToast(noKit ? `Noted: no ${exercise.equipment.toLowerCase()} at ${gym}. Logging ${name}.` : `Swapped to ${name} for today.`);
  };

  const one = $(sheet, '[data-region="one"]');
  const search = $(sheet, '[data-region="search"]');
  const use = $(sheet, '[data-action="use"]');
  const another = $(sheet, '[data-action="another"]');
  let options = [];
  let i = 0;

  const show = async () => {
    const pick = options[i];
    const m = pick.id ? (await api.getAllExerciseMedia([pick.id]).catch(() => ({})))[pick.id] : null;
    const stage = $(sheet, '[data-region="picture"]');
    if (m && !renderExerciseVisual(stage, { ...m, name: pick.name })) await renderMuscleMap(stage, m);
    stage.hidden = !m;
    fill(sheet, { pickName: pick.name,
      pickNote: [(m?.primary ?? pick.primary ?? []).slice(0, 2).map((x, n) => (n ? x : capital(x))).join(' and '), pick.equipment || (pick.id ? 'body weight' : '')]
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
      const rows = (await api.searchExercises(q ? { q } : { muscle: main, kind: 'strength' }).catch(() => []))
        .filter((r) => !taken.includes(r.id)).slice(0, 12);
      if (q !== input.value.trim()) return;
      renderList(list, 'tpl-swap-row', rows.map((r) => ({
        ...r, meta: [(r.primary ?? []).slice(0, 2).join(', '), r.equipment || 'Bodyweight'].filter(Boolean).join(' · '),
      })), (row, r) => $(row, 'button').addEventListener('click', (event) => apply(r.name, event.currentTarget)));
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
  use.addEventListener('click', () => apply(options[i].name, use));
  another.addEventListener('click', () => step(async () => { i = (i + 1) % options.length; await show(); }));

  options = await suggestions(exercise, taken, main);
  if (!sheet.isConnected) return;
  if (!options.length) { openSearch(); return; }
  another.hidden = options.length < 2;
  await step(async () => {
    await show();
    one.classList.remove('is-loading');
  });
}
