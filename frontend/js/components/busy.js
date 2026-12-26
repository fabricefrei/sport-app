// Z1 (owner's pick, 2026-12-21): a button whose job takes a moment shows a small spinner while it runs and then a
// tick with "Done" for a moment, so it is clear the tap worked. The button keeps its width meanwhile. A job that
// fails puts the button back as it was and passes the error on. A button that left the screen (the job opened
// another one) is left alone. `done` can be a function of what the job returned.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';

export async function busy(button, job, { done = 'Done' } = {}) {
  const before = [...button.childNodes];
  const width = button.style.minWidth;
  button.style.minWidth = `${button.offsetWidth}px`;
  button.classList.add('is-busy');
  button.setAttribute('aria-busy', 'true');
  button.innerHTML = '<span class="btn__spin" aria-hidden="true"></span>';
  const restore = () => {
    button.classList.remove('is-busy', 'is-done');
    button.removeAttribute('aria-busy');
    button.replaceChildren(...before);
    button.style.minWidth = width;
  };
  let result;
  try {
    result = await job();
  } catch (error) {
    restore();
    throw error;
  }
  if (!button.isConnected) return result;
  button.classList.replace('is-busy', 'is-done');
  button.innerHTML = `${TICK}<span>${typeof done === 'function' ? done(result) : done}</span>`;
  await sleep(1100);
  restore();
  return result;
}
