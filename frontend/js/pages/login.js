import { navigate } from '../router.js';
import { $ } from '../utils/dom.js';

export function init(root) {
  $(root, '[data-region="form"]').addEventListener('submit', (event) => {
    event.preventDefault();
    navigate('today');
  });
}
