// After a gym session: the numbers in one line, which muscles worked how hard, how it felt. What got stronger, every
// set and the coach's note (only when it is switched on) fold open. Right after the finish it plays once, in under a
// second: the tick draws itself, the numbers count up.
import { api } from '../api.js';
import { change, withWaiting } from '../outbox.js';
import { offerDelete } from '../components/delete-activity.js';
import { renderMuscleMap, setsPerMuscle, sessionLevels } from '../components/muscle-map.js';
import { renderShare, shareInfo } from '../components/share-workout.js';
import { showToast } from '../components/toast.js';
import { state } from '../state.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { formatWeight, setsText } from '../utils/format.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const FINISHED = 'sport-app-just-finished'; // set by the session screen, read once

function justFinished(id) {
  const mine = sessionStorage.getItem(FINISHED) === id;
  if (mine) sessionStorage.removeItem(FINISHED);
  return mine;
}

function celebrate(root) {
  if (still.matches) return;
  const start = 160; // the screen before fades away first
  $(root, '.done__tick').animate([{ transform: 'scale(0.5)', opacity: 0 }, { transform: 'none', opacity: 1 }],
    { duration: 380, delay: start, fill: 'backwards', easing: 'cubic-bezier(0.34, 1.45, 0.5, 1)' });
  $(root, '.done__tick path').animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
    { duration: 360, delay: start + 220, fill: 'backwards', easing: 'ease-out' });
  // "52 min", "14", "6.2 t": the number counts, the unit stays.
  const numbers = $$(root, '.done__line [data-field]').map((el) => {
    const [, digits, unit] = el.textContent.match(/^([\d.]+)(.*)$/) ?? [];
    return digits ? { el, to: Number(digits), decimals: digits.split('.')[1]?.length ?? 0, unit, text: el.textContent } : null;
  }).filter(Boolean);
  const t0 = performance.now() + start;
  const count = (now) => {
    const k = Math.min(1, Math.max(0, (now - t0) / 800));
    const eased = 1 - (1 - k) ** 3;
    numbers.forEach((n) => { n.el.textContent = k < 1 ? `${(n.to * eased).toFixed(n.decimals)}${n.unit}` : n.text; });
    if (k < 1 && root.isConnected) requestAnimationFrame(count);
  };
  requestAnimationFrame(count);
}

export async function init(root, params = []) {
  const id = params[0];
  const [session, result, saved, me, share] = await Promise.all([api.getSession(id), api.getSessionResult(id), api.getSessionLog(id),
    api.getMe().catch(() => null), shareInfo(id)]);
  const log = withWaiting(id, saved);
  // What was really done, set by set: after a swap the muscles of the other exercise (one typed by name has no entry of
  // its own: the planned one stands in).
  const done = log.sets.map((s) => ({ id: s.done ?? s.exercise, sets: 1 }));
  const media = done.length ? await api.getAllExerciseMedia([...new Set(done.map((x) => x.id))]) : {};

  fill(root, {
    title: session.title,
    duration: result.duration,
    sets: String(log.sets.length),
    volume: result.volume,
  });

  const worked = setsPerMuscle(done, media);
  $(root, '.done__muscles').hidden = !done.length;
  await renderMuscleMap($(root, '[data-region="map"]'), { levels: sessionLevels(worked) });

  // What went up, and by how much; the rest is under Every set.
  // (Sessions finished before 2026-12-22 have only the texts.)
  const ups = result.highlights.filter((h) => h.up).map((h) => ({ name: h.name ?? h.title, now: h.now ?? '', gain: h.gain ?? '' }));
  $(root, '[data-region="ups-card"]').hidden = !ups.length;
  fill(root, { upCount: `${ups.length} ${ups.length === 1 ? 'exercise' : 'exercises'} stronger` });
  renderList($(root, '[data-region="ups"]'), 'tpl-done-up', ups);

  drawWorkout(root, session, log);
  renderShare($(root, '[data-region="share"]'), share);
  offerDelete($(root, '[data-action="delete"]'), { id: result.activityId, title: session.title });
  if (justFinished(id)) celebrate(root);

  const chips = $$(root, '[data-region="feel"] .chip');
  // The coach's note: off unless switched on in Settings › Coach; one written before stays readable.
  if (result.coachNote) showCoachNote(root, result.coachNote);
  else if (me?.user?.coachNote && state.aiMode !== 'manual') waitForCoachNote(root, id);
  chips.forEach((chip) => chip.addEventListener('click', async () => {
    const on = !chip.classList.contains('is-selected');
    const before = chips.find((c) => c.classList.contains('is-selected'));
    chips.forEach((c) => c.classList.remove('is-selected'));
    chip.classList.toggle('is-selected', on);
    try {
      await change('feel', { session: id, feel: on ? chip.dataset.value : null });
    } catch {
      chip.classList.remove('is-selected');
      before?.classList.add('is-selected');
      showToast('Could not save your answer. Try again.');
      return;
    }
    if (on) showToast(`Noted: ${chip.textContent.toLowerCase()}. The coach uses it for the next session.`);
  }));
}

// Folded it shows its first sentence.
function showCoachNote(root, coachNote) {
  fill(root, { coachNote, noteStart: coachNote.split('. ')[0] });
  $(root, '.done__coach').hidden = false;
}

// The coach writes its note after the finish (it may take a while); show it once it is there.
async function waitForCoachNote(root, id, tries = 12) {
  for (let i = 0; i < tries; i += 1) {
    await new Promise((done) => setTimeout(done, 5000));
    if (!root.isConnected) return;
    const { coachNote } = await api.getSessionResult(id).catch(() => ({}));
    if (coachNote) {
      showCoachNote(root, coachNote);
      return;
    }
  }
}

// Each exercise with what was logged for it, equal sets as one ("3 × 6 · 80 kg"); what was planned shows only where
// it was not logged at all. A swapped exercise says what was done.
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
    if (!sets.length) return `Not logged · planned ${plannedText(x)}`;
    const other = log.swapped?.[x.id];
    const unit = (other ? other.seconds : x.hold && x.seconds) ? ' s' : '';
    const [first] = sets;
    const same = sets.length > 1 && sets.every((s) => s.weight === first.weight && s.reps === first.reps);
    const text = same ? `${sets.length} × ${first.reps}${unit}${first.weight ? ` · ${formatWeight(first.weight)}` : ''}`
      : sets.map((s) => (s.weight ? `${formatWeight(s.weight)} × ${s.reps}${unit}` : `${s.reps}${unit}`)).join(', ');
    return `${log.swaps?.[x.id] ? `${log.swaps[x.id]}: ` : ''}${text}`;
  };
  renderList($(root, '[data-region="workout"]'), 'tpl-done-exercise', session.exercises.map((x) => ({ ...x, logged: loggedText(x) })), (el, x) => { $(el, '[data-region="how"]').href = `#/exercise/${x.id}`; });
}
