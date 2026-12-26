// Reads one line such as "Yoga on Fridays 18:00, 60 min, easy" into a fixed activity, with plain rules and no AI.
// English and German day and time words. For what is done already (components/log-activity.js) it also reads
// "yesterday" (`ago`: days back) and a distance. What is missing stays null, and the sheet asks for it.
const DAYS = [
  ['Mon', /\bmon(?:day)?(s)?\b|\bmontag(s)?\b/], ['Tue', /\btue(?:s|sday)?(s)?\b|\bdienstag(s)?\b/],
  ['Wed', /\bwed(?:nesday)?(s)?\b|\bmittwoch(s)?\b/], ['Thu', /\bthu(?:r|rs|rsday)?(s)?\b|\bdonnerstag(s)?\b/],
  ['Fri', /\bfri(?:day)?(s)?\b|\bfreitag(s)?\b/], ['Sat', /\bsat(?:urday)?(s)?\b|\bsamstag(s)?\b/],
  ['Sun', /\bsun(?:day)?(s)?\b|\bsonntag(s)?\b/],
];
// "Mo", "Do": German short days, only where a time, a comma or the end follows ("do 60 min" is no Thursday)
const SHORT = [['Mon', 'mo'], ['Tue', 'di'], ['Wed', 'mi'], ['Thu', 'do'], ['Fri', 'fr'], ['Sat', 'sa'], ['Sun', 'so']]
  .map(([day, word]) => [day, new RegExp(`\\b${word}\\b\\.?(?=\\s*(?:,|$|um\\b|ab\\b|\\d{1,2}(?:[:.]\\d\\d|\\s*(?:-|–|uhr|bis))))`)]);
const DAILY = /\b(?:every ?day|daily|täglich|jeden tag)\b/;
const EVERY = /\b(?:every|each|weekly|jede[nrs]?|wöchentlich)\b(?:\s+(?:week|woche))?/;
const HARD = /\b(?:hard|intense|tough|hart|streng|intensiv)\b/;
const EASY = /\b(?:easy|light|gentle|locker|leicht)\b/;
const MODERATE = /\b(?:moderate|medium|mittel)\b/;
const RANGE = /\b(\d{1,2})(?:[:.](\d\d))?\s*(?:-|–|to|bis)\s*(\d{1,2})[:.](\d\d)\b(?:\s*(?:uhr|h)\b)?/;
const CLOCK = /\b(\d{1,2})[:.](\d\d)\b(?:\s*(am|pm|uhr)\b)?|\b(\d{1,2})\s*(am|pm|uhr)\b|\b(?:at|um|ab)\s+(\d{1,2})\b(?!\s*(?:min|h\b|std|hour|stund|[.,]\d))/;
const HOURS = /\b(\d{1,2}(?:[.,]\d+)?)\s*(?:h(?=\d)|(?:h|hours?|hrs?|std|stunden?)\b)\.?(?:\s*(\d{1,2})\s*(?:min\w*|m)?\b)?/;
const MINUTES = /\b(\d{1,3})\s*(?:min(?:utes?|uten)?|')(?!\w)\.?/;
// A whole day out, breaks left out; the window shows the hours, so it is easy to correct.
const LONG = [[420, /\b(?:(?:all|whole|full)[ -]day|(?:den )?ganze[nr]? tag|ganztags|tagestour)\b/], [240, /\b(?:half (?:a )?day|(?:den )?halbe[nr]? tag|halbtags)\b/]];
const AGO = [[2, /\b(?:the day before yesterday|vorgestern)\b/], [1, /\b(?:yesterday|gestern)\b/], [0, /\b(?:today|heute)\b/]];
const DISTANCE = /\b(\d{1,3}(?:[.,]\d+)?)\s*(?:km|kilomet(?:er|re)s?)\b\.?/;
const FILLER = /\b(?:on|at|for|about|and|in the|the|a|an|my|i|do|go|have|this|next|last|from|am|um|ab|und|für|etwa|ca|ich|im|der|die|das|diesen|nächsten|letzte[nrs]?|evening|morning|abends?|morgens?)\b/g;

const pad = (n) => String(n).padStart(2, '0');

export function readActivity(text) {
  let rest = ` ${text.toLowerCase().replace(/[\u2019]/g, "'")} `;
  const take = (pattern) => {
    const hit = rest.match(pattern);
    if (hit) rest = rest.replace(hit[0], ' , ');
    return hit;
  };
  const ago = AGO.find(([, pattern]) => take(pattern))?.[0] ?? null; // days back, for something already done
  const km = take(DISTANCE);
  const daily = Boolean(take(DAILY));
  const short = SHORT.filter(([, pattern]) => take(pattern)).map(([day]) => day); // before the times, which they need
  let time = null;
  let minutes = null;
  const range = take(RANGE);
  if (range && Number(range[1]) < 24 && Number(range[3]) < 24) {
    const from = Number(range[1]) * 60 + Number(range[2] ?? 0);
    minutes = (Number(range[3]) * 60 + Number(range[4]) - from + 1440) % 1440;
    time = `${pad(range[1])}:${range[2] ?? '00'}`;
  }
  const hours = minutes === null ? take(HOURS) : null;
  if (hours) minutes = Math.round(Number(hours[1].replace(',', '.')) * 60) + Number(hours[2] ?? 0);
  else if (minutes === null) {
    minutes = Number(take(MINUTES)?.[1] ?? 0) || (take(/\b(?:an hour|one hour|eine stunde)\b/) ? 60 : null);
    minutes ??= LONG.find(([, pattern]) => take(pattern))?.[0] ?? null;
  }
  const clock = time ? null : take(CLOCK);
  if (clock) {
    let hour = Number(clock[1] ?? clock[4] ?? clock[6]);
    const half = clock[3] ?? clock[5];
    if (half === 'pm' && hour < 12) hour += 12;
    if (half === 'am' && hour === 12) hour = 0;
    if (hour < 24 && Number(clock[2] ?? 0) < 60) time = `${pad(hour)}:${clock[2] ?? '00'}`;
  }
  let weekly = Boolean(take(EVERY)) || daily;
  const named = DAYS.filter(([, pattern]) => {
    const hit = take(pattern);
    if (hit && (hit[1] || hit[2])) weekly = true; // "Fridays"
    return hit;
  }).map(([day]) => day);
  const days = DAYS.map(([day]) => day).filter((day) => daily || named.includes(day) || short.includes(day));
  const intensity = take(HARD) ? 'hard' : take(EASY) ? 'easy' : take(MODERATE) ? 'moderate' : null;
  const words = rest.replace(FILLER, ' ').replace(/[^\p{L}\p{N}\s&/-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const title = /\p{L}{2}/u.test(words) ? words[0].toUpperCase() + words.slice(1) : null;
  if (minutes !== null && (minutes < 5 || minutes > 1440)) minutes = null;
  return { title, days, weekly: weekly || days.length > 1, time, minutes, intensity, ago, distanceKm: km ? Number(km[1].replace(',', '.')) : null };
}
