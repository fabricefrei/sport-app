let timer;

// A short note at the bottom. With `action` (a label) and `onAction`, the note carries one button, such as
// Undo, and stays a little longer so there is time to tap it.
export function showToast(message, { action = '', onAction = null } = {}) {
  const toast = document.getElementById('toast');
  const text = document.createElement('span');
  text.textContent = message;
  toast.replaceChildren(text);
  toast.classList.toggle('has-action', Boolean(action));
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast__action';
    button.textContent = action;
    button.addEventListener('click', () => {
      clearTimeout(timer);
      toast.classList.remove('is-visible', 'has-action');
      onAction?.();
    }, { once: true });
    toast.append(button);
  }
  toast.classList.add('is-visible');
  clearTimeout(timer);
  timer = setTimeout(() => toast.classList.remove('is-visible', 'has-action'), action ? 6000 : 3200);
}
