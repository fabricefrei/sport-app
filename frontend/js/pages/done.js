// Brief overview after finishing a session: the numbers, which muscles worked how hard, highlights.
import { api } from '../api.js';
import { renderMuscleMap, setsPerMuscle, sessionLevels } from '../components/muscle-map.js';
import { showToast } from '../components/toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { formatWeight, setsText } from '../utils/format.js';

export async function init(root, params = []) {
  const id = params[0];
  const [session, result, log] = await Promise.all([api.getSession(id), api.getSessionResult(id), api.getSessionLog(id)]);
  const media = await api.getAllExerciseMedia(session.exercises.map((ex) => ex.id));

  fill(root, {
    day: result.when,
    title: session.title,
    duration: result.duration,
    // What was logged; a result without logged sets falls back to the plan.
    sets: String(log.sets.length || session.exercises.reduce((n, ex) => n + ex.sets, 0)),
    volume: result.volume,
    ups: String(result.highlights.filter((h) => h.up).length),
    coachNote: result.coachNote,
  });

  await renderMuscleMap($(root, '[data-region="map"]'), { levels: sessionLevels(setsPerMuscle(session.exercises, media)) });

  renderList($(root, '[data-region="highlights"]'), 'tpl-done-highlight', result.highlights, (el, h) => {
    if (h.up) el.classList.add('is-up');
  });

  drawWorkout(root, session, log);

  const chips = $$(root, '[data-region="feel"] .chip');
  $(root, '.done__coach').hidden = !result.coachNote;
  if (!result.coachNote) waitForCoachNote(root, id);
  chips.forEach((chip) => chip.addEventListener('click', async () => {
    const on = !chip.classList.contains('is-selected');
    const before = chips.find((c) => c.classList.contains('is-selected'));
    chips.forEach((c) => c.classList.remove('is-selected'));
    chip.classList.toggle('is-selected', on);
    try {
      await api.setSessionFeel(id, on ? chip.dataset.value : null);
    } catch {
      chip.classList.remove('is-selected');
      before?.classList.add('is-selected');
      showToast('Could not save your answer. Try again.');
      return;
    }
    if (on) showToast(`Noted: ${chip.textContent.toLowerCase()}. The coach uses it for the next session.`);
  }));
}

// The coach writes its note after the finish (it may take a while); show it once it is there.
async function waitForCoachNote(root, id, tries = 12) {
  for (let i = 0; i < tries; i += 1) {
    await new Promise((done) => setTimeout(done, 5000));
    if (!root.isConnected) return;
    const { coachNote } = await api.getSessionResult(id).catch(() => ({}));
    if (coachNote) {
      fill(root, { coachNote });
      $(root, '.done__coach').hidden = false;
      return;
    }
  }
}

// Each exercise as planned, and what was logged for it (or "not logged"). A swapped exercise says what was done.
function drawWorkout(root, session, log) {
  $(root, '[data-region="fix"]').href = `#/session/${session.id}/fix`;
  const plannedText = (x) => {
    if (x.hold) return x.hold;
    if (x.load === 'none') return setsText(x, () => '');
    const added = x.load === 'added' || (!x.load && x.bodyweight);
    return setsText(x, (w) => (w != null ? `${added ? '+' : ''}${formatWeight(w)}` : added ? 'bodyweight' : 'weight found on the day'));
  };
  const loggedText = (x) => {
    const sets = log.sets.filter((s) => s.exercise === x.id).sort((a, b) => a.set - b.set);
    if (!sets.length) return 'Not logged';
    const unit = x.hold && x.seconds ? ' s' : '';
    const done = sets.map((s) => (s.weight ? `${formatWeight(s.weight)} × ${s.reps}${unit}` : `${s.reps}${unit}`)).join(', ');
    const swapped = log.swaps?.[x.id];
    return `${swapped ? `${swapped}: ` : 'Done: '}${done}`;
  };
  renderList($(root, '[data-region="workout"]'), 'tpl-done-exercise', session.exercises.map((x) => ({
    ...x, planned: plannedText(x), logged: loggedText(x),
  })), (el, x) => { $(el, '[data-region="how"]').href = `#/exercise/${x.id}`; });
}
