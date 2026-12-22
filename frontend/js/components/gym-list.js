// The exercises of a running gym session (owner's picks of 2026-12-22): one exercise is open, with its muscle picture
// and its sets as lines; only the current set is large, with its weight, reps and a big tick. Tapping a number opens
// the app's number pad. The other exercises wait below as rows of one card, each with its muscles and a dot per set.
// Ticking the last set of an exercise brings the next one. Used by pages/session.js, also to correct a finished one.
import { api } from '../api.js';
import { saveSet, withCopy, withWaiting } from '../offline-sets.js';
import { perSet } from './exercise-picker.js';
import { closePad, openPad } from './number-pad.js';
import { startRest, stopRest } from './rest-timer.js';
import { openSwap } from './swap-sheet.js';
import { renderMuscleMap } from './muscle-map.js';
import { showToast } from './toast.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { formatWeight, setsText } from '../utils/format.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const MOVE_ON_MS = 650; // the last tick stays in view for a moment before the next exercise comes

const isAdded = (ex) => ex.load === 'added' || (!ex.load && ex.bodyweight);
const isTimed = (ex) => Boolean(ex.hold && ex.seconds);
const hasWeight = (ex) => !ex.hold && ex.load !== 'none';

// A weight of null means there is none to suggest yet: bodyweight, or the first time with this exercise. On pull-ups,
// dips and the like the weight is added on top.
const loadText = (ex) => (weight) => {
  if (ex.load === 'none') return '';
  if (isAdded(ex)) return weight ? `bodyweight + ${formatWeight(weight)}` : 'bodyweight';
  return weight != null ? formatWeight(weight) : 'find your weight';
};

function setLine(ex, set) {
  const amount = `${set.reps ?? '–'}${isTimed(ex) ? ' s' : ''}`;
  if (!hasWeight(ex)) return isTimed(ex) ? amount : `${amount} reps`;
  if (isAdded(ex)) return `${set.weight ? `+${formatWeight(set.weight)}` : 'Body weight'} × ${amount}`;
  return `${set.weight != null ? formatWeight(set.weight) : '– kg'} × ${amount}`;
}

// A planned exercise with n sets: added sets copy the last one, removed ones go from the end.
const withSets = (ex, n) => (perSet(ex)
  ? { ...ex, sets: n, targets: n > ex.targets.length ? [...ex.targets, { ...ex.targets[ex.targets.length - 1] }] : ex.targets.slice(0, n) }
  : { ...ex, sets: n });

// view: { root, session, list, editable, fixing, savePlan, enqueue, onProgress(done, total) }
export async function renderGymList(view) {
  const { root, session, list, editable, fixing, savePlan, enqueue, onProgress } = view;
  let media = {};
  let swaps = {};
  const sets = new Map(); // exercise id -> [{ weight, reps, done }], what the screen shows and logs
  let openId = null; // the exercise that is open
  let at = null; // its large set (index), or null when every set is only a line
  let more = false; // the open exercise's extra actions are shown

  const rowsOf = (id) => sets.get(id) ?? [];
  const complete = (id) => rowsOf(id).length > 0 && rowsOf(id).every((s) => s.done);
  const nextSet = (id) => { const i = rowsOf(id).findIndex((s) => !s.done); return i < 0 ? null : i; };
  const exercise = (id) => session.exercises.find((x) => x.id === id);
  const nameOf = (ex) => swaps[ex.id] ?? ex.name;

  // Fits the sets to the plan and the log. Numbers typed but not ticked yet stay.
  const sync = (log) => {
    session.exercises.forEach((ex) => {
      const mine = log.sets.filter((x) => x.exercise === ex.id);
      const before = rowsOf(ex.id);
      const planned = ex.targets?.length || ex.sets || 1;
      const extra = fixing ? before.length : 0; // sets added while correcting are not part of the plan
      const count = Math.max(planned, extra, ...mine.map((x) => x.set));
      sets.set(ex.id, Array.from({ length: count }, (_, i) => {
        const logged = mine.find((x) => x.set === i + 1);
        if (logged) return { weight: logged.weight || (hasWeight(ex) && !isAdded(ex) ? 0 : null), reps: logged.reps, done: true };
        if (before[i] && !before[i].done) return before[i];
        const target = ex.targets?.[i] ?? ex.targets?.at(-1) ?? { reps: ex.reps, weight: ex.weight };
        return { weight: hasWeight(ex) ? target.weight ?? null : null, reps: (isTimed(ex) ? ex.seconds : target.reps) ?? null, done: false };
      }));
    });
  };

  const load = async () => {
    const wanted = session.exercises.map((ex) => ex.id).filter((x) => !media[x]);
    // Without a connection the copy on the phone answers; sets that still wait here count as logged.
    const [fresh, saved] = await Promise.all([
      wanted.length ? withCopy(session.id, 'media', async () => ({ ...media, ...await api.getAllExerciseMedia(wanted) })) : {},
      withCopy(session.id, 'log', () => api.getSessionLog(session.id))]);
    const log = withWaiting(session.id, saved);
    media = { ...media, ...fresh };
    swaps = log.swaps ?? {};
    sync(log);
  };

  const progress = () => {
    const all = [...session.exercises].flatMap((ex) => rowsOf(ex.id));
    onProgress(all.filter((s) => s.done).length, all.length);
  };

  const mapFor = (el, id) => renderMuscleMap(el, { primary: media[id]?.primary ?? [], secondary: media[id]?.secondary ?? [] });

  const save = (ex, i) => {
    const s = rowsOf(ex.id)[i];
    // Written down on the phone at once; `enqueue` only keeps Finish behind it.
    const saving = saveSet(session.id, ex.id, i + 1, { weight: s.weight || 0, reps: s.reps || 0 });
    return enqueue(() => saving);
  };

  const open = (id, { move = false } = {}) => {
    closePad();
    openId = id;
    at = fixing ? null : nextSet(id);
    more = false;
    draw();
    if (!move) return;
    const card = $(list, '.exercise-card');
    if (!still.matches) {
      card.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }],
        { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    }
    window.scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
  };

  const tick = async (ex, i) => {
    closePad();
    const rows = rowsOf(ex.id);
    const s = rows[i];
    s.done = !s.done;
    const last = s.done && complete(ex.id);
    const allDone = session.exercises.every((x) => complete(x.id));
    if (!fixing) {
      at = s.done ? nextSet(ex.id) : i;
      if (allDone || !s.done) stopRest();
      else startRest(root, session.id);
    }
    draw({ popped: s.done ? i : null });
    if (last && !allDone && !fixing) {
      const order = session.exercises;
      const from = order.findIndex((x) => x.id === ex.id);
      const next = [...order.slice(from + 1), ...order].find((x) => !complete(x.id));
      setTimeout(() => { if (root.isConnected && openId === ex.id && complete(ex.id)) open(next.id, { move: true }); }, MOVE_ON_MS);
    }
    try {
      if (s.done) await save(ex, i);
      else {
        const taking = saveSet(session.id, ex.id, i + 1, null);
        await enqueue(() => taking);
      }
    } catch {
      s.done = !s.done;
      draw();
      showToast('Could not save that set. Try again.');
    }
  };

  // A number of the large set: the pad changes it; a ticked set is saved again once the pad closes.
  const edit = (field, ex, i, key) => {
    const s = rowsOf(ex.id)[i];
    const before = s[key];
    const unit = key === 'weight' ? 'kg' : isTimed(ex) ? 'seconds' : 'reps';
    stopRest();
    field.classList.add('is-editing');
    openPad(field, {
      value: s[key], unit: `${unit} · set ${i + 1}`, label: `${unit === 'kg' ? 'Weight' : unit}, set ${i + 1}`,
      step: key === 'weight' ? 2.5 : isTimed(ex) ? 5 : 1, decimals: key === 'weight',
      onChange: (value) => {
        s[key] = value;
        $(field, 'strong').textContent = value ?? '–';
      },
      onClose: () => {
        field.classList.remove('is-editing');
        // The later sets that had the same weight take the new one along, as in the preview.
        if (key === 'weight' && !s.done) {
          rowsOf(ex.id).slice(i + 1).forEach((later) => { if (!later.done && later.weight === before) later.weight = s.weight; });
        }
        if (s.done && s[key] !== before) save(ex, i).catch(() => showToast('Could not save that set.'));
        draw();
      },
    });
  };

  const drawSets = (card, ex, popped) => {
    const last = parseLast(ex.last);
    renderList($(card, '[data-region="sets"]'), 'tpl-set', rowsOf(ex.id), (row, s, i) => {
      const large = i === at;
      row.classList.toggle('is-current', large);
      row.classList.toggle('is-done', s.done);
      fill(row, { num: String(i + 1), text: setLine(ex, s), lastSet: !s.done && last[i] ? `last ${last[i]}` : '' });
      const line = $(row, '.set__line');
      line.hidden = large;
      line.setAttribute('aria-label', `Set ${i + 1}: ${setLine(ex, s)}${s.done ? ', done' : ''}`);
      line.addEventListener('click', () => { closePad(); at = i; draw(); });
      $(row, '.set__fields').hidden = !large;
      const button = $(row, '.set__check');
      button.hidden = !large && !s.done;
      button.setAttribute('aria-pressed', String(s.done));
      button.setAttribute('aria-label', s.done ? `Set ${i + 1} is done, tap to take it back` : `Mark set ${i + 1} done`);
      button.classList.toggle('is-popped', i === popped);
      button.addEventListener('click', () => tick(ex, i));
      if (!large) return;
      const weight = $(row, '[data-field-of="weight"]');
      const reps = $(row, '[data-field-of="reps"]');
      weight.hidden = !hasWeight(ex);
      $(weight, 'strong').textContent = isAdded(ex) && !s.weight ? '+0' : s.weight ?? '–';
      $(weight, 'span').textContent = isAdded(ex) ? 'kg added' : 'kg';
      $(reps, 'strong').textContent = s.reps ?? '–';
      $(reps, 'span').textContent = isTimed(ex) ? 'seconds' : 'reps';
      weight.addEventListener('click', () => edit(weight, ex, i, 'weight'));
      reps.addEventListener('click', () => edit(reps, ex, i, 'reps'));
    });
  };

  const drawOpen = (ex, popped) => {
    const card = clone('tpl-gym-open');
    const index = session.exercises.findIndex((x) => x.id === ex.id);
    fill(card, { name: nameOf(ex), target: ex.hold ?? setsText(ex, loadText(ex)), why: ex.why ?? '',
      swappedLabel: swaps[ex.id] ? `Instead of ${ex.name}` : '' });
    $(card, '[data-field="swappedLabel"]').hidden = !swaps[ex.id];
    $(card, '[data-region="first"]').hidden = !ex.first || ex.load === 'none' || rowsOf(ex.id).some((s) => s.done);
    $(card, '[data-region="how"]').href = `#/exercise/${ex.id}`;
    mapFor($(card, '[data-region="map"]'), ex.id);
    drawSets(card, ex, popped);

    // Everything else about this exercise waits behind "More": why it is there, sets, taking it out.
    const extras = $(card, '[data-region="more"]');
    const toggle = $(card, '[data-action="more"]');
    const showMore = () => { extras.hidden = !more; toggle.setAttribute('aria-expanded', String(more)); toggle.classList.toggle('is-selected', more); };
    toggle.addEventListener('click', () => { more = !more; showMore(); });
    showMore();
    $(card, '[data-field="why"]').hidden = !ex.why;
    $(card, '[data-action="swap"]').addEventListener('click', () => openSwap({ exercise: ex, session, enqueue, media,
      onSwapped: (name) => { swaps = { ...swaps, [ex.id]: name }; draw(); } }));

    const rows = rowsOf(ex.id);
    const addSet = $(card, '[data-action="add-set"]');
    const removeSet = $(card, '[data-action="remove-set"]');
    const remove = $(card, '[data-action="remove"]');
    addSet.hidden = !editable && !fixing;
    removeSet.hidden = !editable;
    remove.hidden = !editable;
    addSet.disabled = rows.length >= 10;
    removeSet.disabled = rows.length <= 1 || rows.at(-1).done;
    remove.disabled = rows.some((s) => s.done) || session.exercises.length <= 1;
    const changeSets = async (n) => {
      session.exercises = session.exercises.map((x) => (x.id === ex.id ? withSets(x, n) : x));
      if (n < rows.length) sets.set(ex.id, rows.slice(0, n));
      await savePlan();
      await view.redraw();
    };
    addSet.addEventListener('click', async () => {
      if (!fixing) { await changeSets(rows.length + 1); return; }
      sets.set(ex.id, [...rows, { ...rows.at(-1), done: false }]);
      at = rows.length;
      draw();
    });
    removeSet.addEventListener('click', () => changeSets(rows.length - 1));
    remove.addEventListener('click', async () => {
      session.exercises = session.exercises.filter((x) => x.id !== ex.id);
      const ok = await savePlan();
      if (ok) sets.delete(ex.id);
      await view.redraw();
      if (!ok) return;
      showToast(`${ex.name} removed.`, { action: 'Undo', onAction: async () => {
        if (!root.isConnected || exercise(ex.id)) return;
        session.exercises = [...session.exercises.slice(0, index), ex, ...session.exercises.slice(index)];
        await savePlan();
        await view.redraw(ex.id);
      } });
    });
    return card;
  };

  // The others in the order of the plan, finished ones last.
  const drawOthers = () => {
    const others = session.exercises.filter((x) => x.id !== openId).sort((a, b) => Number(complete(a.id)) - Number(complete(b.id)));
    if (!others.length) return null;
    const card = clone('tpl-gym-others');
    renderList($(card, '[data-region="rows"]'), 'tpl-gym-row', others.map((ex) => ({
      name: nameOf(ex), target: ex.hold ?? setsText(ex, loadText(ex)),
    })), (row, _, i) => {
      const ex = others[i];
      const done = rowsOf(ex.id).filter((s) => s.done).length;
      mapFor($(row, '[data-region="map"]'), ex.id);
      row.classList.toggle('is-done', complete(ex.id));
      $(row, '[data-region="dots"]').replaceChildren(...(complete(ex.id) ? [] : rowsOf(ex.id).map((s) => {
        const dot = document.createElement('i');
        dot.classList.toggle('is-on', s.done);
        return dot;
      })));
      const button = $(row, 'button');
      button.setAttribute('aria-label', `${nameOf(ex)}, ${done} of ${rowsOf(ex.id).length} sets done`);
      button.addEventListener('click', () => open(ex.id, { move: true }));
    });
    return card;
  };

  const draw = ({ popped = null } = {}) => {
    const ex = exercise(openId);
    list.replaceChildren(...[ex && drawOpen(ex, popped), drawOthers()].filter(Boolean));
    progress();
  };

  // After a change of the plan: fresh numbers from the server, what is typed stays; `id` opens that exercise.
  view.redraw = async (id = null) => {
    await load();
    const wanted = id && exercise(id) ? id : exercise(openId) ? openId : null;
    openId = wanted ?? (session.exercises.find((x) => !complete(x.id)) ?? session.exercises[0])?.id ?? null;
    at = fixing ? at : nextSet(openId);
    draw();
  };
  await view.redraw();
  $$(list, '.set__check').forEach((b) => b.classList.remove('is-popped'));
}

// Last time per set, from the summary line "80 kg × 6, 6, 6, 5", "80 × 6, 82.5 × 5", "+10 kg × 6, 6" or "8, 8 reps":
// ["80 × 6", "80 × 6", …], shown next to the sets still to do.
export function parseLast(text) {
  if (!text) return [];
  if (text.endsWith(' reps')) return text.slice(0, -5).split(', ');
  let weight = '';
  return text.split(', ').map((token) => {
    const [w, r] = token.split(' × ');
    if (r === undefined) return weight ? `${weight} × ${token}` : token;
    weight = w.replace(' kg', '');
    return `${weight} × ${r}`;
  });
}
