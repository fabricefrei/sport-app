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

// Body weight: a few sample entries over the last weeks, one per day, newest first in the view.
const isoDaysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
const dayLabel = (iso) => new Date(`${iso}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
let bodyWeights = [[63, 79.6], [49, 79.1], [35, 79.3], [21, 78.6], [10, 78.4], [2, 78.1]]
  .map(([days, kg], i) => ({ id: i + 1, date: isoDaysAgo(days), kg, source: 'manual' }));
function bodyWeightView() {
  const entries = [...bodyWeights].sort((a, b) => b.date.localeCompare(a.date)).map((e) => ({ ...e, label: dayLabel(e.date) }));
  if (!entries.length) return { latest: null, entries };
  const [now, first] = [entries[0], entries.at(-1)];
  const diff = Math.round((now.kg - first.kg) * 10) / 10;
  const change = entries.length > 1 ? `${diff < 0 ? '-' : '+'}${Math.abs(diff)} kg since ${first.label}` : '';
  return { latest: { kg: now.kg, date: now.date, label: now.label, change }, entries };
}
function saveBodyWeight(entryId, kg, date = isoDaysAgo(0)) {
  bodyWeights = bodyWeights.filter((e) => e.date !== date || e.id === Number(entryId));
  const entry = bodyWeights.find((e) => e.id === Number(entryId));
  if (entry) Object.assign(entry, { kg, date });
  else bodyWeights.push({ id: Date.now(), date, kg, source: 'manual' });
  return delay(bodyWeightView());
}

const aiSettings = { mode: 'ai', provider: 'anthropic', model: 'claude-sonnet-5-5', baseUrl: '' };

export const mockApi = {
  login: (username) => delay({ user: { id: 1, username, displayName: username } }),
  logout: () => delay(null),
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
    offset, weekStart: '', planned: offset === 0, stale: false, canPlan: offset >= 0, setupDone: true, job: null,
  }),
  generatePlan: () => delay({ id: 1, status: 'done', message: 'Sample data: the plan stays as it is.', weekStart: '' }),
  getPlanJob: () => delay({ id: 1, status: 'done', message: 'Sample data: the plan stays as it is.', weekStart: '' }),
  getSession: (id) => delay(mock.sessions[id] ?? mock.sessions['gym-full']),
  getSessionResult: (id) => delay(mock.sessionResults[id] ?? mock.sessionResults['gym-full']),
  getWorkout: (id) => delay(mock.workouts[id] ?? mock.workouts['run-vo2']),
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
  searchExercises: () => delay(Object.entries(mock.exerciseMedia).map(([id, m]) => ({ id, name: m.name, kind: 'strength', primary: m.primary, equipment: '', drawing: true }))),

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
  getBodyWeight: () => delay(bodyWeightView()),
  addBodyWeight: ({ kg, date }) => saveBodyWeight(null, kg, date),
  updateBodyWeight: (entryId, { kg, date }) => saveBodyWeight(entryId, kg, date),
  deleteBodyWeight: (entryId) => {
    bodyWeights = bodyWeights.filter((e) => e.id !== Number(entryId));
    return delay(bodyWeightView());
  },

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
