// Supersets: two or three exercises of a gym session that stand next to each other and are done in turns, with the rest
// only after each round. The same number under `superset` holds them together (backend services/supersets.py); every
// exercise keeps its own sets, weights and log. Works on any list of exercises with an `id`, the session's as well as the
// program editor's.
export const MOST = 3;

// What one set takes, in seconds: doing it, changing over to the partner, resting. For the minutes a superset saves.
const SET_S = 40;
const CHANGE_S = 20;
const REST_S = 120;

// [[0], [1, 2], [3]]: the places of what belongs together, in order.
export function blocksOf(list) {
  const out = [];
  list.forEach((x, i) => {
    const last = out.at(-1);
    if (last && x.superset && list[last[0]].superset === x.superset && last.length < MOST) last.push(i);
    else out.push([i]);
  });
  return out;
}

// The exercises done in turns with this one, itself included.
export const blockOf = (list, id) => (blocksOf(list).find((block) => block.some((i) => list[i].id === id)) ?? []).map((i) => list[i]);

// Marks that hold, numbered in order; none on an exercise that stands alone.
export function tidy(list) {
  let n = 0;
  return blocksOf(list).flatMap((block) => {
    if (block.length > 1) n += 1;
    return block.map((i) => {
      const { superset, ...x } = list[i];
      return block.length > 1 ? { ...x, superset: n } : x;
    });
  });
}

export const setsOf = (x) => x.targets?.length || x.sets || 1;
export const roundsOf = (block) => Math.max(...block.map(setsOf));

// An exercise with n sets: added sets copy the last one, removed ones go from the end.
export const withSets = (x, n) => (!x.hold && x.targets?.length
  ? { ...x, sets: n, targets: Array.from({ length: n }, (_, i) => ({ ...(x.targets[i] ?? x.targets.at(-1)) })) }
  : { ...x, sets: n });

export function setRounds(list, id, n) {
  const ids = blockOf(list, id).map((x) => x.id);
  return list.map((x) => (ids.includes(x.id) ? withSets(x, n) : x));
}

// `partner` (from this list, or a new one) comes right after the ones `id` belongs to and takes their number of sets.
export function join(list, id, partner) {
  const block = blockOf(list, id);
  const ids = block.map((x) => x.id);
  const mark = Math.max(0, ...list.map((x) => x.superset ?? 0)) + 1;
  const together = [...block, withSets(partner, roundsOf(block))].map((x) => ({ ...x, superset: mark }));
  return tidy(list.flatMap((x) => (x.id === ids[0] ? together : x.id === partner.id || ids.includes(x.id) ? [] : [x])));
}

export function split(list, id) {
  const ids = blockOf(list, id).map((x) => x.id);
  return tidy(list.map((x) => (ids.includes(x.id) ? { ...x, superset: null } : x)));
}

// An exercise taken out and put back (Undo): it belongs together again with what it did in `before`.
export const marksAs = (list, before) => tidy(list.map((x) => ({ ...x, superset: before.find((b) => b.id === x.id)?.superset ?? null })));

const seconds = (list) => blocksOf(list).reduce((sum, block) => sum
  + roundsOf(block.map((i) => list[i])) * (block.length * SET_S + (block.length - 1) * CHANGE_S + REST_S), 0);

// About how many minutes shorter `after` is than `before`, the same exercises otherwise (negative: longer).
export const minutesSaved = (before, after) => (before.length === after.length ? Math.round((seconds(before) - seconds(after)) / 60) : 0);

// Round by round: [{ id, set }], `set` counted from 0. rows(id): how many sets the exercise has.
export function inOrder(block, rows) {
  const most = Math.max(...block.map((x) => rows(x.id)));
  return Array.from({ length: most }, (_, set) => block.filter((x) => set < rows(x.id)).map((x) => ({ id: x.id, set }))).flat();
}

// ---- which ones go together ------------------------------------------------------------------------------------
// media: { primary, secondary } of an exercise. Two disturb each other when a main muscle of one works in the other too.
const works = (a, b) => (a.primary ?? []).some((m) => [...(b.primary ?? []), ...(b.secondary ?? [])].includes(m));
export const disturbs = (a, b) => works(a, b) || works(b, a);
