import { api } from '../api.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { setAiMode, setAiProvider, setTheme, state } from '../state.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

const DEFAULT_MODEL = { anthropic: 'claude-sonnet-5-5', 'self-hosted': 'qwen3:14b' };
// The page calls the self-hosted provider 'self-hosted'; the backend calls it 'openai_compatible'.
const toBackend = (key) => (key === 'self-hosted' ? 'openai_compatible' : key);
const fromBackend = (name) => (name === 'openai_compatible' ? 'self-hosted' : name);

export async function init(root) {
  const [integrations, providers, saved] = await Promise.all([api.getIntegrations(), api.getAiProviders(), api.getAiSettings()]);
  setAiMode(saved.mode);
  setAiProvider(fromBackend(saved.provider));
  const save = (settings) => api.saveAiSettings(settings).catch((error) => showToast(error.message));

  const showIntegrations = (items) => renderList($(root, '[data-region="integrations"]'), 'tpl-integration', items, (el, item) => {
    el.classList.add(item.ok ? 'is-ok' : 'is-off');
    if (item.ai) el.setAttribute('data-ai', '');
    const button = $(el, '[data-action="manage"]');
    if (!item.ok) button.textContent = 'Connect';
    button.addEventListener('click', () => (item.id === 'garmin'
      ? manageGarmin(item, showIntegrations)
      : showToast(`${item.name}: connection settings come later.`)));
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
      ? 'Manual mode: all AI features are off. Coach, check-ins and suggestions are hidden.'
      : 'AI coach is on again.');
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

  // Provider
  const select = $(root, '#provider');
  const showProvider = () => {
    const key = select.value;
    $(root, '[data-region="base-url"]').hidden = key !== 'self-hosted';
    $(root, '[data-region="api-key"]').hidden = key === 'self-hosted';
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
  model.addEventListener('change', () => save({ model: model.value }));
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
    } catch (error) {
      button.disabled = false;
      showToast(error.status === 403 ? 'That password is not right. Nothing was deleted.' : (error.message || 'Could not delete. Try again.'));
      return;
    }
    showToast('Your training data is deleted. Set up your training to begin again.');
    location.hash = '#/setup';
  });

  $(root, '[data-action="sign-out"]').addEventListener('click', async (event) => {
    event.preventDefault();
    await api.logout();
    location.hash = '#/login';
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
