import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { gitAdapter, trelloAdapter } from '../lib/adapters.mjs';
import { openAuth } from '../lib/auth.mjs';
import { loadConfig } from '../lib/config.mjs';

const exec = promisify(execFile);
async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dcc-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('project config resolves paths from its own directory and reserves unique project IDs', async t => {
  const dir = await scratch(t);
  const file = join(dir, 'settings.json');
  await writeFile(file, '{"projects":[{"id":"site","name":"Site","repository":"../site","snapshotFile":"data.json"}]}');
  const config = await loadConfig({ DCC_CONFIG: file, DCC_PORT: '0' });
  assert.equal(config.port, 0);
  assert.equal(config.projects[0].snapshotFile, join(dir, 'data.json'));
  await writeFile(file, '{"projects":[{"id":"demo","name":"Reserved"}]}');
  await assert.rejects(loadConfig({ DCC_CONFIG: file }), /duplicate project/);
});

test('auth expires sign-in codes and sessions without storing raw secrets', async t => {
  const dir = await scratch(t);
  let time = 42;
  const auth = openAuth(dir, () => time);
  t.after(() => auth.close());
  const stale = auth.code();
  time += 5 * 60_000;
  assert.equal(auth.login(stale), null);
  const fresh = auth.code();
  const session = auth.login(fresh);
  assert.ok(auth.session('dcc_owner=' + session));
  const database = await readFile(join(dir, 'auth.sqlite'), 'utf8');
  assert.ok(!database.includes(stale) && !database.includes(fresh) && !database.includes(session));
  time += 8 * 60 * 60_000;
  assert.equal(auth.session('dcc_owner=' + session), null);
});

test('Git uses the configured working tree in place, with history and scoped diffs', async t => {
  const dir = await scratch(t);
  const git = args => exec('git', args, { cwd: dir });
  await git(['init', '-q', '-b', 'main']);
  await writeFile(join(dir, 'notes.txt'), 'Start\n');
  await writeFile(join(dir, '.env'), 'EXAMPLE_API_KEY=first\n');
  await git(['add', '.']);
  await git(['-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', 'commit', '-qm', 'Initial note']);
  await writeFile(join(dir, 'notes.txt'), 'Stage\n');
  await git(['add', 'notes.txt']);
  await writeFile(join(dir, 'notes.txt'), 'Working copy\n');
  await writeFile(join(dir, '.env'), 'EXAMPLE_API_KEY=second\n');
  const adapter = gitAdapter({ repository: dir });
  const state = await adapter.read();
  assert.equal(state.status.state, 'connected');
  assert.equal(state.git.branch, 'main');
  assert.equal(state.git.recent[0].title, 'Initial note');
  assert.ok(state.git.files.some(file => file.status === 'MM' && file.path === 'notes.txt'));
  const working = await adapter.diff('working');
  assert.match(working.text, /\+Working copy/);
  assert.doesNotMatch(working.text, /\.env|API_KEY/);
  assert.match((await adapter.diff('staged')).text, /\+Stage/);
});

test('Git inspection does not run a repository-defined clean filter', async t => {
  const dir = await scratch(t);
  const git = args => exec('git', args, { cwd: dir });
  await git(['init', '-q']);
  await writeFile(join(dir, '.gitattributes'), '*.txt filter=fixture\n');
  await writeFile(join(dir, 'notes.txt'), 'Original\n');
  await git(['add', '.']);
  await git(['-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', 'commit', '-qm', 'Initial note']);
  await git(['config', 'filter.fixture.clean', 'touch marker; cat']);
  await git(['config', 'filter.fixture.required', 'true']);
  await writeFile(join(dir, 'notes.txt'), 'New text\n');
  const adapter = gitAdapter({ repository: dir });
  assert.equal((await adapter.read()).status.state, 'connected');
  assert.match((await adapter.diff('working')).text, /\+New text/);
  await assert.rejects(readFile(join(dir, 'marker')), { code: 'ENOENT' });
});

test('Trello is optional and uses read-only fixed-host requests with credentials in headers', async () => {
  const project = { trello: { boardId: 'Example1', keyEnv: 'DCC_KEY', tokenEnv: 'DCC_TOKEN' } };
  const env = { DCC_KEY: 'key_value_example_000', DCC_TOKEN: 'token_value_example_000' };
  const requests = [];
  const fetcher = async (url, options) => {
    requests.push([url, options]);
    return new Response(JSON.stringify(url.includes('/lists/') ?
      [{ id: 'l1', name: 'Review' }] : [{ id: 'c1', shortLink: 'Example2', name: 'Check release', idList: 'l1' }]));
  };
  assert.equal((await trelloAdapter(project, { env: {}, fetcher }).read()).status.state, 'disconnected');
  assert.equal(requests.length, 0);
  const result = await trelloAdapter(project, { env, fetcher }).read();
  assert.equal(result.tasks[0].status, 'Review');
  for (const [url, options] of requests) {
    assert.equal(new URL(url).hostname, 'api.trello.com');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.ok(options.headers.Authorization.includes(env.DCC_TOKEN));
    assert.ok(!url.includes(env.DCC_TOKEN) && !JSON.stringify(result).includes(env.DCC_TOKEN));
  }
});
