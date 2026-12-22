// The phone's back (gesture or button) and Escape close the window on top before they leave the page. Chrome tells
// us through CloseWatcher; the Android app's shell asks window.sportBack() first (true = something was closed).
const open = [];

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !open.length || event.defaultPrevented) return;
  event.preventDefault();
  open.at(-1).close();
});
window.sportBack = () => {
  if (!open.length) return false;
  open.at(-1).close();
  return true;
};

// Call when a window opens; the returned function when it is closed (whichever way).
export function closesOnBack(close) {
  const entry = { close };
  open.push(entry);
  let watcher = null;
  try {
    if ('CloseWatcher' in window) {
      watcher = new window.CloseWatcher();
      watcher.onclose = () => { watcher = null; if (open.includes(entry)) close(); };
    }
  } catch { /* the browser allows no watcher right now: Escape, X and the backdrop still close it */ }
  return () => {
    const at = open.indexOf(entry);
    if (at >= 0) open.splice(at, 1);
    watcher?.destroy();
    watcher = null;
  };
}
