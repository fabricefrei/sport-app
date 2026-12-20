// The coach as a sheet over the current screen (redesign 2026-12-20): a "Coach" button on Today, Plan and
// Progress, the message bar on the Coach tab and every #/coach/... link open it. It goes most of the way up, the
// screen behind stays, and while typing it takes the whole visible height above the keyboard. The conversation
// itself is pages/coach.html + js/pages/coach.js, mounted inside the sheet.
import { state } from '../state.js';

let current = null;

function ensureStylesheet() {
  if (document.getElementById('page-css-coach')) return;
  const link = Object.assign(document.createElement('link'), { id: 'page-css-coach', rel: 'stylesheet', href: 'css/pages/coach.css' });
  document.head.append(link);
}

export async function openCoach(params = []) {
  if (state.aiMode === 'manual') return;
  if (current) return;
  ensureStylesheet();
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop coach-sheet__backdrop';
  const sheet = document.createElement('div');
  sheet.className = 'sheet coach-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', 'Coach');
  backdrop.append(sheet);
  const previousFocus = document.activeElement;

  const close = () => {
    if (!current) return;
    current = null;
    window.removeEventListener('hashchange', close);
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    document.documentElement.classList.remove('has-coach-sheet');
    // Opened through an address (#/coach/...): leave the Coach tab behind it at its own address.
    if (location.hash.startsWith('#/coach')) location.replace('#/profile');
    else previousFocus?.focus?.();
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  current = { close };

  sheet.innerHTML = `<div class="sheet__grip"></div>${await (await fetch('pages/coach.html')).text()}`;
  const close_ = document.createElement('button');
  close_.type = 'button';
  close_.className = 'btn btn--ghost coach-sheet__close';
  close_.textContent = 'Close';
  close_.addEventListener('click', close);
  sheet.querySelector('.page__header')?.append(close_);
  backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  document.documentElement.classList.add('has-coach-sheet');

  const module = await import('../pages/coach.js');
  await module.init(sheet, params);
  // Leaving for another screen (a link in the conversation) closes the sheet. Added after init: the conversation
  // may rewrite its own address on start.
  window.addEventListener('hashchange', close);
}

export function closeCoach() { current?.close(); }
