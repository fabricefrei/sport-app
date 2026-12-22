// The icon and colour of a kind of training (owner's pick of 2026-12-22, "colour in measure"): a small tile in 15 %
// of the kind's colour with the icon in it. Everything around it stays neutral. Icons come from the Tabler sprite.
const SPORTS = [
  [/volley|ball|soccer|tennis|basket|handball|squash|badminton/i, 'ball-volleyball'],
  [/yoga|pilates|danc|tanz/i, 'yoga'],
  [/swim|schwimm|row/i, 'swimming'],
  [/hik|wander|mountain|climb|boulder|ski/i, 'mountain'],
  [/\brid|bike|bik|cycl|velo|rad\b|spin/i, 'bike'],
  [/walk/i, 'walk'],
  [/\brun|jog|lauf|interval/i, 'run'],
];
const KINDS = { strength: 'barbell', endurance: 'heart-rate-monitor', mobility: 'stretching', other: 'user' };

export function iconName({ kind, sport = '', title = '' } = {}) {
  if (kind === 'strength' || kind === 'mobility') return KINDS[kind];
  const text = sport || title;
  return SPORTS.find(([words]) => words.test(text))?.[1] ?? SPORTS.find(([words]) => words.test(title))?.[1] ?? KINDS[kind] ?? 'dots';
}

export function setIcon(el, item) {
  el.querySelector('use').setAttribute('href', `assets/icons/tabler.svg#${iconName(item)}`);
}
