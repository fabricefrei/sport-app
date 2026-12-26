// Something that opens in place without being a <details> (the day under the circles, a week on Plan): it glides like the
// folds (`.fold::details-content` in css/components.css) and pushes what is below along.
const still = matchMedia('(prefers-reduced-motion: reduce)');
const MOTION = { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
const running = new WeakMap(); // element -> its movement

const boxOf = (el) => {
  const { height, marginTop, marginBottom, paddingTop, borderTopWidth, opacity } = getComputedStyle(el);
  return { height, marginTop, marginBottom, paddingTop, borderTopWidth, opacity };
};
// Closed it takes no room at all, not even the gap its parent keeps between its children.
const closedBox = (el) => ({
  height: '0px', marginTop: '0px', marginBottom: `${-(parseFloat(getComputedStyle(el.parentElement).rowGap) || 0)}px`,
  paddingTop: '0px', borderTopWidth: '0px', opacity: '0',
});

// Shows or hides `el`; `change` puts in what it shows from now on (its new height glides too) or, on the way out, clears
// it at the end. Only the screen in view moves, not a copy that is being built (router.js).
export function unfold(el, show, change = () => {}) {
  const moves = el.closest('#view') && !still.matches;
  const from = moves && (el.hidden ? closedBox(el) : boxOf(el));
  running.get(el)?.cancel();
  running.delete(el);
  const wasHidden = el.hidden;
  const hide = () => { el.hidden = true; change(); };
  if (show) { el.hidden = false; change(); }
  if (!moves || (!show && wasHidden)) { if (!show) hide(); return; }
  const to = show ? boxOf(el) : closedBox(el);
  if (from.height === to.height) return;
  const movement = el.animate([{ ...from, overflow: 'clip' }, { ...to, overflow: 'clip' }], MOTION);
  running.set(el, movement);
  movement.onfinish = () => { running.delete(el); if (!show) hide(); };
}
