// Sample-data stand-in for js/api.js, used while USE_SAMPLE_DATA is on (js/config.js).
// Same function names and response shapes as the real API, so pages don't know the difference.
import * as mock from './mock-data.js';

const looksLikeGoal = (text) => text.length > 120 || /\b(goal|focus|time|week|priorit)/i.test(text);
const looksLikeOwnActivity = (text) => /\b(volleyball|dance|dancing|hike|hiking|class|climbing|football|tennis)\b/i.test(text);

const delay = (value) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(value)), 80));

export const mockApi = {
  getProfile: () => delay(mock.profile),
  getAvailability: () => delay({ days: mock.availability, devices: mock.devices }),

  getWeek: () => delay(mock.week),
  getNextWeek: () => delay(mock.nextWeek),
  getSession: (id) => delay(mock.sessions[id] ?? mock.sessions['gym-full']),
  getSessionResult: (id) => delay(mock.sessionResults[id] ?? mock.sessionResults['gym-full']),
  getWorkout: (id) => delay(mock.workouts[id] ?? mock.workouts['run-vo2']),

  submitCheckin: (optionId) => delay(mock.checkinResults[optionId] ?? mock.checkinResults.weak),

  getExercise: (id) => delay(mock.exercises[id] ?? mock.exercises.squat),
  getExerciseMedia: (id) => delay(mock.exerciseMedia[id] ?? mock.exerciseMedia.squat),
  getAllExerciseMedia: () => delay(mock.exerciseMedia),

  getActivityWeeks: () => delay(mock.activityWeeks),
  getActivityProposal: () => delay(mock.activityProposal),

  getProgress: () => delay(mock.progress),
  getProgressGoals: () => delay(mock.progressGoals),

  getCoachExtras: () => delay({ actions: mock.coachQuickActions, planChange: mock.coachPlanChange }),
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

  getGyms: () => delay(mock.gyms),
  getIntegrations: () => delay(mock.integrations),
  getAiProviders: () => delay(mock.aiProviders),
  testAiProvider: () => delay({ ok: true, message: 'Reached the server, model answered in 3.4 s.' }),
};
