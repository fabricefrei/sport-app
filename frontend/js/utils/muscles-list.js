// The muscles of the muscle guide (#/muscles), from head to foot, as they are drawn on the figure in assets/muscles/
// (scripts/build_muscle_guide.py). `key` is the outline's name there, `latin` the name in anatomy books, `does` what the
// muscle is for, `use` where one notices it (reads on after "For example"). `app`: the muscle the exercise library files it under (library.MUSCLES); it is
// coarser than the drawing. backend/tests/test_muscle_guide.py compares the three.
export const MUSCLE_GROUPS = [
  { group: 'Neck and back', muscles: [
    { key: 'ne', name: 'Front of the neck', latin: 'Sternocleidomastoid', does: 'Turns the head and tilts it to the side.', use: 'looking over your shoulder, lifting your head off the pillow.', app: 'neck' },
    { key: 'nk', name: 'Side of the neck', latin: 'Splenius, levator scapulae, scalenes', does: 'Holds the neck up and tilts it to the side.', use: 'hours at a desk, keeping your head up on the bike.', app: 'neck' },
    { key: 't1', name: 'Upper traps', latin: 'Trapezius, upper part', does: 'Lifts the shoulders.', use: 'shrugs, carrying heavy bags.', app: 'traps' },
    { key: 't2', name: 'Middle traps', latin: 'Trapezius, middle part', does: 'Pulls the shoulder blades together.', use: 'rows, sitting upright.', app: 'middle back' },
    { key: 't3', name: 'Lower traps', latin: 'Trapezius, lower part', does: 'Pulls the shoulder blades down and helps turn them when the arms go up.', use: 'reaching overhead, the start of a pull-up.', app: 'middle back' },
    { key: 'in', name: 'Rotator cuff', latin: 'Infraspinatus, teres minor', does: 'Turns the upper arm outwards and keeps the shoulder joint in place.', use: 'throwing, external rotations with a band.', app: 'shoulders' },
    { key: 'te', name: 'Teres major', latin: 'The lats’ small helper', does: 'Pulls the upper arm down and back.', use: 'pull-ups and rows.', app: 'lats' },
    { key: 'la', name: 'Lats', latin: 'Latissimus dorsi', does: 'Pulls the arms down and back, the main muscle of a pull-up.', use: 'pull-ups, climbing, swimming.', app: 'lats' },
    { key: 'er', name: 'Back extensors', latin: 'Erector spinae', does: 'Holds the back upright and straightens it.', use: 'lifting something off the floor, standing for long.', app: 'lower back' },
  ] },
  { group: 'Shoulders and chest', muscles: [
    { key: 'da', name: 'Front shoulder', latin: 'Deltoid, front part', does: 'Raises the arm forwards.', use: 'overhead press, putting something on a shelf.', app: 'shoulders' },
    { key: 'dm', name: 'Side shoulder', latin: 'Deltoid, middle part', does: 'Raises the arm to the side.', use: 'lateral raises, putting on a jacket.', app: 'shoulders' },
    { key: 'dp', name: 'Rear shoulder', latin: 'Deltoid, rear part', does: 'Pulls the arm back.', use: 'rows, face pulls.', app: 'shoulders' },
    { key: 'pc', name: 'Upper chest', latin: 'Pectoralis major, upper part', does: 'Pushes the arm forwards and up.', use: 'incline press, pushing something up and away.', app: 'chest' },
    { key: 'ps', name: 'Lower chest', latin: 'Pectoralis major, lower part', does: 'Pushes the arm forwards and pulls it in front of the body.', use: 'push-ups, bench press, a heavy door.', app: 'chest' },
    { key: 'se', name: 'Serratus', latin: 'Serratus anterior', does: 'Holds the shoulder blade on the ribs and pushes it forwards.', use: 'the top of a push-up, a punch, reaching up.', app: 'serratus' },
  ] },
  { group: 'Arms', muscles: [
    { key: 'bi', name: 'Biceps', latin: 'Biceps brachii', does: 'Bends the elbow and turns the palm up.', use: 'curls, pull-ups, using a screwdriver.', app: 'biceps' },
    { key: 'br', name: 'Brachialis', latin: 'Lies under the biceps', does: 'Bends the elbow, whichever way the palm faces.', use: 'every curl and every pull.', app: 'biceps' },
    { key: 'tl', name: 'Triceps, long head', latin: 'Triceps brachii', does: 'Straightens the elbow and helps pull the arm back.', use: 'overhead extensions, dips.', app: 'triceps' },
    { key: 'tr', name: 'Triceps, outer head', latin: 'Triceps brachii', does: 'Straightens the elbow.', use: 'every press, pushing yourself up from a chair.', app: 'triceps' },
    { key: 'f1', name: 'Forearm, thumb side', latin: 'Brachioradialis', does: 'Bends the elbow, most with the thumb up.', use: 'hammer curls, holding a full mug.', app: 'forearms' },
    { key: 'f2', name: 'Forearm, back', latin: 'Wrist and finger extensors', does: 'Bends the wrist back and opens the fingers.', use: 'typing, keeping the wrist firm in a grip.', app: 'forearms' },
    { key: 'f3', name: 'Forearm, inside', latin: 'Wrist and finger flexors', does: 'Closes the hand and bends the wrist: your grip.', use: 'deadlifts, hanging from a bar.', app: 'forearms' },
  ] },
  { group: 'Core', muscles: [
    { key: 'a', name: 'Abs', latin: 'Rectus abdominis', does: 'Bends the trunk forwards and keeps it firm.', use: 'crunches, planks, sitting up in bed.', app: 'abdominals' },
    { key: 'ob', name: 'Side abs', latin: 'External oblique', does: 'Turns the trunk and bends it to the side.', use: 'side planks, throwing, a bag in one hand.', app: 'obliques' },
  ] },
  { group: 'Hips and glutes', muscles: [
    { key: 'ip', name: 'Hip flexors', latin: 'Iliopsoas', does: 'Lifts the thigh.', use: 'climbing stairs, sprinting; often tight after a day of sitting.', app: 'quadriceps' },
    { key: 'gx', name: 'Glutes', latin: 'Gluteus maximus', does: 'Straightens the hip and pushes you up and forwards.', use: 'squats, hip thrusts, uphill on the bike.', app: 'glutes' },
    { key: 'gm', name: 'Side glutes', latin: 'Gluteus medius', does: 'Keeps the pelvis level and moves the leg out to the side.', use: 'every step, standing on one leg.', app: 'abductors' },
    { key: 'tf', name: 'Outer hip', latin: 'Tensor fasciae latae', does: 'Helps lift the leg and move it out to the side.', use: 'running, side steps with a band.', app: 'abductors' },
    { key: 'ad', name: 'Inner thighs', latin: 'Adductors', does: 'Pulls the leg inwards and steadies the hip.', use: 'wide squats, skating, a football pass.', app: 'adductors' },
  ] },
  { group: 'Legs', muscles: [
    { key: 'rf', name: 'Quads, middle', latin: 'Rectus femoris', does: 'Straightens the knee and helps lift the thigh.', use: 'leg extensions, kicking a ball.', app: 'quadriceps' },
    { key: 'vl', name: 'Quads, outer', latin: 'Vastus lateralis', does: 'Straightens the knee.', use: 'squats, pushing the pedals.', app: 'quadriceps' },
    { key: 'vm', name: 'Quads, inner', latin: 'Vastus medialis', does: 'Straightens the knee and guides the kneecap.', use: 'lunges, walking downstairs.', app: 'quadriceps' },
    { key: 'sa', name: 'Tailor’s muscle', latin: 'Sartorius', does: 'Runs across the thigh; bends the hip and the knee.', use: 'sitting cross-legged.', app: 'quadriceps' },
    { key: 'bf', name: 'Hamstrings, outer', latin: 'Biceps femoris', does: 'Bends the knee and straightens the hip.', use: 'leg curls, deadlifts, sprinting.', app: 'hamstrings' },
    { key: 'st', name: 'Hamstrings, inner', latin: 'Semitendinosus, semimembranosus', does: 'Bends the knee and straightens the hip.', use: 'leg curls, deadlifts, sprinting.', app: 'hamstrings' },
    { key: 'gl', name: 'Calf, outer', latin: 'Gastrocnemius, outer head', does: 'Lifts the heel, most with the knee straight.', use: 'standing calf raises, jumping.', app: 'calves' },
    { key: 'gc', name: 'Calf, inner', latin: 'Gastrocnemius, inner head', does: 'Lifts the heel, most with the knee straight.', use: 'standing calf raises, jumping.', app: 'calves' },
    { key: 'so', name: 'Deep calf', latin: 'Soleus', does: 'Lifts the heel, also with the knee bent.', use: 'seated calf raises, long runs, standing.', app: 'calves' },
    { key: 'ta', name: 'Front of the shin', latin: 'Tibialis anterior', does: 'Lifts the foot.', use: 'walking without tripping, downhill most of all.', app: 'calves' },
    { key: 'pe', name: 'Outside of the shin', latin: 'Peroneals', does: 'Tips the foot outwards and steadies the ankle.', use: 'uneven ground, balancing.', app: 'calves' },
  ] },
];
export const GUIDE_MUSCLES = MUSCLE_GROUPS.flatMap(({ muscles }) => muscles);

// What each muscle of the library does, in one line (the exercise page): the library is coarser than the guide.
export const MUSCLE_DOES = {
  neck: 'Holds, tilts and turns the head.',
  traps: 'Lift the shoulders.',
  shoulders: 'Lift the arms to every side.',
  chest: 'Pushes the arms forwards and pulls them together.',
  lats: 'Pull the arms down and back.',
  'middle back': 'Pulls the shoulder blades together.',
  'lower back': 'Straightens the back and holds it upright.',
  biceps: 'Bends the elbow and turns the palm up.',
  triceps: 'Straightens the elbow.',
  forearms: 'Close the hand and move the wrist.',
  abdominals: 'Bend the trunk forwards and keep it firm.',
  obliques: 'Turn the trunk and bend it to the side.',
  serratus: 'Holds the shoulder blade on the ribs and pushes it forwards.',
  glutes: 'Straighten the hip and push you up.',
  abductors: 'Move the leg out to the side and keep the hips level.',
  adductors: 'Pull the legs together.',
  quadriceps: 'Straighten the knee.',
  hamstrings: 'Bend the knee and straighten the hip.',
  calves: 'Push you up onto the toes.',
};
