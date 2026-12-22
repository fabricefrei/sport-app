// X5 (owner's pick, 2026-12-21): a risky button asks on itself instead of opening a window. The first tap turns it
// red with its question and a thin line that runs down 3 seconds (and buzzes on Android); a second tap does it;
// without one it springs back. Undo afterwards, where the action can be taken back, is up to `onConfirm`. With `when`, it
// only asks while that is true (Finish with sets still open) and does it on the first tap otherwise.
import { buzz } from './press.js';

const WAIT = 3000;

export function askTwice(button, onConfirm, { question = 'Tap again to remove', when = () => true } = {}) {
  let timer = null;
  let before = null;
  const reset = () => {
    clearTimeout(timer);
    timer = null;
    if (before === null) return;
    button.classList.remove('is-asking');
    button.replaceChildren(...before.nodes);
    if (before.label === null) button.removeAttribute('aria-label'); else button.setAttribute('aria-label', before.label);
    before = null;
  };
  button.addEventListener('click', (event) => {
    event.preventDefault();
    if (timer) {
      reset();
      onConfirm();
      return;
    }
    if (!when()) { onConfirm(); return; }
    before = { nodes: [...button.childNodes], label: button.getAttribute('aria-label') };
    const text = document.createElement('span');
    text.textContent = question;
    const line = document.createElement('span');
    line.className = 'btn__ask-line';
    line.setAttribute('aria-hidden', 'true');
    button.replaceChildren(text, line);
    button.removeAttribute('aria-label');
    button.classList.add('is-asking');
    buzz(15);
    timer = setTimeout(reset, WAIT);
  });
  return reset;
}
