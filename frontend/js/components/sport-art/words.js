// Which movement the picture on Training shows for a session or an activity: words in English and German, as the sports are
// named by Garmin, by the library and by people. The first match wins, so a name that holds the word of another sport comes
// first.
import { BALL_SPORTS } from './ball-sports.js';
import { LIFTS } from './lifts.js';
import { OTHER_SPORTS } from './sports.js';

export const MOVEMENTS = { ...OTHER_SPORTS, ...BALL_SPORTS, ...LIFTS };

const WORDS = [
  ['empty', /wheel.?chair|rollstuhl/i], // a standing figure would be wrong here
  ['hike', /stair|treppe|nordic.?walk/i], ['ski', /langlauf|cross.?country.?ski|skitour/i], ['skate', /eislauf/i],
  ['walk', /walk(?!ing pole)|spazier|\bgehen|crosstrainer|elliptical|ellipsentrainer/i],
  ['yoga', /yoga|pilates|tai.?chi|qi.?gong|breath|atem|meditat/i],
  ['dance', /danc|tanz|tänz|zumba|aerobic|ballet|salsa|hip.?hop|gymnasti|turnen|exercise.class/i],
  ['floorball', /hockey|floor.?ball|lacrosse/i],
  ['tableTennis', /table.?tennis|tischtennis|ping.?pong/i], ['badminton', /badminton|feder.?ball|shuttle/i],
  ['baseball', /baseball|softball|cricket|schlagball/i], ['golf', /golf/i],
  ['rugby', /rugby|american.?foot|australian.?foot|flag.?foot/i], ['handball', /hand.?ball|water.?polo|wasserball|frisbee|dodge/i],
  ['basketball', /basket|netball|korbball|street.?ball/i], ['tennis', /tennis|squash|padel|racquet|racket/i],
  ['inline', /inline|roller/i], ['skate', /ice.?skat|skating|schlittschuh/i], ['football', /soccer|foot.?ball|fu(ss|ß)ball|futsal/i],
  ['volleyball', /volley|faustball/i], ['climb', /climb|kletter|boulder/i],
  ['box', /\bbox|karate|judo|taekwondo|kung.?fu|martial|kampf|mma|fencing|fechten/i],
  ['paddle', /paddl|kayak|kajak|canoe|kanu|\bsup\b/i],
  ['snowboard', /snowboard/i], ['skateboard', /skateboard|longboard/i], ['surf', /surf|wakeboard/i],
  ['downhill', /alpin|downhill.ski|resort.ski|skifahren|\bskiing/i], ['ski', /\bski/i],
  ['hike', /hik|wander|nordic|snow.?shoe|schneeschuh|mountaineer|bergsteig|hochtour/i],
  ['swim', /swim|schwimm|diving|tauchen|aqua/i], ['row', /\brow|ruder/i], ['ride', /\brid|bik|cycl|velo|radfahr|\brad\b|spin/i],
  ['run', /\brun|jog|lauf|triathlon/i], ['stretch', /stretch|dehn|mobilit|beweglich/i],
  ['skip', /rope|seil|hiit|circuit|zirkel|boot.?camp|cross.?fit|cardio|interval/i],
  ['squat', /strength|gym|kraft|weight|calisthenic|full body|upper|lower/i],
];
export const sportOf = (text) => WORDS.find(([, words]) => words.test(String(text ?? '').replaceAll('_', ' ')))?.[0];

// A gym session shows the exercise it starts with: its movement in the library (`pattern`), or its name for an exercise the
// library does not know.
const PATTERNS = {
  squat: 'squat', hinge: 'hinge', lunge: 'lunge', carry: 'lunge', push_horizontal: 'bench', push_vertical: 'press',
  pull_horizontal: 'barbellRow', pull_vertical: 'pull', core: 'core', isolation: 'curl',
};
const NAMES = [
  ['lunge', /lunge|split squat|step.?up|ausfall/i], ['squat', /squat|leg press|kniebeug|beinpresse/i], // before "press"
  ['pull', /pull.?up|chin.?up|pull.?down|klimmz|latz/i], ['barbellRow', /\brow|rudern/i],
  ['hinge', /deadlift|hinge|good morning|swing|hip thrust|romanian|kreuzheb/i],
  ['bench', /bench press|chest press|floor press|push.?up|fly|bankdr|liegest/i], ['press', /shoulder|overhead|military|\bpress|schulter/i],
  ['core', /plank|crunch|sit.?up|dead bug|\bcore\b|bauch/i], ['curl', /curl|extension|raise|triceps|biceps/i],
];
function liftOf(exercises) {
  for (const { pattern, name = '' } of exercises) {
    const lift = PATTERNS[pattern] ?? NAMES.find(([, words]) => words.test(name))?.[0];
    if (lift) return lift;
  }
  return 'squat';
}

// { kind, sport, title, exercises } of what is shown, as far as they are known.
export function scene({ kind, sport, title, exercises = [] }) {
  if (kind === 'strength') return liftOf(exercises);
  const named = sportOf(title);
  if (kind === 'mobility') return named === 'yoga' ? 'yoga' : 'stretch';
  return sportOf(sport) ?? named ?? 'unknown';
}
