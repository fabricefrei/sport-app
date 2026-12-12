// Helpers to render lists from <template> elements in page HTML,
// so markup stays in .html files and JS only fills in data.

export function clone(templateId) {
  return document.getElementById(templateId).content.firstElementChild.cloneNode(true);
}

// Sets textContent on every [data-field="key"] in el, including el itself.
export function fill(el, data) {
  const nodes = [...el.querySelectorAll('[data-field]')];
  if (el.matches?.('[data-field]')) nodes.unshift(el);
  nodes.forEach((node) => {
    const key = node.dataset.field;
    if (key in data) node.textContent = data[key];
  });
  return el;
}

export function renderList(container, templateId, items, decorate) {
  container.replaceChildren(
    ...items.map((item, index) => {
      const el = fill(clone(templateId), item);
      decorate?.(el, item, index);
      return el;
    }),
  );
}

export const $ = (root, selector) => root.querySelector(selector);
export const $$ = (root, selector) => [...root.querySelectorAll(selector)];
