// D1 (2026-12-21): what you tap gives way under the finger and springs back. A card on its own (a tile, a week on
// Plan, the folded "Done this week") sinks a little; a row inside a card (menus, sessions) tints instead. Only things
// that do something react: links, buttons and summaries. The look is in components.css (.press-card, .press-row).
const ROWS = '.fold-link, .fold > summary, .timeline__session';
const CARDS = 'a.card, .goals__tile, .plan__week, .timeline__done > summary';
// D3 (2026-12-21): buttons sink in CSS (components.css); the main ones, set ticks and risky ones also buzz briefly.
// Only phones that can vibrate (Android) feel it; a browser allows it once the page has been tapped.
const BUZZ = '.btn--primary, .set__check, .btn--danger, .focus__mini';

export function buzz(ms = 10) {
  try { navigator.vibrate?.(ms); } catch { /* not allowed yet: no buzz */ }
}

export function initPress(root = document) {
  root.addEventListener('pointerdown', (event) => {
    if (event.button > 0) return;
    const hit = event.target.closest('a, button, summary');
    if (!hit) return;
    if (hit.matches(BUZZ) && !hit.disabled) buzz(hit.matches('.set__check') ? 8 : 12);
    const row = hit.closest(ROWS);
    const el = row ?? hit.closest(CARDS);
    if (!el || (el.matches('.plan__week') && !hit.matches('.plan__week-head'))) return;
    el.classList.add(row ? 'press-row' : 'press-card', 'is-pressed');
    const release = () => {
      el.classList.remove('is-pressed');
      removeEventListener('pointerup', release);
      removeEventListener('pointercancel', release);
      removeEventListener('scroll', release, true);
    };
    addEventListener('pointerup', release);
    addEventListener('pointercancel', release);
    addEventListener('scroll', release, true);
  }, { passive: true });
}
