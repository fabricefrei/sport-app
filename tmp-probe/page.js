// Runs in the page: notes per frame where things are, late frames, layout shifts, long work, errors.
(() => {
  if (window.__p) return;
  const p = window.__p = { errors: [], on: false };
  addEventListener('error', (e) => p.errors.push(`${e.message} @${(e.filename || '').split('/').pop()}:${e.lineno}`));
  addEventListener('unhandledrejection', (e) => p.errors.push(`promise: ${e.reason?.message ?? e.reason} ${(e.reason?.stack || '').split('\n')[1] ?? ''}`));
  const ce = console.error; console.error = (...a) => { p.errors.push(`console: ${a.map((x) => x?.stack ?? x).join(' ').slice(0, 300)}`); ce(...a); };
  const name = (n) => { if (!n) return '?'; const e = n.nodeType === 1 ? n : n.parentElement; return e ? `${e.tagName.toLowerCase()}.${String(e.className?.baseVal ?? e.className).split(' ').slice(0, 2).join('.')}` : '?'; };
  const WATCH = { sheet: '.sheet', coach: '.coach-card', pad: '.number-pad, .pad', head: '#view .island-head, #view .session__top, #view .page__header', view: '#view > *', nav: '.nav', toast: '#toast.is-visible', ghost: '.view-ghost', focus: ':focus' };
  const vis = (q) => [...document.querySelectorAll(q)].find((e) => e.offsetWidth || e.offsetHeight);
  p.start = () => {
    Object.assign(p, { on: true, t0: performance.now(), frames: [], shifts: [], long: [], series: {}, lastOf: {} });
    const f = (t) => {
      if (!p.on) return;
      p.frames.push(t);
      const at = Math.round(performance.now() - p.t0);
      const note = (k, v) => { if (p.lastOf[k] !== v) { p.lastOf[k] = v; (p.series[k] ??= []).push(`${at}:${v}`); } };
      note('vh', `${innerHeight}${document.documentElement.classList.contains('keyboard-open') ? 'K' : ''}`);
      note('scrollY', Math.round(scrollY));
      for (const [k, q] of Object.entries(WATCH)) {
        if (k === 'focus' && !document.activeElement?.matches('input,textarea,select')) { note(k, '-'); continue; }
        const e = vis(q); if (!e) { note(k, '-'); continue; }
        const r = e.getBoundingClientRect(); note(k, `${Math.round(r.top)}/${Math.round(r.bottom)}`);
      }
      note('windows', document.querySelectorAll('.sheet-backdrop:not(.is-closing)').length + '');
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  };
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => p.on && e.value > 0.002 && p.shifts.push(`${Math.round(e.startTime - p.t0)}:${e.value.toFixed(3)}${e.hadRecentInput ? 'i' : ''} ` + e.sources.slice(0, 4).map((s) => `${name(s.node)} ${Math.round(s.previousRect.y)}+${Math.round(s.previousRect.height)}>${Math.round(s.currentRect.y)}+${Math.round(s.currentRect.height)}`).join(', ')))).observe({ type: 'layout-shift', buffered: false }); } catch { /* no */ }
  try { new PerformanceObserver((l) => l.getEntries().forEach((e) => p.on && p.long.push(`${Math.round(e.startTime - p.t0)}:${Math.round(e.duration)}ms r${Math.round(e.startTime + e.duration - (e.styleAndLayoutStart || e.startTime + e.duration))} ` + (e.scripts ?? []).filter((s) => s.duration > 15).slice(0, 3).map((s) => `${(s.sourceURL || '').split('/').pop()}:${s.sourceFunctionName || s.invoker} ${Math.round(s.duration)}(layout ${Math.round(s.forcedStyleAndLayoutDuration)})`).join(' | ')))).observe({ type: 'long-animation-frame' }); } catch { /* old */ }
  p.stop = () => {
    p.on = false;
    const d = p.frames.slice(1).map((t, i) => t - p.frames[i]);
    const errors = p.errors.splice(0);
    const input = document.activeElement?.matches('input,textarea') ? document.activeElement : null;
    const r = input?.getBoundingClientRect();
    const nav = document.querySelector('.nav'); const v = document.getElementById('view');
    return { n: d.length, late: d.filter((x) => x > 34).length, worst: Math.round(Math.max(0, ...d)), lateAt: d.map((x, i) => [Math.round(p.frames[i] - p.t0), Math.round(x)]).filter((x) => x[1] > 50).map((x) => x.join('+')).join(' '),
      series: p.series, shifts: p.shifts, long: p.long, errors,
      end: { hash: location.hash, windows: document.querySelectorAll('.sheet-backdrop').length, coach: document.querySelectorAll('.coach-layer').length, title: document.querySelector('.sheet h2')?.textContent, ghost: document.querySelectorAll('.view-ghost,.view-surface').length, pending: document.querySelectorAll('.view--pending').length, viewStyle: v?.getAttribute('style') || '', viewOpacity: v && getComputedStyle(v).opacity, h1: document.querySelector('#view h1')?.textContent.trim().slice(0, 30), kb: document.documentElement.classList.contains('keyboard-open'), cls: document.documentElement.className, nav: nav && getComputedStyle(nav).visibility + getComputedStyle(nav).display + Math.round(nav.getBoundingClientRect().top), toast: document.querySelector('#toast.is-visible')?.textContent, hist: history.length,
        overflowX: document.documentElement.scrollWidth - innerWidth, focus: input ? `${input.id || input.dataset.input || input.name} ${Math.round(r.top)}-${Math.round(r.bottom)} of ${innerHeight}` : '' } };
  };
})();
