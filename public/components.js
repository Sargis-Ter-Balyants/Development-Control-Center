export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export const stack = (...items) => {
  const box = node('div', null, 'stack');
  box.append(...items.filter(Boolean));
  return box;
};

export function panel(title, body, extra = '') {
  const box = node('article', null, ['panel', extra].filter(Boolean).join(' '));
  const heading = node('div', null, 'panel-heading');
  heading.append(node('h2', title));
  box.append(heading, body);
  return box;
}

export function button(label, action, className) {
  const element = node('button', label, className);
  element.type = 'button';
  element.addEventListener('click', action);
  return element;
}

export function badge(value) {
  const labels = new Map([['connected', 'Connected'], ['disconnected', 'Disconnected'],
    ['unavailable', 'Unavailable'], ['demo', 'Sample']]);
  const label = labels.get(value) ?? String(value ?? 'Unknown');
  const status = label.toLowerCase();
  let tone = '';
  if (/blocked|failed|unavailable/.test(status)) tone = 'error';
  else if (/waiting|pending|review|deferred/.test(status)) tone = 'warn';
  else if (/disconnected|sample|read-only|ready/.test(status)) tone = 'muted';
  return node('span', label, 'pill ' + tone);
}

export function metrics(entries) {
  const list = node('dl', null, 'metrics');
  for (const [label, value] of entries) {
    const item = node('div', null, 'metric');
    const content = node('dd');
    content.append(value instanceof Node ? value : document.createTextNode(String(value ?? '—')));
    item.append(node('dt', label), content);
    list.append(item);
  }
  return list;
}

export function rowList(items, render, empty) {
  if (!items.length) return node('p', empty, 'muted');
  const list = node('ul', null, 'table-list');
  for (const item of items) {
    const row = node('li');
    row.append(...render(item));
    list.append(row);
  }
  return list;
}

export function safeLink(title, target) {
  try {
    const url = new URL(target);
    if (url.protocol === 'https:' && !url.username && !url.password) {
      const link = node('a', title);
      link.href = url.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      return link;
    }
  } catch {}
  return node('span', title);
}

export function formatDate(value) {
  return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

export function serveImage(project, entry, loading = 'lazy') {
  const image = node('img');
  image.src = '/api/projects/' + project + '/images/' + entry.id;
  image.alt = entry.title;
  image.loading = loading;
  image.addEventListener('error', () => {
    image.replaceWith(node('p', 'Image unavailable', 'muted'));
  }, { once: true });
  return image;
}

export function compareImages(project, evidence, primary, opener) {
  const dialog = node('dialog', null, 'image-dialog');
  const title = node('h2', 'Screenshot comparison');
  title.id = 'image-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const tools = node('div', null, 'row');
  const grid = node('div', null, 'image-comparison');
  const picked = node('select');
  picked.setAttribute('aria-label', 'Compare with');
  const single = node('option', 'Single image');
  single.value = '';
  picked.append(single);
  for (const entry of evidence.filter(item => item.id !== primary.id)) {
    const option = node('option', entry.title);
    option.value = entry.id;
    picked.append(option);
  }

  let scale = 0;
  function render() {
    const selection = evidence.find(entry => entry.id === picked.value);
    grid.className = 'image-comparison zoom-' + scale;
    grid.replaceChildren(...[primary, selection].filter(Boolean).map(entry => {
      const figure = node('figure');
      figure.append(serveImage(project, entry, 'eager'), node('figcaption', entry.title));
      return figure;
    }));
  }

  const zoom = button('Zoom in', () => {
    scale = (scale + 1) % 3;
    zoom.textContent = ['Zoom in', 'Zoom 200%', 'Reset zoom'][scale];
    render();
  });
  const fullscreen = button('Fullscreen', () => {
    const action = document.fullscreenElement ? document.exitFullscreen() : dialog.requestFullscreen();
    action.catch(() => {});
  });
  fullscreen.hidden = !document.fullscreenEnabled;
  dialog.addEventListener('fullscreenchange', () => {
    fullscreen.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen';
  });
  const close = button('Close', () => dialog.close());
  close.autofocus = true;
  picked.addEventListener('change', render);
  tools.append(zoom, fullscreen);
  if (evidence.length > 1) tools.append(picked);
  tools.append(close);
  if (primary.id === 'before' && evidence.some(item => item.id === 'after')) picked.value = 'after';
  dialog.append(title, tools, grid);
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (opener.isConnected) opener.focus();
  }, { once: true });
  document.body.append(dialog);
  render();
  dialog.showModal();
}

export function diffFiles(value) {
  const box = stack();
  let body;
  for (const line of value.split('\n')) {
    if (!body || line.startsWith('diff --git ')) {
      const file = node('details', null, 'diff-file');
      file.open = box.childElementCount === 0;
      const header = line.startsWith('diff --git ') ? line.slice(11).replace(/^a\/(.*) b\/\1$/, '$1') : 'Git diff';
      body = node('pre');
      file.append(node('summary', header), body);
      box.append(file);
    }
    const type = line.startsWith('+++') || line.startsWith('---') ? 'context' :
      line.startsWith('+') ? 'addition' : line.startsWith('-') ? 'deletion' : line.startsWith('@@') ? 'hunk' : 'context';
    body.append(node('span', line + '\n', type));
  }
  return box;
}
