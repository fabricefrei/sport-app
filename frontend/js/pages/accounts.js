import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { $, renderList } from '../utils/dom.js';

// Settings › Account › Other accounts: who can log in. Adding a person replaces open sign-up; deleting removes an account with
// all its data and asks for your own password. Your own account cannot be deleted here.
export async function init(root) {
  const list = $(root, '[data-region="accounts"]');

  const render = (accounts) => renderList(list, 'tpl-account', accounts.map((a) => ({
    ...a,
    sub: a.isMe ? `${a.username} · you` : a.username,
    warning: `Deletes ${a.displayName} with everything in it: goal, plans, logged sessions, coach chat and Garmin data. This cannot be undone.`,
  })), (el, account) => {
    const remove = $(el, '[data-action="delete"]');
    const confirm = $(el, '[data-region="confirm"]');
    if (account.isMe) {
      remove.remove();
      confirm.remove();
      return;
    }
    remove.addEventListener('click', () => {
      confirm.hidden = false;
      remove.hidden = true;
      $(confirm, 'input').focus();
    });
    $(el, '[data-action="cancel"]').addEventListener('click', () => {
      confirm.hidden = true;
      remove.hidden = false;
    });
    confirm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const error = $(confirm, '[data-region="delete-error"]');
      try {
        render(await api.deleteAccount(account.id, $(confirm, 'input').value));
        showToast(`Deleted the account ${account.username}.`);
      } catch (e) {
        error.textContent = e.message || 'Could not delete the account. Try again.';
        error.hidden = false;
      }
    });
  });

  render(await api.getAccounts());

  const form = $(root, '[data-region="add-form"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = $(root, '[data-region="add-error"]');
    error.hidden = true;
    const button = $(form, 'button[type="submit"]');
    button.disabled = true;
    try {
      render(await api.addAccount($(root, '#add-user').value.trim(), $(root, '#add-pass').value, $(root, '#add-name').value.trim()));
      form.reset();
      showToast('Account added. They can log in now.');
    } catch (e) {
      error.textContent = e.message || 'Could not add the account. Try again.';
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}
