// Session preview: look at a gym or stretching session before it starts, and change it. Nothing runs until Start.
// A session that has started (or is finished) opens the session screen instead.
import { api } from '../api.js';
import { getActive } from '../active-session.js';
import { replaceWith } from '../router.js';
import { pickExercise, entryFor, perSet, planBody } from '../components/exercise-picker.js';
import { showToast } from '../components/toast.js';
import { bindStepper } from '../components/stepper.js';
import { renderMuscleMap } from '../components/muscle-map.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { formatWeight, setsText } from '../utils/format.js';

const WEIGHT_STEP = 2.5;

export async function init(root, params) {
  const id = params[0];
  const [session, log] = await Promise.all([api.getSession(id), api.getSessionLog(id).catch(() => ({ sets: [] }))]);
  if (session.status !== 'planned' || getActive()?.id === session.id || log.sets.length) {
    replaceWith(`#/session/${session.id}`); // started or finished: the session screen shows it as it is
    return;
  }
  const isGym = session.kind === 'strength';
  let exercises = session.exercises;
  let media = {};

  // Saving: the whole list each time, in order, so a quick Start never overtakes the last change.
  let writes = Promise.resolve();
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = null;
    const sent = planBody(exercises);
    writes = writes.then(() => api.editSession(session.id, sent)).then((fresh) => {
      // keep the server's view of every exercise (names, notes, weights it knows) without redrawing open cards
      const byId = Object.fromEntries(fresh.exercises.map((x) => [x.id, x]));
      exercises = exercises.map((x) => byId[x.id] ?? x);
      return fresh;
    }).catch((error) => { showToast(error.message || 'Could not save the change.'); });
    return writes;
  };
  const saveSoon = () => { clearTimeout(timer); timer = setTimeout(save, 600); };

  const showHead = () => fill(root, {
    day: session.day,
    title: session.title,
    meta: [`${session.minutes} min`, `${exercises.length} ${isGym ? 'exercises' : 'stretches'}`, session.gym].filter(Boolean).join(' · '),
    summary: session.summary,
  });

  const list = $(root, '[data-region="exercises"]');
  const target = (x) => {
    if (x.hold) return x.seconds || x.reps ? `${x.sets} × ${x.seconds ? `${x.seconds} s` : x.reps}` : x.hold;
    if (x.load === 'none') return setsText(x, () => '');
    const added = x.load === 'added' || (!x.load && x.bodyweight);
    return setsText(x, (w) => (w != null ? `${added ? '+' : ''}${formatWeight(w)}` : added ? 'bodyweight' : 'find your weight'));
  };

  const draw = async (openIndex = -1) => {
    media = { ...media, ...await api.getAllExerciseMedia(exercises.map((x) => x.id).filter((x) => !media[x])) };
    showHead();
    renderList(list, 'tpl-preview-exercise', exercises.map((x) => ({ ...x, target: target(x) })), (card, x, index) => {
      const item = () => exercises[index];
      const retarget = () => fill(card, { target: target(item()) });
      if (index === openIndex) $(card, 'details').open = true;
      $(card, '[data-region="how"]').href = `#/exercise/${x.id}`;
      $(card, '[data-region="last-line"]').hidden = !x.last;
      $(card, '[data-region="why"]').hidden = !x.why;
      const m = media[x.id] ?? {};
      renderMuscleMap($(card, '[data-region="map"]'), { primary: m.primary ?? [], secondary: m.secondary ?? [] });

      const change = (patch) => {
        exercises[index] = { ...item(), ...patch };
        retarget();
        saveSoon();
      };
      if (perSet(x)) {
        drawSets(card, index, change);
        bindCardLinks(card, index, item);
        return;
      }
      bindStepper($(card, '[data-region="sets"]'), { value: x.sets ?? 2, min: 1, max: 10, label: 'sets', onChange: (sets) => change({ sets }) });

      // Reps, or seconds for a hold; an old stretch that only has a text ("2 × 45 s per side") keeps its text.
      const timed = Boolean(x.seconds);
      $(card, '[data-region="reps-field"]').hidden = !timed && !x.reps;
      // an older stretch with only a text ("2 × 45 s per side") has nothing to count: it can be swapped or removed
      $(card, '.preview__fields').hidden = !timed && !x.reps;
      if (timed) {
        $(card, '[data-region="reps-label"]').textContent = 'Seconds';
        bindStepper($(card, '[data-region="reps"]'), { value: x.seconds, min: 5, max: 600, step: 5, label: 'seconds', onChange: (seconds) => change({ seconds }) });
      } else if (x.reps) {
        bindStepper($(card, '[data-region="reps"]'), { value: x.reps, min: 1, max: 100, label: 'reps', onChange: (reps) => change({ reps }) });
      }

      bindCardLinks(card, index, item);
    });
  };

  // One line per set: reps on a stepper, kg typed. A weight typed into a set is copied to the later sets that
  // had the same weight, so equal sets take one entry and a top set plus back-offs takes two.
  const drawSets = (card, index, change) => {
    const x = exercises[index];
    const added = x.load === 'added' || (!x.load && x.bodyweight);
    $(card, '.preview__fields').hidden = true;
    $(card, '[data-region="per-set"]').hidden = false;
    // a crunch, a side plank done in reps, a neck hold: reps only, no kg box
    $(card, '[data-region="per-set"]').classList.toggle('preview__sets--no-kg', x.load === 'none');
    $(card, '[data-region="kg-head"]').textContent = added ? '+kg' : 'kg';
    const rows = $(card, '[data-region="set-rows"]');
    const setTargets = (targets) => change({ targets, sets: targets.length });
    const drawRows = () => {
      const targets = exercises[index].targets;
      renderList(rows, 'tpl-preview-set', targets.map((t, i) => ({ ...t, num: i + 1 })), (row, t, i) => {
        bindStepper($(row, '[data-region="reps"]'), {
          value: t.reps ?? 8, min: 1, max: 100, label: `reps in set ${i + 1}`,
          onChange: (reps) => setTargets(exercises[index].targets.map((s, n) => (n === i ? { ...s, reps } : s))),
        });
        const weight = $(row, '[data-input="weight"]');
        weight.value = t.weight ?? '';
        weight.hidden = x.load === 'none';
        weight.placeholder = added ? 'none' : 'on the day';
        weight.step = String(WEIGHT_STEP / 5);
        weight.setAttribute('aria-label', `${added ? 'Added weight' : 'Weight'} in set ${i + 1}, kg`);
        weight.addEventListener('change', () => {
          const kg = Number.parseFloat(weight.value);
          const value = Number.isFinite(kg) && kg > 0 ? Math.min(500, kg) : null;
          const before = exercises[index].targets[i].weight ?? null;
          const next = exercises[index].targets.map((s, n) => (
            n === i || (n > i && (s.weight ?? null) === before) ? { ...s, weight: value } : s));
          setTargets(next);
          $$(rows, '[data-input="weight"]').forEach((input, n) => { if (n > i) input.value = next[n].weight ?? ''; });
        });
      });
      const count = exercises[index].targets.length;
      $(card, '[data-action="add-set"]').disabled = count >= 10;
      $(card, '[data-action="remove-set"]').disabled = count <= 1;
    };
    $(card, '[data-action="add-set"]').addEventListener('click', () => {
      const targets = exercises[index].targets;
      if (targets.length >= 10) return;
      setTargets([...targets, { ...targets[targets.length - 1] }]);
      drawRows();
    });
    $(card, '[data-action="remove-set"]').addEventListener('click', () => {
      const targets = exercises[index].targets;
      if (targets.length <= 1) return;
      setTargets(targets.slice(0, -1));
      drawRows();
    });
    drawRows();
  };

  const bindCardLinks = (card, index, item) => {
    $(card, '[data-action="swap"]').addEventListener('click', () => pick({ replace: index }));
    $(card, '[data-action="remove"]').addEventListener('click', async () => {
      if (exercises.length === 1) { showToast('A session needs at least one exercise.'); return; }
      const removed = item();
      exercises = exercises.filter((_, i) => i !== index);
      await save();
      await draw();
      // nothing is lost: Undo puts it back where it was, with its sets and weights
      showToast(`${removed.name} removed.`, { action: 'Undo', onAction: async () => {
        if (!root.isConnected || exercises.some((x) => x.id === removed.id)) return;
        exercises = [...exercises.slice(0, index), removed, ...exercises.slice(index)];
        await save();
        await draw(index);
      } });
    });
  };

  // Library sheet: add an exercise, or swap one for another (it keeps the sets of the one it replaces).
  const pick = async ({ replace = -1 } = {}) => {
    const current = replace >= 0 ? exercises[replace] : null;
    const row = await pickExercise({ isGym, taken: new Set(exercises.map((x) => x.id)), current,
      muscle: current ? (media[current.id]?.primary ?? [])[0] ?? '' : '' });
    if (!row || !root.isConnected) return;
    const added = entryFor(row, current);
    if (replace >= 0) exercises = exercises.map((x, i) => (i === replace ? added : x));
    else exercises = [...exercises, added];
    const fresh = await save();
    if (!fresh) exercises = (await api.getSession(session.id)).exercises; // refused: show what is saved
    await draw(replace >= 0 ? replace : exercises.length - 1);
    if (fresh) showToast(replace >= 0 ? `Swapped to ${row.name}.` : `${row.name} added.`);
  };

  await draw();
  $(root, '[data-region="add-label"]').textContent = isGym ? 'Add exercise' : 'Add stretch';
  $(root, '[data-action="add"]').addEventListener('click', () => pick());

  const start = $(root, '[data-action="start"]');
  start.textContent = isGym ? 'Start session' : 'Start stretching';
  start.addEventListener('click', async () => {
    start.disabled = true;
    if (timer) save();
    await writes;
    replaceWith(`#/session/${session.id}`);
  });
}
