import { api } from '../api.js';
import { copiesBelongTo } from '../phone-copy.js';
import { setsBelongTo } from '../outbox.js';
import { navigate } from '../router.js';
import { setAiMode, state } from '../state.js';
import { $, $$ } from '../utils/dom.js';
import { setOwnSports } from '../utils/sports.js';

// Start screen: Log in and Sign up are separate. Logging in never creates an account; sign-up works only
// while the app has no account at all (the backend decides).
export async function init(root) {
  let signupOpen = false;
  try {
    signupOpen = (await api.getSignupStatus()).open;
  } catch { /* server not reachable: the login form says so when used */ }

  const show = (tab) => {
    $$(root, '[data-tab]').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-selected', String(on));
    });
    $(root, '[data-panel="login"]').hidden = tab !== 'login';
    $(root, '[data-panel="signup"]').hidden = tab !== 'signup' || !signupOpen;
    $(root, '[data-panel="signup-closed"]').hidden = tab !== 'signup' || signupOpen;
  };
  $$(root, '[data-tab]').forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
  show(signupOpen ? 'signup' : 'login');

  const fail = (region, text) => {
    const el = $(root, `[data-region="${region}"]`);
    el.textContent = text;
    el.hidden = false;
  };
  const enter = async () => {
    const [settings, sports] = await Promise.all([api.getAiSettings(), api.getSports()]);
    setAiMode(settings.mode);
    setOwnSports(sports.own);
    state.bodyMap = null; // another account may use the other body map and drawing choice: read them again
    navigate('today');
  };

  $(root, '[data-panel="login"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $(event.currentTarget, 'button[type="submit"]');
    button.disabled = true;
    $(root, '[data-region="login-error"]').hidden = true;
    try {
      const name = $(root, '#login-user').value.trim();
      await api.login(name, $(root, '#login-pass').value);
      setsBelongTo(name.toLowerCase());
      await copiesBelongTo(name.toLowerCase());
      await enter();
    } catch (error) {
      fail('login-error', error.status === 401
        ? 'Wrong user name or password. Nothing was created; try again.'
        : 'Could not log in. Is the server running?');
      $(root, '#login-pass').select();
    } finally {
      button.disabled = false;
    }
  });

  $(root, '[data-panel="signup"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = $(root, '#signup-pass').value;
    $(root, '[data-region="signup-error"]').hidden = true;
    if (password !== $(root, '#signup-pass2').value) {
      fail('signup-error', 'The two passwords are not the same.');
      return;
    }
    const button = $(event.currentTarget, 'button[type="submit"]');
    button.disabled = true;
    try {
      await api.signUp($(root, '#signup-user').value.trim(), password, $(root, '#signup-name').value.trim());
      setsBelongTo($(root, '#signup-user').value.trim().toLowerCase());
      await copiesBelongTo($(root, '#signup-user').value.trim().toLowerCase());
      await enter();
    } catch (error) {
      if (error.status === 403) {
        signupOpen = false;
        show('signup');
      } else {
        fail('signup-error', error.message || 'Could not create the account. Is the server running?');
      }
    } finally {
      button.disabled = false;
    }
  });
}
