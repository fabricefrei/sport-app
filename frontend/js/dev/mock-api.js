// Sample-data stand-in for js/api.js, used while USE_SAMPLE_DATA is on (js/config.js).
// Same function names and response shapes as the real API, so pages don't know the difference.
import * as mock from './mock-data.js';

const looksLikeGoal = (text) => text.length > 120 || /\b(goal|focus|time|week|priorit)/i.test(text);
const looksLikeOwnActivity = (text) => /\b(volleyball|dance|dancing|hike|hiking|class|climbing|football|tennis)\b/i.test(text);

const delay = (value) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), 80));

// Writes only change this tab's copy of the sample data; a reload starts again.
const sessionLogs = {};
const logOf = (id) => (sessionLogs[id] ??= { sets: [], swaps: {} });
const viewLog = (id) => delay(logOf(id));
let pendingProposal = structuredClone(mock.activityProposal);
const ownActivityFrom = (a) => ({
  id: `own-${Date.now()}`,
  title: a.title,
  when: a.repeat === 'once' ? `Once · ${a.day}` : `Every ${a.day} ${a.time ?? ''}`.trim(),
  minutes: a.minutes,
  intensity: a.intensity[0].toUpperCase() + a.intensity.slice(1),
  loads: (a.loads ?? []).join(', '),
});
let proposedActivity = null;

const aiSettings = { mode: 'ai', provider: 'anthropic', model: 'claude-sonnet-5-5', baseUrl: '' };

const mockAccounts = [{ id: 1, username: 'alex', displayName: 'Alex', isMe: true }];

export const mockApi = {
  login: (username) => delay({ user: { id: 1, username, displayName: username } }),
  logout: () => delay(null),
  getSignupStatus: () => delay({ open: false }),
  signUp: (username, password, displayName) => delay({ user: { id: 1, username, displayName: displayName || username } }),
  getAccounts: () => delay(mockAccounts),
  updateMyAccount: (changes) => {
    Object.assign(mockAccounts[0], Object.fromEntries(Object.entries(changes).filter(([, v]) => v)));
    return delay({ user: { id: 1, username: mockAccounts[0].username, displayName: mockAccounts[0].displayName } });
  },
  changePassword: () => delay(null),
  addAccount: (username, password, displayName) => {
    mockAccounts.push({ id: mockAccounts.length + 1, username, displayName: displayName || username, isMe: false });
    return delay(mockAccounts);
  },
  deleteAccount: (accountId) => {
    mockAccounts.splice(mockAccounts.findIndex((a) => a.id === accountId), 1);
    return delay(mockAccounts);
  },
  getMe: () => delay({ user: { id: 1, username: 'alex', displayName: 'Alex' } }),
  clearMyData: () => delay(null),

  getProfile: () => delay(mock.profile),
  getAvailability: () => delay({ days: mock.availability, devices: mock.devices }),
  saveProfile: (statement) => { mock.profile.statement = statement; return delay(mock.profile); },
  saveAvailability: (days) => {
    days.forEach(({ day, on, minutes }) => {
      const d = mock.availability.find((x) => x.day === day);
      if (d) Object.assign(d, { on }, minutes ? { minutes } : {});
    });
    return delay({ days: mock.availability, devices: mock.devices });
  },
  addFocusNote: (kind, text) => {
    mock.profile.focusNotes.push({ id: `note-${Date.now()}`, kind, text, since: 'today', effect: '' });
    return delay(mock.profile);
  },
  dropFocusNote: (noteId) => {
    mock.profile.focusNotes = mock.profile.focusNotes.filter((n) => n.id !== noteId);
    return delay(mock.profile);
  },
  addOwnActivity: (activity) => {
    mock.profile.ownActivities.push(ownActivityFrom(activity));
    return delay(mock.profile);
  },
  removeOwnActivity: (activityId) => {
    mock.profile.ownActivities = mock.profile.ownActivities.filter((a) => a.id !== activityId);
    return delay(mock.profile);
  },

  getWeek: (offset = 0) => delay({
    ...(offset === 0 ? mock.week : { label: offset > 0 ? 'A later week' : 'An earlier week', split: '', splitWhy: '',
      days: mock.week.days.map((d) => ({ id: d.id, day: d.day, date: d.date, sessions: [] })) }),
    offset, weekStart: '', planned: offset === 0, stale: false, canPlan: offset >= 0, setupDone: true, setupMissing: [], planStarts: '', job: null,
  }),
  generatePlan: () => delay({ id: 1, status: 'done', message: 'Sample data: the plan stays as it is.', weekStart: '' }),
  getPlanJob: () => delay({ id: 1, status: 'done', message: 'Sample data: the plan stays as it is.', weekStart: '' }),
  getSession: (id) => delay(mock.sessions[id] ?? mock.sessions['gym-full']),
  getSessionResult: (id) => delay(mock.sessionResults[id] ?? mock.sessionResults['gym-full']),
  getWorkout: (id) => delay(mock.workouts[id] ?? mock.workouts['run-vo2']),
  editSession: (id, exercises) => {
    const s = mock.sessions[id] ?? mock.sessions['gym-full'];
    const known = Object.fromEntries(s.exercises.map((x) => [x.id, x]));
    s.exercises = exercises.map((x) => {
      const m = mock.exerciseMedia[x.id] ?? {};
      const base = known[x.id] ?? { id: x.id, name: m.name ?? x.id, why: 'Added by you.', last: '', swaps: [] };
      const out = { ...base, sets: x.sets };
      if (base.hold) return out;
      return { ...out, reps: x.reps ?? base.reps ?? 10, weight: x.weight ?? (known[x.id] ? null : base.weight ?? null) };
    });
    return delay(s);
  },
  editWorkout: (id, steps) => {
    const w = mock.workouts[id] ?? mock.workouts['run-vo2'];
    w.steps = steps;
    w.minutes = steps.reduce((sum, st) => sum + st.minutes, 0);
    return delay(w);
  },
  markWorkoutDone: () => delay({ ok: true, status: 'done' }),
  undoWorkoutDone: () => delay({ ok: true, status: 'planned' }),

  getSessionLog: (id) => viewLog(id),
  logSet: (id, set) => {
    const log = logOf(id);
    log.sets = [...log.sets.filter((s) => !(s.exercise === set.exercise && s.set === set.set)), set];
    return viewLog(id);
  },
  deleteSet: (id, exercise, set) => {
    const log = logOf(id);
    log.sets = log.sets.filter((s) => !(s.exercise === exercise && s.set === Number(set)));
    return viewLog(id);
  },
  swapExercise: (id, { exercise, name }) => {
    logOf(id).swaps[exercise] = name;
    return viewLog(id);
  },
  finishSession: (id) => delay(mock.sessionResults[id] ?? mock.sessionResults['gym-full']),
  setSessionFeel: (id, feel) => delay({ feel }),
  stopSession: (id) => { delete sessionLogs[id]; return delay(null); },

  submitCheckin: (optionId) => delay(mock.checkinResults[optionId] ?? mock.checkinResults.weak),
  undoCheckin: () => delay(null),

  getExercise: (id) => delay(mock.exercises[id] ?? mock.exercises.squat),
  getExerciseMedia: (id) => delay(mock.exerciseMedia[id] ?? mock.exerciseMedia.squat),
  getAllExerciseMedia: () => delay(mock.exerciseMedia),
  searchExercises: () => delay([
    ...Object.entries(mock.exerciseMedia).map(([id, m]) => ({ id, name: m.name, kind: 'strength', primary: m.primary, equipment: '', drawing: true })),
    // a few more library rows, so adding and swapping have something to pick in sample mode
    { id: 'goblet-squat', name: 'Goblet squat', kind: 'strength', primary: ['quadriceps', 'glutes'], equipment: 'Dumbbell', drawing: false },
    { id: 'plank', name: 'Plank', kind: 'strength', primary: ['abdominals'], equipment: '', drawing: false },
    { id: 'pigeon', name: 'Pigeon pose', kind: 'mobility', primary: ['glutes'], equipment: '', drawing: false },
  ]),

  getActivityWeeks: () => delay(mock.activityWeeks),
  uploadActivityFile: (file) => delay({ ok: true, title: file.name, minutes: 0, matched: '', message: 'Sample data: the file was not read.' }),
  getActivityProposal: () => delay(pendingProposal),
  proposeActivity: (activity) => {
    proposedActivity = activity;
    pendingProposal = { intro: `${activity.title} is a fixed point in your week.`, changes: mock.activityProposal.changes };
    return delay(pendingProposal);
  },
  confirmActivityProposal: () => {
    if (proposedActivity) mock.profile.ownActivities.push(ownActivityFrom(proposedActivity));
    proposedActivity = null;
    pendingProposal = { intro: '', changes: [] };
    return delay(mock.profile);
  },
  declineActivityProposal: () => {
    proposedActivity = null;
    pendingProposal = { intro: '', changes: [] };
    return delay(pendingProposal);
  },

  getProgress: () => delay(mock.progress),
  getProgressGoals: () => delay(mock.progressGoals),

  getCoachExtras: () => delay({ actions: mock.coachQuickActions, planChange: mock.coachPlanChange,
    context: { focusNotes: mock.profile.focusNotes.length, garmin: true } }),
  getCoachMessages: () => delay([]),
  getCoachView: () => delay({ ...mock.coachView, provider: mock.aiProviders.anthropic.label }),
  // The real coach decides itself when a message changes the goal or adds an own sport,
  // and calls the update_profile or activity tools. The sample data fakes that with a simple check.
  sendCoachMessage: (text) => delay(looksLikeOwnActivity(text)
    ? { from: 'claude', text: mock.activityProposal.intro, changes: mock.activityProposal.changes }
    : looksLikeGoal(text)
    ? { from: 'claude', text: 'Got it. Before I re-plan, please check this:', proposal: mock.profileProposal }
    : {
      from: 'claude',
      text: `Sample reply. With the backend running, the coach reads your plan, logs and notes and answers “${text}”, and can change the plan through the same tools as the planner.`,
    }),

  confirmCoachProposal: () => delay({ ok: true, message: 'Done. Sample data: nothing was saved.' }),
  declineCoachProposal: () => delay({ ok: true, message: 'Okay, nothing was changed.' }),

  getGyms: () => delay(mock.gyms),
  addGym: (name, note = '') => {
    mock.gyms.push({ id: `gym-${Date.now()}`, name, note, active: mock.gyms.length === 0, missing: [] });
    return delay(mock.gyms);
  },
  removeGym: (gymId) => {
    mock.gyms.splice(mock.gyms.findIndex((g) => g.id === gymId), 1);
    return delay(mock.gyms);
  },
  setActiveGym: (gymId) => {
    mock.gyms.forEach((g) => { g.active = g.id === gymId; });
    return delay(mock.gyms);
  },
  markEquipmentMissing: (gymId, item) => {
    const gym = mock.gyms.find((g) => g.id === gymId);
    if (gym && !gym.missing.includes(item)) gym.missing.push(item);
    return delay(mock.gyms);
  },
  readdEquipment: (gymId, item) => {
    const gym = mock.gyms.find((g) => g.id === gymId);
    if (gym) gym.missing = gym.missing.filter((x) => x !== item);
    return delay(mock.gyms);
  },
  getIntegrations: () => delay(mock.integrations),
  connectGarmin: () => {
    Object.assign(mock.integrations[0], { status: 'Connected', detail: 'Key saved. First import running.', ok: true });
    return delay(mock.integrations);
  },
  disconnectGarmin: () => {
    Object.assign(mock.integrations[0], { status: 'Not connected', detail: 'Disconnected. Imported data is kept.', ok: false });
    return delay(mock.integrations);
  },
  syncGarmin: () => delay({ detail: 'Import started' }),
  getMcpKeys: () => delay(mock.mcpKeys),
  addMcpKey: (name) => {
    mock.mcpKeys.push({ id: String(Date.now()), name: name.trim() || 'AI app', created: 'just now', lastUsed: '' });
    return delay({ key: 'sport_sample-key-shown-once', keys: mock.mcpKeys });
  },
  removeMcpKey: (keyId) => {
    const at = mock.mcpKeys.findIndex((k) => k.id === keyId);
    if (at >= 0) mock.mcpKeys.splice(at, 1);
    return delay(mock.mcpKeys);
  },
  getAiProviders: () => delay(mock.aiProviders),
  getAiSettings: () => delay(aiSettings),
  saveAiSettings: (settings) => { Object.assign(aiSettings, settings); return delay(aiSettings); },
  testAiProvider: () => delay({ ok: true, message: 'Reached the server, model answered in 3.4 s.' }),
};
