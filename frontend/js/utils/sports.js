// Which sport a text names, and which ones to suggest while someone types. The list is data/seed/sports.json; the server reads
// a text the same way (services/sports.py), so icon, week, minutes and calories agree.
import { SPORTS } from './sports-list.js';

const clean = (text) => ` ${String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;
const bare = (word) => word.replace(/^[*=]/, '');

// "*ball": anywhere in the text, "=ski": the whole word, others: the start of a word.
function hits(word, text) {
  if (word[0] === '*') return text.includes(word.slice(1));
  return word[0] === '=' ? `${text} `.includes(` ${word.slice(1)} `) : text.includes(` ${word}`);
}

export const sportByKey = (key) => SPORTS.find((s) => s.key === key);

// The longest hit wins, then the first in the list; undefined when no sport is named.
export function findSport(text) {
  const said = clean(text);
  let best;
  let length = 0;
  SPORTS.forEach((s) => {
    const n = Math.max(0, ...s.words.filter((w) => hits(w, said)).map((w) => bare(w).length));
    if (n > length) [best, length] = [s, n];
  });
  return best;
}

export const COMMON = SPORTS.filter((s) => s.common).sort((a, b) => a.common - b.common);

// Sports for what is typed so far: { sport, label, word }, the best first. `label` is the German name where that is what is
// being typed, `word` the part of the text it stands for.
export function suggestSports(text, most = 5) {
  const words = clean(text).trim().split(' ').filter((w) => w.length > 1);
  const found = findSport(text);
  const starts = (name, word) => name.toLowerCase().split(/[ -]/).some((part) => part.startsWith(word));
  return SPORTS.flatMap((sport) => {
    const word = words.find((w) => starts(sport.name, w) || starts(sport.de, w) || sport.words.some((x) => bare(x).startsWith(w)));
    if (!word && sport !== found) return [];
    const german = word && !starts(sport.name, word) && starts(sport.de, word);
    return [{ sport, label: german ? sport.de : sport.name, word }];
  }).sort((a, b) => (b.sport === found) - (a.sport === found) || (a.sport.common ?? 99) - (b.sport.common ?? 99)).slice(0, most);
}
