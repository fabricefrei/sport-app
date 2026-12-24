// How the picture of a sport can look (Settings › Look › Training picture). A style has its movements by name (words.js finds
// the name) and `paint(s)`, which draws one picture; ink/painter.js says what s holds.
import { FLAT } from './flat/moves.js';
import { flat } from './flat/painter.js';
import { ink } from './ink/painter.js';
import { MOVEMENTS } from './words.js';

export const STYLES = {
  ink: { movements: MOVEMENTS, paint: ink },
  flat: { movements: FLAT, paint: flat },
};
