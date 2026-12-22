// Templates shared by several screens live in pages/partials/<name>.html and are loaded once, on first use.
const loading = {};

export function loadPartial(name) {
  loading[name] ??= fetch(`pages/partials/${name}.html`)
    .then((res) => res.text())
    .then((html) => {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      holder.querySelectorAll('template').forEach((tpl) => document.body.appendChild(tpl));
    })
    .catch((error) => { loading[name] = undefined; throw error; });
  return loading[name];
}
