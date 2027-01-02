// The exercises of a running gym session (owner's picks of 2026-12-22): one exercise is open, with its muscle picture
// and its sets as lines; only the current set is large, with its weight, reps and a big tick. Tapping a number opens
// the app's number pad. The other exercises wait below as rows of one card, each with its muscles and a dot per set.
// Ticking the last set of an exercise brings the next one. What stays on screen stays the same element, and what changes
// its size or place moves there (settle), so nothing below jumps.
// A superset is one card with a switch on top (the owner's pick of three, 2027-01-02): the exercise whose turn it is has
// its sets below, a tick brings the partner at once, and the rest starts only when the round is over. Used by pages/session.js, also to correct a finished one.
import { api } from '../api.js';
import { saveSet, withWaiting } from '../outbox.js';
import { entryFor, pickExercise } from './exercise-picker.js';
import { closePad, openPad } from './number-pad.js';
import { holdSwitches, holdTimer } from './hold-timer.js';
import { startRest, stopRest } from './rest-timer.js';
import { openSwap } from './swap-sheet.js';
import { muscleThumb } from './muscle-zoom.js';
import { renderMuscleMap } from './muscle-map.js';
import { findPartner, joinRows, loadSupersets } from './superset.js';
import { showToast } from './toast.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { formatWeight, roundText, setsText } from '../utils/format.js';
import { MOST, blockOf, blocksOf, inOrder, join, marksAs, setRounds, split, tidy, withSets } from '../utils/supersets.js';

const MAX_KG = 1000;
const MAX_REPS = 200;
const MAX_SECONDS = 1000;

const still = matchMedia('(prefers-reduced-motion: reduce)');
const MOVE_ON_MS = 650; // the last tick stays in view for a moment before the next exercise comes

const isAdded = (ex) => ex.load === 'added' || (!ex.load && ex.bodyweight);
const isTimed = (ex) => Boolean(ex.hold && ex.seconds);
// The rest after a hold is its own (the library's), with time to get into position again even where that says none.
const restOf = (ex) => Math.max(10, ex.rest ?? 45);
const hasWeight = (ex) => !ex.hold && ex.load !== 'none';
// A lift with kg cannot be logged without them; on top of the body, or for something typed by name, they are optional.
const needsWeight = (ex) => hasWeight(ex) && !isAdded(ex) && ex.load !== 'free';
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

// A weight of null means there is none to suggest yet: bodyweight, or the first time with this exercise. On pull-ups,
// dips and the like the weight is added on top.
const loadText = (ex) => (weight) => {
  if (ex.load === 'none') return '';
  if (isAdded(ex)) return weight ? `bodyweight + ${formatWeight(weight)}` : 'bodyweight';
  return weight != null ? formatWeight(weight) : ex.load === 'free' ? '' : 'find your weight';
};

const targetOf = (ex) => (ex.hold ? `${ex.hold}${ex.sides === 'each' && !/per side/.test(ex.hold) ? ' each side' : ''}` : setsText(ex, loadText(ex)));

function setLine(ex, set) {
  const amount = `${set.reps ?? '–'}${isTimed(ex) ? ' s' : ''}`;
  if (!hasWeight(ex) && !set.weight) return isTimed(ex) ? amount : `${amount} reps`;
  if (isAdded(ex)) return `${set.weight ? `+${formatWeight(set.weight)}` : 'Body weight'} × ${amount}`;
  if (!set.weight && (set.done || ex.load === 'free')) return `${amount} reps`; // logged without a weight: no "0 kg"
  return `${set.weight != null ? formatWeight(set.weight) : '– kg'} × ${amount}`;
}

// The exercise as it is really done: after a swap with the name, kg or seconds, sides and rest of the other one (`by` comes from the
// server's log), never with the weights planned for the first.
export function swappedTo(ex, by) {
  if (!by) return ex;
  const { hold, seconds, sides, rest: _r, per_set: _, why, last, first, targets, ...rest } = ex;
  const sets = ex.sets ?? targets?.length ?? 1;
  const done = { ...rest, name: by.name, sets, why, load: by.load, bodyweight: false, weight: by.weight };
  if (by.seconds) return { ...done, seconds: by.seconds, sides: by.sides, rest: by.rest, hold: `${sets} × ${by.seconds} s` };
  const reps = hold ? 10 : ex.reps;
  return { ...done, reps, targets: Array.from({ length: sets }, (_x, i) => ({ reps: (!hold && targets?.[i]?.reps) || reps, weight: by.weight })) };
}

// view: { root, session, list, editable, fixing, savePlan, enqueue, onProgress(done, total) }
export async function renderGymList(view) {
  const { root, session, list, editable, fixing, savePlan, enqueue, onProgress } = view;
  await loadSupersets();
  let media = {};
  let swaps = {}; // planned id -> what is done instead: { id, name, load, seconds, weight }
  const sets = new Map(); // exercise id -> [{ weight, reps, done }], what the screen shows and logs
  let openId = null; // the exercise that is open
  let at = null; // its large set (index), or null when every set is only a line
  let more = false; // the open exercise's extra actions are shown

  const rowsOf = (id) => sets.get(id) ?? [];
  const complete = (id) => rowsOf(id).length > 0 && rowsOf(id).every((s) => s.done);
  const nextSet = (id) => { const i = rowsOf(id).findIndex((s) => !s.done); return i < 0 ? null : i; };
  const exercise = (id) => session.exercises.find((x) => x.id === id);
  // What is done in turns with an exercise, itself included, and its next set round by round: { id, set }, or nothing.
  const blockFor = (id) => blockOf(session.exercises, id);
  const turns = (id) => inOrder(blockFor(id), (x) => rowsOf(x).length);
  const nextTurn = (id) => turns(id).find((t) => !rowsOf(t.id)[t.set].done);
  const blockDone = (id) => blockFor(id).every((x) => complete(x.id));
  // Sets added while correcting are only in the log: before the plan is sent it has to hold them too.
  view.fitToLog = () => {
    session.exercises = session.exercises.map((x) => {
      const done = rowsOf(x.id).findLastIndex((s) => s.done) + 1;
      return done > (x.targets?.length || x.sets || 1) ? withSets(x, done) : x;
    });
  };
  const doing = (ex) => swappedTo(ex, swaps[ex.id]);
  const muscles = (ex) => media[swaps[ex.id]?.id ?? ex.id] ?? {};

  // Fits the sets to the plan and the log. Numbers typed but not ticked yet stay.
  const sync = (log) => {
    session.exercises.map(doing).forEach((ex) => {
      const mine = log.sets.filter((x) => x.exercise === ex.id);
      const before = rowsOf(ex.id);
      const planned = ex.targets?.length || ex.sets || 1;
      const extra = fixing ? before.length : 0; // sets added while correcting are not part of the plan
      const count = Math.max(planned, extra, ...mine.map((x) => x.set));
      sets.set(ex.id, Array.from({ length: count }, (_, i) => {
        const logged = mine.find((x) => x.set === i + 1);
        if (logged) return { weight: logged.weight || null, reps: logged.reps, done: true };
        if (before[i] && !before[i].done) return before[i];
        const target = ex.targets?.[i] ?? ex.targets?.at(-1) ?? { reps: ex.reps, weight: ex.weight };
        return { weight: hasWeight(ex) ? target.weight ?? null : null, reps: (isTimed(ex) ? ex.seconds : target.reps) ?? null, done: false };
      }));
    });
  };

  const load = async () => {
    const saved = await api.getSessionLog(session.id);
    const log = withWaiting(session.id, saved);
    swaps = log.swapped ?? Object.fromEntries(Object.entries(log.swaps ?? {}).map(([id, name]) => [id, { id: null, name, load: 'free' }]));
    const wanted = [...session.exercises.map((ex) => ex.id), ...Object.values(swaps).map((x) => x.id)].filter((x) => x && !media[x]);
    // Without a connection the copy on the phone answers; sets that still wait here count as logged.
    if (wanted.length) media = { ...media, ...await api.getAllExerciseMedia(wanted) };
    sync(log);
  };

  const progress = () => {
    const all = [...session.exercises].flatMap((ex) => rowsOf(ex.id));
    onProgress(all.filter((s) => s.done).length, all.length);
  };

  const mapFor = (el, ex) => muscleThumb(el, ex.name, muscles(ex));

  const save = (ex, i) => {
    const s = rowsOf(ex.id)[i];
    // Written down on the phone at once; `enqueue` only keeps Finish behind it.
    const saving = saveSet(session.id, ex.id, i + 1, { weight: s.weight || 0, reps: s.reps || 0 });
    return enqueue(() => saving);
  };

  const size = (el) => ({ height: el.offsetHeight, margin: parseFloat(getComputedStyle(el).marginTop) || 0 });
  // Where everything on the list is. After a change `settle` moves it from there to its new place: set lines grow and
  // shrink, a tapped exercise opens out of its row, the rest slides along.
  const places = () => ({
    open: card?.id ?? null,
    sets: $$(list, '.set').map(size),
    card: $(list, '.exercise-card')?.getBoundingClientRect(),
    box: $(list, '.session__others')?.getBoundingClientRect(),
    rows: new Map($$(list, '[data-exercise]').map((el) => [el.dataset.exercise, el.getBoundingClientRect()])),
  });

  const settle = (before) => {
    if (still.matches || !before.card) return;
    const same = before.open === openId;
    if (same) {
      $$(list, '.set').forEach((el, i) => {
        const from = before.sets[i] ?? { height: 0, margin: 0 };
        const to = size(el);
        if (Math.abs(from.height - to.height) < 2) return;
        const frame = ({ height, margin }) => ({ height: `${height}px`, minHeight: `${height}px`, marginBlock: `${margin}px`, overflow: 'hidden' });
        el.animate([frame(from), frame(to)], { duration: 320, easing: EASE });
      });
    }
    const now = places();
    const slide = (el, dy, more = {}) => {
      if (Math.abs(dy) < 1 && more.opacity === undefined) return;
      el.animate([{ transform: `translateY(${dy}px)`, ...more }, { transform: 'none' }], { duration: 380, easing: EASE });
    };
    const row = before.rows.get(openId);
    if (!same && row && card) {
      const hidden = Math.max(0, now.card.height - row.height);
      card.el.animate([
        { transform: `translateY(${row.top - now.card.top}px)`, clipPath: `inset(0 0 ${hidden}px 0 round 24px)` },
        { transform: 'none', clipPath: 'inset(0 0 0px 0 round 24px)' },
      ], { duration: 380, easing: EASE });
      $$(card.el, '.set-list, .exercise-card__actions').forEach((el) => el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], { duration: 380 }));
    }
    const box = $(list, '.session__others');
    if (!box || !before.box) return;
    const boxBy = before.box.top - now.box.top;
    slide(box, boxBy);
    $$(box, '[data-exercise]').forEach((el) => {
      const from = before.rows.get(el.dataset.exercise);
      if (from) slide(el, from.top - now.rows.get(el.dataset.exercise).top - boxBy);
      else slide(el, 0, { opacity: 0 }); // the exercise that was open until now
    });
  };

  // The timer of a hold stands where its set is. Once a set was held it is ticked like any other, with the seconds held.
  const timer = holdTimer({
    onDone: (id, i, seconds) => {
      const ex = doing(exercise(id));
      rowsOf(id)[i].reps = seconds;
      tick(ex, i, { timed: true });
    },
    onOver: (text) => { draw(); if (text) showToast(text); },
    onAway: (ms) => startRest(root, session.id, ms),
  });
  const planOf = (ex, i) => ({ id: ex.id, set: i, seconds: rowsOf(ex.id)[i].reps || ex.seconds, sides: ex.sides === 'each' ? 2 : 1, rest: restOf(ex) });
  const startHold = (ex, i) => {
    closePad();
    stopRest();
    timer.start(planOf(ex, i));
    draw();
    timer.el.scrollIntoView({ block: 'nearest', behavior: still.matches ? 'auto' : 'smooth' });
  };

  const open = (id, { move = false, set = nextSet(id) } = {}) => {
    closePad();
    timer.stop();
    const turn = turnTo(id);
    if (!turn) more = false;
    openId = id;
    at = fixing ? null : set;
    draw();
    if (turn) slideIn(turn);
    if (move) window.scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
  };

  // Within a superset the other exercise comes in from its side of the switch: 1, -1, or 0 for another card.
  const turnTo = (id) => {
    const ids = blockFor(openId).map((x) => x.id);
    return ids.includes(id) ? Math.sign(ids.indexOf(id) - ids.indexOf(openId)) : 0;
  };
  const slideIn = (turn) => {
    if (still.matches || !card) return;
    $(card.el, '[data-region="turn"]').animate([{ opacity: 0, transform: `translateX(${turn * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 340, easing: EASE });
  };

  const tick = async (ex, i, { timed = false } = {}) => {
    closePad();
    timer.stop();
    const s = rowsOf(ex.id)[i];
    if (!s.done && !s.weight && needsWeight(ex)) {
      // No weight yet: ask for it instead of writing down 0 kg; its tick ticks the set too.
      if (i !== at) { at = i; draw(); }
      edit($(list, '.set.is-current [data-field-of="weight"]'), ex, i, 'weight', { ask: true });
      return;
    }
    if (!s.done && !s.reps) { // the same for a set without reps
      if (i !== at) { at = i; draw(); }
      edit($(list, '.set.is-current [data-field-of="reps"]'), ex, i, 'reps', { ask: true });
      return;
    }
    s.done = !s.done;
    const last = s.done && blockDone(ex.id);
    const allDone = session.exercises.every((x) => complete(x.id));
    const ids = blockFor(ex.id).map((x) => x.id);
    const next = s.done && !fixing ? nextTurn(ex.id) : null;
    if (!fixing) {
      at = s.done ? next?.set ?? null : i;
      // in the middle of a round the partner comes without a rest
      const goesOn = next?.set === i && ids.indexOf(next.id) > ids.indexOf(ex.id);
      if (allDone || !s.done || goesOn) stopRest();
      else if (ids.length > 1) startRest(root, session.id); // after a round, the same rest as for any superset
      else if (timed && at !== null && timer.goOn(planOf(ex, at))) stopRest(); // the rest is in the ring
      else startRest(root, session.id, isTimed(ex) ? restOf(ex) * 1000 : undefined);
    }
    if (next && next.id !== ex.id) open(next.id, { set: next.set });
    else draw({ popped: s.done ? i : null });
    if (last && !allDone && !fixing) {
      const order = session.exercises;
      const from = order.findIndex((x) => x.id === ids.at(-1));
      const after = nextTurn([...order.slice(from + 1), ...order].find((x) => !complete(x.id)).id);
      setTimeout(() => { if (root.isConnected && openId === ex.id && blockDone(ex.id)) open(after.id, { move: true, set: after.set }); }, MOVE_ON_MS);
    }
    try {
      if (s.done) await save(ex, i);
      else {
        const taking = saveSet(session.id, ex.id, i + 1, null);
        await enqueue(() => taking);
      }
    } catch {
      s.done = !s.done;
      if (ids.includes(openId)) { openId = ex.id; at = fixing ? at : i; }
      draw();
      showToast('Could not save that set. Try again.');
    }
  };

  // A number of the large set: the pad changes it; a ticked set is saved again once the pad closes.
  const edit = (field, ex, i, key, { ask = false } = {}) => {
    const s = rowsOf(ex.id)[i];
    const before = s[key];
    const unit = key === 'weight' ? 'kg' : isTimed(ex) ? 'seconds' : 'reps';
    field.classList.add('is-editing');
    openPad(field, {
      value: s[key], unit: ask ? (key === 'weight' ? 'Which weight? kg' : `How many ${unit}?`) : `${unit} · set ${i + 1}`, label: `${unit === 'kg' ? 'Weight' : unit}, set ${i + 1}`,
      step: key === 'weight' ? 2.5 : isTimed(ex) ? 5 : 1, decimals: key === 'weight',
      max: key === 'weight' ? MAX_KG : isTimed(ex) ? MAX_SECONDS : MAX_REPS,
      onChange: (value) => {
        s[key] = value;
        $(field, 'strong').textContent = value ?? '–';
      },
      onClose: (confirmed) => {
        field.classList.remove('is-editing');
        // The later sets that had the same weight take the new one along, as in the preview.
        if (key === 'weight' && !s.done) {
          rowsOf(ex.id).slice(i + 1).forEach((later) => { if (!later.done && later.weight === before) later.weight = s.weight; });
        }
        if (s.done && !s[key] && (key === 'reps' || needsWeight(ex))) s[key] = before; // a done set keeps its number
        if (s.done && s[key] !== before) save(ex, i).catch(() => showToast('Could not save that set.'));
        draw();
        if (ask && confirmed && s[key]) tick(ex, i);
      },
    });
  };

  const drawSets = (card, ex, popped) => {
    const last = parseLast(ex.last);
    renderList($(card, '[data-region="sets"]'), 'tpl-set', rowsOf(ex.id), (row, s, i) => {
      const large = i === at;
      const timed = large && timer.isAt(ex.id, i);
      row.classList.toggle('is-current', large);
      row.classList.toggle('is-done', s.done);
      fill(row, { num: String(i + 1), text: setLine(ex, s), lastSet: !s.done && last[i] ? `last ${last[i]}` : s.done && isTimed(ex) && s.reps !== ex.seconds ? `planned ${ex.seconds} s` : '' });
      const line = $(row, '.set__line');
      line.hidden = large;
      line.setAttribute('aria-label', `Set ${i + 1}: ${setLine(ex, s)}${s.done ? ', done' : ''}`);
      line.addEventListener('click', () => {
        if (timer.run && timer.run.phase !== 'rest') return; // an arm on the screen must not end a hold
        closePad();
        timer.stop();
        at = i;
        draw();
      });
      $(row, '.set__fields').hidden = !large;
      const button = $(row, '.set__check');
      button.hidden = !large && !s.done;
      button.setAttribute('aria-pressed', String(s.done));
      button.setAttribute('aria-label', s.done ? `Set ${i + 1} is done, tap to take it back` : `Mark set ${i + 1} done`);
      button.classList.toggle('is-popped', i === popped);
      button.addEventListener('click', () => tick(ex, i));
      if (!large) return;
      if (timed) { row.classList.add('is-timed'); row.append(timer.el); return; }
      const play = $(row, '.set__play');
      play.hidden = !isTimed(ex) || s.done || Boolean(fixing);
      row.classList.toggle('has-play', !play.hidden);
      play.addEventListener('click', () => startHold(ex, i));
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

  // The open exercise. It is built once and keeps its picture and buttons; drawSets fills in what changes.
  let card = null; // { id, el, refresh(popped) }
  const buildCard = (planned) => {
    const ex = doing(planned);
    const el = clone('tpl-gym-open');
    const index = session.exercises.findIndex((x) => x.id === ex.id);
    fill(el, { name: ex.name, target: targetOf(ex), why: ex.why ?? '',
      swappedLabel: swaps[ex.id] ? `Instead of ${planned.name}` : '' });
    $(el, '[data-field="swappedLabel"]').hidden = !swaps[ex.id];
    const block = blockFor(ex.id);
    if (block.length > 1) drawSwitch(el, block, ex.id);
    const how = $(el, '[data-region="how"]');
    how.href = `#/exercise/${swaps[ex.id]?.id ?? ex.id}`;
    how.hidden = Boolean(swaps[ex.id]) && !swaps[ex.id].id; // typed by name: there is no page for it
    mapFor($(el, '[data-region="map"]'), ex);

    // Everything else about this exercise waits behind "More": why it is there, sets, taking it out.
    const extras = $(el, '[data-region="more"]');
    const toggle = $(el, '[data-action="more"]');
    const showMore = () => { extras.hidden = !more; toggle.setAttribute('aria-expanded', String(more)); toggle.classList.toggle('is-selected', more); };
    toggle.addEventListener('click', () => {
      const before = places();
      more = !more;
      showMore();
      settle(before);
    });
    showMore();
    $(el, '[data-field="why"]').hidden = !ex.why;
    const switches = $(el, '[data-region="hold-switches"]');
    switches.hidden = !isTimed(ex) || Boolean(fixing);
    if (!switches.hidden) switches.replaceChildren(...holdSwitches({ alone: block.length < 2 }));
    $(el, '[data-action="swap"]').addEventListener('click', () => openSwap({ exercise: planned, session, enqueue, fixing,
      onSwapped: () => { sets.delete(ex.id); return view.redraw(ex.id); } })); // the weights planned for the first one do not count

    const addSet = $(el, '[data-action="add-set"]');
    const removeSet = $(el, '[data-action="remove-set"]');
    const remove = $(el, '[data-action="remove"]');
    addSet.hidden = !editable && !fixing;
    removeSet.hidden = !editable;
    if (block.length > 1) { addSet.textContent = fixing ? 'Add set' : 'Add round'; removeSet.textContent = 'Remove last round'; }
    const together = $(el, '[data-action="superset"]');
    together.hidden = !editable || block.length >= MOST;
    $(together, 'span').textContent = block.length > 1 ? 'Add a third' : 'Superset';
    together.addEventListener('click', () => pair(block));
    const apart = $(el, '[data-action="split"]');
    apart.hidden = !editable || block.length < 2;
    apart.addEventListener('click', () => regroup(split(session.exercises, ex.id), 'Single exercises again.'));
    remove.hidden = !editable && !fixing;
    const changeSets = async (n) => {
      session.exercises = setRounds(session.exercises, ex.id, n);
      block.forEach((x) => { if (n < rowsOf(x.id).length) sets.set(x.id, rowsOf(x.id).slice(0, n)); });
      await savePlan();
      await view.redraw();
    };
    addSet.addEventListener('click', async () => {
      const rows = rowsOf(ex.id);
      if (!fixing) { await changeSets(rows.length + 1); return; }
      sets.set(ex.id, [...rows, { ...rows.at(-1), done: false }]);
      at = rows.length;
      draw();
    });
    removeSet.addEventListener('click', () => changeSets(rowsOf(ex.id).length - 1));
    remove.addEventListener('click', async () => {
      const logged = fixing ? rowsOf(ex.id).flatMap((s, i) => (s.done ? [{ ...s, set: i + 1 }] : [])) : [];
      const write = (s, value) => { const saving = saveSet(session.id, ex.id, s.set, value); return enqueue(() => saving); };
      const before = session.exercises;
      const putBack = () => marksAs([...session.exercises.slice(0, index), planned, ...session.exercises.slice(index)], before);
      session.exercises = tidy(before.filter((x) => x.id !== ex.id));
      let ok = true;
      try { for (const s of logged) await write(s, null); } catch { ok = false; showToast('Could not remove it. Try again.'); }
      if (ok) ok = await savePlan();
      else session.exercises = before;
      if (ok) sets.delete(ex.id);
      await view.redraw();
      if (!ok) return;
      showToast(`${ex.name} removed.`, { action: 'Undo', onAction: async () => {
        if (!root.isConnected || exercise(ex.id)) return;
        session.exercises = putBack();
        if (await savePlan()) for (const s of logged) await write(s, { weight: s.weight || 0, reps: s.reps || 0 }).catch(() => showToast('Could not save that set.'));
        await view.redraw(ex.id);
      } });
    });

    const first = $(el, '[data-region="first"]');
    first.hidden = true;
    const refresh = (popped) => {
      const rows = rowsOf(ex.id);
      const show = Boolean(ex.first) && ex.load !== 'none' && !rows.some((s) => s.done);
      if (show === first.hidden) { if (show || !el.isConnected) first.hidden = !show; else foldAway(first); }
      drawSets(el, ex, popped);
      addSet.disabled = rows.length >= 10;
      removeSet.disabled = rows.length <= 1 || block.some((x) => rowsOf(x.id).length >= rows.length && rowsOf(x.id).at(-1).done);
      if (block.length > 1) fill(el, sayTurn(block, ex.id));
      remove.disabled = (!fixing && rows.some((s) => s.done)) || session.exercises.length <= 1;
    };
    return { id: ex.id, el, refresh };
  };

  // ---- supersets -------------------------------------------------------------------------------------------------
  // The switch on top of the card: every exercise with its muscles, the one below it is white. It takes the place of the
  // picture and the name.
  const drawSwitch = (el, block, id) => {
    el.classList.add('is-superset');
    $(el, '[data-region="superset"]').hidden = false;
    $(el, '[data-field="then"]').hidden = false;
    const tabs = $(el, '[data-region="tabs"]');
    tabs.style.setProperty('--n', String(block.length));
    renderList(tabs, 'tpl-gym-turn', block.map(doing), (tab, x) => {
      const on = x.id === id;
      tab.classList.toggle('is-selected', on);
      tab.setAttribute('aria-pressed', String(on));
      renderMuscleMap($(tab, '[data-region="turn-map"]'), muscles(x));
      tab.addEventListener('click', () => { if (!on) open(x.id); });
    });
  };

  // "Round 2 of 3", and what comes after the set that is large now.
  const sayTurn = (block, id) => {
    const rounds = Math.max(...block.map((x) => rowsOf(x.id).length));
    const all = turns(id);
    const now = all.findIndex((t) => t.id === id && t.set === at);
    const next = now >= 0 && !rowsOf(id)[at].done ? all.find((t, n) => n !== now && !rowsOf(t.id)[t.set].done) : null;
    const straight = next && next.set === at && all.indexOf(next) > now;
    return { round: at === null ? `${rounds} rounds` : `Round ${at + 1} of ${rounds}`,
      then: next ? `${straight ? 'Then straight on' : 'Then 2 min rest'}: ${doing(exercise(next.id)).name}` : '' };
  };

  // Exercises joined or split while the session runs: what is ticked stays.
  const regroup = async (next, said) => {
    const before = session.exercises;
    const apply = async (list) => {
      timer.stop();
      session.exercises = list;
      // sets that are not done yet follow the plan again
      list.forEach((x) => { const rows = rowsOf(x.id); if (!rows.some((s) => s.done) && rows.length !== (x.targets?.length || x.sets || 1)) sets.delete(x.id); });
      const ok = await savePlan();
      await view.redraw();
      return ok;
    };
    if (await apply(next)) showToast(said, { action: 'Undo', onAction: () => { if (root.isConnected) apply(before); } });
  };

  const pair = (block) => {
    const { id } = block[0];
    const made = (x) => regroup(join(session.exercises, id, x), 'Superset made.');
    findPartner({ block: block.map(doing), muscles: (x) => media[swaps[x]?.id ?? x] ?? {},
      free: session.exercises.filter((x) => !x.superset && x.id !== id && !rowsOf(x.id).some((s) => s.done)),
      onPick: made,
      onLibrary: async () => {
        const row = await pickExercise({ isGym: true, session, taken: new Set(session.exercises.map((x) => x.id)) });
        if (row && root.isConnected) made(entryFor(row));
      } });
  };

  // A line that is not needed any more closes, with the gap above it, instead of vanishing.
  const foldAway = (el) => {
    if (still.matches) { el.hidden = true; return; }
    const gap = parseFloat(getComputedStyle(el.parentElement).rowGap) || 0;
    el.animate([{ height: `${el.offsetHeight}px`, opacity: 1, overflow: 'hidden' }, { height: '0px', marginTop: `${-gap}px`, opacity: 0, overflow: 'hidden' }],
      { duration: 320, easing: EASE }).finished.then(() => { el.hidden = true; }, () => { el.hidden = true; });
  };

  // The others in the order of the plan, finished ones last.
  const buildOthers = () => {
    const others = blocksOf(session.exercises).map((block) => block.map((i) => session.exercises[i]))
      .filter((block) => !block.some((x) => x.id === openId))
      .sort((a, b) => Number(blockDone(a[0].id)) - Number(blockDone(b[0].id))).flat();
    if (!others.length) return null;
    const box = clone('tpl-gym-others');
    renderList($(box, '[data-region="rows"]'), 'tpl-gym-row', others.map(doing).map((ex) => ({
      name: ex.name, target: ex.superset ? roundText(ex) : targetOf(ex),
    })), (row, item, i) => {
      const ex = others[i];
      const done = rowsOf(ex.id).filter((s) => s.done).length;
      row.dataset.exercise = ex.id;
      mapFor($(row, '[data-region="map"]'), ex);
      row.classList.toggle('is-done', complete(ex.id));
      $(row, '[data-region="dots"]').replaceChildren(...(complete(ex.id) ? [] : rowsOf(ex.id).map((s) => {
        const dot = document.createElement('i');
        dot.classList.toggle('is-on', s.done);
        return dot;
      })));
      const button = $(row, '.session__row');
      button.setAttribute('aria-label', `${item.name}, ${done} of ${rowsOf(ex.id).length} sets done`);
      button.addEventListener('click', () => { const turn = nextTurn(ex.id) ?? { id: ex.id }; open(turn.id, { move: true, set: turn.set }); });
    });
    joinRows([...$(box, '[data-region="rows"]').children], others);
    return box;
  };

  // While one exercise is open only its sets change. Another one, or a change of the plan (`fresh`), builds the list.
  const draw = ({ popped = null, fresh = false } = {}) => {
    const before = places();
    const ex = exercise(openId);
    if (ex && card?.id === openId && !fresh) card.refresh(popped);
    else {
      card = ex ? buildCard(ex) : null;
      card?.refresh(popped);
      list.replaceChildren(...[card?.el, buildOthers()].filter(Boolean));
    }
    settle(before);
    progress();
  };

  // After a change of the plan: fresh numbers from the server, what is typed stays; `id` opens that exercise.
  view.redraw = async (id = null) => {
    await load();
    const wanted = id && exercise(id) ? id : exercise(openId) ? openId : null;
    if (!wanted) {
      const first = (session.exercises.find((x) => !complete(x.id)) ?? session.exercises[0])?.id ?? null;
      openId = nextTurn(first)?.id ?? first;
    } else openId = wanted;
    at = fixing ? at : nextSet(openId);
    if (timer.run && timer.isAt(openId, timer.run.set) && rowsOf(openId)[timer.run.set]?.done === false) at = timer.run.set;
    else timer.stop();
    draw({ fresh: true });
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
