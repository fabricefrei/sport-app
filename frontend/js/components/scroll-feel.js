// How the tab pages feel while they scroll (scrolling round, picked by the owner on 2026-12-21: T12 R1 B1 A1 E1 Z2 W0).
// - The page header is an island at the top (css: .island-head). It gets flatter as the page scrolls, never narrower:
//   --q on the header goes from 0 to 1 over the first 90 px, eased so it follows the finger softly, never in steps.
//   Only the header carries it and only drawing follows from it (layout.css): on <html> every scrolled frame styled
//   and laid out the whole page again.
// - Each tab remembers where it was scrolled to (router.js); tapping the tab you are on goes back to the top.
// - Pulling the top of a tab page down refreshes it and asks Garmin for new recordings, if Garmin is connected. When the
//   server has a newer version of the app, the page loads again with it.
// Sticky day labels, soft edges and cards gliding in are CSS only (layout.css, components.css).
import { api } from '../api.js';
import { loadNewVersion } from '../app-version.js';
import { syncHealthQuietly } from './health-sync.js';
import { showToast } from './toast.js';

const phone = matchMedia('(max-width: 820px)');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const root = document.documentElement;
const clamp = (v) => Math.max(0, Math.min(1, v));

export function initScrollFeel() {
  islandFollowsScroll();
  topOnSecondTap();
  pullToRefresh();
}

// The header takes the size that fits the scroll position at once (another screen came into view).
export let snapIsland = () => {};

function islandFollowsScroll() {
  let target = 0;
  let now = 0;
  let raf = 0;
  let last = 0;
  const paint = () => {
    const e = now < 0.5 ? 2 * now * now : 1 - ((-2 * now + 2) ** 2) / 2; // ease in and out
    document.querySelector('#view .island-head')?.style.setProperty('--q', e.toFixed(3));
  };
  const step = (t) => {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016;
    last = t;
    now += (target - now) * (1 - Math.exp(-dt * 6));
    if (Math.abs(target - now) < 0.002) { now = target; raf = 0; last = 0; } else raf = requestAnimationFrame(step);
    paint();
  };
  const update = () => {
    target = clamp(window.scrollY / 90);
    if (still.matches) { now = target; paint(); return; }
    if (!raf) raf = requestAnimationFrame(step);
  };
  window.addEventListener('scroll', update, { passive: true });
  snapIsland = () => {
    target = now = clamp(window.scrollY / 90);
    paint();
  };
  update();
}

function topOnSecondTap() {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('.nav__link');
    if (!link || !link.classList.contains('is-active')) return;
    if (document.getElementById('shell').classList.contains('is-detail')) return; // the tab then opens its first screen
    if (link.getAttribute('href') !== location.hash && location.hash !== '') return;
    window.scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' });
  });
}

// Pull to refresh on the tab pages (phones, touch): the page follows the finger with resistance, a drop with
// the refresh icon fills; let go past the mark and the page is built again (and Garmin asked for new recordings).
function pullToRefresh() {
  const shell = document.getElementById('shell');
  const ind = document.createElement('div');
  ind.className = 'pull';
  ind.setAttribute('aria-hidden', 'true');
  ind.innerHTML = '<span class="pull__drop"><svg class="icon"><use href="#i-refresh"/></svg></span><span class="pull__text"></span>';
  document.body.append(ind);
  const text = ind.querySelector('.pull__text');
  const MARK = 80;
  let s = null;
  let busy = false;
  const rubber = (x, h) => (1 - 1 / ((x * 0.55) / h + 1)) * h;
  const show = (d) => {
    const q = Math.min(1, d / MARK);
    ind.style.setProperty('--pull', q.toFixed(3));
    ind.classList.toggle('is-ready', q >= 1);
    text.textContent = q >= 1 ? 'Release to refresh' : 'Pull to refresh';
  };
  const settle = (view, y) => {
    view.classList.remove('is-pulling');
    view.classList.add('is-pull-back');
    view.style.transform = y ? `translateY(${y}px)` : '';
    if (!y) setTimeout(() => { view.classList.remove('is-pull-back'); view.style.transform = ''; }, 500);
  };
  const allowed = (target) => phone.matches && !busy && window.scrollY <= 0
    && !shell.classList.contains('is-detail') && !shell.classList.contains('is-bare')
    && !root.classList.contains('has-coach') && !target.closest('input, textarea, select, .sheet, [data-no-swipe]');

  document.addEventListener('touchstart', (event) => {
    const view = document.getElementById('view');
    if (event.touches.length !== 1 || !view?.contains(event.target) || !allowed(event.target)) { s = null; return; }
    const t = event.touches[0];
    s = { view, x0: t.clientX, y0: t.clientY, on: false, d: 0 };
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!s) return;
    const t = event.touches[0];
    const dx = t.clientX - s.x0;
    const dy = t.clientY - s.y0;
    if (!s.on) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      // Sideways is not a pull, up is plain scrolling.
      if (Math.abs(dx) > Math.abs(dy) || dy < 0 || window.scrollY > 0) { s = null; return; }
      s.on = true;
      s.view.classList.remove('is-pull-back');
      s.view.classList.add('is-pulling');
      ind.classList.add('is-on');
    }
    if (event.cancelable) event.preventDefault();
    s.d = rubber(Math.max(0, dy), window.innerHeight * 0.55);
    s.view.style.transform = `translateY(${s.d}px)`;
    show(s.d);
  }, { passive: false });

  const end = () => {
    if (!s) return;
    const g = s;
    s = null;
    if (!g.on) return;
    if (g.d < MARK) { settle(g.view, 0); ind.classList.remove('is-on'); return; }
    refresh(g.view);
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);

  async function refresh(view) {
    busy = true;
    settle(view, 78);
    ind.classList.add('is-busy');
    text.textContent = 'Refreshing …';
    const wait = new Promise((resolve) => setTimeout(resolve, 900));
    syncHealthQuietly(); // in the Android app; refreshes the page itself when something came in
    const newVersion = loadNewVersion();
    let garmin = 'off';
    try {
      await api.syncGarmin();
      garmin = 'started';
    } catch (error) {
      garmin = error?.status === 409 ? 'off' : 'failed';
    }
    await wait;
    if (await newVersion) return;
    window.dispatchEvent(new Event('sport:refresh'));
    settle(view, 0);
    ind.classList.remove('is-busy', 'is-on', 'is-ready');
    busy = false;
    if (garmin === 'started') {
      showToast('Asking Garmin for new workouts. They show up in a moment.');
      // The import runs on the server; build the page once more when it has had time to finish.
      setTimeout(() => window.dispatchEvent(new Event('sport:refresh')), 8000);
    } else if (garmin === 'failed') {
      showToast('Garmin did not answer. The page is up to date with what the app has.');
    }
  }
}
