// Minus / value / plus control for small numbers (sets, reps, minutes): big tap targets, no keyboard.
// Markup comes from the page's template: an element with [data-step="-1"], an <output> and [data-step="1"].
export function bindStepper(el, { value, min = 1, max = 99, step = 1, format = String, label = '', onChange }) {
  const out = el.querySelector('output');
  const down = el.querySelector('[data-step="-1"]');
  const up = el.querySelector('[data-step="1"]');
  let current = value;
  const show = () => {
    out.textContent = format(current);
    down.disabled = current - step < min;
    up.disabled = current + step > max;
  };
  if (label) {
    down.setAttribute('aria-label', `Fewer ${label}`);
    up.setAttribute('aria-label', `More ${label}`);
    out.setAttribute('aria-label', label);
  }
  [down, up].forEach((button) => button.addEventListener('click', () => {
    const next = current + Number(button.dataset.step) * step;
    if (next < min || next > max) return;
    current = next;
    show();
    onChange?.(current);
  }));
  show();
  return { get value() { return current; } };
}
