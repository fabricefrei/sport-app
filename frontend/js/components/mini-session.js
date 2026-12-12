// Minimised session: a bar above the tab bar while a session runs in the background.
// Tapping it returns to the session; the session screens themselves hide it.
import { getActive, elapsed } from '../active-session.js';

// Today shows its own Resume button instead.
// Today and Coach show their own Resume in the page instead (Coach: the bar would cover the message box).
const HIDE_ON = new Set(['session', 'done', 'today', 'coach']);
let tick;

export function updateMiniSession(routeName) {
  const bar = document.getElementById('mini-session');
  if (!bar) return;
  const active = getActive();
  clearInterval(tick);
  bar.hidden = !active || HIDE_ON.has(routeName);
  // Pages get extra room at the bottom so the bar never covers their last lines.
  document.documentElement.classList.toggle('has-mini-session', !bar.hidden);
  if (bar.hidden) return;

  bar.href = `#/session/${active.id}`;
  bar.querySelector('[data-mini="title"]').textContent = active.title;
  const time = bar.querySelector('[data-mini="time"]');
  const show = () => { time.textContent = elapsed(active); };
  show();
  tick = setInterval(show, 1000);
}
