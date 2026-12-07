import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { mkdtemp, mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openAuth } from '../lib/auth.mjs';
import { createDashboard } from '../lib/server.mjs';

async function fixture(t, files = false) {
  const root = await mkdtemp(join(tmpdir(), 'dcc-test-'));
  const project = { id: 'local', name: 'Local workspace' };
  const second = { id: 'second', name: 'Second workspace' };
  const png = Buffer.from('89504e470d0a1a0a00000000', 'hex');
  if (files) {
    project.snapshotFile = join(root, 'snapshot.json');
    project.evidenceDirectory = join(root, 'evidence');
    project.codexStatusFile = join(root, 'codex.json');
    await mkdir(project.evidenceDirectory);
    await writeFile(join(project.evidenceDirectory, 'screen.png'), png);
    await writeFile(join(project.evidenceDirectory, 'html.png'), '<script>alert(1)</script>');
    await writeFile(join(root, 'outside.png'), png);
    await symlink(join(root, 'outside.png'), join(project.evidenceDirectory, 'escape.png'));
    await writeFile(project.snapshotFile, JSON.stringify({
      tasks: [{ id: 'T-1', title: '<b>Text</b>', summary: 'token=secret-fixture', url: 'javascript:alert(1)' }],
      evidence: [
        { id: 'screen', title: 'Screen', file: 'screen.png' },
        { id: 'escape', title: 'Escape', file: 'escape.png' },
        { id: 'parent', title: 'Parent', file: '../outside.png' },
        { id: 'html', title: 'HTML', file: 'html.png' }
      ]
    }));
    await writeFile(project.codexStatusFile, '{"state":"Idle","summary":"Example status"}');
  }
  const auth = openAuth(join(root, 'state'));
  const app = await createDashboard({ port: 0, projects: [project, second], stateDirectory: root }, auth);
  const origin = await app.listen();
  t.after(async () => { await app.close(); auth.close(); await rm(root, { recursive: true, force: true }); });
  const get = (path, options) => fetch(origin + path, options);
  const post = (path, body = {}, headers = {}) => get(path, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
  });
  async function login(code = auth.code()) {
    const response = await post('/api/login', { code });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    const headers = { Cookie: cookie.split(';')[0] };
    const session = await get('/api/session', { headers });
    const { csrf } = await session.json();
    return { ...headers, 'x-csrf-token': csrf };
  }
  return { auth, app, root, project, origin, get, post, login, png };
}

test('local authentication rejects foreign origins and hosts, enforces CSRF, and consumes a code once', async t => {
  const f = await fixture(t);
  const html = await f.get('/');
  assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await html.text(), /Development Control Center/);
  const source = await (await f.get('/components.js')).text();
  assert.match(source, /element\.textContent = text/);
  assert.doesNotMatch(source, /\.innerHTML\s*=|insertAdjacentHTML/);
  assert.equal((await f.get('/api/projects')).status, 401);
  assert.equal((await f.get('/api/projects/local/events')).status, 401);
  assert.equal((await f.get('/api/projects/demo/images/before')).status, 401);
  assert.equal((await f.get('/api/session', { headers: { Origin: 'https://elsewhere.invalid' } })).status, 403);
  assert.equal((await f.get('/', { headers: { 'X-Forwarded-Host': 'elsewhere.invalid' } })).status, 403);
  const rejectedHost = await new Promise((resolve, reject) => {
    const request = httpRequest(f.origin, { headers: { host: 'elsewhere.invalid' } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject).end();
  });
  assert.equal(rejectedHost, 403);
  assert.equal((await f.post('/api/login', {}, { Origin: '' })).status, 403);
  const code = f.auth.code();
  const session = await f.login(code);
  assert.equal((await f.post('/api/login', { code })).status, 401);
  assert.equal((await f.post('/api/projects/local/refresh', {}, { Cookie: session.Cookie })).status, 403);
  assert.equal((await f.post('/api/projects/local/refresh', {}, session)).status, 200);
  assert.equal((await f.post('/api/logout', {}, session)).status, 200);
  assert.equal((await f.get('/api/session', { headers: session })).status, 401);
  assert.equal((await f.get('/.local/auth.sqlite')).status, 404);
});

test('standalone startup exposes separate real projects and clearly marked demonstration data', async t => {
  const f = await fixture(t);
  const headers = await f.login();
  const data = async route => (await f.get(route, { headers })).json();
  assert.deepEqual((await data('/api/projects')).projects.map(project => [project.id, project.demo]),
    [['local', false], ['second', false], ['demo', true]]);
  const disconnected = await data('/api/projects/local');
  assert.deepEqual(disconnected.integrations.map(integration => integration.state),
    ['disconnected', 'disconnected', 'disconnected', 'connected']);
  assert.equal(disconnected.tasks.length, 0);
  assert.ok(disconnected.resources.rssBytes > 0);
  const demo = await data('/api/projects/demo');
  assert.ok(demo.project.demo);
  assert.ok(demo.tasks.length && demo.decisions.length && demo.reviews.length && demo.evidence.length);
  assert.match((await data('/api/projects/demo/diff?scope=working')).text, /^diff --git/);
  const preview = await f.get('/api/projects/demo/images/before', { headers });
  assert.equal(preview.headers.get('content-type'), 'image/png');
  assert.ok((await preview.arrayBuffer()).byteLength > 1000);
  assert.equal((await f.get('/api/projects/local/diff?scope=unknown', { headers })).status, 400);
  assert.equal((await f.get('/api/projects/unregistered', { headers })).status, 404);
});

test('registered snapshots isolate projects, escape display data and constrain screenshot access', async t => {
  const f = await fixture(t, true);
  const headers = await f.login();
  const local = await (await f.get('/api/projects/local', { headers })).json();
  assert.equal(local.tasks[0].title, '<b>Text</b>');
  assert.equal(local.tasks[0].summary, 'token=[redacted]');
  assert.equal(local.tasks[0].url, '');
  assert.equal(local.codex.summary, 'Example status');
  assert.equal(Object.hasOwn(local.evidence[0], 'file'), false);
  assert.equal((await (await f.get('/api/projects/second', { headers })).json()).tasks.length, 0);
  const image = await f.get('/api/projects/local/images/screen', { headers });
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), f.png);
  for (const id of ['escape', 'html', 'parent', 'unknown']) {
    assert.equal((await f.get('/api/projects/local/images/' + id, { headers })).status, 404);
  }
  assert.equal((await f.get('/api/projects/second/images/screen', { headers })).status, 404);
});

test('configured files update through SSE after an atomic rename, and logout closes the stream', { timeout: 6000 }, async t => {
  const f = await fixture(t, true);
  const headers = await f.login();
  const controller = new AbortController();
  try {
    const response = await f.get('/api/projects/local/events', { headers, signal: controller.signal });
    assert.match(response.headers.get('content-type'), /event-stream/);
    const reader = response.body.getReader();
    const event = async expected => {
      let buffer = '';
      while (!buffer.includes('event: ' + expected + '\n')) {
        const chunk = await reader.read();
        if (chunk.done) assert.fail('SSE ended before ' + expected);
        buffer += Buffer.from(chunk.value).toString('utf8');
      }
    };
    await event('ready');
    const replacement = join(f.root, 'replacement.json');
    await writeFile(replacement, '{"tasks":[{"title":"Changed snapshot"}]}');
    await rename(replacement, f.project.snapshotFile);
    await event('change');
    const fresh = await (await f.get('/api/projects/local', { headers })).json();
    assert.equal(fresh.tasks[0].title, 'Changed snapshot');
    await f.post('/api/logout', {}, headers);
    await event('signed-out');
    assert.equal((await reader.read()).done, true);
  } finally { controller.abort(); }
});
