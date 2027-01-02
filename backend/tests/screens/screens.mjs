// What check.mjs opens. A group is one user with the realistic test week (`empty`: a new one without anything), on a phone or
// on a computer, playing its steps one after the other:
//   name        what it is about, in the words of the report
//   at          the address to go to (without #/); a step without one goes on where the one before ended
//   do(app)     what is tapped and typed: tap, hold (long press), type, choose, wait, get (from the server), tool (of the MCP server), page, user, password
//   see         { selector: how many of it must be in view at least }
//   mayBeEmpty  lists (data-region, id or class) that hold nothing here and are in view all the same
//   answers     refusals of the server that belong to the step, such as [401]
//   gone        the address is of something that does not exist: the page says so, and the server may answer 404
// Errors in the code, empty lists, missing pictures and pages that did not load are found in every step without being named.
// A new screen or window needs a step here, else the check says so.

const step = (name, at, see, more = {}) => ({ name, at, see, ...more });
const then = (name, act, see, more = {}) => ({ name, do: act, see, ...more });

const row = (label) => `.sheet .hand-row:has-text("${label}")`;
const CLOSE = '.sheet [data-close]';
const PICKS = { '.sheet .pick-list__row': 5, '.sheet .pick-list__row .thumb > *': 5 };
const SWAPS = { '.sheet .pick-list__row': 3, '.sheet .pick-list__row .thumb > *': 3 };
const undo = (app) => app.tap('#toast .toast__action');

// Windows that no step opens, each with its reason. Everything else is asked for.
export const NOT_OPENED = {
  'tpl-hand-share': 'only in the Android app, which writes to Health Connect',
};

const anyDay = (request, url) => request.put(`${url}/api/accounts/me`, { data: { trainingDays: 'any' } });

// Every screen with a filled week, seen on a phone and on a computer.
const SCREENS = [
  step('Training', 'today', { '#view .focus__title': 1, '#view .timeline__circles li': 7, '#view .focus__art canvas': 1 }),
  step('Training, one day open', 'today/sun', { '#view .focus__title': 1, '#view .timeline__session': 2 }),
  step('Plan', 'plan', { '#view .timeline__circles li, #view .board__day': 7, '#view .plan__slim': 1 }, { mayBeEmpty: ['items'] }),
  step('Plan, next week open', 'plan/1', { '#view .timeline__session, #view .board__tile': 7 }, { mayBeEmpty: ['items'] }),
  step('Your program', 'program', { '#view .program__workout': 6 }),
  step('Program editor', 'program-edit', { '#view .program-edit__workout': 6, '#view .program-edit__item': 20 }, { mayBeEmpty: ['items'] }),
  step('Sample plans', 'sample-plans', { '#view [data-plans] > a': 8 }),
  step('Sample plan', 'sample-plan/full-body-twice', { '#view .splan__facts > div': 2, '#view [data-region="days"] details': 2 }),
  step('Gym session before the start', 'preview/gym-full', { '#view .exercise-card': 6, '#view .exercise-card__map svg': 6 }),
  step('Stretching before the start', 'preview/stretch-sun', { '#view .exercise-card': 4 }),
  step('Planned ride', 'workout/ride-long', { '#view [data-region="bars"] rect': 3 }),
  step('Recorded run', 'workout/run-vo2', { '#view [data-region="bars"] rect': 3, '#view [data-region="hr"]': 1, '#view .big3 > *': 3 }, { mayBeEmpty: ['note-list'] }),
  step('Summary of a gym session', 'done/gym-full', { '#view [data-region="feel"] button': 4, '#view .done__folds': 1 }),
  step('Exercise with a video', 'exercise/squat', { '#view .exercise__stage': 1, '#view details': 4 }),
  step('Exercise library', 'exercises', { '#view [data-region="list"] > li': 40, '#view .exercises__thumb > *': 5 }),
  step('Exercise library, one muscle', 'exercises/muscle/glutes', { '#view [data-region="list"] > li': 5 }),
  step('Own exercise form', 'exercises/new', { '#view form [name="primary"]': 1 }),
  step('Sports library', 'sports', { '#view [data-region="groups"] details': 5 }),
  step('Muscle guide', 'muscles', { '#view .muscles__layer': 1, '#view [data-region="groups"] details': 4 }),
  step('Progress', 'progress', { '#view .pgoal': 2, '#view .goals__tile': 4 }),
  step('Progress, strength', 'progress/strength', { '#view .ring': 5, '#view [data-region="week-map"] svg': 1 }),
  step('Progress, endurance', 'progress/endurance', { '#view [data-region="endurance-lines"] svg': 1 }),
  step('Progress, consistency', 'progress/consistency', { '#view .weekbars > *': 8, '#view .goals__past-item': 3 }),
  step('Progress, body', 'progress/body', { '#view [data-action="bw-open"]': 1 }),
  step('Activities', 'activities', { '#view .feed__week': 2, '#view .feed__item': 8 }),
  step('Me', 'profile', { '#view .me__day': 7, '#view .me__lines li': 2, '#view .me__tile': 3 }),
  step('What the coach sees', 'profile/coach', { '#view .me__call': 1, '#view .me__never li': 4 }),
  step('Goal and days', 'setup', { '#view .setup__days li': 7 }),
  step('Gyms', 'gyms', { '#view .gym': 2 }),
  step('Settings', 'settings', { '#view .menu-card a': 5 }),
  step('Settings, coach', 'settings/coach', { '#view .fold, #view .fold-link': 1 }),
  step('Settings, look', 'settings/look', { '#view [data-region="mode"] button': 3 }),
  step('Settings, connections', 'settings/connections', { '#view [data-region="integrations"] > li': 3 }),
  step('Settings, backup', 'settings/backup', { '#view [data-region="backup-import"]': 1, '#view [data-action="backup-now"]': 1 }),
  step('Settings, account', 'settings/account', { '#view [data-region="account-form"]': 1 }),
  step('Accounts', 'accounts', { '#view [data-region="accounts"] > li': 2 }),
  step('Coach', 'coach', { '.coach-card textarea': 1, '.coach-card [data-action="earlier"]': 1 }, { mayBeEmpty: ['thread'] }),
  step('A page that is gone', 'preview/not-there', { '#view .empty': 1 }, { gone: true }),
];

export const groups = [
  { name: 'screens on a phone', steps: SCREENS },
  { name: 'screens on a computer', size: 'computer', steps: SCREENS },

  { name: 'new user', empty: true, steps: [
    step('Training', 'today', { '#view .focus__title': 1, '#view .timeline__circles li': 7 }),
    step('Progress', 'progress', { '#view .empty': 1 }),
    step('Plan', 'plan', { '#view .plan__program .btn': 1 }),
    step('Me', 'profile', { '#view .me__day': 7, '#view .me__tile': 3 }),
    step('Activities', 'activities', { '#view .empty': 1 }),
    step('Gyms', 'gyms', { '#view [data-action="add-gym"]': 1 }),
    step('Your program', 'program', { '#view .btn': 2 }),
    step('Program editor', 'program-edit', { '#view [data-region="days"] > *': 7 }),
    step('Sample plans', 'sample-plans', { '#view [data-region="fit"]': 1, '#view [data-plans] > a': 8 }),
    step('Goal and days', 'setup', { '#view .setup__days li': 7 }),
    step('What the coach sees', 'profile/coach', { '#view .me__never li': 4 }, { mayBeEmpty: ['calls'] }),
    step('Settings, connections', 'settings/connections', { '#view [data-region="integrations"] > li': 3 }, { mayBeEmpty: ['devices'] }),
    step('Coach', 'coach', { '.coach-card [data-action="ask"]': 1, '.coach-card [data-action="tell"]': 1 }, { mayBeEmpty: ['devices'] }),
  ] },

  { name: 'without the coach', before: (request, url) => request.put(`${url}/api/ai/settings`, { data: { mode: 'manual' } }), steps: [
    step('Training', 'today', { '#view .focus__title': 1 }),
    step('Plan', 'plan', { '#view .plan__slim': 1 }),
    step('Me', 'profile', { '#view .me__day': 7 }),
    step('Your program', 'program', { '#view .program__workout': 6 }),
    step('Settings, coach', 'settings/coach', { '#view .page': 1 }),
    then('No coach anywhere', async (app) => {
      if (await app.page.locator('[data-ai]').filter({ visible: true }).count()) throw new Error('Something of the coach is in view');
    }),
  ] },

  { name: 'without fixed days', before: anyDay, steps: [
    step('The week as a list', 'today', { '#view .sums__row': 4, '#view .sums__dots .is-done': 4, '#view [data-region="upnext-list"] .open-row': 3 }),
    then('How often each workout comes', (app) => app.tap('#view [data-action="amounts"]'), { '.sheet .hand-amounts > li': 6, '.sheet [data-action="save"]': 1 }),
    then('One more, one less', async (app) => {
      await app.tap('.sheet .hand-amounts > li:has-text("Easy ride") [data-step="1"]');
      await app.tap('.sheet .hand-amounts > li:has-text("Post-ride") [data-step="-1"]');
      await app.tap('.sheet [data-action="save"]');
    }, { '#view .open-row:has-text("Easy ride")': 1, '#toast .toast__action': 1 }),
    then('Undo', undo, { '#view .open-row:has-text("Post-ride")': 1 }),
    then('Train now', async (app) => { await app.tap('#view [data-action="add"]'); await app.tap(row('Train now')); }, { '.sheet [data-region="open"] .hand-row': 3 }),
    then('An open workout', async (app) => { await app.tap(CLOSE); await app.tap('#view .open-row:has-text("Long ride")'); }, { '#view [data-region="bars"] rect': 3 }),
    then('Its menu has no Move', async (app) => {
      await app.tap('#view [data-action="menu"]');
      if (await app.page.locator(row('Move')).count()) throw new Error('A workout without a day can be moved to one');
    }, { [row('Less time')]: 1 }),
    step('Plan', 'plan', { '#view [data-region="open"] .open-row': 3, '#view [data-region="weeks"] .timeline__circles li': 7 }, { mayBeEmpty: ['items'] }),
    step('Plan, next week open', 'plan/1', { '#view .open-list .open-row': 7, '#view [data-region="weeks"] [data-action="amounts"]': 1 }, { mayBeEmpty: ['items'] }),
    step('Your program', 'program', { '#view .program__workout': 6 }),
    step('Settings, coach', 'settings/coach', { '#view [data-training-days="any"].is-selected': 1 }),
    then('Back to fixed days', (app) => app.tap('#view [data-training-days="fixed"]'), { '#view [data-training-days="fixed"].is-selected': 1 }),
    step('Training with fixed days', 'today', { '#view .focus__art canvas': 1 }),
  ] },
  { name: 'without fixed days on a computer', size: 'computer', before: anyDay, steps: [
    step('Training', 'today', { '#view .sums__row': 4, '#view [data-region="upnext-list"] .open-row': 3, '#view .timeline__session': 5 }),
    step('Plan', 'plan', { '#view .board__day': 7, '#view .plan__open .board__tile': 3 }, { mayBeEmpty: ['items'] }),
  ] },

  { name: 'gym session', steps: [
    step('Start it from Training', 'today', { '#view .set.is-current .set__check': 1, '#view .session__row': 5, '#view .session__others .muscle-thumb svg': 5 }, { do: (app) => app.tap('#view .focus__start') }),
    then('Swap an exercise', (app) => app.tap('#view [data-action="swap"]'), { '.sheet .swap__picture > *': 1, '.sheet [data-action="use"]': 1 }),
    then('Another one', (app) => app.tap('.sheet [data-action="another"]'), { '.sheet .swap__picture > *': 1 }),
    then('Search one to swap', (app) => app.tap('.sheet [data-action="search"]'), SWAPS),
    then('Search it by name', (app) => app.type('#swap-q', 'press'), PICKS),
    then('Swap it', (app) => app.tap('.sheet .pick-list__row'), { '#view .exercise-card__swapped': 1 }),
    then('Add an exercise', (app) => app.tap('#view [data-action="add"]'), PICKS),
    then('Search one to add', (app) => app.type('.sheet [data-input="q"]', 'curl'), PICKS),
    then('Add it', (app) => app.tap('.sheet .pick-list__row'), { '#view .session__row': 6 }),
    then('Weight on the number pad', async (app) => { await app.tap('#view .set.is-current .set__field'); await app.tap('[data-key="4"]'); await app.tap('[data-key="0"]'); }, { '.pad [data-key]': 11 }),
    then('Tick the set', async (app) => { await app.tap('[data-key="ok"]'); await app.tap('#view .set.is-current .set__check'); }, { '.rest': 1, '#view .set.is-done': 1 }),
    then('More', (app) => app.tap('#view [data-action="more"]'), { '#view [data-action="add-set"]': 1, '#view [data-action="remove"]': 1 }),
    then('Muscles of an exercise', (app) => app.tap('#view .exercise-card__map'), { '.sheet [data-region="map"] svg': 1 }),
    then('How it is done', async (app) => { await app.tap(CLOSE); await app.tap('#view [data-region="how"]'); }, { '#view .exercise__stage': 1 }),
    step('Resume from another tab', 'plan', { '#view .set.is-current .set__check': 1, '#view .session__count:has-text("1 of")': 1 }, { do: (app) => app.tap('.mini-session') }),
    then('Finish early', async (app) => { await app.tap('#view [data-action="finish"]'); await app.tap('#view [data-action="finish"]'); }, { '#view .done__map svg': 1, '#view [data-region="feel"] button': 4, '#view [data-region="fix"]': 1 }),
    then('How hard was it', (app) => app.tap('#view [data-region="feel"] button'), { '#view [data-region="feel"] .is-selected': 1 }),
    then('Edit the finished workout', (app) => app.tap('#view [data-region="fix"]'), { '#view .exercise-card .set': 1, '#view .session__row': 5, '#view .session__when': 1 }),
    then('Swap in the finished workout', (app) => app.tap('#view [data-action="swap"]'), { '.sheet .swap__picture > *, .sheet .pick-list__row': 1 }),
    then('Add to the finished workout', async (app) => { await app.tap(CLOSE); await app.tap('#view [data-action="add"]'); }, PICKS),
    then('Its day and length', async (app) => { await app.tap(CLOSE); await app.tap('#view .session__when'); }, { '.sheet [data-part="date"]': 1, '.sheet [data-part="minutes"]': 1 }),
  ] },

  { name: 'hold with its timer', steps: [
    step('Add a hold', 'session/gym-full', { '#view .exercise-card__name:has-text("Side plank")': 1, '#view .set.is-current .set__play': 1 }, { do: async (app) => { await app.tap('#view [data-action="add"]'); await app.type('.sheet [data-input="q"]', 'side plank'); await app.tap('.sheet .pick-list__row:has-text("Side plank")'); } }),
    then('Play', (app) => app.tap('#view .set.is-current .set__play'), { '#view .hold[data-phase="ready"] [data-region="number"]': 1 }),
    then('Start now', (app) => app.tap('#view .hold__go'), { '#view .hold[data-phase="hold"] .hold__go:has-text("Stop")': 1 }),
    then('Stopped too soon', (app) => app.tap('#view .hold__go'), { '#view .set.is-current .set__play': 1 }),
    then('Its switches', (app) => app.tap('#view [data-action="more"]'), { '#view [data-region="hold-switches"] .switch-row': 3 }),
    then('In a superset', async (app) => { await app.tap('#view [data-action="superset"]'); await app.tap('.sheet .pick-list__row'); }, { '#view .superset-turns__tabs button': 2, '#view [data-region="hold-switches"] .switch-row': 2 }),
    then('Play in a superset', async (app) => { await app.tap('#view .superset-turns__tabs button:has-text("Side plank")'); await app.tap('#view .set.is-current .set__play'); }, { '#view .is-superset .hold[data-phase="ready"]': 1 }),
  ] },

  { name: 'empty gym session', empty: true, steps: [
    step('Add on Training', 'today', { '.sheet .hand-row': 4 }, { do: (app) => app.tap('#view .head-add') }),
    then('Train now', (app) => app.tap(row('Train now')), { [row('Empty gym session')]: 1 }),
    then('Empty gym session', (app) => app.tap(row('Empty gym session')), { '#view [data-action="add-first"]': 1 }, { mayBeEmpty: ['exercises'] }),
    then('First exercise', (app) => app.tap('#view [data-action="add-first"]'), PICKS, { mayBeEmpty: ['exercises'] }),
    then('Search it', (app) => app.type('.sheet [data-input="q"]', 'row'), PICKS, { mayBeEmpty: ['exercises'] }),
    then('Take it', (app) => app.tap('.sheet .pick-list__row'), { '#view .set.is-current .set__check': 1 }),
    then('Stop', async (app) => { await app.tap('#view [data-action="stop"]'); await app.tap('#view [data-action="stop"]'); }, { '#view .focus__title': 1, '#toast .toast__action': 1 }),
  ] },

  { name: 'stretching', steps: [
    step('Before the start', 'preview/stretch-sun', { '#view .exercise-card': 4 }),
    then('Add a stretch', (app) => app.tap('#view [data-action="add"]'), PICKS),
    then('Take it', (app) => app.tap('.sheet .pick-list__row'), { '#view .exercise-card': 5 }),
    then('Swap a stretch', async (app) => { await app.tap('#view .exercise-card summary .exercise-card__name'); await app.tap('#view [data-action="swap"]'); }, SWAPS),
    then('Start', async (app) => { await app.tap(CLOSE); await app.tap('#view [data-action="start"]'); }, { '#view .stretch__picture video, #view .stretch__map svg': 1, '#view [data-action="toggle"]': 1 }),
    then('The whole list', (app) => app.tap('#view .stretch__list summary'), { '#view .stretch__row': 5 }),
    then('Add one on the way', (app) => app.tap('#view [data-action="add"]'), PICKS),
    then('How it is done', async (app) => { await app.tap(CLOSE); await app.tap('#view .stretch__row:last-child button'); await app.tap('#view [data-action="how"]'); }, { '.sheet .stretch__steps li': 1 }),
    then('Menu', async (app) => { await app.tap(CLOSE); await app.tap('#view [data-action="menu"]'); }, { '.sheet .hand-row': 2 }),
    then('Finish early', (app) => app.tap(row('Finish early')), { '#view .focus__title': 1 }),
  ] },

  { name: 'endurance workout on the phone', steps: [
    step('Max heart rate before the first start', 'workout/ride-long', { '.sheet #max-hr': 1, '.sheet [data-action="later"]': 1 }, { do: (app) => app.tap('#view [data-action="start"]') }),
    then('Estimated from the age', async (app) => { await app.tap('.sheet [data-action="swap"]'); await app.type('#max-hr-age', '40'); }, { '.sheet [data-region="guess"]:has-text("180")': 1 }),
    then('Start', (app) => app.tap('.sheet [data-action="save"]'), { '#view .run__step': 5, '#view .run__number:has-text(":")': 1, '#view .run__aim:has-text("bpm")': 1, '#view [data-action="toggle"]': 1 }),
    then('Pause', (app) => app.tap('#view [data-action="toggle"]'), { '#view .run__what:has-text("Paused")': 1 }),
    then('Menu', (app) => app.tap('#view [data-action="menu"]'), { '.sheet .switch-row': 1, '.sheet .hand-row': 2 }),
    step('Resume from another tab', 'plan', { '#view .run__number': 1 }, { do: (app) => app.tap('.mini-session') }),
    then('To the end', async (app) => { for (let n = 0; n < 5; n += 1) await app.tap('#view [data-action="skip"]'); }, { '#view .run__tick': 1, '#view [data-action="save"]': 1 }),
    then('Save it', (app) => app.tap('#view [data-action="save"]'), { '#view [data-action="undo-done"]': 1, '#view .big3 > *': 1 }),
    step('Max heart rate in the settings', 'settings/look', { '.sheet #max-hr-age': 1 }, { do: (app) => app.tap('#view [data-action="max-hr"]') }),
  ] },

  { name: 'workout before its start', steps: [
    step('Open an exercise', 'preview/gym-full', { '#view .preview__set': 3, '#view [data-action="swap"]': 1 }, { do: (app) => app.tap('#view .exercise-card summary .exercise-card__name') }),
    then('Swap it', (app) => app.tap('#view [data-action="swap"]'), SWAPS),
    then('Search one to swap', (app) => app.type('.sheet [data-input="q"]', 'press'), PICKS),
    then('Take it', (app) => app.tap('.sheet .pick-list__row'), { '#view .exercise-card': 6 }),
    then('Add an exercise', (app) => app.tap('#view [data-action="add"]'), PICKS),
    then('Add it', (app) => app.tap('.sheet .pick-list__row'), { '#view .exercise-card': 7 }),
    then('Remove one', async (app) => { await app.tap('#view .exercise-card summary .exercise-card__name'); await app.tap('#view [data-action="remove"]'); }, { '#view .exercise-card': 6, '#toast .toast__action': 1 }),
    step('A partner for a superset', 'preview/gym-full', { '.sheet [data-region="fits-list"] > li': 2, '.sheet .pick-list__row .thumb > *': 2, '.sheet [data-action="library"]': 1 }, { do: async (app) => { await app.tap('#view .exercise-card summary .exercise-card__name'); await app.tap('#view [data-action="superset"]'); } }),
    then('Superset made', (app) => app.tap('.sheet [data-region="fits-list"] .pick-list__row'), { '#view .superset-head': 1, '#view .in-superset': 2, '#toast .toast__action': 1 }),
    then('Its rounds', (app) => app.tap('#view .superset-head summary'), { '#view .superset-head [data-step="1"]': 1, '#view .superset-head [data-action="third"]': 1, '#view .superset-head [data-action="split"]': 1 }),
    step('Superset in the program', 'program-edit', { '#view .superset-head': 1, '#view .in-superset': 2 }, { mayBeEmpty: ['items'], do: async (app) => { await app.tap('#view .program-edit__workout:has(.program-edit__item) [data-action="superset"]'); await app.tap('.sheet .pick-list__row'); } }),
    step('Change the steps of a ride', 'workout/ride-long', { '#view .workout__edit li': 2 }, { do: async (app) => { await app.tap('#view [data-region="steps-fold"] summary'); await app.tap('#view [data-action="edit-steps"]'); } }),
    // After the two lists above the editor has to find its own window, not theirs.
    step('Exercise for the program', 'program-edit', { '.sheet [data-region="pick-list"] > li': 20 }, { mayBeEmpty: ['items'], do: (app) => app.tap('#view .program-edit__workout:has(.program-edit__item) [data-action="add-item"]') }),
    then('Search it', (app) => app.type('.sheet input[type="search"]', 'squat'), { '.sheet [data-region="pick-list"] > li': 3 }, { mayBeEmpty: ['items'] }),
    then('Take it', (app) => app.tap('.sheet [data-region="pick-list"] button'), { '#view .program-edit__item': 21 }, { mayBeEmpty: ['items'] }),
  ] },

  { name: 'supersets', steps: [
    step('Made before the start', 'preview/gym-full', { '#view .superset-head': 1, '#view .in-superset': 2 }, { do: async (app) => { await app.tap('#view .exercise-card summary .exercise-card__name'); await app.tap('#view [data-action="superset"]'); await app.tap('.sheet [data-region="fits-list"] .pick-list__row'); } }),
    then('Start', (app) => app.tap('#view [data-action="start"]'), { '#view .superset-turns__tabs button': 2, '#view .superset-turns__map svg': 2, '#view .superset-turns__tabs button:first-child.is-selected': 1 }),
    then('The partner comes without a rest', (app) => app.tap('#view .set.is-current .set__check'), { '#view .superset-turns__tabs button:last-child.is-selected': 1, '#view .set.is-current .set__check': 1 }),
    then('Rest after the round', (app) => app.tap('#view .set.is-current .set__check'), { '.rest': 1, '#view .superset-turns__tabs button:first-child.is-selected': 1, '#view .set.is-done': 1 }),
    then('A third one', async (app) => { await app.tap('#view .exercise-card__more'); await app.tap('#view [data-action="superset"]'); await app.tap('.sheet .pick-list__row'); }, { '#view .superset-turns__tabs button': 3 }),
    then('Split', (app) => app.tap('#view [data-action="split"]'), { '#view .exercise-card__map svg': 1, '#toast .toast__action': 1 }),
  ] },

  { name: 'plan by hand', steps: [
    step('Menu of a workout', 'today', { '.sheet .hand-row': 5 }, { do: (app) => app.tap('#view .focus__next [data-action="menu"]') }),
    then('Move it', (app) => app.tap(row('Move')), { '.sheet .hand-day': 7, '.sheet [data-action="move"]': 1 }),
    step('Less time', 'today', { '.sheet [data-region="lengths"] .chip': 2, '.sheet .hand-list li': 2 }, { do: async (app) => { await app.tap('#view .focus__next [data-action="menu"]'); await app.tap(row('Less time')); } }),
    then('Apply and undo', async (app) => { await app.tap('.sheet [data-action="apply"]'); await app.wait(600); await undo(app); }, { '#view .focus__title': 1 }),
    step('Lighter', 'today', { '.sheet .hand-list li': 2 }, { do: async (app) => { await app.tap('#view .focus__next [data-action="menu"]'); await app.tap(row('Lighter')); } }),
    step('Delete a workout', 'today', { '.sheet .choice-row': 2 }, { do: async (app) => { await app.hold('#view .next-row'); await app.tap(row('Delete')); } }),
    then('Only this one, and undo', async (app) => { await app.tap('.sheet [data-action="only"]'); await undo(app); }, { '#view .next-row': 2 }, { answers: [404] }),
    step('An own activity in the week', 'today/tue', { '.sheet [data-action="delete"]': 1 }, { do: (app) => app.tap('#view .timeline__session:has-text("Volleyball")') }),
    step('Days off', 'plan', { '.sheet .hand-cal__day': 14 }, { do: async (app) => { await app.tap('#view .head-add'); await app.tap(row('Days off')); } }),
    then('Choose days', async (app) => { await app.tap('.sheet .hand-cal__day:not(:disabled) >> nth=1'); await app.tap('.sheet .hand-cal__day:not(:disabled) >> nth=3'); }, { '.sheet [data-region="changes"] li': 1, '.sheet [data-action="save"]:not(:disabled)': 1 }),
    then('Save them', (app) => app.tap('.sheet [data-action="save"]'), { '#toast .toast__action': 1 }),
    step('Days off that are marked', 'plan', { '.sheet [data-region="marked"] li': 1 }, { do: async (app) => { await app.tap('#view .head-add'); await app.tap(row('Days off')); } }),
    step('Already done', 'today', { '.sheet [data-region="sports"] .chip': 6 }, { do: async (app) => { await app.tap('#view .head-add'); await app.tap(row('Already done')); } }),
    then('Write what', (app) => app.type('.sheet [data-input="text"]', 'hike yesterday 3 h easy'), { '.sheet .own-add__card': 1, '.sheet [data-action="save"]:not(:disabled)': 1 }),
    then('Save it', (app) => app.tap('.sheet [data-action="save"]'), { '#toast .toast__action': 1 }),
    step('What was logged', 'plan', { '.sheet [data-action="edit"]': 1, '.sheet [data-action="delete"]': 1 }, { do: async (app) => { await app.tap('#view .plan__now .timeline__circle-btn'); await app.tap('#view .timeline__session:has-text("Hike"):not(:has-text("friends"))'); } }),
    then('Edit it', (app) => app.tap('.sheet [data-action="edit"]'), { '.sheet [data-part="title"]': 1, '.sheet [data-region="hard"] .chip': 3 }),
    step('Train now', 'today', { '.sheet .hand-row': 2 }, { do: async (app) => { await app.tap('#view .head-add'); await app.tap(row('Train now')); } }),
    step('Fixed activity', 'today', { '.sheet .own-add__card': 1, '.sheet [data-action="save"]': 1 }, { do: async (app) => { await app.tap('#view .head-add'); await app.tap(row('Fixed activity')); await app.type('#own-add-text', 'volleyball tue 19:00 90 min'); } }),
    step('A training day stays free', 'profile', { '.sheet .hand-goes .chip': 3 }, { do: (app) => app.tap('#view .me__day.is-on') }),
  ] },

  { name: 'libraries', steps: [
    step('Filters of the exercises', 'exercises', { '.sheet [data-filter]': 3, '.sheet [data-region="show"]': 1 }, { do: (app) => app.tap('#view [data-action="filters"]') }),
    then('Choose one', async (app) => { await app.choose('.sheet [data-filter="equipment"]', { index: 2 }); await app.tap('.sheet [data-region="show"]'); }, { '#view [data-region="set"] .chip': 1, '#view [data-region="list"] > li': 1 }),
    step('Request an exercise', 'exercises/muscle/calves', { '.sheet [data-action="send"]': 1 }, { mayBeEmpty: ['list'], do: async (app) => { await app.type('#exercises-q', 'zercher carry'); await app.tap('#view [data-action="request"]'); } }),
    then('Send it', (app) => app.tap('.sheet [data-action="send"]'), { '#view [data-region="requests"]': 1 }, { mayBeEmpty: ['list'] }),
    step('Save an own exercise', 'exercises/new', { '#view .exercise__stage': 1, '#view [data-region="own-actions"]': 1 }, { do: async (app) => { await app.type('#view [name="name"]', 'Towel row'); await app.choose('#view [name="primary"]', { index: 3 }); await app.tap('#view form [type="submit"]'); } }),
    step('A sport', 'sports', { '.sheet [data-action="log"]': 1 }, { do: async (app) => { await app.type('#sports-q', 'fuss'); await app.tap('#view .sports__row'); } }),
    then('I did this', (app) => app.tap('.sheet [data-action="log"]'), { '.sheet .own-add__card': 1 }),
    step('Add an own sport', 'sports', { '.sheet .sports__icon': 8, '.sheet [data-region="kind"] .chip': 2 }, { do: (app) => app.tap('#view [data-action="add"]') }),
    then('Save it', async (app) => { await app.type('.sheet [data-input="name"]', 'Lasertag'); await app.tap('.sheet [data-action="save"]'); }, { '#view .sports__row:has-text("Lasertag")': 1 }),
    step('A muscle', 'muscles', { '#view .muscles__about': 1 }, { do: (app) => app.tap('#view [data-region="groups"] summary') }),
    step('What a gym has', 'gyms', { '#view .kit': 10 }, { do: (app) => app.tap('#view .gym > summary') }),
    step('Start a sample plan', 'sample-plan/full-body-twice', { '.sheet .splan__days button': 7, '.sheet [data-action="go"]:not(:disabled)': 1 }, { do: (app) => app.tap('#view [data-action="start"]') }),
    then('It is the program', (app) => app.tap('.sheet [data-action="go"]'), { '#view .program__workout': 2 }),
  ] },

  { name: 'history and settings', steps: [
    step('An activity outside the plan', 'activities', { '.sheet .feed__facts li': 1, '.sheet [data-action="edit"]': 1 }, { do: (app) => app.tap('#view .feed__item:has-text("Walk")') }),
    then('Edit it', (app) => app.tap('.sheet [data-action="edit"]'), { '.sheet [data-part="sport"] .chip': 2, '.sheet [data-action="save"]': 1 }),
    step('Earlier weeks', 'activities', { '#view .feed__week': 2 }, { do: (app) => app.tap('#view [data-action="more"]') }),
    step('Lifts', 'progress/strength', { '#view [data-region="lift-lines"] svg': 1 }, { do: (app) => app.tap('#view [data-region="lifts-fold"] summary') }),
    step('Weekly check', 'progress', { '#view .goals__review li': 2 }, { do: (app) => app.tap('#view details:has(.goals__review) summary') }),
    step('Body weight', 'progress/body', { '.sheet #bw-kg': 1 }, { mayBeEmpty: ['bw-list'], do: (app) => app.tap('#view [data-action="bw-open"]') }),
    then('Save it', async (app) => { await app.type('#bw-kg', '74,5'); await app.tap('.sheet [data-region="bw-submit"]'); }, { '.sheet .bw__list li': 1 }),
    step('Focus and complaints', 'profile', { '.sheet .focus-notes__list li': 2 }, { do: (app) => app.tap('#view [data-action="edit-notes"]') }),
    step('Goal in words', 'profile', { '#view .me__plan-goal': 1 }, { do: (app) => app.tap('#view details summary') }),
    step('Garmin', 'settings/connections', { '.sheet #garmin-key': 1 }, { do: (app) => app.tap('#view [data-region="integrations"] > li:has-text("Garmin") [data-action="manage"]') }),
    step('Health Connect', 'settings/connections', { '.sheet [data-region="health-missing"]': 1 }, { mayBeEmpty: ['share-list'], do: (app) => app.tap('#view [data-region="integrations"] > li:has-text("Health") [data-action="manage"]') }),
    step('Access for AI apps', 'settings/connections', { '.sheet #mcp-url': 1 }, { mayBeEmpty: ['mcp-keys'], do: (app) => app.tap('#view [data-region="integrations"] > li:has-text("AI") [data-action="manage"]') }),
    step('Back up now', 'settings/backup', { '#view [data-field="backupServer"]:has-text("Today")': 1, '#view a[data-action="backup-save"][href$=".zip"]': 1 }, { do: (app) => app.tap('#view [data-action="backup-now"]') }),
    then('What can be put back', (app) => app.tap('#view [data-region="backup-server"] summary'), { '#view [data-region="backup-kept"] li': 1 }),
    step('Earlier messages of the coach', 'coach', { '.coach-card .bubble': 2 }, { do: (app) => app.tap('.coach-card [data-action="earlier"]') }),
    step('Window of an update', 'today', { '.sheet .app-update__news li': 1 }, { do: (app) => app.page.evaluate(async () => (await import('/js/components/app-update.js')).showUpdate({ version: '9.9.9', news: ['Something new.'] })) }),
    step('Dark', 'settings/look', { 'html[data-mode="dark"] #view .segmented': 1 }, { do: (app) => app.tap('#view [data-region="mode"] button:has-text("Dark")') }),
    step('Sign out', 'settings/account', { '#login-user': 1 }, { answers: [401], do: (app) => app.tap('#view [data-action="sign-out"]') }),
    step('Sign in', 'login', { '#view .focus__title': 1 }, { answers: [401], do: async (app) => { await app.type('#login-user', app.user); await app.type('#login-pass', app.password); await app.tap('#view form [type="submit"]'); } }),
  ] },

  // The coach's cards that wait for Apply, made as an AI app makes them (MCP), so no AI is asked.
  { name: 'cards of the coach', steps: [
    step('A change of the week', 'today', { '.coach-card .change-card [data-action="apply"]': 1, '.coach-card .change-card__list li': 1 }, { do: async (app) => {
      const { days } = await app.get('/plan/week');
      await app.tool('propose_week_plan', { week_start: days[0].iso, split: 'As before, with an easy Sunday', split_reason: 'You are tired.', left_out: [{ workout: 'Long ride · Zone 2', why: 'You asked for an easy Sunday.' }], days: [{ date: days[6].iso, sessions: [
        { kind: 'mobility', title: 'Easy Sunday stretch', minutes: 20, summary: 'You are tired.', exercises: [{ exercise: 'cat-stretch', sets: 2, hold_seconds: 30, why: 'Loosens the back.' }] }] }] });
      await app.tap('#view .coach-icon');
    } }),
    // The page behind asks once more for what it showed (sameAnswers), also for the workouts this change has just replaced: 404 is right.
    then('Apply it', (app) => app.tap('.coach-card [data-action="apply"]'), { '.coach-card .is-settled [data-action="undo"]': 1 }, { answers: [404] }),
    step('It is in the week', 'today/sun', { '#view .timeline__session:has-text("Easy Sunday stretch")': 1 }),
    step('A change of the profile', 'today', { '.coach-card .change-card__list li': 1 }, { do: async (app) => {
      await app.tool('update_profile', { goal: 'Ride a 200 km event in June' });
      await app.tap('#view .coach-icon');
    } }),
    then('Not now', (app) => app.tap('.coach-card [data-action="decline"]'), { '.coach-card .is-settled': 1 }),
    step('An approach', 'today', { '.coach-card .approach-card__week li': 2, '.coach-card [data-action="tweak"]': 1 }, { do: async (app) => {
      await app.tool('propose_approach', { summary: 'Endurance first, strength kept.', understood: ['Health and VO2max first'], questions: ['Which day suits the long ride?'], focus_groups: ['Core'], week: [
        { kind: 'strength', per_week: 2, minutes: '45-60 min', detail: 'Full body', why: 'Twice a week keeps strength.' },
        { kind: 'endurance', per_week: 3, minutes: '45-120 min', detail: 'One hard, two easy', why: 'Builds the base.' }] });
      await app.tap('#view .coach-icon');
    } }),
    step('A program', 'today', { '.coach-card .approach-card__week li:has-text("Full body A")': 1, '.coach-card [data-action="tweak"]': 1 }, { do: async (app) => {
      await app.tool('propose_program', { name: 'Strength twice', weeks: 6, summary: 'Two full-body days.', goals: [{ goal: 'Keep strength', measure: 'Squat at 80 kg' }], split: 'Full body', split_reason: 'Little time.',
        progression: 'Weights rise when all reps are done.', workouts: [], from_plans: [{ plan: 'full-body-twice', days: ['mon', 'thu'] }] });
      await app.tap('#view .coach-icon');
    } }),
  ] },
];
