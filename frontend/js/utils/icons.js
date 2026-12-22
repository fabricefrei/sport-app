// The Tabler sprite inside the page: `<svg class="icon"><use href="#i-name"/></svg>`. A link into the file itself is
// resolved again every time an icon enters the page, so icons went blank for a moment whenever a screen changed or a
// list was drawn again (2026-12-22). app.js loads it before the first screen.
export async function loadIcons() {
  try {
    const text = await (await fetch('assets/icons/tabler.svg')).text();
    const sprite = document.importNode(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement, true);
    sprite.querySelectorAll('symbol').forEach((symbol) => { symbol.id = `i-${symbol.id}`; });
    sprite.setAttribute('class', 'icon-sprite');
    sprite.setAttribute('aria-hidden', 'true');
    document.body.prepend(sprite);
  } catch { /* the app works without icons */ }
}
