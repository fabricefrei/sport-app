// Paints the widget's still pictures beside the page. In: { name, ring }; out: { name, ring, data } (a data: URL, or null).
import { still } from './still.js';

let line = Promise.resolve();
self.addEventListener('message', ({ data: { name, ring } }) => {
  line = line.then(() => still(name, ring)).then((blob) => new FileReaderSync().readAsDataURL(blob), () => null)
    .then((data) => self.postMessage({ name, ring, data }));
});
