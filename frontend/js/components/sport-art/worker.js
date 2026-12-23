// Draws the pictures of Training beside the page, so that a page that opens or scrolls never waits for them.
import { order } from './stage.js';

self.addEventListener('message', ({ data }) => order(data));
self.postMessage('ready');
