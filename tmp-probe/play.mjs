import { groups, clean } from './scenes.mjs';
const list = (s) => Object.entries(s).map(([k, v]) => `${k}[${v.length > 26 ? [...v.slice(0, 18), '…', ...v.slice(-7)].join(' ') : v.join(' ')}]`).join('\n    ');
export async function play(d, names, log, only = '') {
  const tries = {};
  for (const g of names) for (let i = 0; i < groups[g].length; i += 1) {
    const [name, prepare, act] = groups[g][i];
    if (only && !name.includes(only) && prepare) continue;
    // The emulator is gone: start it again and go on from the last scene that prepares itself.
    if (d.gone && await d.gone()) {
      await d.revive();
      if (i > 0) { i -= 1; while (i > 0 && !groups[g][i][1]) i -= 1; }
      tries[g + i] = (tries[g + i] ?? 0) + 1;
      i += tries[g + i] > 2 ? 1 : -1;
      continue;
    }
    try {
      await d.before?.();
      if (prepare) await prepare(d);
      d.missing = [];
      await d.js('window.__p.start()');
      await d.startVideo?.();
      await act(d);
      const r = await d.js('return window.__p.stop()');
      await d.endVideo?.(`${g} ${name}`);
      if (!r) { log(`=== ${g} | ${name} NO ANSWER`); continue; }
      r.end.ime = await d.ime?.();
      log(`=== ${g} | ${name} | frames ${r.n} late ${r.late} worst ${r.worst}${r.lateAt ? ` (${r.lateAt})` : ''}${d.missing.length ? ` NOT THERE ${d.missing}` : ''}\n  end ${JSON.stringify(r.end)}${r.errors.length ? `\n  ERRORS ${r.errors.join(' ;; ')}` : ''}${r.shifts.length ? `\n  shifts ${r.shifts.slice(0, 12).join('\n         ')}` : ''}${r.long.length ? `\n  long ${r.long.slice(0, 10).join('\n       ')}` : ''}\n    ${list(r.series)}`);
    } catch (e) { log(`=== ${g} | ${name} FAILED ${String(e.stack ?? e).slice(0, 400)}`); await d.endVideo?.(`${g} ${name}`); if (e.fatal) throw e; }
  }
}
// "css >> text or number": the first visible one with that text, or the n-th visible one
export const FIND = `(sel)=>{const [q,t]=sel.split(' >> ');let l=[...document.querySelectorAll(q)].filter(e=>e.offsetWidth&&!e.closest('.view--pending,.view-ghost,.is-closing'));if(t!==undefined)l=/^\\d+$/.test(t)?[l[+t]]:l.filter(e=>e.textContent.includes(t));return l[0]}`;
export const AT = (sel) => `const f=${FIND}; const e=f(${JSON.stringify(sel)}); if(!e) return null; let r=e.getBoundingClientRect(); if((r.top<60||r.bottom>innerHeight-80)&&!e.closest('.nav,.sheet__header,.coach-card,[data-region=pad],.number-pad,#toast,.mini-session')){e.scrollIntoView({block:'center'}); await new Promise(x=>setTimeout(x,120)); r=e.getBoundingClientRect()} return [Math.max(4,Math.min(innerWidth-4,r.left+r.width/2)),r.top+Math.min(r.height/2,200)]`;
