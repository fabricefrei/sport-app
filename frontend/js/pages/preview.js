// Session preview: look at a gym or stretching session before it starts, and change it. Nothing runs until Start.
// A session that has started (or is finished) opens the session screen instead.
import { api } from '../api.js';
import { getActive } from '../active-session.js';
import { replaceWith } from '../router.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { bindStepper } from '../components/stepper.js';
import { renderMuscleMap } from '../components/muscle-map.js';
import { $, fill, renderList } from '../utils/dom.js';
import { formatWeight } from '../utils/format.js';

const WEIGHT_STEP = 2.5;
const HOLD = /plank|wall sit|hollow hold|dead hang|\bhold\b/i;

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
  const body = () => exercises.map((x) => ({
    id: x.id, sets: x.sets ?? 2, reps: x.reps ?? null, seconds: x.seconds ?? null, weight: x.weight ?? null,
  }));
  const save = () => {
    clearTimeout(timer);
    timer = null;
    const sent = body();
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
    const load = x.weight != null ? formatWeight(x.weight) : x.bodyweight ? 'bodyweight' : 'find your weight';
    return `${x.sets} × ${x.reps}${x.perSide ? '/side' : ''} · ${load}`;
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

      const weightField = $(card, '[data-region="weight-field"]');
      weightField.hidden = !isGym || Boolean(x.hold);
      const weight = $(card, '[data-input="weight"]');
      weight.id = `weight-${index}`;
      $(weightField, 'label').htmlFor = weight.id;
      weight.value = x.weight ?? '';
      weight.placeholder = x.bodyweight ? 'none' : 'on the day';
      weight.step = String(WEIGHT_STEP / 5);
      weight.addEventListener('change', () => {
        const kg = Number.parseFloat(weight.value);
        change({ weight: Number.isFinite(kg) && kg > 0 ? Math.min(500, kg) : null });
      });

      $(card, '[data-action="swap"]').addEventListener('click', () => pick({ replace: index }));
      $(card, '[data-action="remove"]').addEventListener('click', async () => {
        if (exercises.length === 1) { showToast('A session needs at least one exercise.'); return; }
        const name = item().name;
        exercises = exercises.filter((_, i) => i !== index);
        await save();
        await draw();
        showToast(`${name} removed.`);
      });
    });
  };

  // Library sheet. Swap starts with exercises for the same main muscle; typing searches the whole library.
  const pick = ({ replace = -1 } = {}) => {
    const { root: sheet, close } = openSheet('tpl-pick-sheet');
    const current = replace >= 0 ? exercises[replace] : null;
    const main = current ? (media[current.id]?.primary ?? [])[0] : '';
    $(sheet, '[data-region="pick-title"]').textContent = current ? `Swap ${current.name}` : (isGym ? 'Add exercise' : 'Add stretch');
    const intro = $(sheet, '[data-region="pick-intro"]');
    const options = $(sheet, '[data-region="pick-options"]');
    const kind = isGym ? 'strength' : 'mobility';
    const taken = new Set(exercises.map((x) => x.id));

    const show = async (query) => {
      const rows = (await api.searchExercises(query)).filter((r) => !taken.has(r.id) && (isGym || r.kind === 'mobility')).slice(0, 12);
      intro.textContent = rows.length ? '' : 'Nothing found. Try another word.';
      renderList(options, 'tpl-pick-option', rows.map((r) => ({
        ...r, meta: [(r.primary ?? []).slice(0, 2).join(', '), r.equipment || 'Bodyweight'].filter(Boolean).join(' · '),
      })), (button, r) => button.addEventListener('click', async () => {
        // a stretch or a hold (plank, wall sit) is planned in seconds, everything else in reps
        const hold = r.kind === 'mobility' || HOLD.test(r.name);
        const base = hold ? { sets: current?.sets ?? 2, seconds: current?.seconds ?? 30 } : { sets: current?.sets ?? 3, reps: current?.reps ?? 10 };
        const added = { id: r.id, name: r.name, ...base, weight: null };
        if (replace >= 0) exercises = exercises.map((x, i) => (i === replace ? added : x));
        else exercises = [...exercises, added];
        close();
        const fresh = await save();
        if (!fresh) exercises = (await api.getSession(session.id)).exercises; // refused: show what is saved
        await draw(replace >= 0 ? replace : exercises.length - 1);
        if (fresh) showToast(replace >= 0 ? `Swapped to ${r.name}.` : `${r.name} added.`);
      }));
    };

    const input = $(sheet, '[data-input="q"]');
    let wait;
    input.addEventListener('input', () => {
      clearTimeout(wait);
      wait = setTimeout(() => show(input.value.trim() ? { q: input.value.trim(), kind: isGym ? '' : kind } : start), 250);
    });
    const start = main ? { muscle: main, kind } : { kind };
    show(start);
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
