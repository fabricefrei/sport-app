// A wide screen, a browser on a computer (2026-12-27): pages have a main and a side column there (`.has-cols` in
// css/layout.css, the same width) and show what a phone folds away. Nothing here runs on a phone.
export const wide = matchMedia('(min-width: 1100px)');

// Folds with room to stand open on a wide screen carry data-wide-open in the page's markup.
export function openFolds(view) {
  if (wide.matches) view.querySelectorAll('details[data-wide-open]').forEach((el) => { el.open = true; });
}
