// The filled pill of a segmented control glides to the chosen part. Works for every `.segmented` on the page without
// its own code: whoever sets `.is-selected` on a button moves the pill (2H1, 2026-12-22).
function place(group) {
  let pill = group.querySelector(':scope > .segmented__pill');
  const chosen = group.querySelector(':scope > .is-selected');
  if (!chosen || !chosen.offsetWidth) { pill?.remove(); group.classList.remove('has-pill'); return; }
  if (!pill) {
    pill = document.createElement('span');
    pill.className = 'segmented__pill';
    pill.setAttribute('aria-hidden', 'true');
    group.prepend(pill);
    group.classList.add('has-pill');
  }
  pill.style.setProperty('--x', `${chosen.offsetLeft}px`);
  pill.style.setProperty('--w', `${chosen.offsetWidth}px`);
}

const watched = new WeakSet();
const sizes = new ResizeObserver((entries) => entries.forEach((entry) => place(entry.target)));

export function initSegmented() {
  const find = (node) => {
    if (node.nodeType !== 1) return;
    const groups = node.matches('.segmented') ? [node] : node.querySelectorAll('.segmented');
    groups.forEach((group) => { if (!watched.has(group)) { watched.add(group); sizes.observe(group); } });
  };
  new MutationObserver((changes) => changes.forEach((change) => {
    if (change.type === 'childList') change.addedNodes.forEach(find);
    else if (change.target.parentElement?.matches('.segmented')) place(change.target.parentElement);
  })).observe(document.body, { subtree: true, childList: true, attributeFilter: ['class'] });
  find(document.body);
}
