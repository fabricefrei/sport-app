// Numbers people type: "82,5" and "82.5" are the same. The fields are plain text with the number keyboard, because a
// number field silently drops a comma or gives nothing back, so 24,9 kg became 249 kg (2026-12-22).

// null for an empty field, NaN for something that is not a number of 0 or more
export function readNumber(input) {
  const text = input.value.trim().replace(',', '.');
  if (!text) return null;
  return /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : NaN;
}

// The number in the field, or an Error saying in words what fits there. `name` starts the sentence.
export function numberBetween(input, name, min, max, { unit = '', whole = false, optional = false } = {}) {
  const value = readNumber(input);
  if (value === null && optional) return null;
  if (value === null || !(value >= min && value <= max) || (whole && !Number.isInteger(value))) {
    input.focus();
    throw new Error(`${name}: ${whole ? 'a whole number' : 'a number'} from ${min} to ${max}${unit && ` ${unit}`}, please.`);
  }
  return value;
}
