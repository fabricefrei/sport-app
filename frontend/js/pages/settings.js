import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { setAiMode, setAiProvider, setTheme, state } from '../state.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

const DEFAULT_MODEL = { anthropic: 'claude-opus-5-5', 'self-hosted': 'qwen3:14b' };

export async function init(root) {
  const [integrations, providers] = await Promise.all([api.getIntegrations(), api.getAiProviders()]);

  renderList($(root, '[data-region="integrations"]'), 'tpl-integration', integrations, (el, item) => {
    el.classList.add(item.ok ? 'is-ok' : 'is-off');
    if (item.ai) el.setAttribute('data-ai', '');
    const button = $(el, '[data-action="manage"]');
    if (!item.ok) button.textContent = 'Connect';
    button.addEventListener('click', () => showToast(`${item.name}: connection settings come with the backend.`));
  });

  // Planning mode
  const modeButtons = $$(root, '[data-mode]');
  const showMode = () => modeButtons.forEach((b) => {
    const on = b.dataset.mode === state.aiMode;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-checked', String(on));
  });
  modeButtons.forEach((b) => b.addEventListener('click', () => {
    setAiMode(b.dataset.mode);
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
  $(root, '#model').value = DEFAULT_MODEL[state.aiProvider];
  showProvider();
  select.addEventListener('change', () => {
    setAiProvider(select.value);
    $(root, '#model').value = DEFAULT_MODEL[select.value];
    showProvider();
  });

  $(root, '[data-action="test"]').addEventListener('click', async () => {
    const result = await api.testAiProvider();
    showToast(result.message);
  });

  $(root, '[data-action="sign-out"]').addEventListener('click', async (event) => {
    event.preventDefault();
    await api.logout();
    location.hash = '#/login';
  });
}
