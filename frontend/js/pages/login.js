import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { navigate } from '../router.js';
import { $ } from '../utils/dom.js';

export function init(root) {
  $(root, '[data-region="form"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = $(root, 'button[type="submit"]');
    button.disabled = true;
    try {
      await api.login($(root, '#login-user').value.trim().toLowerCase(), $(root, '#login-pass').value);
      navigate('today');
    } catch (error) {
      showToast(error.status === 401 ? 'Wrong name or password.' : 'Could not sign in. Is the server running?');
    } finally {
      button.disabled = false;
    }
  });
}
