// Brief overview after finishing a session: the numbers, which muscles worked how hard, highlights.
import { api } from '../api.js';
import { renderMuscleMap, setsPerMuscle, sessionLevels } from '../components/muscle-map.js';
import { showToast } from '../components/toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

export async function init(root, params = []) {
  const id = params[0] ?? 'gym-full';
  const [session, result, media] = await Promise.all([api.getSession(id), api.getSessionResult(id), api.getAllExerciseMedia()]);

  fill(root, {
    day: result.when,
    title: session.title,
    duration: result.duration,
    sets: String(session.exercises.reduce((n, ex) => n + ex.sets, 0)),
    volume: result.volume,
    ups: String(result.highlights.filter((h) => h.up).length),
    coachNote: result.coachNote,
  });

  await renderMuscleMap($(root, '[data-region="map"]'), { levels: sessionLevels(setsPerMuscle(session.exercises, media)) });

  renderList($(root, '[data-region="highlights"]'), 'tpl-done-highlight', result.highlights, (el, h) => {
    if (h.up) el.classList.add('is-up');
  });

  const chips = $$(root, '[data-region="feel"] .chip');
  chips.forEach((chip) => chip.addEventListener('click', () => {
    const on = !chip.classList.contains('is-selected');
    chips.forEach((c) => c.classList.remove('is-selected'));
    chip.classList.toggle('is-selected', on);
    if (on) showToast(`Noted: ${chip.textContent.toLowerCase()}. The coach uses it for the next session.`);
  }));
}
