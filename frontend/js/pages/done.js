// Brief overview after finishing a session: the numbers, which muscles worked how hard, highlights. Right after the
// finish it plays once, in under a second: the tick draws itself, the numbers count up, the bars grow.
import { api } from '../api.js';
import { renderMuscleMap, setsPerMuscle, sessionLevels } from '../components/muscle-map.js';
import { showToast } from '../components/toast.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { muscleName } from '../components/named-map.js';
import { formatWeight, setsText } from '../utils/format.js';

const BARS = 4;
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
  $$(root, '.done__bar-way i').forEach((bar, i) => bar.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }],
    { duration: 600, delay: start + 200 + i * 60, fill: 'backwards', easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }));
  // "52 min", "14", "6.2 t": the number counts, the unit stays.
  const numbers = $$(root, '.done__stat strong').map((el) => {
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
  const [session, result, log] = await Promise.all([api.getSession(id), api.getSessionResult(id), api.getSessionLog(id)]);
  // What was really done, set by set: after a swap the muscles of the other exercise (one typed by name has no entry of
  // its own: the planned one stands in).
  const done = log.sets.map((s) => ({ id: s.done ?? s.exercise, sets: 1 }));
  const media = done.length ? await api.getAllExerciseMedia([...new Set(done.map((x) => x.id))]) : {};

  fill(root, {
    day: result.when,
    title: session.title,
    duration: result.duration,
    sets: String(log.sets.length),
    volume: result.volume,
    ups: String(result.highlights.filter((h) => h.up).length),
    coachNote: result.coachNote,
  });

  const worked = setsPerMuscle(done, media);
  $(root, '.done__muscles').hidden = !done.length;
  await renderMuscleMap($(root, '[data-region="map"]'), { levels: sessionLevels(worked) });
  const most = Object.entries(worked).sort((a, b) => b[1] - a[1]).slice(0, BARS);
  renderList($(root, '[data-region="bars"]'), 'tpl-done-bar', most.map(([muscle, n]) => ({ name: muscleName(muscle), sets: String(n), n })),
    (el, bar) => $(el, 'i').style.setProperty('--part', `${(bar.n / most[0][1]) * 100}%`));

  renderList($(root, '[data-region="highlights"]'), 'tpl-done-highlight', result.highlights, (el, h) => {
    if (h.up) el.classList.add('is-up');
  });

  drawWorkout(root, session, log);
  if (justFinished(id)) celebrate(root);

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
    const other = log.swapped?.[x.id];
    const unit = (other ? other.seconds : x.hold && x.seconds) ? ' s' : '';
    const done = sets.map((s) => (s.weight ? `${formatWeight(s.weight)} × ${s.reps}${unit}` : `${s.reps}${unit}`)).join(', ');
    const swapped = log.swaps?.[x.id];
    return `${swapped ? `${swapped}: ` : 'Done: '}${done}`;
  };
  renderList($(root, '[data-region="workout"]'), 'tpl-done-exercise', session.exercises.map((x) => ({
    ...x, planned: plannedText(x), logged: loggedText(x),
  })), (el, x) => { $(el, '[data-region="how"]').href = `#/exercise/${x.id}`; });
}
