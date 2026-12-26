// A window over the page, built from a <template> (owner's picks of 2026-12-22): a floating card with a little air
// around it that glides in from below. X, a tap beside it, a swipe down, Escape and the phone's back close it.
// A long list (`tall`) opens at half height; pulling it up, or typing, makes it full. On wide screens it sits in the
// middle. Returns { root, close, step }: bind events inside root; `step(change)` changes its content in place while
// the card grows or shrinks to fit, instead of opening a second window on top. Whatever changes its size (a step, an answer,
// the keyboard) is one movement (above-keyboard.js). `onClose` runs once it is closed;
// a later step may set another one on what is returned.
import { glideBox, isTyped, makeRoom } from './above-keyboard.js';
import { closesOnBack } from './back.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const LEAVE_MS = 240;
const LEAVE = { duration: LEAVE_MS, easing: 'cubic-bezier(0.4, 0, 0.8, 0.4)', fill: 'forwards' };
const SETTLE_MS = 350; // the second half of a double tap: it was meant for what stood there before

export function openSheet(templateId, { tall = false, onClose = null } = {}) {
  const template = document.getElementById(templateId);
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  backdrop.appendChild(template.content.cloneNode(true));

  const sheet = backdrop.querySelector('.sheet');
  // Grip and title stay, everything below them scrolls.
  const body = document.createElement('div');
  body.className = 'sheet__body';
  [...sheet.children].filter((el) => !el.matches('.sheet__grip, .sheet__header')).forEach((el) => body.append(el));
  sheet.append(body);
  sheet.classList.toggle('sheet--tall', tall);
  sheet.tabIndex = -1;
  document.body.appendChild(backdrop);
  const glide = glideBox(sheet, { anchor: matchMedia('(min-width: 821px)').matches ? 0.5 : 1, fills: 150 });
  const watch = () => [...body.children].forEach(glide.watch);
  const added = new MutationObserver(watch);
  watch();
  added.observe(body, { childList: true });
  const previousFocus = document.activeElement;

  const handle = { root: sheet, onClose };
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    release();
    added.disconnect();
    window.removeEventListener('hashchange', close);
    // From where it is drawn, also when it is still on its way in.
    if (!still.matches) {
      sheet.animate([{ transform: getComputedStyle(sheet).transform }, { transform: 'translateY(calc(100% + 40px))' }], LEAVE);
      backdrop.animate([{ opacity: getComputedStyle(backdrop, '::before').opacity }, { opacity: 0 }], { ...LEAVE, pseudoElement: '::before' });
    }
    backdrop.classList.add('is-closing');
    setTimeout(() => backdrop.remove(), still.matches ? 0 : LEAVE_MS);
    if (previousFocus?.isConnected) previousFocus.focus?.({ preventScroll: true });
    handle.onClose?.();
  };
  const release = closesOnBack(close);

  let since = performance.now(); // when the window, or its content, came
  backdrop.addEventListener('click', (event) => {
    if (event.isTrusted && performance.now() - since < SETTLE_MS) { event.stopPropagation(); event.preventDefault(); }
  }, true);
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
  sheet.addEventListener('click', (event) => { if (event.target.closest('[data-close]')) close(); });
  window.addEventListener('hashchange', close); // a sheet belongs to its screen
  sheet.addEventListener('focusin', (event) => {
    if (!event.target.matches('input, textarea')) return;
    if (isTyped(event.target)) makeRoom(backdrop, () => glide.fit());
    if (tall) sheet.classList.add('is-full');
    glide.fit();
  });
  dragToClose(sheet, body, backdrop, close, tall, glide);
  sheet.focus({ preventScroll: true });

  // Second step: the card keeps its place and grows or shrinks to its new content.
  const step = async (change) => {
    await change(body);
    since = performance.now();
    body.scrollTop = 0;
    glide.fit();
    if (still.matches || !sheet.isConnected) return;
    body.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
  };

  return Object.assign(handle, { close, step });
}

// The finger moves the card: down closes it (far enough, or fast), up opens a tall one fully. Inside the list a
// pull down only takes the card along when the list is at its top.
function dragToClose(sheet, body, backdrop, close, tall, glide) {
  let s = null;
  sheet.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1 || event.target.closest('input, textarea, select, [data-no-drag]')) { s = null; return; }
    const t = event.touches[0];
    s = { x0: t.clientX, y0: t.clientY, y: t.clientY, at: event.timeStamp, v: 0, dy: 0, on: false,
      inBody: body.contains(event.target), height: sheet.offsetHeight, full: sheet.classList.contains('is-full') };
  }, { passive: true });

  sheet.addEventListener('touchmove', (event) => {
    if (!s) return;
    const t = event.touches[0];
    s.dy = t.clientY - s.y0;
    if (!s.on) {
      if (Math.abs(s.dy) < 6) return;
      if (Math.abs(t.clientX - s.x0) > Math.abs(s.dy)) { s = null; return; }
      const grows = tall && !s.full && s.dy < 0;
      const scrolls = s.inBody && body.scrollHeight > body.clientHeight + 1 && !(s.dy > 0 && body.scrollTop <= 0) && !grows;
      if (scrolls || (s.dy < 0 && !grows)) { s = null; return; }
      s.on = true;
      sheet.classList.add('is-dragging');
    }
    if (event.cancelable) event.preventDefault();
    const now = event.timeStamp;
    if (now > s.at) s.v = 0.6 * s.v + 0.4 * ((t.clientY - s.y) / (now - s.at)); // px per ms
    s.y = t.clientY;
    s.at = now;
    if (tall && !s.full && s.dy < 0) sheet.style.height = `${s.height - s.dy}px`;
    else {
      sheet.style.height = '';
      sheet.style.setProperty('--drag', `${Math.max(0, s.dy)}px`);
      backdrop.style.setProperty('--dim', String(Math.max(0, 1 - Math.max(0, s.dy) / s.height)));
    }
  }, { passive: false });

  const end = () => {
    const g = s;
    s = null;
    if (!g?.on) return;
    sheet.classList.remove('is-dragging');
    if (g.dy > g.height * 0.3 || (g.v > 0.5 && g.dy > 10)) { close(); return; }
    sheet.style.removeProperty('--drag');
    backdrop.style.removeProperty('--dim');
    if (!tall || g.full) return;
    const pulled = { top: sheet.offsetTop, height: sheet.offsetHeight };
    if (g.dy < -60 || g.v < -0.3) sheet.classList.add('is-full');
    sheet.style.height = '';
    glide.fit(pulled);
  };
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
}
