import { api } from '../api.js';
import { sendAll } from '../outbox.js';
import { forgetCopies } from '../phone-copy.js';
import { busy } from '../components/busy.js';
import { exportMessage, exportsHere, exportSupport, exportWorkouts, REFUSED, startExport, stopExport } from '../components/health-export.js';
import { connectHealth, disconnectHealth, healthConnectedHere, healthMessage, healthSupport, installHealth, openHealthSettings, syncHealth } from '../components/health-sync.js';
import { showBackup } from '../components/phone-backup.js';
import { versionName } from '../app-version.js';
import { androidVersion, searchUpdate, showUpdate, waitingUpdate } from '../components/app-update.js';
import { sportArt } from '../components/sport-art.js';
import { openMaxHr } from '../components/max-hr.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { setAiMode, setAnyDay, setAiProvider, setBodyMap, setCoachEntry, setMode, setPicture, setTheme, state } from '../state.js';
import { $, $$, fill, renderList } from '../utils/dom.js';
import { wide } from '../utils/wide.js';

const DEFAULT_MODEL = { anthropic: 'claude-sonnet-5-5', 'self-hosted': 'qwen3:14b' };
// The page calls the self-hosted provider 'self-hosted'; the backend calls it 'openai_compatible'.
const toBackend = (key) => (key === 'self-hosted' ? 'openai_compatible' : key);
const fromBackend = (name) => (name === 'openai_compatible' ? 'self-hosted' : name);

// Settings is a short menu; each group opens on its own (#/settings/<group>), like the screens under Me.
const GROUPS = { coach: 'Coach', look: 'Look', connections: 'Connections', backup: 'Backup', account: 'Account' };

export async function init(root, params = []) {
  // On a wide screen the menu stays next to the group that is open, the first one to begin with.
  const chosen = GROUPS[params[0]] ? params[0] : null;
  const group = chosen ?? (wide.matches ? 'coach' : null);
  $(root, '[data-region="menu"]').hidden = Boolean(group) && !wide.matches;
  if (group) $(root, `[data-region="menu"] a[href="#/settings/${group}"]`).setAttribute('aria-current', 'page');
  $$(root, '[data-group]').forEach((el) => { el.hidden = el.dataset.group !== group; });
  fill(root, { title: wide.matches ? 'Settings' : GROUPS[group] ?? 'Settings', backLabel: group ? 'Settings' : 'Me' });
  if (!chosen) showVersions(root);
  $(root, '[data-region="back"]').href = group ? '#/settings' : '#/profile';

  const [integrations, providers, saved, availability] = await Promise.all([
    api.getIntegrations(), api.getAiProviders(), api.getAiSettings(), api.getAvailability()]);
  // Devices come from the Garmin import (which watch or bike computer sent recordings).
  renderList($(root, '[data-region="devices"]'), 'tpl-device', availability.devices);
  $(root, '[data-region="devices-empty"]').hidden = availability.devices.length > 0;
  setAiMode(saved.mode);
  setAiProvider(fromBackend(saved.provider));
  const save = (settings) => api.saveAiSettings(settings).catch((error) => showToast(error.message));

  const showIntegrations = (items) => renderList($(root, '[data-region="integrations"]'), 'tpl-integration', items, (el, item) => {
    el.classList.add(item.ok ? 'is-ok' : 'is-off');
    if (item.ai) el.setAttribute('data-ai', '');
    const button = $(el, '[data-action="manage"]');
    if (!item.ok) button.textContent = 'Connect';
    if (item.id === 'mcp') button.textContent = item.ok ? 'Manage' : 'Set up';
    button.addEventListener('click', () => {
      if (item.id === 'garmin') manageGarmin(item, showIntegrations);
      else if (item.id === 'health_connect') manageHealth(showIntegrations);
      else if (item.id === 'mcp') manageMcp(() => api.getIntegrations().then(showIntegrations));
      else showToast(`${item.name} is not built yet.`);
    });
  });
  showIntegrations(integrations);

  // Planning mode
  const modeButtons = $$(root, '[data-mode]');
  const showMode = () => modeButtons.forEach((b) => {
    const on = b.dataset.mode === state.aiMode;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', String(on));
  });
  modeButtons.forEach((b) => b.addEventListener('click', () => {
    setAiMode(b.dataset.mode);
    save({ mode: b.dataset.mode });
    showMode();
    showToast(state.aiMode === 'manual'
      ? 'Without coach: all AI features are off, nothing is deleted. Plan in Plan › Your program.'
      : 'The coach is on again.');
  }));
  showMode();

  // Theme (per device)
  const themeButtons = $$(root, '[data-theme-choice]');
  const showTheme = () => themeButtons.forEach((b) => {
    const on = state.theme === b.dataset.value;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', String(on));
  });
  themeButtons.forEach((b) => b.addEventListener('click', () => {
    setTheme(b.dataset.value);
    showTheme();
  }));
  showTheme();

  // Light, dark or like the phone (per device); every theme has a dark version.
  const lookButtons = $$(root, '[data-mode-choice]');
  const showModeChoice = () => lookButtons.forEach((b) => {
    const on = state.mode === b.dataset.modeChoice;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', String(on));
  });
  lookButtons.forEach((b) => b.addEventListener('click', () => { setMode(b.dataset.modeChoice); showModeChoice(); }));
  showModeChoice();

  // How the moving picture on Training looks (per device); each button shows its own.
  const pictureButtons = $$(root, '[data-picture-choice]');
  const showPicture = () => pictureButtons.forEach((b) => {
    const on = state.picture === b.dataset.value;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', String(on));
  });
  pictureButtons.forEach((b) => {
    sportArt($(b, '.settings__picture'), 'run', b.dataset.value);
    b.addEventListener('click', () => { setPicture(b.dataset.value); showPicture(); });
  });
  showPicture();

  // Where the coach waits: the sparkle at the top of every page, or a round button next to the tab bar (per device).
  const entryButtons = $$(root, '[data-coach-entry]');
  const showEntry = () => entryButtons.forEach((b) => {
    const on = state.coachEntry === b.dataset.coachEntry;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', String(on));
  });
  entryButtons.forEach((b) => b.addEventListener('click', () => { setCoachEntry(b.dataset.coachEntry); showEntry(); }));
  showEntry();

  // Provider
  const select = $(root, '#provider');
  const showProvider = () => {
    const key = select.value;
    $(root, '[data-region="base-url"]').hidden = key !== 'self-hosted';
    fill(root, { providerStatus: providers[key].status, providerDetail: providers[key].detail });
  };
  select.value = state.aiProvider;
  const model = $(root, '#model');
  const baseUrl = $(root, '#base-url');
  model.value = saved.model || DEFAULT_MODEL[state.aiProvider];
  baseUrl.value = saved.baseUrl;
  showProvider();
  select.addEventListener('change', () => {
    setAiProvider(select.value);
    model.value = DEFAULT_MODEL[select.value];
    showProvider();
    save({ provider: toBackend(select.value), model: model.value });
  });
  // Say which model the coach uses now, so a typo or a setting that did not save is visible at once.
  const showInUse = (value) => fill(root, { modelInUse: value ? `In use: ${value}. What the coach sees (below) lists the model of every call.` : '' });
  showInUse(saved.model);
  model.addEventListener('change', async () => {
    const result = await api.saveAiSettings({ model: model.value.trim() }).catch((error) => { showToast(error.message); return null; });
    if (!result) return;
    model.value = result.model;
    showInUse(result.model);
    showToast(`Model saved: ${result.model}`);
  });
  baseUrl.addEventListener('change', () => save({ baseUrl: baseUrl.value }));

  $(root, '[data-action="test"]').addEventListener('click', async () => {
    try {
      showToast('Testing the connection…');
      const result = await api.testAiProvider();
      showToast(result.message);
    } catch (error) {
      showToast(error.message);
    }
  });

  const reset = $(root, '[data-region="reset-form"]');
  reset.addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = $(reset, '#reset-password').value;
    if (!password) { $(reset, '#reset-password').focus(); return; }
    const button = $(reset, '[type="submit"]');
    button.disabled = true;
    try {
      await api.clearMyData(password);
      await forgetCopies();
    } catch (error) {
      button.disabled = false;
      showToast(error.status === 403 ? 'That password is not right. Nothing was deleted.' : (error.message || 'Could not delete. Try again.'));
      return;
    }
    showToast('Your training data is deleted. Start again with the coach whenever you like.');
    location.hash = '#/today';
  });

  setupAccount(root);
  if (group === 'backup') showBackup(root);

  $(root, '[data-action="sign-out"]').addEventListener('click', async (event) => {
    event.preventDefault();
    if (!await sendAll()) { showToast('Some changes still wait on your phone. Sign out once you are online.'); return; }
    try { await api.logout(); } catch (error) { showToast(error.message); return; }
    await forgetCopies();
    location.hash = '#/login';
  });
}

// At the end of the menu: which version runs here. In the Android app both, its own and the one of the web app in it,
// with a button that searches for a newer APK or, when one waits already, offers it.
function showVersions(root) {
  const android = androidVersion();
  const show = (name) => fill(root, { version: android
    ? [`Android app ${android}`, name && `Web app ${name}`].filter(Boolean).join(' · ') : name && `Version ${name}` });
  show('');
  versionName().then(show);
  let update = waitingUpdate();
  const button = $(root, '[data-action="app-update"]');
  const label = () => { button.textContent = update ? 'Update the Android app' : 'Search for an update'; };
  label();
  button.hidden = !update && !android;
  button.addEventListener('click', async () => {
    if (!update) {
      try {
        update = await busy(button, searchUpdate, { done: (found) => (found ? `Version ${found.version} found` : 'Up to date') });
      } catch (error) {
        showToast(error.message);
        return;
      }
      label();
    }
    if (update && button.isConnected) showUpdate(update);
  });
}

// Your own account: name, user name, password. Adding or deleting other people is under Me › Accounts.
async function setupAccount(root) {
  const form = $(root, '[data-region="account-form"]');
  const name = $(form, '#account-name');
  const user = $(form, '#account-user');
  const { user: me } = await api.getMe();
  name.value = me.displayName;
  user.value = me.username;

  // Body map of the muscle pictures, saved with the account at once
  setBodyMap(me.bodyMap);
  const mapButtons = $$(root, '[data-body-map]');
  const showMap = () => mapButtons.forEach((b) => {
    const on = state.bodyMap === b.dataset.value;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', String(on));
  });
  mapButtons.forEach((b) => b.addEventListener('click', async () => {
    const before = state.bodyMap;
    setBodyMap(b.dataset.value);
    showMap();
    try {
      await api.updateMyAccount({ bodyMap: state.bodyMap });
    } catch (error) {
      setBodyMap(before);
      showMap();
      showToast(error.message || 'Could not save. Try again.');
    }
  }));
  showMap();

  // Where the heart-rate zones come from. Garmin's own are set there, not here.
  const maxHr = $(root, '[data-action="max-hr"]');
  let heart = { zones: [], max: null, from: '' };
  const showHeart = async () => {
    try { heart = await api.getHeartRate(); } catch { maxHr.hidden = true; return; }
    const text = { garmin: 'zones from Garmin', you: `${heart.max} bpm`, age: `about ${heart.max} bpm`, '': 'not set' }[heart.from];
    fill(maxHr, { maxHr: text });
    maxHr.disabled = heart.from === 'garmin';
  };
  maxHr.addEventListener('click', async () => { if (await openMaxHr(heart)) showHeart(); });
  await showHeart();

  // Any day: the week is a list worked through at one's own pace (components/week-list.js).
  const dayButtons = $$(root, '[data-training-days]');
  const showDays = () => dayButtons.forEach((b) => {
    const mine = (b.dataset.trainingDays === 'any') === state.anyDay;
    b.classList.toggle('is-selected', mine);
    b.setAttribute('aria-checked', String(mine));
  });
  dayButtons.forEach((b) => b.addEventListener('click', async () => {
    const before = state.anyDay;
    setAnyDay(b.dataset.trainingDays === 'any');
    showDays();
    try {
      await api.updateMyAccount({ trainingDays: b.dataset.trainingDays });
    } catch (error) {
      setAnyDay(before);
      showDays();
      showToast(error.message || 'Could not save. Try again.');
    }
  }));
  setAnyDay(me.trainingDays === 'any');
  showDays();

  // The coach's few sentences after a workout cost tokens, so they are off until you want them.
  const noteButtons = $$(root, '[data-coach-note]');
  const showNote = (on) => noteButtons.forEach((b) => {
    const mine = (b.dataset.coachNote === 'on') === on;
    b.classList.toggle('is-selected', mine);
    b.setAttribute('aria-checked', String(mine));
  });
  noteButtons.forEach((b) => b.addEventListener('click', async () => {
    const on = b.dataset.coachNote === 'on';
    showNote(on);
    try {
      await api.updateMyAccount({ coachNote: on });
    } catch (error) {
      showNote(!on);
      showToast(error.message || 'Could not save. Try again.');
    }
  }));
  showNote(me.coachNote);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const saved = (await api.updateMyAccount({ displayName: name.value.trim(), username: user.value.trim() })).user;
      name.value = saved.displayName;
      user.value = saved.username;
      showToast(`Saved. You log in as ${saved.username} from now on.`);
    } catch (error) {
      showToast(error.message || 'Could not save. Try again.');
    }
  });

  const pw = $(root, '[data-region="password-form"]');
  pw.addEventListener('submit', async (event) => {
    event.preventDefault();
    const next = $(pw, '#pw-new').value;
    if (next !== $(pw, '#pw-new2').value) {
      showToast('The two new passwords are not the same.');
      return;
    }
    try {
      await api.changePassword($(pw, '#pw-current').value, next);
      pw.reset();
      pw.closest('details').open = false;
      showToast('Password changed. Other devices are logged out.');
    } catch (error) {
      showToast(error.message || 'Could not change the password. Try again.');
    }
  });
}

// Garmin: paste a personal API key (kept on the server's volume, never shown again), import, disconnect.
function manageGarmin(item, onChange) {
  const { root: sheet, close } = openSheet('tpl-garmin-sheet');
  const connected = item.status !== 'Not connected';
  $(sheet, '[data-region="garmin-connected"]').hidden = !connected;
  const done = (items, message) => { close(); onChange(items); showToast(message); };
  const fail = (error) => showToast(error.message);
  $(sheet, '[data-action="garmin-save"]').addEventListener('click', () => {
    const key = $(sheet, '#garmin-key').value.trim();
    if (!key) { showToast('Paste the key from Garmin Connect first.'); return; }
    api.connectGarmin(key).then((items) => done(items, 'Key saved. The first import runs now and can take a few minutes.')).catch(fail);
  });
  $(sheet, '[data-action="garmin-sync"]').addEventListener('click', () => {
    api.syncGarmin().then(() => { close(); showToast('Import started.'); }).catch(fail);
  });
  $(sheet, '[data-action="garmin-disconnect"]').addEventListener('click', () => {
    api.disconnectGarmin().then((items) => done(items, 'Garmin disconnected. Imported data is kept.')).catch(fail);
  });
}

// Health Connect: only the Android app can read it. The sheet says so elsewhere.
const HEALTH_MISSING = {
  browser: 'This works in the Android app only: open Settings › Connections there.',
  'old-app': 'This version of the Android app cannot do it yet. Install the newest one.',
  'old-android': 'This needs Android 9 or newer.',
  missing: 'On this phone Health Connect is an app of its own from the Play Store. Install or update it, then come back here.',
};

async function manageHealth(onChange) {
  let here;
  try { here = await healthConnectedHere(); } catch (error) { showToast(error.message); return; }
  const { root: sheet, close } = openSheet('tpl-health-sheet');
  shareSwitch(sheet);
  const support = healthSupport();
  const missing = $(sheet, '[data-region="health-missing"]');
  missing.hidden = support === 'ready';
  missing.textContent = HEALTH_MISSING[support] ?? '';
  const connect = $(sheet, '[data-action="health-connect"]');
  const allow = $(sheet, '[data-action="health-settings"]');
  connect.hidden = support !== 'ready' || here;
  const install = $(sheet, '[data-action="health-install"]');
  install.hidden = support !== 'missing';
  if (support === 'missing') {
    install.addEventListener('click', installHealth);
    const again = () => { // back from the Play Store
      if (!sheet.isConnected) { document.removeEventListener('visibilitychange', again); return; }
      if (document.visibilityState !== 'visible' || healthSupport() === 'missing') return;
      document.removeEventListener('visibilitychange', again);
      close();
      manageHealth(onChange);
    };
    document.addEventListener('visibilitychange', again);
  }
  allow.hidden = !here;
  $(sheet, '[data-action="health-sync"]').hidden = !here;
  const items = await api.getIntegrations().catch(() => []);
  const off = $(sheet, '[data-action="health-disconnect"]');
  off.hidden = !items.find((i) => i.id === 'health_connect')?.ok;

  const sync = async (button) => {
    try {
      const result = await busy(button, syncHealth);
      close();
      showToast(result ? healthMessage(result) : 'This phone is not connected any more.');
    } catch (error) {
      showToast(error.message);
    }
    api.getIntegrations().then(onChange).catch(() => {});
  };
  connect.addEventListener('click', async () => {
    let connected;
    try { connected = await connectHealth(); } catch (error) { showToast(error.message); return; }
    if (!connected) {
      allow.hidden = false;
      showToast('Sport may not read your workouts yet. Allow at least "Exercise".');
      return;
    }
    onChange(connected);
    await sync(connect);
  });
  $(sheet, '[data-action="health-sync"]').addEventListener('click', (event) => sync(event.currentTarget));
  allow.addEventListener('click', openHealthSettings);
  off.addEventListener('click', () => {
    disconnectHealth().then((left) => { close(); onChange(left); showToast('Health Connect disconnected. Imported data is kept.'); })
      .catch((error) => showToast(error.message));
  });
}

// Workouts logged here, for other apps on the phone (components/health-export.js).
async function shareSwitch(sheet) {
  const buttons = $$(sheet, '[data-share]');
  const status = $(sheet, '[data-region="share-status"]');
  const weight = $(sheet, '[data-region="share-weight"]');
  const say = (text) => { status.textContent = text; status.hidden = !text; };
  const show = (on) => buttons.forEach((b) => {
    const chosen = (b.dataset.share === 'on') === on;
    b.classList.toggle('is-selected', chosen);
    b.setAttribute('aria-checked', String(chosen));
  });
  if (exportSupport() !== 'ready') {
    $(sheet, '[data-region="share"]').hidden = true;
    if (healthSupport() === 'ready') say(HEALTH_MISSING['old-app']); // else the sheet says it above
    return;
  }
  const list = $(sheet, '[data-region="share-list"]');
  const showList = (workouts) => renderList(list, 'tpl-share-workout', workouts, (el, w) => {
    fill(el, { meta: [w.day, w.kcal ? `${w.kcal} kcal` : '', w.note].filter(Boolean).join(' · ') });
    const chip = $(el, '.chip');
    const chosen = w.state === 'on';
    chip.hidden = !['on', 'off'].includes(w.state); // counted there already, or too short: nothing to choose
    chip.textContent = chosen && w.kcal ? 'Shared' : 'Share';
    chip.classList.toggle('is-selected', chosen);
    chip.setAttribute('aria-checked', String(chosen));
    chip.setAttribute('aria-label', `Share ${w.title}, ${w.day}`);
    chip.addEventListener('click', async () => {
      try { await api.shareWorkout(w.id, !chosen); } catch (error) { say(error.message); return; }
      await share();
    });
  });
  const showRules = (rules) => {
    $(sheet, '[data-region="share-rules"]').hidden = !rules.length;
    renderList($(sheet, '[data-region="share-rule-list"]'), 'tpl-share-rule', rules, (el, r) => {
      const always = r.rule === 'always';
      fill(el, { note: r.rule ? '' : 'Asked after the next one' });
      const button = $(el, '[role="switch"]');
      button.setAttribute('aria-checked', String(always));
      button.addEventListener('click', async () => {
        button.setAttribute('aria-checked', String(!always));
        try { await api.setShareRule(r.kind, always ? 'manual' : 'always'); } catch (error) { say(error.message); }
        await share();
      });
    });
  };
  const share = async () => {
    if (!list.childElementCount) say('Sharing …');
    try {
      const result = await exportWorkouts({ fresh: true });
      weight.hidden = !result?.needsWeight;
      showRules(result?.rules ?? []);
      showList(result?.workouts ?? []);
      if (!result) say('');
      else say(result.needsWeight ? 'Your body weight is missing: without it there is no estimate.' : exportMessage(result));
    } catch (error) {
      say(error.message);
    }
  };
  buttons.forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.share === 'off') {
      stopExport();
      show(false);
      weight.hidden = true;
      showRules([]);
      showList([]);
      say('');
      return;
    }
    try {
      // Refused twice, Android does not ask again: only its own page can allow it then.
      if (!await startExport()) { say(REFUSED); $(sheet, '[data-action="health-settings"]').hidden = false; return; }
    } catch (error) { say(error.message); return; }
    show(true);
    await share();
  }));
  const on = await exportsHere().catch(() => false);
  show(on);
  if (on) await share();
}

// MCP server: the address, and access keys for the AI apps that may use it. A key is shown once, when it is made.
async function manageMcp(onChange) {
  let keys;
  try { keys = await api.getMcpKeys(); } catch (error) { showToast(error.message); return; }
  const { root: sheet } = openSheet('tpl-mcp-sheet');
  const url = `${location.origin}/mcp`;
  $(sheet, '#mcp-url').value = url;
  const fail = (error) => showToast(error.message);
  const show = (items) => {
    $(sheet, '[data-region="mcp-empty"]').hidden = items.length > 0;
    renderList($(sheet, '[data-region="mcp-keys"]'), 'tpl-mcp-key', items, (el, key) => {
      fill(el, { name: key.name, used: `Made ${key.created} · ${key.lastUsed ? `last used ${key.lastUsed}` : 'not used yet'}` });
      const remove = $(el, '[data-action="remove"]');
      // Asks on the same button (X5): an AI app with this key stops working at once.
      askTwice(remove, () => {
        api.removeMcpKey(key.id).then((left) => { show(left); onChange(); showToast(`"${key.name}" can no longer connect.`); }).catch(fail);
      });
    });
  };
  show(keys);
  $$(sheet, '[data-copy]').forEach((button) => button.addEventListener('click', async () => {
    const input = $(sheet, `#${button.dataset.copy}`);
    input.select();
    try {
      await navigator.clipboard.writeText(input.value);
      showToast('Copied.');
    } catch {
      showToast('Marked. Copy it with your keyboard or the menu.');
    }
  }));
  const form = $(sheet, '[data-region="mcp-form"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = $(form, '#mcp-name');
    try {
      const made = await api.addMcpKey(name.value.trim());
      name.value = '';
      $(sheet, '#mcp-key').value = made.key;
      $(sheet, '#mcp-command').value = `claude mcp add --transport http sport-app ${url} --header "Authorization: Bearer ${made.key}"`;
      $(sheet, '[data-region="mcp-new"]').hidden = false;
      show(made.keys);
      onChange();
      $(sheet, '#mcp-key').select();
    } catch (error) {
      fail(error);
    }
  });
}
