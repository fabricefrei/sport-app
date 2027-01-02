// Plan it yourself: write or change the program (a normal week that repeats for some weeks) without the coach.
// Saving plans every week of it at once (PUT /api/program); the server lists anything it cannot take.
import { api } from '../api.js';
import { openSheet } from '../components/sheet.js';
import { bindStepper } from '../components/stepper.js';
import { findPartner, joinRows, loadSupersets, madeText } from '../components/superset.js';
import { showToast } from '../components/toast.js';
import { CATEGORY, capital } from '../utils/exercise-info.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { blockOf, join, minutesSaved, setRounds, split, tidy } from '../utils/supersets.js';

const DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'],
  ['sat', 'Saturday'], ['sun', 'Sunday']];
const KIND = { strength: 'Gym', mobility: 'Stretching', endurance: 'Endurance' };
const TAG = { strength: 'tag--strength', mobility: 'tag--mobility', endurance: 'tag--endurance' };
const MAX_GOALS = 4;
const MINUTES = { strength: 45, mobility: 15, endurance: 45 };
// which library entries fit a workout: gym takes strength and holds, stretching takes stretches and mobility
const FITS = { strength: ['strength', 'hold'], mobility: ['stretch', 'mobility'] };

export async function init(root) {
  const [{ program }, library] = await Promise.all([api.getProgramDraft(), api.searchExercises({ limit: 600 }), loadSupersets()]);
  const plan = program
    ? { name: program.name, weeks: program.weeks, goals: program.goals, workouts: program.workouts }
    : { name: '', weeks: 6, goals: [], workouts: [] };
  fill(root, { heading: program ? 'Change your program' : 'Write your program' });

  const name = $(root, '[data-input="name"]');
  name.value = plan.name;
  name.addEventListener('input', () => { plan.name = name.value; });
  const drawGoals = () => {
    if (!plan.goals.length) plan.goals.push('');
    renderList($(root, '[data-region="goals"]'), 'tpl-goal', plan.goals.map((text) => ({ text })), (row, { text }, i) => {
      const input = $(row, '[data-input="goal"]');
      input.value = text;
      input.addEventListener('input', () => { plan.goals[i] = input.value; });
      const remove = $(row, '[data-action="remove"]');
      remove.hidden = plan.goals.length === 1;
      remove.addEventListener('click', () => { plan.goals.splice(i, 1); drawGoals(); });
    });
    $(root, '[data-action="add-goal"]').hidden = plan.goals.length >= MAX_GOALS;
  };
  $(root, '[data-action="add-goal"]').addEventListener('click', () => {
    plan.goals.push('');
    drawGoals();
    $$(root, '[data-input="goal"]').at(-1).focus();
  });
  drawGoals();
  bindStepper($(root, '[data-region="weeks"]'), { value: plan.weeks, min: 3, max: 16, label: 'weeks',
    onChange: (weeks) => { plan.weeks = weeks; } });

  const draw = () => {
    renderList($(root, '[data-region="days"]'), 'tpl-day', DAYS.map(([id, dayName]) => ({ id, dayName })), (card, day) => {
      const mine = plan.workouts.filter((w) => w.day === day.id);
      const total = mine.reduce((sum, w) => sum + w.minutes, 0);
      fill(card, { dayMeta: mine.length ? `${total} min` : 'Rest day' });
      const box = $(card, '[data-region="workouts"]');
      mine.forEach((w) => box.append(workoutCard(w)));
      $$(card, '[data-add]').forEach((button) => button.addEventListener('click', () => {
        const kind = button.dataset.add;
        plan.workouts.push({ day: day.id, kind, title: '', minutes: MINUTES[kind], sport: kind === 'endurance' ? 'ride' : '',
          exercises: [], steps: kind === 'endurance' ? [{ kind: 'work', zone: 2, minutes: MINUTES[kind] }] : [] });
        draw();
      }));
    });
  };

  const workoutCard = (w) => {
    const template = document.getElementById('tpl-workout').content.firstElementChild.cloneNode(true);
    const el = fill(template, { kindLabel: KIND[w.kind] });
    $(el, '.tag').classList.add(TAG[w.kind]);
    const title = $(el, '[data-input="title"]');
    title.value = w.title;
    title.placeholder = KIND[w.kind];
    title.setAttribute('aria-label', 'Title');
    title.addEventListener('input', () => { w.title = title.value; });
    $(el, '[data-action="remove-workout"]').addEventListener('click', () => {
      plan.workouts.splice(plan.workouts.indexOf(w), 1);
      draw();
    });
    bindStepper($(el, '[data-region="minutes"]'), { value: w.minutes, min: 5, max: 480, step: 5, label: 'minutes',
      onChange: (minutes) => { w.minutes = minutes; } });

    const items = $(el, '[data-region="items"]');
    const add = $(el, '[data-action="add-item"]');
    if (w.kind === 'endurance') {
      $(el, '[data-region="sport-field"]').hidden = false;
      const sport = $(el, '[data-input="sport"]');
      sport.value = w.sport || 'other';
      sport.addEventListener('change', () => { w.sport = sport.value; });
      add.textContent = '+ Add step';
      add.addEventListener('click', () => { w.steps.push({ kind: 'work', zone: 2, minutes: 10 }); draw(); });
      renderList(items, 'tpl-step', w.steps, (row, step, i) => {
        const kind = $(row, '[data-input="kind"]');
        const zone = $(row, '[data-input="zone"]');
        kind.value = step.kind;
        zone.value = String(step.zone);
        kind.addEventListener('change', () => { step.kind = kind.value; });
        zone.addEventListener('change', () => { step.zone = Number(zone.value); });
        bindStepper($(row, '[data-region="minutes"]'), { value: step.minutes, min: 1, max: 600, label: 'minutes',
          format: (m) => `${m} min`, onChange: (minutes) => { step.minutes = minutes; } });
        $(row, '[data-action="remove"]').addEventListener('click', () => { w.steps.splice(i, 1); draw(); });
      });
    } else {
      add.textContent = w.kind === 'strength' ? '+ Add exercise' : '+ Add stretch';
      add.addEventListener('click', () => pick(w));
      renderList(items, 'tpl-exercise', w.exercises, (row, x, i) => {
        const timed = x.logging === 'seconds';
        $(row, '[data-region="sets"]').hidden = $(row, '[data-region="times"]').hidden = Boolean(x.superset); // its rounds stand above
        const superset = $(row, '[data-action="superset"]');
        superset.hidden = w.kind !== 'strength' || Boolean(x.superset);
        superset.addEventListener('click', () => pair(w, x.id));
        const link = $(row, '[data-field="name"]');
        link.href = `#/exercise/${encodeURIComponent(x.id)}`;
        bindStepper($(row, '[data-region="sets"]'), { value: x.sets, min: 1, max: 10, label: 'sets',
          format: (n) => `${n} sets`, onChange: (sets) => { x.sets = sets; } });
        bindStepper($(row, '[data-region="amount"]'), timed
          ? { value: x.seconds ?? 30, min: 5, max: 600, step: 5, label: 'seconds', format: (s) => `${s} s`,
            onChange: (seconds) => { x.seconds = seconds; } }
          : { value: x.reps ?? 10, min: 1, max: 100, label: 'reps', format: (r) => `${r} reps`,
            onChange: (reps) => { x.reps = reps; } });
        if (timed) x.seconds ??= 30; else x.reps ??= 10;
        $(row, '[data-action="remove"]').addEventListener('click', () => { w.exercises = tidy(w.exercises.filter((o) => o !== x)); draw(); });
      });
      joinRows([...items.children], w.exercises, {
        // the same objects stay: the rows' own steppers write into them
        onRounds: (block, n) => setRounds(w.exercises, block[0].id, n).forEach((now, k) => { w.exercises[k].sets = now.sets; }),
        onThird: (block) => pair(w, block[0].id),
        onSplit: (block) => regroup(w, split(w.exercises, block[0].id), () => 'Single exercises again.'),
      });
    }
    return el;
  };

  // A superset made, made larger or split, and with it how long the workout takes.
  const regroup = (w, next, said) => {
    const before = { exercises: w.exercises, minutes: w.minutes };
    const saved = minutesSaved(w.exercises, next);
    Object.assign(w, { exercises: next, minutes: Math.max(5, w.minutes - saved) });
    draw();
    showToast(said(saved), { action: 'Undo', onAction: () => { Object.assign(w, before); if (root.isConnected) draw(); } });
  };

  const pair = (w, id) => findPartner({ block: blockOf(w.exercises, id), free: w.exercises.filter((x) => !x.superset && x.id !== id),
    muscles: (x) => library.find((r) => r.id === x) ?? {},
    onPick: (x) => regroup(w, join(w.exercises, id, x), madeText),
    onLibrary: () => pick(w, (x) => regroup(w, join(w.exercises, id, x), madeText)) });

  const pick = (w, onPick = (x) => { w.exercises.push(x); draw(); }) => {
    const { root: sheet, close } = openSheet('tpl-pick-sheet', { tall: true });
    const fits = library.filter((r) => FITS[w.kind].includes(r.category) && !w.exercises.some((x) => x.id === r.id));
    const show = (q) => {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const rows = fits.filter((r) => words.every((word) => r.name.toLowerCase().includes(word)))
        .sort((a, b) => Number(b.own) - Number(a.own) || Number(b.video) - Number(a.video) || a.name.localeCompare(b.name))
        .slice(0, 40);
      renderList($(sheet, '[data-region="pick-list"]'), 'tpl-pick-row', rows.map((r) => ({
        ...r, sub: [CATEGORY[r.category], capital(r.primary[0] ?? ''), r.equipment || 'Body weight',
          r.own ? 'yours' : '', r.video ? 'video' : ''].filter(Boolean).join(' · '),
      })), (button, r) => button.querySelector('button').addEventListener('click', () => {
        close();
        onPick({ id: r.id, name: r.name, logging: r.logging, sets: r.category === 'stretch' ? 2 : 3,
          ...(r.logging === 'seconds' ? { seconds: 30 } : { reps: 10 }) });
      }));
    };
    const q = $(sheet, '[data-region="pick-q"]');
    q.addEventListener('input', () => show(q.value));
    show('');
  };

  $(root, '[data-action="save"]').addEventListener('click', async () => {
    const body = {
      name: plan.name.trim(), weeks: plan.weeks, goals: plan.goals.map((g) => g.trim()).filter(Boolean),
      workouts: plan.workouts.map((w) => ({
        day: w.day, kind: w.kind, title: w.title.trim(), minutes: w.minutes,
        ...(w.kind === 'endurance'
          ? { sport: w.sport || 'other', steps: w.steps }
          : { exercises: w.exercises.map((x) => ({ id: x.id, sets: x.sets, superset: x.superset ?? null,
            ...(x.logging === 'seconds' ? { seconds: x.seconds } : { reps: x.reps }) })) }),
      })),
    };
    const errors = $(root, '[data-region="errors"]');
    try {
      const { program } = await api.saveOwnProgram(body);
      if (program?.weekAgreed) showToast('Saved. This week stays as you changed it with the coach; next week follows the program.');
      location.hash = '#/program';
    } catch (error) {
      renderList($(root, '[data-region="error-list"]'), 'tpl-error',
        String(error.message || 'Could not save it.').split('\n').filter(Boolean).map((text) => ({ text })));
      errors.hidden = false;
      errors.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  draw();
}
