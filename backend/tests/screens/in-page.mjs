// What check.mjs runs inside the page. Every function stands alone: it is sent to the browser as text.

// Before the app starts: the clock of the server (serve.py), and a note of every <template> that is drawn.
export function watchTemplates(aheadMs) {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...args) { if (args.length) super(...args); else super(Real.now() + aheadMs); }

    static now() { return Real.now() + aheadMs; }
  };
  globalThis.drawnTemplates = new Set();
  const { get } = Object.getOwnPropertyDescriptor(HTMLTemplateElement.prototype, 'content');
  Object.defineProperty(HTMLTemplateElement.prototype, 'content', { get() { if (this.id) globalThis.drawnTemplates.add(this.id); return get.call(this); } });
}

// parts: { selector: how many at least }; a selector may end in :has-text("..."). True once all are in view; asked with '?' it says what is missing.
export function seen(parts) {
  const { '?': say, ...wanted } = parts;
  const inView = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0 && !el.closest('.view--pending, .view-ghost, .is-closing');
  const missing = Object.entries(wanted).flatMap(([selector, least]) => {
    const [, plain, text = ''] = selector.match(/^(.*?)(?::has-text\("(.+)"\))?$/);
    const n = [...document.querySelectorAll(plain)].filter((el) => inView(el) && el.textContent.includes(text)).length;
    return n >= least ? [] : [least > 1 ? `${n} of at least ${least} are there: ${selector}` : `Not there: ${selector}`];
  });
  return say ? missing : missing.length === 0;
}

// What no screen may show, whatever it is about.
export function problemsInPage({ mayBeEmpty, gone }) {
  const inView = (el) => el.checkVisibility({ visibilityProperty: true }) && !el.closest('.view--pending, .view-ghost, .is-closing');
  const nameOf = (el) => el.dataset.region ?? el.id ?? el.className;
  const view = document.getElementById('view');
  const problems = [];
  if (!gone && view.querySelector('[data-region="failed"]')) problems.push(`The page did not load: ${view.innerText.trim().replaceAll('\n', ' ').slice(0, 120)}`);
  if (view.innerText.trim().length < 20) problems.push('The page is blank');
  // A list in view holds something, else the page would hide it or say why it is empty.
  for (const el of document.querySelectorAll('ul, ol, tbody')) {
    if (inView(el) && !el.children.length && !mayBeEmpty.includes(nameOf(el))) problems.push(`The list “${nameOf(el)}” is empty`);
  }
  const words = document.body.innerText.match(/.{0,30}(\bundefined\b|\bNaN\b|\[object |\bnull\b).{0,30}/);
  if (words) problems.push(`Text that is no text: “${words[0].trim()}”`);
  for (const img of document.images) {
    if (inView(img) && img.getAttribute('src') && img.complete && !img.naturalWidth) problems.push(`A picture is missing: ${img.getAttribute('src')}`);
  }
  const over = document.documentElement.scrollWidth - innerWidth;
  if (over > 1) problems.push(`The page is ${over} px wider than the screen`);
  return problems;
}
