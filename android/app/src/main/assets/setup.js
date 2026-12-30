// First start (no address yet) and "server not reachable": both ask for the address.
const shell = window.SportShell;
const params = new URLSearchParams(location.search);
const error = params.get('error');
const input = document.getElementById('server');
const saved = shell ? shell.getServer() : '';

input.value = saved;
if (error) {
  document.getElementById('title').textContent = 'Server not reachable';
  document.getElementById('intro').textContent = 'Check that Tailscale is on and the server is running, then try again. Or change the address.';
  const problem = document.getElementById('problem');
  problem.textContent = error;
  problem.hidden = false;
  document.getElementById('retry').hidden = !saved;
  document.querySelector('button[type="submit"]').textContent = 'Save address';
}

document.getElementById('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const ok = shell && shell.saveServer(input.value);
  document.getElementById('hint').hidden = !!ok;
});
document.getElementById('retry').addEventListener('click', () => shell && shell.retry());

// The server is gone for good: the newest backup kept in the app (BackupKeeper.java) goes out as a file for a new one.
const copy = shell && shell.backupNewest ? shell.backupNewest() : '';
if (copy) {
  const [, year, month, day] = copy.split('-');
  document.getElementById('copy-text').textContent = `The app has a copy of all your data from ${Number(day)}.${Number(month)}.${year}.`;
  document.getElementById('copy').hidden = false;
  document.getElementById('copy-save').addEventListener('click', () => shell.backupSave(copy));
}
