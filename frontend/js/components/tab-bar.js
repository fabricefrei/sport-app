// The tab bar on phones (redesign 2026-12-21, "C1"): a floating glass island with icons and names and a quiet
// drop in the light main colour behind the current tab. The drop glides on a small spring and gets flatter while it moves fast. A finger
// can slide along the bar: the drop and the page follow (tab-scrub.js), letting go opens the tab under it, a flick goes
// on with its speed. The pages themselves are not swiped sideways (the owner, 2026-12-22: it felt broken). On wide
// screens the same links are the sidebar and nothing of this runs.
import { clearScrub, releaseScrub, scrub, startScrub } from './tab-scrub.js';

const phone = window.matchMedia('(max-width: 820px)');
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const SPEED = 1100; // px/s at which the drop is fully stretched

let nav;
let links = [];
let drop;
const spring = { x: 0, v: 0, t: 0 };
let sp = 0;
let raf = 0;
let last = 0;
let drag = null;
let current = -1;
let scrubbing = false; // the page follows the drop: while the finger is down, and until the drop is home again

// The middle of every tab, measured once per width of the bar: asking for it in every frame of the spring made the
// browser style and lay out the page each time (measured 2026-12-25: the largest cost of changing tabs).
let middles = null;
function centre(i) {
  if (!middles) {
    const measured = links.map((link) => link.offsetLeft + link.offsetWidth / 2);
    if (!nav.offsetWidth) return measured[i]; // the bar is hidden, nothing to keep
    middles = measured;
  }
  return middles[i];
}
const position = () => (spring.x - centre(0)) / (centre(1) - centre(0)); // in tabs, they are equally wide

function paint() {
  sp += (Math.min(1, Math.abs(spring.v) / SPEED) - sp) * 0.35;
  drop.style.setProperty('--cx', `${spring.x}px`);
  drop.style.setProperty('--sp', sp.toFixed(3));
  // The tab nearest to the drop takes the main colour while the drop moves.
  let near = 0;
  let best = Infinity;
  links.forEach((link, i) => {
    const d = Math.abs(centre(i) - spring.x);
    if (d < best) { best = d; near = i; }
  });
  links.forEach((link, i) => link.classList.toggle('is-near', i === near && current >= 0));
  if (scrubbing) scrub(position(), spring.x, links[near].textContent.trim());
}

function tick(now) {
  const dt = Math.min(0.032, (now - (last || now)) / 1000);
  last = now;
  const k = drag ? 700 : 300;
  const c = drag ? 46 : 30;
  spring.v += (k * (spring.t - spring.x) - c * spring.v) * dt;
  spring.x += spring.v * dt;
  if (Math.abs(spring.t - spring.x) < 0.05 && Math.abs(spring.v) < 0.5) { spring.x = spring.t; spring.v = 0; }
  paint();
  if (drag || spring.v || spring.x !== spring.t || sp > 0.002) raf = requestAnimationFrame(tick);
  else {
    raf = 0; last = 0; sp = 0; paint();
    if (scrubbing) { scrubbing = false; clearScrub(); }
  }
}

function run() {
  if (reduce.matches || !phone.matches) { spring.x = spring.t; spring.v = 0; paint(); return; }
  if (!raf) { last = 0; raf = requestAnimationFrame(tick); }
}

// The router calls this on every screen: the drop glides to the tab of that screen, or fades for none (a workout).
export function selectTab(route) {
  if (!nav) return;
  const i = links.findIndex((link) => link.dataset.route === route);
  const first = current === -1 && i >= 0 && !nav.classList.contains('has-drop');
  current = i;
  nav.classList.toggle('has-drop', i >= 0);
  if (i < 0) { links.forEach((link) => link.classList.remove('is-near')); return; }
  spring.t = centre(i);
  if (first) { spring.x = spring.t; spring.v = 0; paint(); return; }
  run();
}

export function initTabBar() {
  nav = document.querySelector('.sidebar .nav:not(.nav--secondary)');
  if (!nav) return;
  links = [...nav.querySelectorAll('.nav__link')];
  drop = document.createElement('span');
  drop.className = 'nav__drop';
  drop.setAttribute('aria-hidden', 'true');
  nav.prepend(drop);
  new ResizeObserver(() => { middles = null; if (current >= 0 && !drag) { spring.x = spring.t = centre(current); spring.v = 0; paint(); } }).observe(nav);

  // Sliding a finger along the bar.
  let suppress = false;
  nav.addEventListener('pointerdown', (event) => {
    if (!phone.matches || event.pointerType === 'mouse') return;
    drag = { x0: event.clientX, id: event.pointerId, on: false, hist: [] };
  });
  nav.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x0;
    if (!drag.on) {
      if (Math.abs(dx) < 6) return;
      drag.on = true;
      drag.box = nav.getBoundingClientRect();
      try { nav.setPointerCapture(drag.id); } catch { /* finger already up */ }
      nav.classList.add('is-dragging', 'has-drop');
      if (!reduce.matches && current >= 0) { scrubbing = true; startScrub(nav, links, current); }
    }
    const x = Math.max(16, Math.min(drag.box.width - 16, event.clientX - drag.box.left));
    drag.hist.push([performance.now(), x]);
    if (drag.hist.length > 6) drag.hist.shift();
    spring.t = x;
    run();
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    nav.classList.remove('is-dragging');
    if (!d.on) return;
    suppress = true; // the click that follows the drag must not open the tab the finger started on
    setTimeout(() => { suppress = false; }, 60);
    const h = d.hist;
    const v = h.length > 1 ? ((h.at(-1)[1] - h[0][1]) / Math.max(1, h.at(-1)[0] - h[0][0])) * 1000 : 0;
    const land = spring.x + v * 0.08;
    let best = 0;
    let bd = Infinity;
    links.forEach((link, i) => { const dd = Math.abs(centre(i) - land); if (dd < bd) { bd = dd; best = i; } });
    spring.v = v;
    const leaves = location.hash !== links[best].getAttribute('href');
    if (scrubbing) releaseScrub(leaves);
    if (leaves) scrubbing = false; // the page stays away until the next one is there (page-motion.js)
    current = best;
    spring.t = centre(best);
    run();
    if (leaves) location.hash = links[best].getAttribute('href');
  };
  nav.addEventListener('pointerup', end);
  nav.addEventListener('pointercancel', end);
  nav.addEventListener('click', (event) => { if (suppress) { event.preventDefault(); event.stopPropagation(); } }, true);
}
