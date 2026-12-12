// Sample data used while USE_SAMPLE_DATA is on (js/config.js). Same shapes as the backend responses.

export const profile = {
  name: 'Dirk',
  setupDone: true,
  statement: 'I want to focus on health primarily, my VO2max is lacking. My general strength is fine with 2 years of gym experience; I need to keep it and maybe improve critical areas like core, neck and legs for cycling. I have time after work 4 times a week and on average once on the weekend.',
  parsed: [
    { label: 'Priority: health and VO2max' },
    { label: 'Strength: keep (2 years experience)' },
    { label: 'Improve: core, neck, legs for cycling' },
    { label: '4 weekday evenings + 1 weekend session' },
    { label: '≈ 5 sessions / week' },
  ],
  focusNotes: [
    { id: 'vo2', kind: 'focus', text: 'Raise VO2max', since: '12 Dec', effect: 'One hard interval session a week plus two easy aerobic sessions; endurance gets priority when time is short.' },
    { id: 'core-neck-legs', kind: 'focus', text: 'Core, neck and legs for cycling', since: '12 Dec', effect: 'Extra core and neck work in every gym session; legs progress, upper body is kept at maintenance.' },
    { id: 'neck', kind: 'complaint', text: 'Neck gets stiff on long bike rides', since: '5 Dec', effect: 'Neck and upper-back strength, thoracic mobility, bike-fit hint.' },
  ],
  constraints: 'No injuries.',
  // Activities the app does not plan but plans around (fixed points)
  ownActivities: [
    { id: 'dance', title: 'Dance class', when: 'Every Monday 18:00', minutes: 60, intensity: 'Moderate', loads: 'Legs, cardio, coordination' },
    { id: 'volleyball', title: 'Volleyball', when: 'Every Tuesday 19:30', minutes: 90, intensity: 'Hard', loads: 'Jumping, legs, shoulders, cardio' },
    { id: 'hike', title: 'Hike with friends', when: 'Once · Sunday 20 Dec', minutes: 240, intensity: 'Moderate', loads: 'Legs, long easy cardio' },
  ],
};

export const profileProposal = {
  title: 'Your profile, if you apply',
  items: [
    { label: 'Priority', value: 'Health first, raise VO2max' },
    { label: 'Strength', value: 'Keep what you have (2 years of gym), no big strength goals' },
    { label: 'Improve', value: 'Core, neck, legs, chosen for cycling' },
    { label: 'Time', value: '4 sessions after work (Mon–Fri) and about 1 on the weekend' },
    { label: 'Weekly mix', value: '1 VO2max interval session, 2 easy endurance sessions, 2 full-body gym sessions, short stretching on 2–3 other days' },
  ],
  question: 'Roughly how long can a weekday evening session be? I assumed 45–60 minutes, and up to 2 hours on the weekend.',
};

export const week = {
  label: '7 – 13 Dec',
  split: 'Endurance first + 2 full-body gym days',
  splitWhy: 'VO2max needs one hard interval session and plenty of easy aerobic work. Two full-body sessions keep your strength and add core, neck and leg work.',
  days: [
    { id: 'mon', day: 'Mon', date: '7', sessions: [
      { id: 'gym-a', kind: 'strength', title: 'Full body A', minutes: 55, status: 'done' },
      { id: 'dance', kind: 'other', title: 'Dance class', minutes: 60, status: 'done', fixed: true },
    ] },
    { id: 'tue', day: 'Tue', date: '8', sessions: [
      { id: 'run-vo2', kind: 'endurance', title: 'VO2max intervals 5 × 4 min', minutes: 45, status: 'done', garmin: 'synced', detail: 'workout' },
      { id: 'stretch-tue', kind: 'mobility', title: 'Evening stretch', minutes: 10, status: 'done' },
    ] },
    { id: 'wed', day: 'Wed', date: '9', sessions: [] },
    { id: 'thu', day: 'Thu', date: '10', sessions: [
      { id: 'ride-z2', kind: 'endurance', title: 'Easy ride · Zone 2', minutes: 60, status: 'done', garmin: 'synced' },
      { id: 'stretch-thu', kind: 'mobility', title: 'Hips and upper back', minutes: 12, status: 'done' },
    ] },
    { id: 'fri', day: 'Fri', date: '11', sessions: [
      { id: 'gym-b-fri', kind: 'strength', title: 'Full body B', minutes: 55, status: 'skipped', note: 'Moved to Saturday' },
    ] },
    { id: 'sat', day: 'Sat', date: '12', today: true, sessions: [
      { id: 'gym-full', kind: 'strength', title: 'Full body B (from Fri)', minutes: 55, status: 'today', garmin: 'on device', detail: 'session' },
    ] },
    { id: 'sun', day: 'Sun', date: '13', sessions: [
      { id: 'ride-long', kind: 'endurance', title: 'Long ride · Zone 2', minutes: 105, status: 'planned', garmin: 'on device', detail: 'workout' },
      { id: 'stretch-sun', kind: 'mobility', title: 'Post-ride stretch', minutes: 15, status: 'planned', detail: 'session' },
    ] },
  ],
};

export const nextWeek = [
  { day: 'Mon', kind: 'strength', title: 'Full body A (short, before dance class)' },
  { day: 'Mon', kind: 'other', title: 'Dance class 18:00' },
  { day: 'Tue', kind: 'other', title: 'Volleyball 19:30 (counts as the hard day)' },
  { day: 'Wed', kind: 'endurance', title: 'VO2max intervals 6 × 3 min (bike), moved from Tue' },
  { day: 'Thu', kind: 'endurance', title: 'Easy run · Zone 2, 50 min' },
  { day: 'Fri', kind: 'strength', title: 'Full body B' },
  { day: 'Sat', kind: 'mobility', title: 'Stretch 15 min, legs fresh for the hike' },
  { day: 'Sun', kind: 'other', title: 'Hike with friends, about 4 h (replaces the long ride)' },
];

export const sessions = {
  'gym-full': {
    id: 'gym-full',
    kind: 'strength',
    title: 'Full body B',
    day: 'Saturday 12 Dec · moved from Friday',
    status: 'planned',
    minutes: 55,
    gym: 'City Gym',
    summary: 'Keeps your strength with the extra work you asked for: legs, core and neck. Kept to 55 min so Sunday’s long ride stays fresh.',
    exercises: [
      { id: 'squat', name: 'Back squat', muscles: 'Quads, glutes, core', sets: 4, reps: 6, weight: 82.5, rest: 150, equipment: 'Squat rack',
        last: '80 kg × 6, 6, 6, 5',
        why: '+2.5 kg: all sets were solid, and leg strength carries over to climbing on the bike.',
        swaps: ['Hack squat (machine)', 'Leg press', 'Goblet squat'] },
      { id: 'rdl', name: 'Romanian deadlift', muscles: 'Hamstrings, glutes, lower back', sets: 3, reps: 8, weight: 70, rest: 120, equipment: 'Barbell',
        last: '70 kg × 8, 8, 7',
        why: 'Same weight: the last set fell short, so we aim to own all 24 reps first.',
        swaps: ['Dumbbell RDL', 'Seated leg curl', 'Cable pull-through'] },
      { id: 'row', name: 'Seated cable row', muscles: 'Mid back, lats, rear shoulders', sets: 3, reps: 10, weight: 55, rest: 90, equipment: 'Cable row',
        last: '52.5 kg × 10, 10, 10',
        why: '+2.5 kg: easy last time. Mid-back strength helps hold your head up on the bike.',
        swaps: ['Chest-supported dumbbell row', 'Machine row', 'Inverted row'] },
      { id: 'incline', name: 'Incline dumbbell press', muscles: 'Upper chest, front shoulders, triceps', sets: 3, reps: 10, weight: 22, rest: 90, equipment: 'Dumbbells + bench',
        last: '22 kg × 10, 9, 8',
        why: 'Maintenance: same weight, upper body is not a priority right now.',
        swaps: ['Incline machine press', 'Push-ups (feet raised)'] },
      { id: 'pallof', name: 'Pallof press', muscles: 'Deep core, obliques', sets: 3, reps: 10, weight: 15, rest: 60, equipment: 'Cable station', perSide: true,
        last: '12.5 kg × 10, 10, 10 per side',
        why: '+2.5 kg: anti-rotation core strength keeps your upper body quiet on the bike.',
        swaps: ['Band Pallof press', 'Side plank', 'Dead bug'] },
      { id: 'facepull', name: 'Face pull', muscles: 'Rear shoulders, upper back, neck support', sets: 3, reps: 15, weight: 20, rest: 60, equipment: 'Cable + rope',
        last: '17.5 kg × 15, 15, 15',
        why: 'Neck and upper back, one of your focus areas: strengthens what holds your shoulders and head on the bike.',
        swaps: ['Band pull-apart', 'Reverse fly (dumbbells)'] },
    ],
  },
  'stretch-sun': {
    id: 'stretch-sun',
    kind: 'mobility',
    title: 'Post-ride stretch',
    day: 'Sunday 13 Dec',
    status: 'planned',
    minutes: 15,
    summary: 'Opens the hips and chest after a long ride and eases the neck.',
    exercises: [
      { id: 'hipflexor', name: 'Kneeling hip-flexor stretch', hold: '2 × 45 s per side', why: 'Hip flexors shorten in the saddle and at the desk.' },
      { id: 'pigeon', name: 'Pigeon pose', hold: '2 × 45 s per side', why: 'Releases glutes and outer hip after pedalling.' },
      { id: 'thoracic', name: 'Open-book thoracic rotation', hold: '8 slow reps per side', why: 'Gets the upper back moving so the neck does not have to.' },
      { id: 'chin', name: 'Chin tucks', hold: '2 × 10 reps, 3 s hold', why: 'Trains the deep neck muscles; directly targets your neck complaint.' },
      { id: 'pec', name: 'Doorway chest stretch', hold: '2 × 30 s', why: 'Counters the rounded riding position.' },
      { id: 'child', name: 'Child’s pose with side reach', hold: '60 s', why: 'Lats and lower back, a calm finish.' },
    ],
  },
};

export const checkinOptions = [
  { id: 'weak', label: 'Feeling weak' },
  { id: 'strong', label: 'Feeling strong' },
  { id: 'short', label: 'Only 20 minutes' },
  { id: 'sore', label: 'Sore legs' },
  { id: 'poor-sleep', label: 'Slept badly' },
];

export const checkinResults = {
  weak: {
    title: 'Lighter full body, same pattern',
    changes: [
      'Squat: 3 × 6 at 75 kg instead of 4 × 6 at 82.5 kg',
      'Romanian deadlift: 2 sets instead of 3',
      'Pallof press and face pulls stay (core and neck focus)',
      'Sunday ride shortened to 75 min, still Zone 2',
    ],
    why: 'Keeps the habit without digging a hole before Sunday’s long ride, which matters more for your VO2max goal.',
  },
  strong: {
    title: 'Push the main lift',
    changes: [
      'Squat: work up to a heavy set of 4 at 87.5 kg, then 3 × 6 at 82.5 kg',
      'Pallof press and face pulls: 4 sets instead of 3',
      'Everything else as planned',
    ],
    why: 'Good days are the time to push your focus areas.',
  },
  short: {
    title: '20-minute version',
    changes: [
      'Squat: 3 × 6 at 82.5 kg (rest 2 min)',
      'Superset: face pull 3 × 15 + Pallof press 3 × 10',
      'Dropped: Romanian deadlift, row, incline press',
      'Nothing moved: upper body is on maintenance anyway',
    ],
    why: 'Keeps legs, core and neck, the areas you asked to improve.',
  },
  sore: {
    title: 'Upper body and core instead',
    changes: [
      'Squat swapped for rows, incline press and extra core',
      'Romanian deadlift replaced by back extensions, light',
      'Sunday’s long ride kept, but capped at Zone 2',
    ],
    why: 'Training sore legs hard rarely pays off, and Sunday’s ride needs them.',
  },
  'poor-sleep': {
    title: 'Same session, a bit lighter',
    changes: [
      'All weights about 10% lighter, same sets and reps',
      'Squat: 82.5 kg kept, stop a set early if speed drops',
    ],
    why: 'Bad sleep lowers output; going a bit lighter keeps the session productive.',
  },
};

export const exercises = {
  squat: {
    name: 'Back squat',
    muscles: ['Quadriceps', 'Glutes', 'Adductors', 'Core'],
    what: 'The main lower-body strength exercise. It builds the leg strength that also carries you up climbs on the bike, and loads the bones and core.',
    how: [
      'Bar on the upper back, hands just outside the shoulders.',
      'Feet shoulder-width, toes slightly out. Brace your belly as if about to be punched.',
      'Sit down between your heels, knees tracking over the toes.',
      'Go as deep as you can with a neutral back, then drive up through the whole foot.',
    ],
    mistakes: ['Knees collapsing inwards', 'Heels lifting', 'Lower back rounding at the bottom', 'Holding your breath without bracing'],
    easier: 'Goblet squat',
    harder: 'Pause squat',
    history: [
      { label: '2 Nov', e1rm: 88 },
      { label: '9 Nov', e1rm: 90 },
      { label: '16 Nov', e1rm: 90 },
      { label: '23 Nov', e1rm: 93 },
      { label: '30 Nov', e1rm: 94 },
      { label: '7 Dec', e1rm: 97 },
      { label: '10 Dec', e1rm: 99 },
    ],
  },
};

export const activities = [
  { id: 'a1', kind: 'mobility', title: 'Hips and upper back', date: 'Thu 10 Dec', detail: '12 min · logged in app', source: 'App' },
  { id: 'a2', kind: 'endurance', title: 'Easy ride · Zone 2', date: 'Thu 10 Dec', detail: '31.0 km · 1:01 · 165 W avg · avg HR 128', source: 'Garmin Edge 840' },
  { id: 'a3', kind: 'mobility', title: 'Evening stretch', date: 'Tue 8 Dec', detail: '10 min · logged in app', source: 'App' },
  { id: 'a4', kind: 'endurance', title: 'VO2max intervals 5 × 4 min', date: 'Tue 8 Dec', detail: '8.3 km · 45:10 · intervals at 4:35 /km · max HR 181', source: 'Garmin Epix' },
  { id: 'a5', kind: 'strength', title: 'Full body A', date: 'Mon 7 Dec', detail: '56 min · 17 sets · 5.1 t volume', source: 'App' },
  { id: 'a6', kind: 'endurance', title: 'Long ride', date: 'Sun 6 Dec', detail: '52.4 km · 1:52 · 189 W avg · avg HR 131', source: 'Garmin Edge 840' },
];

export const progress = {
  adherence: { value: '86%', label: 'Sessions done, last 4 weeks', note: '19 of 22' },
  weeklyHours: { value: '46', label: 'VO2max (Garmin estimate)', note: '+1 in 6 weeks' },
  squat: { value: '99 kg', label: 'Squat, estimated max', note: 'Strength held and rising' },
  aerobic: { value: '5:48 /km', label: 'Easy pace at 138 bpm', note: '14 s faster than in October' },
  setsPerMuscle: [
    { muscle: 'Quads', sets: 10, target: 10 },
    { muscle: 'Glutes', sets: 10, target: 10 },
    { muscle: 'Core', sets: 6, target: 9 },
    { muscle: 'Neck / upper back', sets: 9, target: 9 },
    { muscle: 'Hamstrings', sets: 6, target: 6 },
    { muscle: 'Back', sets: 8, target: 8 },
    { muscle: 'Chest', sets: 6, target: 6 },
  ],
  review: {
    date: 'Weekly check, 7 Dec',
    points: [
      'VO2max estimate is up from 45 to 46. Tuesday intervals are working; next block moves to 6 × 3 min on the bike.',
      'Strength is held: squat estimated max is still rising on two gym days a week.',
      'Core is under target because Friday’s session moved. Pallof press gets a 4th set next week.',
      'Neck: you reported no stiffness on the last ride. Keep the face pulls.',
    ],
  },
};

export const coachConversation = [
  { from: 'user', text: 'I have trouble with my neck when riding the bike. Can you take that into account?' },
  { from: 'claude', text: 'Added as an active note. Each gym session now includes face pulls and neck work, and stretching includes chin tucks and thoracic rotations. If it persists after 3–4 weeks, a bike fit check is worth it. This is training advice, not a medical assessment.' },
];

export const aiProviders = {
  anthropic: { label: 'Claude (Anthropic API)', status: 'Connected', detail: 'Model: Claude Opus 5.5 · 41 calls this month · the data each planning call needs is sent to Anthropic.' },
  'self-hosted': { label: 'Self-hosted (OpenAI-compatible)', status: 'Not tested', detail: 'Ollama, llama.cpp server, vLLM or LM Studio in your network. Nothing leaves your network. Small models on the NAS CPU are slow and weaker at planning.' },
};

export const gyms = [
  { id: 'city', name: 'City Gym', note: 'Near the office', missing: ['Hack squat', 'Reverse hyper'], active: true },
  { id: 'home', name: 'Home', note: 'Dumbbells up to 24 kg, bench, bands', missing: ['Barbell', 'Cable station', 'Leg press', 'Squat rack'], active: false },
];

export const integrations = [
  { id: 'garmin', name: 'Garmin Connect', status: 'Not connected', detail: 'Paste your personal API key from Garmin Connect to import your activities.', ok: false },
  { id: 'mcp', name: 'MCP server (plan from an AI app)', status: 'Ready', detail: '1 access key, last used 9 Dec 20:14.', ok: true, ai: true },
  { id: 'withings', name: 'Withings (partner)', status: 'Not connected', detail: 'Reads steps, heart rate, sleep and workouts from a ScanWatch 2.', ok: false },
];

export const mcpKeys = [{ id: '1', name: 'Claude Desktop', created: '2 Dec 18:40', lastUsed: '9 Dec 20:14' }];

// Exercise media: photos from free-exercise-db (public domain, Unlicense), muscles from the same dataset.
// rig = keyframes for the drawn-figure template; only some exercises have one in the sample data.
export const exerciseMedia = {
  "squat": {
    "everkinetic": { "id": "0122" },
    "name": "Back squat",
    "primary": [
      "quadriceps",
      "glutes"
    ],
    "secondary": [
      "adductors",
      "hamstrings",
      "lower back",
      "abdominals"
    ],
    "instructions": [
      "This exercise is best performed inside a squat rack for safety purposes. To begin, first set the bar on a rack to just below shoulder level. Once the correct height is chosen and the bar is loaded, step under the bar and place the back of your shoulders (slightly below the neck) across it.",
      "Hold on to the bar using both arms at each side and lift it off the rack by first pushing with your legs and at the same time straightening your torso.",
      "Step away from the rack and position your legs using a shoulder width medium stance with the toes slightly pointed out. Keep your head up at all times and also maintain a straight back. This will be your starting position. (Note: For the purposes of this discussion we will use the medium stance described above which targets overall development; however you can choose any of the three stances discussed in the foot stances section).",
      "Begin to slowly lower the bar by bending the knees and hips as you maintain a straight posture with the head up. Continue down until the angle between the upper leg and the calves becomes slightly less than 90-degrees. Inhale as you perform this portion of the movement. Tip: If you performed the exercise correctly, the front of the knees should make an imaginary straight line with the toes that is perpendicular to the front. If your knees are past that imaginary line (if they are past your toes) then you are placing undue stress on the knee and the exercise has been performed incorrectly."
    ],
    "rig": {
      "name": "Back squat",
      "root": "standing",
      "seconds": 1700,
      "relative": [
        "upperArm",
        "forearm"
      ],
      "equipment": {
        "load": "barbell"
      },
      "keyframes": [
        {
          "shin": 0,
          "thigh": 0,
          "torso": 0,
          "upperArm": 195,
          "upperArmLen": 0.7,
          "forearm": -10
        },
        {
          "shin": 32,
          "thigh": -72,
          "torso": 42,
          "upperArm": 195,
          "upperArmLen": 0.7,
          "forearm": -10
        }
      ]
    }
  },
  "rdl": {
    "everkinetic": { "id": "0118" },
    "name": "Romanian deadlift",
    "primary": [
      "hamstrings",
      "glutes"
    ],
    "secondary": [
      "lower back",
      "forearms",
      "traps"
    ],
    "instructions": [
      "Put a barbell in front of you on the ground and grab it using a pronated (palms facing down) grip that a little wider than shoulder width. Tip: Depending on the weight used, you may need wrist wraps to perform the exercise and also a raised platform in order to allow for better range of motion.",
      "Bend the knees slightly and keep the shins vertical, hips back and back straight. This will be your starting position.",
      "Keeping your back and arms completely straight at all times, use your hips to lift the bar as you exhale. Tip: The movement should not be fast but steady and under control.",
      "Once you are standing completely straight up, lower the bar by pushing the hips back, only slightly bending the knees, unlike when squatting. Tip: Take a deep breath at the start of the movement and keep your chest up. Hold your breath as you lower and exhale as you complete the movement."
    ],
    "rig": {
      "name": "Romanian deadlift",
      "root": "standing",
      "seconds": 1900,
      "equipment": {
        "load": "barbell"
      },
      "keyframes": [
        {
          "shin": 0,
          "thigh": 0,
          "torso": 0,
          "upperArm": 180,
          "forearm": 180
        },
        {
          "shin": 10,
          "thigh": -35,
          "torso": 70,
          "upperArm": 203,
          "forearm": 203
        }
      ]
    }
  },
  "row": {
    "everkinetic": { "id": "0025" },
    "name": "Seated cable row",
    "primary": [
      "middle back",
      "lats"
    ],
    "secondary": [
      "biceps",
      "shoulders",
      "traps"
    ],
    "instructions": [
      "For this exercise you will need access to a low pulley row machine with a V-bar. Note: The V-bar will enable you to have a neutral grip where the palms of your hands face each other. To get into the starting position, first sit down on the machine and place your feet on the front platform or crossbar provided making sure that your knees are slightly bent and not locked.",
      "Lean over as you keep the natural alignment of your back and grab the V-bar handles.",
      "With your arms extended pull back until your torso is at a 90-degree angle from your legs. Your back should be slightly arched and your chest should be sticking out. You should be feeling a nice stretch on your lats as you hold the bar in front of you. This is the starting position of the exercise.",
      "Keeping the torso stationary, pull the handles back towards your torso while keeping the arms close to it until you touch the abdominals. Breathe out as you perform that movement. At that point you should be squeezing your back muscles hard. Hold that contraction for a second and slowly go back to the original position while breathing in."
    ],
    "rig": {
      "name": "Seated cable row",
      "root": "seated",
      "seconds": 1500,
      "equipment": {
        "load": "cable",
        "cable": {
          "x": 138,
          "y": -2
        },
        "bench": [
          [
            [
              -40,
              14
            ],
            [
              40,
              14
            ],
            [
              40,
              22
            ],
            [
              -40,
              22
            ]
          ],
          [
            [
              -34,
              22
            ],
            [
              -27,
              22
            ],
            [
              -27,
              60
            ],
            [
              -34,
              60
            ]
          ],
          [
            [
              27,
              22
            ],
            [
              34,
              22
            ],
            [
              34,
              60
            ],
            [
              27,
              60
            ]
          ],
          [
            [
              134,
              -26
            ],
            [
              143,
              -26
            ],
            [
              143,
              60
            ],
            [
              134,
              60
            ]
          ]
        ],
        "floor": 60
      },
      "keyframes": [
        {
          "shin": -75,
          "thigh": -100,
          "torso": 18,
          "upperArm": 100,
          "forearm": 95
        },
        {
          "shin": -75,
          "thigh": -100,
          "torso": -6,
          "upperArm": 200,
          "upperArmLen": 0.9,
          "forearm": 92
        }
      ]
    }
  },
  "incline": {
    "everkinetic": { "id": "0061" },
    "name": "Incline dumbbell press",
    "primary": [
      "chest"
    ],
    "secondary": [
      "shoulders",
      "triceps"
    ],
    "instructions": [
      "Lie back on an incline bench with a dumbbell in each hand atop your thighs. The palms of your hands will be facing each other.",
      "Then, using your thighs to help push the dumbbells up, lift the dumbbells one at a time so that you can hold them at shoulder width.",
      "Once you have the dumbbells raised to shoulder width, rotate your wrists forward so that the palms of your hands are facing away from you. This will be your starting position.",
      "Be sure to keep full control of the dumbbells at all times. Then breathe out and push the dumbbells up with your chest."
    ],
    "rig": {
      "name": "Incline dumbbell press",
      "root": "seated",
      "seconds": 1700,
      "equipment": {
        "load": "dumbbell",
        "bench": [
          [
            [
              -30,
              13
            ],
            [
              34,
              13
            ],
            [
              34,
              21
            ],
            [
              -30,
              21
            ]
          ],
          [
            [
              -12,
              16
            ],
            [
              -90,
              -40
            ],
            [
              -95,
              -33
            ],
            [
              -17,
              23
            ]
          ],
          [
            [
              -6,
              21
            ],
            [
              2,
              21
            ],
            [
              2,
              70
            ],
            [
              -6,
              70
            ]
          ],
          [
            [
              -70,
              -22
            ],
            [
              -63,
              -24
            ],
            [
              -50,
              70
            ],
            [
              -58,
              70
            ]
          ]
        ],
        "floor": 70
      },
      "keyframes": [
        {
          "shin": 0,
          "thigh": -90,
          "torso": -55,
          "head": 10,
          "upperArm": 215,
          "upperArmLen": 0.7,
          "forearm": 35
        },
        {
          "shin": 0,
          "thigh": -90,
          "torso": -55,
          "head": 10,
          "upperArm": 125,
          "upperArmLen": 0.2,
          "forearm": 35
        },
        {
          "shin": 0,
          "thigh": -90,
          "torso": -55,
          "head": 10,
          "upperArm": 35,
          "forearm": 35
        }
      ]
    }
  },
  "pallof": {
    "name": "Pallof press",
    "primary": [
      "abdominals"
    ],
    "secondary": [
      "shoulders",
      "glutes"
    ],
    "instructions": [
      "Connect a standard handle to a tower, and\u2014if possible\u2014position the cable to shoulder height. If not, a low pulley will suffice.",
      "With your side to the cable, grab the handle with both hands and step away from the tower. You should be approximately arm's length away from the pulley, with the tension of the weight on the cable.",
      "With your feet positioned hip-width apart and knees slightly bent, hold the cable to the middle of your chest. This will be your starting position.",
      "Press the cable away from your chest, fully extending both arms. You core should be tight and engaged."
    ],
    "rig": {
      "name": "Pallof press",
      "root": "standing",
      "seconds": 1500,
      "equipment": {
        "load": "cable",
        "cable": {
          "x": -80,
          "y": -178,
          "side": true
        }
      },
      "keyframes": [
        {
          "shin": 8,
          "thigh": -10,
          "torso": 0,
          "upperArm": 195,
          "upperArmLen": 0.85,
          "forearm": 80
        },
        {
          "shin": 8,
          "thigh": -10,
          "torso": 0,
          "upperArm": 90,
          "forearm": 90
        }
      ]
    }
  },
  "facepull": {
    "name": "Face pull",
    "primary": [
      "shoulders",
      "middle back"
    ],
    "secondary": [
      "traps",
      "neck",
      "biceps"
    ],
    "instructions": [
      "Facing a high pulley with a rope or dual handles attached, pull the weight directly towards your face, separating your hands as you do so. Keep your upper arms parallel to the ground."
    ],
    "rig": {
      "name": "Face pull",
      "root": "standing",
      "seconds": 1500,
      "equipment": {
        "load": "cable",
        "cable": {
          "x": 160,
          "y": -236
        }
      },
      "keyframes": [
        {
          "shin": 4,
          "thigh": -4,
          "torso": -4,
          "upperArm": 70,
          "forearm": 70
        },
        {
          "shin": 4,
          "thigh": -4,
          "torso": -4,
          "upperArm": 0,
          "upperArmLen": 0.3,
          "forearm": 45
        },
        {
          "shin": 4,
          "thigh": -4,
          "torso": -4,
          "upperArm": -70,
          "upperArmLen": 0.4,
          "forearm": 30
        }
      ]
    }
  }
};

// Endurance workouts. Steps carry a zone (1–5) and the device target; done workouts also carry what Garmin recorded.
const hrTrace = (steps, seed = 3) => {
  // Sample heart rate per minute that follows the steps with a realistic lag.
  let hr = 95; let n = seed; const out = [];
  const target = { 1: 118, 2: 132, 3: 148, 4: 160, 5: 171 };
  steps.forEach((s) => { for (let m = 0; m < s.minutes; m += 1) {
    n = (n * 9301 + 49297) % 233280; const noise = (n / 233280 - 0.5) * 4;
    hr += (target[s.zone] - hr) * (s.zone >= 4 ? 0.45 : 0.35) + noise; out.push(Math.round(hr));
  } });
  return out;
};

const vo2Steps = [
  { label: 'Warm-up', minutes: 12, zone: 2, target: 'Easy jog, HR below 140', kind: 'warmup' },
  ...Array.from({ length: 5 }, (_, i) => [
    { label: `Interval ${i + 1}`, minutes: 4, zone: 5, target: 'HR 166–176 · pace 4:05–4:15 /km', kind: 'work' },
    ...(i < 4 ? [{ label: 'Recovery', minutes: 3, zone: 1, target: 'Walk or very easy jog', kind: 'recover' }] : []),
  ]).flat(),
  { label: 'Cool-down', minutes: 8, zone: 1, target: 'Easy jog, then walk', kind: 'cooldown' },
];

const longRideSteps = [
  { label: 'Warm-up', minutes: 15, zone: 1, target: '120–150 W · cadence 85–95', kind: 'warmup' },
  { label: 'Endurance block 1', minutes: 40, zone: 2, target: '165–190 W · HR below 140', kind: 'work' },
  { label: 'Change hand position, stretch neck', minutes: 2, zone: 1, target: 'Easy spin, sit up, roll the shoulders', kind: 'recover' },
  { label: 'Endurance block 2', minutes: 38, zone: 2, target: '165–190 W · HR below 140', kind: 'work' },
  { label: 'Cool-down', minutes: 10, zone: 1, target: 'Easy spin under 140 W', kind: 'cooldown' },
];

export const workouts = {
  'run-vo2': {
    id: 'run-vo2', sport: 'Run', title: 'VO2max intervals 5 × 4 min', day: 'Tuesday 8 Dec', status: 'done',
    minutes: 45, device: 'Epix Gen 2', deviceStatus: 'Synced from Garmin',
    summary: 'Your one hard session of the week. Four-minute efforts near your maximum heart rate are the most direct way to raise VO2max.',
    steps: vo2Steps,
    actual: {
      hr: hrTrace(vo2Steps),
      stats: [
        { label: 'Distance', value: '8.9 km' }, { label: 'Time', value: '47:12' },
        { label: 'Avg heart rate', value: '148' }, { label: 'Time in zone 5', value: '14:20' },
      ],
      intervals: [
        { label: '1', pace: '4:14', hr: 165, hit: false }, { label: '2', pace: '4:09', hr: 170, hit: true },
        { label: '3', pace: '4:08', hr: 172, hit: true }, { label: '4', pace: '4:10', hr: 173, hit: true },
        { label: '5', pace: '4:12', hr: 174, hit: true },
      ],
      coach: 'Four of five intervals reached zone 5. The first one always lags because heart rate takes about two minutes to climb, so that is fine. Next week: 6 × 3 min on the bike to spare your legs before Friday’s gym session.',
    },
  },
  'ride-long': {
    id: 'ride-long', sport: 'Ride', title: 'Long ride · Zone 2', day: 'Sunday 13 Dec', status: 'planned',
    minutes: 105, device: 'Edge 840', deviceStatus: 'On your Edge 840',
    summary: 'Long, easy riding builds the aerobic base that your intervals sit on. Easy means you could still talk in full sentences.',
    steps: longRideSteps,
    notes: [
      'Neck: the coach added a short break at 57 min to sit up and change hand position, because your neck stiffens on long rides.',
      'Fuel: eat 40–60 g of carbohydrate per hour and drink about 500 ml per hour.',
      'If it rains: 75 min on the trainer at the same power is enough.',
    ],
  },
};

// Progress: every card maps to a part of the profile goal.
export const progressGoals = {
  // Three headline numbers, no charts: endurance on the bike, aerobic capacity, strength.
  goals: [
    { id: 'ftp', label: 'FTP', value: '238', unit: 'W', change: '+9 W', good: true, note: 'Since Oct · 3.1 W/kg' },
    { id: 'vo2', label: 'VO2max', value: '46', unit: 'ml/kg/min', change: '+1', good: true, note: 'In 6 weeks · main goal' },
    { id: 'strength', label: 'Strength', value: '72', unit: '/ 100', change: '+2', good: true, note: 'Score: best lifts vs. body weight' },
  ],
  // Hard sets this week per muscle group. min = least that still keeps or builds it,
  // max = the most that still pays off for your goal (more mostly adds fatigue).
  // The coach sets both from your goal and focus notes; focus areas get a higher range.
  muscles: [
    { label: 'Core', sets: 6, min: 8, max: 14, focus: true },
    { label: 'Neck', sets: 9, min: 6, max: 12, focus: true },
    { label: 'Quads', sets: 15, min: 8, max: 14, focus: true },
    { label: 'Hamstrings', sets: 7, min: 6, max: 12, focus: true },
    { label: 'Glutes', sets: 8, min: 6, max: 12, focus: true },
    { label: 'Upper back', sets: 8, min: 6, max: 12 },
    { label: 'Chest', sets: 4, min: 4, max: 10 },
    { label: 'Shoulders', sets: 4, min: 4, max: 10 },
    { label: 'Arms', sets: 3, min: 2, max: 8 },
  ],
  // 4 weeks × 7 days: what was done each day; a list when there were several sessions (gym + stretching)
  calendar: [
    ['strength', 'other', null, 'endurance', 'strength', null, 'endurance'],
    ['strength', 'endurance', 'mobility', 'endurance', 'missed', 'strength', 'other'],
    [['strength', 'mobility'], 'endurance', 'mobility', 'endurance', ['strength', 'mobility'], null, 'endurance'],
    ['strength', 'endurance', null, 'endurance', 'moved', 'strength', 'planned'],
  ],
  consistency: '19 of 22 in 4 weeks',
};

// Coach concept: quick actions and a structured plan-change card.
export const coachQuickActions = [
  { id: 'goal', label: 'Change my goal or time', icon: '◎' },
  { id: 'trip', label: 'Plan around a trip', icon: '✈' },
  { id: 'sick', label: 'I’m sick or hurt', icon: '+' },
  { id: 'why', label: 'Why this weight?', icon: '?' },
  { id: 'sport', label: 'Add a sport or class', icon: '★' },
];
export const coachPlanChange = {
  ask: 'I’m skiing in Zermatt next Saturday and Sunday.',
  intro: 'Skiing is great leg and endurance work. Here is how I would shift next week:',
  changes: [
    { day: 'Fri', from: 'Full body B', to: 'Upper body and core only (keep legs fresh)' },
    { day: 'Sat', from: 'Long ride 2 h', to: 'Skiing (logged as endurance)' },
    { day: 'Sun', from: 'Stretch 15 min', to: 'Skiing, then 10 min hip stretch' },
    { day: 'Thu', from: 'Easy run 50 min', to: 'Easy run 40 min' },
  ],
};

// Me concept: availability per weekday.
export const availability = [
  { day: 'Mon', on: true, slot: 'After work · 60 min' },
  { day: 'Tue', on: true, slot: 'After work · 60 min' },
  { day: 'Wed', on: false, slot: 'Usually busy' },
  { day: 'Thu', on: true, slot: 'After work · 60 min' },
  { day: 'Fri', on: true, slot: 'After work · 60 min' },
  { day: 'Sat', on: true, slot: 'Flexible · up to 2 h' },
  { day: 'Sun', on: false, slot: 'Family day, sometimes free' },
];
export const devices = [
  { name: 'Garmin Epix Gen 2', role: 'Watch: runs, gym, sleep, HRV', status: 'Synced 06:40' },
  { name: 'Garmin Edge 840', role: 'Bike computer: rides, power', status: 'Synced 06:40' },
];

// Activities concept: grouped by week, matched to the plan.
export const activityWeeks = [
  { label: 'This week', range: '7 – 13 Dec', total: '3 h 2 min', items: [
    { kind: 'mobility', title: 'Hips and upper back', when: 'Thu', detail: '12 min', source: 'App', matched: true },
    { kind: 'endurance', title: 'Easy ride · Zone 2', when: 'Thu', detail: '31.0 km · 1:01 · 165 W · HR 128', source: 'Edge 840', matched: true },
    { kind: 'mobility', title: 'Evening stretch', when: 'Tue', detail: '10 min', source: 'App', matched: true },
    { kind: 'endurance', title: 'VO2max intervals 5 × 4 min', when: 'Tue', detail: '8.9 km · 47:12 · HR 148 avg', source: 'Epix', matched: true, href: '#/workout/run-vo2' },
    { kind: 'strength', title: 'Full body A', when: 'Mon', detail: '56 min · 17 sets · 5.1 t', source: 'App', matched: true },
  ] },
  { label: 'Last week', range: '30 Nov – 6 Dec', total: '5 h 41 min', items: [
    { kind: 'endurance', title: 'Long ride', when: 'Sun', detail: '52.4 km · 1:52 · 189 W · HR 131', source: 'Edge 840', matched: true },
    { kind: 'endurance', title: 'Walk with the dog', when: 'Sat', detail: '6.1 km · 1:05', source: 'Epix', matched: false },
    { kind: 'strength', title: 'Full body B', when: 'Fri', detail: '54 min · 18 sets · 5.4 t', source: 'App', matched: true },
  ] },
];

// What the coach proposes when you add your own activity (sample answer for any added activity).
export const activityProposal = {
  intro: 'Volleyball is hard work: jumps, sprints and a high heart rate. I would count it as your hard day and build the week around it:',
  changes: [
    { day: 'Tue', from: 'VO2max intervals', to: 'Volleyball 19:30 (your hard day)' },
    { day: 'Wed', from: 'Rest', to: 'VO2max intervals 6 × 3 min on the bike' },
    { day: 'Mon', from: 'Full body A, heavy legs', to: 'Full body A, lighter legs (fresh for volleyball)' },
    { day: 'All', from: '', to: 'Extra shoulder warm-up in gym sessions for blocking and serving' },
  ],
};

// "What the coach sees": the data minimisation view. Shows exactly what a planning call sends.
export const coachView = {
  provider: 'Claude (Anthropic API)',
  leavesNetwork: true,
  lastCall: { when: 'Today 07:02', purpose: 'Re-plan after check-in “Sore”', size: '2.1 kB' },
  sent: [
    { group: 'Goal and week', items: ['Your goal text and what the coach understood', 'Available days and time windows', 'Your sports and classes: type, length, intensity, loaded areas'] },
    { group: 'Focus and check-ins', items: ['Active focus notes and complaints', 'Today’s check-in (strong, weak, short on time, sore)'] },
    { group: 'Training summaries', items: ['Last 4 weeks: sessions, minutes and load per day', 'Endurance per workout: time in heart-rate and power zones, average and normalized power, average heart rate, each interval’s power and heart rate, training load', 'Trends: FTP, threshold heart rate, VO2max estimate, heart-rate drift on long rides, easy pace', 'Gym: exercise, sets, reps and weight of the last 3 sessions'] },
  ],
  never: ['Your name, email and birthday', 'Where you trained: GPS tracks, places, gym names', 'The second-by-second heart rate and power recordings (the app works out the numbers above from them at home)', 'Sleep and body measurements', 'Garmin and Withings logins', 'Your partner’s data'],
  sample: `{
  "user": "u1",
  "goal": "Health first, raise VO2max; keep strength; improve core, neck, legs for cycling",
  "week": { "available": ["Mon 17-20", "Tue 17-20", "Wed 17-20", "Thu 17-20", "Sat or Sun"] },
  "fixed": [{ "type": "volleyball", "min": 90, "intensity": "hard", "loads": ["legs", "shoulders"] }],
  "focus": ["core, neck, legs", "complaint: neck stiff on long rides"],
  "checkin": { "today": "sore", "areas": ["legs"], "level": "quite" },
  "last4Weeks": { "sessions": 19, "zoneMinutes": { "z1z2": 412, "z3": 38, "z4z5": 46 }, "vo2max": 46, "ftp": 238 },
  "lastIntervals": { "type": "5 x 4 min run", "hrAvg": [161, 164, 166, 167, 168], "hrMax": 176, "paceAvg": "4:12" },
  "lastLongRide": { "min": 112, "np": 196, "avgHr": 131, "hrDriftPct": 3.1, "load": 118 },
  "gym": [{ "exercise": "back squat", "sets": [[5, 80], [5, 80], [5, 82.5]] }]
}`,
};

// What a finished session produced (shown on the summary screen).
export const sessionResults = {
  'gym-full': {
    when: 'Saturday 12 Dec · City Gym',
    duration: '52 min',
    volume: '5.4 t',
    highlights: [
      { up: true, title: 'Back squat 82.5 kg × 6, 6, 6, 6', detail: '+2.5 kg and every rep, your best squat so far' },
      { up: true, title: 'Seated cable row 55 kg', detail: '+2.5 kg, all 30 reps' },
      { up: true, title: 'Pallof press 15 kg per side', detail: '+2.5 kg; core was your missing area this week' },
      { up: false, title: 'Romanian deadlift 70 kg × 8, 8, 8', detail: 'Same weight, but all 24 reps this time' },
    ],
    coachNote: 'Strong session. Squat goes to 85 kg next week; RDL moves up once it feels easy. Core is now 9 sets this week, inside its goal.',
  },
};
