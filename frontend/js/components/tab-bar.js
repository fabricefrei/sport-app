// The tab bar on phones (redesign 2026-12-21, "C1"): a floating glass island with a gradient drop behind the
// current tab. The drop glides on a small spring and stretches into a flat ellipse while it moves fast. A finger
// can slide along the bar (the drop follows; letting go opens the tab under it, a flick goes on with its speed),
// and the tab pages themselves can be swiped sideways to the next tab. On wide screens the same links are the
// sidebar and nothing of this runs.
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

const centre = (i) => links[i].offsetLeft + links[i].offsetWidth / 2;

function paint() {
  sp += (Math.min(1, Math.abs(spring.v) / SPEED) - sp) * 0.35;
  nav.style.setProperty('--cx', `${spring.x}px`);
  nav.style.setProperty('--sp', sp.toFixed(3));
  // The icon nearest to the drop turns white, so it reads well on the gradient while the drop moves.
  let near = 0;
  let best = Infinity;
  links.forEach((link, i) => {
    const d = Math.abs(centre(i) - spring.x);
    if (d < best) { best = d; near = i; }
  });
  links.forEach((link, i) => link.classList.toggle('is-near', i === near && current >= 0));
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
  else { raf = 0; last = 0; sp = 0; paint(); }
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

// Follow a page swipe: f is the fraction of the way from tab i towards tab i + dir.
function follow(i, dir, f) {
  const j = Math.max(0, Math.min(links.length - 1, i + dir));
  spring.x = spring.t = centre(i) + (centre(j) - centre(i)) * Math.min(1, Math.abs(f));
  spring.v = 0;
  paint();
}

export function initTabBar() {
  nav = document.querySelector('.sidebar .nav:not(.nav--secondary)');
  if (!nav) return;
  links = [...nav.querySelectorAll('.nav__link')];
  drop = document.createElement('span');
  drop.className = 'nav__drop';
  drop.setAttribute('aria-hidden', 'true');
  nav.prepend(drop);
  new ResizeObserver(() => { if (current >= 0 && !drag) { spring.x = spring.t = centre(current); spring.v = 0; paint(); } }).observe(nav);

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
      try { nav.setPointerCapture(drag.id); } catch { /* finger already up */ }
      nav.classList.add('is-dragging', 'has-drop');
    }
    const box = nav.getBoundingClientRect();
    const x = Math.max(16, Math.min(box.width - 16, event.clientX - box.left));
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
    current = best;
    spring.t = centre(best);
    run();
    if (location.hash !== links[best].getAttribute('href')) location.hash = links[best].getAttribute('href');
  };
  nav.addEventListener('pointerup', end);
  nav.addEventListener('pointercancel', end);
  nav.addEventListener('click', (event) => { if (suppress) { event.preventDefault(); event.stopPropagation(); } }, true);

  swipePages();
}

// Swiping a tab page sideways opens the next tab (Training ← → Progress ← → Plan ← → Me). The page follows the
// finger and the drop with it; a short or slow swipe springs back.
function swipePages() {
  // The screen element changes (the router keeps the tabs alive and swaps them), so listen on the shell.
  const shell = document.getElementById('shell');
  let view = null;
  let s = null;
  const tabAt = () => (shell.classList.contains('is-detail') ? -1 : current);
  shell.addEventListener('touchstart', (event) => {
    view = document.getElementById('view');
    if (!view?.contains(event.target)) return;
    if (!phone.matches || event.touches.length !== 1 || document.documentElement.classList.contains('has-coach')) return;
    const i = tabAt();
    if (i < 0) return;
    // Leave alone what scrolls sideways itself, and fields.
    if (event.target.closest('input, textarea, select, [data-no-swipe], .sheet')) return;
    const t = event.touches[0];
    s = { x0: t.clientX, y0: t.clientY, t0: performance.now(), i, on: false, dead: false, dx: 0 };
  }, { passive: true });
  shell.addEventListener('touchmove', (event) => {
    if (!s || s.dead) return;
    const t = event.touches[0];
    const dx = t.clientX - s.x0;
    const dy = t.clientY - s.y0;
    if (!s.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { s.dead = true; return; }
      if (Math.abs(dx) < 14) return;
      s.on = true;
      view.classList.add('is-swiping');
    }
    const dir = dx < 0 ? 1 : -1;
    const edge = (dir === 1 && s.i === links.length - 1) || (dir === -1 && s.i === 0);
    s.dx = edge ? dx / 4 : dx; // rubber band at the first and last tab
    view.style.setProperty('--swipe', `${s.dx}px`);
    if (!edge) follow(s.i, dir, s.dx / view.clientWidth);
  }, { passive: true });
  const end = () => {
    if (!s) return;
    const g = s;
    s = null;
    if (!g.on) return;
    const w = view.clientWidth;
    const speed = Math.abs(g.dx) / Math.max(1, performance.now() - g.t0); // px/ms
    const dir = g.dx < 0 ? 1 : -1;
    const target = g.i + dir;
    const go = target >= 0 && target < links.length && (Math.abs(g.dx) > w * 0.3 || speed > 0.5);
    view.classList.remove('is-swiping');
    if (!go) {
      view.classList.add('is-settling');
      view.style.setProperty('--swipe', '0px');
      setTimeout(() => view.classList.remove('is-settling'), 220);
      selectTab(links[g.i].dataset.route);
      return;
    }
    // The old page leaves, the new one comes in from the side it was swiped towards (router: sport:arrive).
    view.classList.add(dir === 1 ? 'is-leaving-left' : 'is-leaving-right');
    shell.dataset.arrive = dir === 1 ? 'right' : 'left';
    location.hash = links[target].getAttribute('href');
  };
  shell.addEventListener('touchend', end);
  shell.addEventListener('touchcancel', end);
}
