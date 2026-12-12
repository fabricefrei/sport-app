// Bottom sheet built from a <template> in the current page.
// Returns { root, close } so the caller can bind events inside it.

export function openSheet(templateId) {
  const template = document.getElementById(templateId);
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  backdrop.appendChild(template.content.cloneNode(true));
  document.body.appendChild(backdrop);

  const sheet = backdrop.querySelector('.sheet');
  const previousFocus = document.activeElement;

  function close() {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    previousFocus?.focus?.();
  }

  function onKey(event) {
    if (event.key === 'Escape') close();
  }

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });
  sheet.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close); // a sheet belongs to its screen
  sheet.querySelector('button, input, textarea')?.focus();

  return { root: sheet, close };
}
