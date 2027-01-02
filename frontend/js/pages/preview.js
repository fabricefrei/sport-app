// Session preview: look at a gym or stretching session before it starts, and change it. Nothing runs until Start.
// A session that has started (or is finished) opens the session screen instead.
import { api } from '../api.js';
import { change } from '../outbox.js';
import { getActive } from '../active-session.js';
import { replaceWith } from '../router.js';
import { leavePage, offerDeletePlanned } from '../components/delete-planned.js';
import { offerEveryWeek } from '../components/hand-sheet.js';
import { menuButton } from '../components/workout-menu.js';
import { pickExercise, entryFor, perSet } from '../components/exercise-picker.js';
import { showToast } from '../components/toast.js';
import { bindStepper } from '../components/stepper.js';
import { muscleThumb } from '../components/muscle-zoom.js';
import { findPartner, joinRows, loadSupersets, madeText } from '../components/superset.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { roundText, targetText } from '../utils/format.js';
import { numberBetween } from '../utils/number.js';
import { blockOf, join, marksAs, minutesSaved, setRounds, split, tidy } from '../utils/supersets.js';

const MAX_KG = 500;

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
  const save = (minutes) => {
    clearTimeout(timer);
    timer = null;
    const sent = [...exercises];
    writes = writes.then(() => change('edit', { session: session.id, exercises: sent, minutes })).then((fresh) => {
      // keep the server's view of every exercise (names, notes, weights it knows) without redrawing open cards
      const byId = Object.fromEntries(fresh.exercises.map((x) => [x.id, x]));
      exercises = exercises.map((x) => byId[x.id] ?? x);
      offerEveryWeek(root, session.id, fresh.everyWeek, saved);
      return fresh;
    }).catch((error) => { showToast(error.message || 'Could not save the change.'); });
    return writes;
  };
  const saveSoon = () => { clearTimeout(timer); timer = setTimeout(() => save(), 600); };

  const saved = async () => { if (timer) save(); await writes; };

  const showHead = () => fill(root, {
    title: session.title,
    meta: [session.day, `${session.minutes} min`].filter(Boolean).join(' · '),
  });

  const list = $(root, '[data-region="exercises"]');
  const isTogether = (x) => Boolean(x.superset);
  const target = (x) => (isTogether(x) ? roundText(x) : targetText(x)); // the rounds stand above a superset
  let setsChanged = []; // per exercise: shows its new number of sets

  const draw = async (openIndex = -1) => {
    await loadSupersets();
    media = { ...media, ...await api.getAllExerciseMedia(exercises.map((x) => x.id).filter((x) => !media[x])) };
    showHead();
    setsChanged = [];
    renderList(list, 'tpl-preview-exercise', exercises.map((x) => ({ ...x, target: target(x) })), (card, x, index) => {
      const item = () => exercises[index];
      const retarget = () => fill(card, { target: target(item()) });
      if (index === openIndex) $(card, 'details').open = true;
      $(card, '[data-region="how"]').href = `#/exercise/${x.id}`;
      $(card, '[data-region="last-line"]').hidden = !x.last;
      $(card, '[data-region="why"]').hidden = !x.why;
      muscleThumb($(card, '[data-region="map"]'), x.name, media[x.id]);

      const change = (patch) => {
        exercises[index] = { ...item(), ...patch };
        retarget();
        saveSoon();
      };
      setsChanged[index] = retarget;
      if (perSet(x)) {
        const drawRows = drawSets(card, index, change);
        setsChanged[index] = () => { retarget(); drawRows(); };
        bindCardLinks(card, index, item);
        return;
      }
      $(card, '[data-region="sets-field"]').hidden = isTogether(x);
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
    joinRows([...list.children], exercises, {
      onRounds: (block, n) => {
        exercises = setRounds(exercises, block[0].id, n);
        setsChanged.forEach((show) => show());
        saveSoon();
      },
      onThird: (block) => pair(block[0].id),
      onSplit: (block) => regroup(split(exercises, block[0].id), () => 'Single exercises again.'),
    });
  };

  // A superset made, made larger or split: another order or other marks, and with them the length of the session.
  const regroup = async (next, said) => {
    const [before, minutes] = [exercises, session.minutes];
    const apply = async (list, length) => {
      exercises = list;
      session.minutes = length;
      const fresh = await save(length === minutes && list !== before ? undefined : length);
      if (!fresh) { exercises = (await api.getSession(session.id)).exercises; session.minutes = minutes; } // refused: show what is saved
      await draw();
      return fresh;
    };
    const saved = minutesSaved(before, next);
    if (!await apply(next, Math.max(5, minutes - saved))) return;
    showToast(said(saved), { action: 'Undo', onAction: () => { if (root.isConnected) apply(before, minutes); } });
  };

  const pair = (first) => {
    const block = blockOf(exercises, first);
    findPartner({ block, free: exercises.filter((x) => !isTogether(x) && x.id !== first), muscles: (x) => media[x] ?? {},
      onPick: (x) => regroup(join(exercises, first, x), madeText),
      onLibrary: async () => {
        const row = await pickExercise({ isGym, taken: new Set(exercises.map((x) => x.id)), session });
        if (row && root.isConnected) regroup(join(exercises, first, entryFor(row)), madeText);
      } });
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
    $(card, '[data-region="set-actions"]').hidden = isTogether(x); // the rounds are changed for all of them, above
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
        weight.setAttribute('aria-label', `${added ? 'Added weight' : 'Weight'} in set ${i + 1}, kg`);
        weight.addEventListener('change', () => {
          const before = exercises[index].targets[i].weight ?? null;
          let value;
          try {
            value = numberBetween(weight, 'Weight', 0, MAX_KG, { unit: 'kg', optional: true }) || null;
          } catch (error) {
            weight.value = before ?? '';
            showToast(error.message);
            return;
          }
          weight.value = value ?? '';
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
    return drawRows;
  };

  const bindCardLinks = (card, index, item) => {
    const superset = $(card, '[data-action="superset"]');
    superset.hidden = !isGym || isTogether(item());
    superset.addEventListener('click', () => pair(item().id));
    $(card, '[data-action="swap"]').addEventListener('click', () => pick({ replace: index }));
    $(card, '[data-action="remove"]').addEventListener('click', async () => {
      if (exercises.length === 1) { showToast('A session needs at least one exercise.'); return; }
      const removed = item();
      const before = exercises;
      exercises = tidy(exercises.filter((_, i) => i !== index));
      await save();
      await draw();
      // nothing is lost: Undo puts it back where it was, with its sets and weights
      showToast(`${removed.name} removed.`, { action: 'Undo', onAction: async () => {
        if (!root.isConnected || exercises.some((x) => x.id === removed.id)) return;
        exercises = marksAs([...exercises.slice(0, index), removed, ...exercises.slice(index)], before);
        await save();
        await draw(index);
      } });
    });
  };

  // Library sheet: add an exercise, or swap one for another (it keeps the sets of the one it replaces).
  const pick = async ({ replace = -1 } = {}) => {
    const current = replace >= 0 ? exercises[replace] : null;
    const row = await pickExercise({ isGym, taken: new Set(exercises.map((x) => x.id)), session, current });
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

  offerDeletePlanned(root, session);
  offerEveryWeek(root, session.id, session.everyWeek, saved);
  menuButton($(root, '[data-action="menu"]'), { ...session, detail: 'session' }, session.date, { leave: leavePage(root), before: saved });
  const start = $(root, '[data-action="start"]');
  start.textContent = isGym ? 'Start session' : 'Start stretching';
  start.addEventListener('click', async () => {
    start.classList.add('is-busy'); // no second tap
    await saved();
    replaceWith(`#/session/${session.id}`);
  });
}
