// The coach answers in light Markdown (paragraphs, lists, **bold**). This turns that into DOM nodes,
// never into HTML strings, so nothing in a reply can inject markup.

const BULLET = /^\s*[-*•]\s+/;
const NUMBER = /^\s*\d+[.)]\s+/;
const HEADING = /^\s*#{1,6}\s+/;

export function renderRichText(el, text) {
  el.replaceChildren();
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let list = null;
  let para = null;

  const endPara = () => { para = null; };
  const endList = () => { list = null; };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) { endPara(); endList(); continue; }

    const kind = BULLET.test(line) ? 'ul' : NUMBER.test(line) ? 'ol' : null;
    if (kind) {
      endPara();
      if (!list || list.localName !== kind) {
        list = document.createElement(kind);
        el.append(list);
      }
      const item = document.createElement('li');
      appendInline(item, line.replace(kind === 'ul' ? BULLET : NUMBER, ''));
      list.append(item);
      continue;
    }

    endList();
    if (HEADING.test(line)) {
      endPara();
      const head = document.createElement('p');
      const strong = document.createElement('strong');
      appendInline(strong, line.replace(HEADING, ''));
      head.append(strong);
      el.append(head);
      continue;
    }
    if (para) para.append(document.createElement('br'));
    else {
      para = document.createElement('p');
      el.append(para);
    }
    appendInline(para, line);
  }
}

// **bold** and *italic* inside one line; everything else stays plain text.
function appendInline(parent, text) {
  const parts = text.split(/(\*\*[^*]+\*\*|(?<![\w*])\*[^*\s][^*]*\*(?![\w*]))/);
  parts.forEach((part) => {
    if (!part) return;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      parent.append(strong);
    } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      const em = document.createElement('em');
      em.textContent = part.slice(1, -1);
      parent.append(em);
    } else {
      parent.append(part);
    }
  });
}
