// Paints the widget's still pictures beside the page. In: what still.js asks for, with `file` and `tag`, under which the
// phone keeps it; out: { file, tag, data } (a data: URL, or null).
import { still } from './still.js';

let line = Promise.resolve();
self.addEventListener('message', ({ data: { file, tag, only, ...picture } }) => {
  line = line.then(() => still(picture, only)).then((blob) => new FileReaderSync().readAsDataURL(blob), () => null)
    .then((data) => self.postMessage({ file, tag, data }));
});
