// Which sport a text names, and which ones to suggest while someone types. The list is data/seed/sports.json plus the sports
// the user added (Sports library, js/pages/sports.js); the server reads a text the same way (services/sports.py), so icon,
// week, minutes and calories agree.
import { SPORTS } from './sports-list.js';

const clean = (text) => ` ${String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;
const bare = (word) => word.replace(/^[*=]/, '');

// "*ball": anywhere in the text, "=ski": the whole word, others: the start of a word.
function hits(word, text) {
  if (word[0] === '*') return text.includes(word.slice(1));
  return word[0] === '=' ? `${text} `.includes(` ${word.slice(1)} `) : text.includes(` ${word}`);
}

let own = [];

// list: `own` of GET /api/sports. Deleted ones (`hidden`) only keep the icon of what was done of them.
export function setOwnSports(list) {
  own = list.map((s) => ({ ...s, de: '', group: 'Yours', words: [clean(s.name).trim()] }));
}
export const ownSports = () => own.filter((s) => !s.hidden);
export const allSports = () => [...ownSports(), ...SPORTS];
export const sportByKey = (key) => [...own, ...SPORTS].find((s) => s.key === key);

// The longest hit wins, then the first in the list; undefined when no sport is named.
export function findSport(text) {
  const said = clean(text);
  let best;
  let length = 0;
  allSports().forEach((s) => {
    const n = Math.max(0, ...s.words.filter((w) => hits(w, said)).map((w) => bare(w).length));
    if (n > length) [best, length] = [s, n];
  });
  return best;
}

export const commonSports = () => [...ownSports(), ...SPORTS.filter((s) => s.common).sort((a, b) => a.common - b.common)];

// Sports for what is typed so far: { sport, label, word }, the best first. `label` is the German name where that is what is
// being typed, `word` the part of the text it stands for.
export function suggestSports(text, most = 5) {
  const words = clean(text).trim().split(' ').filter((w) => w.length > 1);
  const found = findSport(text);
  const rank = (sport) => sport.common ?? (sport.group === 'Yours' ? 0 : 99);
  const starts = (name, word) => name.toLowerCase().split(/[ -]/).some((part) => part.startsWith(word));
  return allSports().flatMap((sport) => {
    const word = words.find((w) => starts(sport.name, w) || starts(sport.de, w) || sport.words.some((x) => bare(x).startsWith(w)));
    if (!word && sport !== found) return [];
    const german = word && !starts(sport.name, word) && starts(sport.de, word);
    return [{ sport, label: german ? sport.de : sport.name, word }];
  }).sort((a, b) => (b.sport === found) - (a.sport === found) || rank(a.sport) - rank(b.sport)).slice(0, most);
}
