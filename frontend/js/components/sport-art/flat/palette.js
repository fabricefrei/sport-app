// The colours of the flat landscape, all from the theme: one colour for the land in many steps, the theme's main colour for
// the person's clothes, the second feather colour for whatever should stand out.
import { mix } from '../drawing.js';

export const WHITE = '#ffffff'; const NIGHT = '#140d28';

// A theme with hardly any colour (the owl) gets a lighter skin and bluer water, or everything would be one grey.
function isGrey(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return Math.max(...rgb) - Math.min(...rgb) < 24;
}

// { dark, from, to: the card's gradient, accent, partner, soil: the land, by day and by night the colour the theme has by day }
export function palette({ dark, from, to, accent, partner, soil: base }) {
  const grey = isGrey(base); const day = !dark; const pop = dark && !grey ? mix(partner, base, 0.85) : partner;
  const sky = dark ? [mix(base, from, 0.3), from] : [mix(WHITE, from, 0.25), mix(WHITE, from, 0.45)];
  const haze = dark ? from : mix(sky[1], mix(from, to, 0.5), 0.5);
  // 0 = lost in the haze, 1 = right in front of us.
  const land = (k) => mix(base, haze, dark ? Math.min(1, k * 1.55) * 0.95 + 0.05 : k);
  const skin = mix(accent, WHITE, dark || grey ? 0.3 : 0.42); const deep = mix(accent, NIGHT, day ? 0.38 : grey ? 0.48 : 0.09);
  const popFar = mix(pop, base, 0.7);
  return {
    dark, sky, land, paper: mix(from, to, 0.5), pop, popFar,
    sun: dark ? mix(WHITE, from, 0.2) : WHITE,
    snow: dark ? mix(WHITE, base, 0.32) : mix(WHITE, from, 0.8),
    water: mix(mix('#4a8fe6', accent, grey ? 0.25 : 0.55), dark ? sky[1] : sky[0], dark ? 0.42 : 0.5),
    // Lines and walls: white by day, only a little brighter than the wall behind them by night.
    pale: (k = 1) => mix(WHITE, land(0.1), dark ? 0.1 + 0.14 * k : 0.35 + 0.6 * k),
    gear: day ? mix(base, '#120d22', 0.26) : mix(WHITE, base, 0.8), gearSoft: day ? mix(base, WHITE, 0.55) : mix(WHITE, base, 0.45),
    shadow: dark ? '#00000055' : `${mix(base, '#120d22', 0.36)}2e`,
    spray: dark ? mix(WHITE, from, 0.7) : WHITE,
    // The person: the side towards us, and the far side a little darker.
    near: { skin, shirt: accent, legs: deep, shoe: pop, hair: deep, pop },
    far: { skin: mix(skin, accent, 0.55), shirt: mix(accent, NIGHT, dark ? 0.66 : 0.72), legs: mix(deep, NIGHT, 0.7), shoe: popFar },
  };
}
