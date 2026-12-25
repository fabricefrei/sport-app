// Sliding a finger along the tab bar, as in the Claude app (the owner's recording, 2026-12-22): the page fades and
// shifts away with the finger, every other tab passes by as a large faint icon, and the name of the tab under the
// finger floats above it. Letting go opens that tab: its page fades in where it stands (changeTab in page-motion.js),
// or the page in view comes back. components/tab-bar.js says where the finger is; the router clears it.
const REACH = 0.5; // a page or an icon is gone half a tab away
const SHIFT = 0.15; // how far it has moved by then, as a part of the screen's width
const ICON = 0.16; // how strong the large icon gets
const GIVE_UP_MS = 1500; // the page comes back if no other one appeared

let parts = null; // the page in view, as paused animations: 0 gone to the right, 1 in place, 2 gone to the left
let icons = [];
let stage = null;
let label = null;
let at = 0; // the tab in view
let labelX = 0;
let timer = 0;

// What changes with a tab: everything but the island at the top and its coach button. dir moves only the content.
export function tabParts(view) {
  const page = view.firstElementChild;
  if (!page) return { content: [], heading: [] };
  const all = [...page.children];
  const head = all.find((el) => el.matches('.island-head') && !el.hidden);
  return { content: all.filter((el) => el !== head), heading: head ? [...head.children].filter((el) => !el.matches('.coach-icon')) : [] };
}

const passing = (el, full, shift) => {
  const animation = el.animate([
    { opacity: 0, ...(shift && { translate: `${shift}px` }) },
    { opacity: full, ...(shift && { translate: '0px' }) },
    { opacity: 0, ...(shift && { translate: `${-shift}px` }) },
  ], { duration: 2, fill: 'both' });
  animation.pause();
  return animation;
};
const place = (animation, distance) => { animation.currentTime = 1 + Math.max(-1, Math.min(1, distance / REACH)); };

export function startScrub(nav, links, current) {
  clearScrub();
  at = current;
  labelX = 0;
  const shift = innerWidth * SHIFT;
  const { content, heading } = tabParts(document.getElementById('view'));
  const now = (el) => Number(getComputedStyle(el).opacity); // a card gliding in at the edge is not all there
  parts = [...content.map((el) => passing(el, now(el), shift)), ...heading.map((el) => passing(el, now(el), 0))];
  stage = document.createElement('div');
  stage.className = 'tab-scrub';
  stage.setAttribute('aria-hidden', 'true');
  icons = links.map((link, i) => {
    if (i === at) return null; // here the page itself shows
    const icon = link.querySelector('svg').cloneNode(true);
    stage.append(icon);
    return icon;
  });
  document.body.append(stage);
  icons = icons.map((icon) => icon && passing(icon, ICON, shift));
  label = document.createElement('span');
  label.className = 'nav__label';
  label.setAttribute('aria-hidden', 'true');
  nav.append(label);
}

// position: where the drop is, in tabs (1.5 = between the second and the third); x: the same in px; name: the tab it is at.
export function scrub(position, x, name) {
  if (!parts) return;
  parts.forEach((animation) => place(animation, position - at));
  icons.forEach((animation, i) => animation && place(animation, position - i));
  if (!label) return;
  labelX = labelX ? labelX + (x - labelX) * 0.35 : x;
  label.style.translate = `${labelX}px`;
  if (label.textContent !== name) label.textContent = name;
}

// The finger is up: the name sinks into the bar, and with `leaving` the icon makes room for the page to come.
export function releaseScrub(leaving) {
  if (!parts) return;
  const name = label;
  label = null;
  name.classList.add('is-gone');
  setTimeout(() => name.remove(), 260);
  if (!leaving) return;
  stage.classList.add('is-gone');
  timer = setTimeout(clearScrub, GIVE_UP_MS);
}

// Everything as it was. Returns whether the page in view was faded away, so nobody fades it a second time.
export function clearScrub() {
  if (!parts) return false;
  clearTimeout(timer);
  parts.forEach((animation) => animation.cancel());
  parts = null;
  icons = [];
  label?.remove();
  label = null;
  const old = stage;
  old.classList.add('is-gone');
  setTimeout(() => old.remove(), 200);
  return true;
}
