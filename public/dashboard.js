import { badge, button, compareImages, diffFiles, formatDate, metrics, node, panel, rowList, safeLink, serveImage, stack } from './components.js';

const byId = id => document.getElementById(id);
const picker = byId('project-picker');
const content = byId('view-content');
const tabs = [...document.querySelectorAll('[data-view]')];
let csrf;
let projects = [];
let selected = '';
let view = 'overview';
let snapshot;
let generation = 0;
let stream;
let taskFilter = '';
let activityQuery = '';
let activityFilter = '';
let autoScroll = true;

async function api(path, payload) {
  const options = payload === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf ?? '' },
    body: JSON.stringify(payload)
  };
  const response = await fetch('/api/' + path, options);
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== 'login') signedOut();
    throw new Error(result.error);
  }
  return result;
}

function feedback(message) {
  const field = byId('action-feedback');
  field.hidden = !message;
  field.textContent = message;
}

function signedOut() {
  generation++;
  stream?.close();
  stream = null;
  csrf = undefined;
  snapshot = undefined;
  byId('workspace').hidden = true;
  byId('header-actions').hidden = true;
  byId('login').hidden = false;
  document.querySelector('dialog[open]')?.close();
  content.replaceChildren();
  byId('login-code').focus();
}

function openEvents(id) {
  stream?.close();
  stream = null;
  const status = byId('stream-status');
  if (id === 'demo') {
    status.textContent = 'Preview mode';
    return;
  }
  status.textContent = 'Events connecting';
  const current = new EventSource('/api/projects/' + id + '/events');
  stream = current;
  let connected = false;
  current.addEventListener('ready', () => {
    if (stream !== current) return;
    status.textContent = 'Local events online';
    if (connected) load();
    connected = true;
  });
  current.addEventListener('change', () => { if (stream === current) load(); });
  current.addEventListener('signed-out', () => { if (stream === current) signedOut(); });
  current.addEventListener('error', () => { if (stream === current) status.textContent = 'Events reconnecting'; });
}

async function load(refresh = false) {
  const id = selected;
  const attempt = ++generation;
  if (refresh) byId('refresh').disabled = true;
  try {
    const data = await api('projects/' + id + (refresh ? '/refresh' : ''), refresh ? {} : undefined);
    if (generation !== attempt) return;
    snapshot = data;
    render();
    if (refresh) feedback('Project refreshed.');
  } catch (error) {
    if (generation === attempt) feedback(error.message);
  } finally {
    if (selected === id) byId('refresh').disabled = false;
  }
}

function selectProject(id) {
  if (!projects.some(project => project.id === id)) return;
  selected = id;
  snapshot = undefined;
  picker.value = id;
  byId('refresh').disabled = false;
  taskFilter = activityQuery = activityFilter = '';
  feedback('');
  const project = projects.find(project => project.id === id);
  sessionStorage.setItem('project', id);
  byId('project-caption').textContent = project.name + ' · ' + (project.demo ? 'Demo project' : 'Read-only monitoring');
  byId('demo-notice').hidden = !project.demo;
  document.querySelector('dialog[open]')?.close();
  openEvents(id);
  render();
  load();
}

async function connect() {
  try {
    csrf = (await api('session')).csrf;
    ({ projects } = await api('projects'));
    picker.replaceChildren(...projects.map(project => {
      const option = node('option', project.name + (project.demo ? ' (Demo)' : ''));
      option.value = project.id;
      return option;
    }));
    byId('login').hidden = true;
    byId('login-status').textContent = '';
    byId('header-actions').hidden = false;
    byId('workspace').hidden = false;
    const previous = sessionStorage.getItem('project');
    selectProject(projects.some(project => project.id === previous) ? previous : projects[0].id);
  } catch { signedOut(); }
}

function show(next) {
  view = next;
  for (const tab of tabs) {
    if (tab.dataset.view === next) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  feedback('');
  render();
}

function summaryRow(item) {
  const info = node('div');
  info.append(safeLink(item.title, item.url));
  const detail = [item.id, item.source, formatDate(item.time)].filter(Boolean).join(' · ');
  if (detail) info.append(node('small', detail));
  if (item.summary) info.append(node('p', item.summary, 'pre-wrap muted'));
  return item.status ? [info, badge(item.status)] : [info];
}

function services(data) {
  const strip = node('div', null, 'service-strip');
  for (const service of data.integrations) {
    const card = node('article', null, 'panel service');
    card.append(node('h2', service.name, 'label'), badge(service.state), node('p', service.detail, 'muted'));
    strip.append(card);
  }
  return strip;
}

function overview(data) {
  const focus = data.reviews[0] ?? data.tasks[0];
  const spotlight = node('article', null, 'panel task stack');
  spotlight.append(node('p', focus ? 'Project focus' : 'Project overview', 'eyebrow'),
    node('h2', focus?.title ?? data.project.name));
  spotlight.append(node('p', focus?.summary || (focus ? 'See the task and review details.' :
    'Register a repository or project snapshot to see local changes, tasks and reviews here.'), 'muted'));
  spotlight.append(metrics([
    ['Open tasks', data.tasks.filter(item => !/^(done|closed|resolved)$/i.test(item.status)).length],
    ['Decisions', data.decisions.length],
    ['Changed files', data.git?.count ?? '—']
  ]));
  const buttons = node('div', null, 'row control-row');
  if (focus) buttons.append(button(data.reviews.length ? 'Open review' : 'Open tasks', () => show(data.reviews.length ? 'review' : 'tasks'), 'primary'));
  else buttons.append(button('Project settings', () => show('settings'), 'primary'), button('Open demo', () => selectProject('demo')));
  spotlight.append(buttons);
  const timeline = panel('Recent activity', stack(
    rowList(data.activity.slice(0, 4), item => {
      const info = node('div');
      info.append(node('strong', item.source), node('p', item.message, 'muted'), node('small', formatDate(item.time)));
      return [info];
    }, 'No project activity recorded.'),
    button('View activity', () => show('activity'), 'quiet')
  ), 'timeline-panel');
  const split = node('div', null, 'split');
  split.append(spotlight, timeline);
  const lower = node('div', null, 'split');
  lower.append(panel('Git changes', stack(
    node('p', data.git ? data.git.branch : 'No repository connected.', 'muted'),
    rowList(data.git?.files.slice(0, 3) ?? [], file => [node('code', file.path), badge(file.status.trim())], 'No working changes.'),
    button('Open Git changes', () => show('git'), 'quiet')
  )), panel('System resources', stack(resourceMetrics(data.resources, true), button('View resources', () => show('resources'), 'quiet'))));
  return [services(data), split, lower];
}

function activity(data) {
  const box = stack();
  const controls = node('div', null, 'console-tools');
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Search activity';
  search.setAttribute('aria-label', 'Search activity');
  search.value = activityQuery;
  const filter = node('select');
  filter.setAttribute('aria-label', 'Filter activity');
  for (const [id, label] of [['', 'All activity'], ['issues', 'Warnings and errors'],
    ...[...new Set(data.activity.map(item => item.source))].map(source => ['source:' + source, source])]) {
    const option = node('option', label);
    option.value = id;
    filter.append(option);
  }
  filter.value = activityFilter;
  if (filter.selectedIndex < 0) filter.selectedIndex = 0;
  const auto = button('Auto-scroll ' + (autoScroll ? 'on' : 'off'), () => {
    autoScroll = !autoScroll;
    auto.textContent = 'Auto-scroll ' + (autoScroll ? 'on' : 'off');
    auto.setAttribute('aria-pressed', String(autoScroll));
    if (autoScroll) logs.scrollTop = logs.scrollHeight;
  });
  auto.setAttribute('aria-pressed', String(autoScroll));
  const note = node('p', '', 'muted');
  note.setAttribute('role', 'status');
  const copy = button('Copy selection', async () => {
    const selection = window.getSelection();
    if (!selection?.toString() || !logs.contains(selection.anchorNode) || !logs.contains(selection.focusNode)) {
      note.textContent = 'Select text inside the activity panel first.';
      return;
    }
    try { await navigator.clipboard.writeText(selection.toString()); note.textContent = 'Selection copied.'; }
    catch { note.textContent = 'Clipboard access unavailable.'; }
  });
  const logs = node('ol');
  logs.id = 'log-rows';
  logs.tabIndex = 0;
  logs.setAttribute('aria-label', 'Recent activity');
  const update = () => {
    const query = search.value.trim().toLowerCase();
    const selectedFilter = filter.value;
    const rows = data.activity.filter(item =>
      (!selectedFilter || (selectedFilter === 'issues' ? item.level !== 'info' : selectedFilter === 'source:' + item.source)) &&
      (item.source + ' ' + item.message).toLowerCase().includes(query));
    logs.replaceChildren(...rows.sort((a, b) => a.time.localeCompare(b.time)).map(item => {
      const row = node('li', null, item.level);
      const time = node('time', item.time ? new Date(item.time).toLocaleTimeString() : '—');
      if (item.time) time.dateTime = item.time;
      row.append(time, node('span', item.source, 'source'), node('span', item.message));
      return row;
    }));
    note.textContent = rows.length ? '' : 'No matching activity.';
    if (autoScroll) logs.scrollTop = logs.scrollHeight;
  };
  search.addEventListener('input', () => { activityQuery = search.value; update(); });
  filter.addEventListener('change', () => { activityFilter = filter.value; update(); });
  controls.append(search, filter, auto, copy);
  box.append(controls, logs, note);
  update();
  return [panel('Project activity', box, 'console')];
}

function tasks(data) {
  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Find a task';
  search.setAttribute('aria-label', 'Find a task');
  search.value = taskFilter;
  const results = node('div');
  const update = () => {
    const query = search.value.trim().toLowerCase();
    results.replaceChildren(rowList(data.tasks.filter(task =>
      [task.id, task.title, task.status, task.source].join(' ').toLowerCase().includes(query)), summaryRow,
    data.tasks.length ? 'No matching tasks.' : 'No tasks available. Connect a project snapshot or Trello board.'));
  };
  search.addEventListener('input', () => { taskFilter = search.value; update(); });
  update();
  return [panel('Tasks', stack(search, results))];
}

function reviews(data) {
  if (!data.reviews.length) return [panel('Review', node('p', 'No review reports provided by this project.', 'muted'))];
  return data.reviews.map(review => {
    const head = node('div', null, 'row');
    head.append(node('span', review.id, 'mono muted'));
    if (review.status) head.append(badge(review.status));
    const controls = node('div', null, 'row');
    controls.append(button('Git changes', () => show('git')), button('Screenshots & evidence', () => show('evidence')));
    return panel(review.title, stack(head, node('p', review.summary, 'pre-wrap'),
      node('h3', 'Verification results'), rowList(review.checks, summaryRow, 'No verification results recorded.'), controls));
  });
}

function git(data) {
  const changes = data.git;
  if (!changes) return [panel('Git changes', node('p', 'No local Git repository connected.', 'muted'))];
  const controls = node('div', null, 'row');
  const scope = node('select');
  scope.setAttribute('aria-label', 'Diff scope');
  for (const [id, label] of [['working', 'Working changes'], ['staged', 'Staged changes']]) {
    const option = node('option', label);
    option.value = id;
    scope.append(option);
  }
  const detail = stack();
  const message = node('p', '', 'muted');
  message.setAttribute('role', 'status');
  const project = data.project.id;
  const showDiff = button('Load diff', async () => {
    showDiff.disabled = true;
    const currentScope = scope.value;
    message.textContent = 'Loading diff…';
    detail.replaceChildren();
    try {
      const output = await api('projects/' + project + '/diff?scope=' + currentScope);
      if (currentScope !== scope.value) return;
      message.textContent = output.truncated ? 'Diff preview truncated.' : output.message ?? '';
      if (output.text) detail.append(diffFiles(output.text));
    } catch (error) { message.textContent = error.message; }
    finally { showDiff.disabled = false; }
  });
  scope.addEventListener('change', () => { message.textContent = ''; detail.replaceChildren(); });
  controls.append(scope, showDiff);
  return [
    panel('Working tree', stack(metrics([['Branch', changes.branch], ['Changed files', changes.count]]),
      rowList(changes.files, file => [node('code', file.path), badge(file.status.trim())], 'The working tree is clean.'),
      changes.count > changes.files.length ? node('p', 'Showing the first 200 files.', 'muted') : null)),
    panel('Git diff', stack(controls, message, detail))
  ];
}

function evidence(data) {
  const grid = node('div', null, 'screenshot-grid');
  const images = data.evidence.filter(item => data.project.demo || item.hasImage);
  for (const item of images) {
    const opener = button(null, () => compareImages(data.project.id, images, item, opener));
    opener.setAttribute('aria-label', 'Open ' + item.title);
    opener.append(serveImage(data.project.id, item), node('span', item.title));
    if (item.summary) opener.append(node('small', item.summary));
    grid.append(opener);
  }
  const notes = data.evidence.filter(item => !images.includes(item) || item.url);
  return [panel('Screenshots & evidence', stack(
    images.length ? grid : node('p', 'No screenshots registered for this project.', 'muted'),
    notes.length ? rowList(notes, summaryRow, '') : null))];
}

const mib = value => Number.isFinite(value) ? (value / 1024 ** 2).toFixed(1) + ' MiB' : '—';
const gib = value => Number.isFinite(value) ? (value / 1024 ** 3).toFixed(1) + ' GiB' : '—';
function resourceMetrics(values, brief = false) {
  if (!values) return node('p', 'No resource reading available.', 'muted');
  const entries = ['Server CPU', values.cpuPercent == null ? 'Sampling' : values.cpuPercent.toFixed(2) + '%'];
  const result = [entries, ['Server RSS', mib(values.rssBytes)], ['Host free RAM', gib(values.freeBytes)]];
  if (!brief) result.push(['Host total RAM', gib(values.memoryBytes)], ['1 min load average', values.load1.toFixed(2)],
    ['Free disk space', gib(values.diskFreeBytes)], ['Server uptime', Math.floor(values.upSeconds / 60) + ' min']);
  return metrics(result);
}

function resources(data) {
  return [panel('System resources', stack(resourceMetrics(data.resources),
    node('p', 'CPU measures server time since the preceding sample. RSS measures resident server memory.', 'muted'),
    button('Sample resources', () => load(true), 'quiet')))];
}

function settings(data) {
  const list = rowList(data.integrations, service => {
    const info = node('div');
    info.append(node('strong', service.name), node('small', service.detail));
    return [info, badge(service.state)];
  }, 'No integrations configured.');
  return [
    panel('Integrations', list),
    panel('Project configuration', stack(
      node('p', 'Edit config.json in the application folder and restart the server to register projects. See the README for fields and examples.'),
      metrics([['Project', data.project.name], ['Snapshot', badge(data.snapshotStatus)], ['Access', badge('Read-only')]]),
      data.codex?.summary ? node('p', data.codex.summary, 'muted') : null,
      data.codex?.updatedAt ? node('small', 'Codex export updated ' + formatDate(data.codex.updatedAt)) : null,
      button(data.project.demo ? 'Open local project' : 'Open demo project', () => selectProject(data.project.demo ? projects[0].id : 'demo'))
    ))
  ];
}

const views = {
  overview, activity, tasks, review: reviews, git, evidence, resources, settings,
  decisions: data => [panel('Decisions', rowList(data.decisions, summaryRow, 'No decisions recorded for this project.'))],
  history: data => [
    panel('Project history', rowList(data.history, summaryRow, 'No project history recorded.')),
    panel('Recent commits', rowList(data.git?.recent ?? [], summaryRow, 'No Git history available.'))
  ]
};

function render() {
  const tab = tabs.find(item => item.dataset.view === view);
  content.setAttribute('aria-label', tab.firstChild.textContent.trim());
  const count = byId('decision-count');
  count.textContent = snapshot?.decisions.length || '';
  count.hidden = !snapshot?.decisions.length;
  if (!snapshot) return content.replaceChildren(node('p', 'Loading project…', 'muted'));
  const focused = document.activeElement;
  const focusedLabel = focused?.matches('input, select') && content.contains(focused) && focused.getAttribute('aria-label');
  const selection = focusedLabel && focused.type === 'search' ? [focused.selectionStart, focused.selectionEnd] : null;
  content.replaceChildren(...views[view](snapshot));
  if (focusedLabel) {
    const next = [...content.querySelectorAll('[aria-label]')].find(item => item.getAttribute('aria-label') === focusedLabel);
    next?.focus({ preventScroll: true });
    if (next && selection) next.setSelectionRange(...selection);
  }
}

for (const tab of tabs) tab.addEventListener('click', () => show(tab.dataset.view));
picker.addEventListener('change', () => selectProject(picker.value));
byId('refresh').addEventListener('click', () => load(true));
byId('sign-out').addEventListener('click', async () => {
  try { await api('logout', {}); signedOut(); }
  catch (error) { feedback(error.message); }
});
byId('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const input = byId('login-code');
  const submit = event.submitter;
  submit.disabled = true;
  try {
    await api('login', { code: input.value.trim() });
    input.value = '';
    await connect();
    picker.focus();
  } catch (error) { byId('login-status').textContent = error.message; }
  finally { submit.disabled = false; }
});
connect();
