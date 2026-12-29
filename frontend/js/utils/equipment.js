// What a gym can have, in the order the Gyms page lists it. The names are the server's (`EQUIPMENT` in
// backend/app/ai/tools.py): what the library's exercises need. tests/test_gyms.py compares both.
export const EQUIPMENT_GROUPS = [
  ['Free weights', ['Barbell', 'Dumbbells', 'Kettlebell', 'Weight plate', 'Trap bar', 'Bench']],
  ['Bars and cables', ['Pull-up bar', 'Dip bars', 'Cable machine', 'Smith machine', 'T-bar row', 'Hyperextension bench']],
  ['Machines for the legs', ['Leg press machine', 'Hack squat machine', 'Leg extension machine', 'Leg curl machine',
    'Calf raise machine', 'Hip abductor machine', 'Hip adductor machine']],
  ['Machines for the upper body', ['Chest press machine', 'Chest fly machine', 'Shoulder press machine', 'Row machine',
    'Pull-up assist station', 'Biceps curl machine', 'Preacher curl machine', 'Triceps machine', 'Dip machine',
    'Ab crunch machine', 'Back extension machine', 'Reverse hyperextension machine']],
  ['Small things', ['Resistance band', 'Exercise ball', 'Medicine ball', 'Bosu ball', 'Foam roller']],
];
export const EQUIPMENT = EQUIPMENT_GROUPS.flatMap(([, items]) => items);

// Under "Machines for …" the word machine says nothing new.
export const shortName = (item, group) => (group.startsWith('Machines') ? item.replace(/ machine$/, '') : item);

// "Your gym has no barbell or leg press machine, which this week uses."
const lacksText = (items) => `Your gym has no ${items.map((x) => x.toLowerCase()).join(' or ')}, which this week uses.`;

// Why this week should be planned again because of the gym, or '' when it need not be.
export function gymHint({ lacks = [], back = [] }) {
  if (lacks.length) return lacksText(lacks);
  return back.length ? `Your gym has ${back.map((x) => x.toLowerCase()).join(' and ')} again, which your program uses.` : '';
}
