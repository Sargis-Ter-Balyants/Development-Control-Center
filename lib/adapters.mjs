import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { arch, freemem, loadavg, platform, totalmem } from 'node:os';
import { promisify } from 'node:util';
import { readJson } from './config.mjs';

const exec = promisify(execFile);
export const integration = (name, state, detail) => ({ name, state, detail });
export const text = (value, size = 1200) => typeof value === 'string' ? value.slice(0, size) : '';
export const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : '';
export function redact(value) {
  return value.replace(/\b(authorization\s*[:=]\s*(?:bearer|basic|oauth)\s+)[^\r\n]+/gi, '$1[redacted]')
    .replace(/\b([\w.-]*(?:api[_-]?key|password|secret|token))\s*[:=]\s*(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;]+)/gi,
      '$1=[redacted]');
}

const gitOptions = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false'];
const gitEnv = {
  PATH: process.env.PATH, LANG: 'C', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat'
};

export function gitAdapter(project) {
  const cwd = project.repository;
  const name = 'Git';
  const missing = integration(name, 'disconnected', 'Register a local repository in Settings.');
  let filters;
  const run = async (args, options = []) => (await exec('git', [...gitOptions, ...options, ...args], {
    cwd, env: gitEnv, encoding: 'utf8', timeout: 4000, maxBuffer: 850_000, windowsHide: true
  })).stdout;
  const filterOptions = () => filters ??= run(['config', '--null', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|process|smudge|required)$'])
    .catch(error => {
      if (error.code === 1) return '';
      throw error;
    }).then(output => [...new Set(output.split('\0').filter(Boolean))].flatMap(key => ['-c', key + (key.endsWith('.required') ? '=false' : '=')]))
    .catch(error => { filters = undefined; throw error; });

  return {
    name,
    watchFiles: [],
    async read() {
      if (!cwd) return { status: missing };
      try {
        const options = await filterOptions();
        const status = await run(['status', '--porcelain=v1', '--branch', '-z', '--untracked-files=normal',
          '--ignore-submodules=all', '--no-renames'], options);
        const records = status.split('\0').filter(Boolean);
        const branch = text(records.shift()?.slice(3), 200) || 'Unknown branch';
        const history = await run(['log', '-12', '-z', '--format=%h%x00%s%x00%cI']).catch(() => '');
        const fields = history.split('\0');
        const recent = [];
        for (let i = 0; i + 2 < fields.length; i += 3) {
          recent.push({ id: fields[i], title: text(redact(fields[i + 1]), 350), time: iso(fields[i + 2]), status: 'Commit' });
        }
        return { status: integration(name, 'connected', branch), git: {
          branch, count: records.length, recent, files: records.slice(0, 200).map(record => ({
            status: record.slice(0, 2), path: text(record.slice(3), 450)
          }))
        } };
      } catch {
        return { status: integration(name, 'unavailable', 'The configured repository could not be read.') };
      }
    },
    async diff(scope) {
      if (!cwd) return { text: '', message: missing.detail };
      try {
        const options = await filterOptions();
        const staged = scope === 'staged' ? ['--cached'] : [];
        const output = await run(['diff', ...staged, '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames',
          '--ignore-submodules=all', '--', '.', ':(exclude,glob)**/.env*',
          ':(exclude,glob)**/*credentials*', ':(exclude,glob)**/*secret*',
          ':(exclude,glob)**/*.pem', ':(exclude,glob)**/*.key', ':(exclude,glob)**/*.p12'], options);
        return { text: redact(output.slice(0, 75_000)), truncated: output.length > 75_000,
          message: output ? '' : 'There is no tracked diff in this view.' };
      } catch {
        return { text: '', message: 'The diff is unavailable or exceeds the preview limit.' };
      }
    }
  };
}

export function codexAdapter(project) {
  const file = project.codexStatusFile;
  const name = 'Codex';
  return {
    name, watchFiles: file ? [file] : [], cacheMs: 0,
    async read() {
      if (!file) return { status: integration(name, 'disconnected', 'Register a local status export in Settings.') };
      try {
        const result = await readJson(file, 32_000);
        if (!text(result.state)) throw new Error('Missing state');
        return { status: integration(name, 'connected', text(redact(result.state), 75)),
          codex: { summary: redact(text(result.summary, 500)), updatedAt: iso(result.updatedAt) } };
      } catch {
        return { status: integration(name, 'unavailable', 'The local status export is missing or invalid.') };
      }
    }
  };
}

export function trelloAdapter(project, { env = process.env, fetcher = fetch } = {}) {
  const name = 'Trello';
  const config = project.trello;
  const allowed = value => typeof value === 'string' && /^[\w.-]{16,256}$/.test(value);
  return {
    name, watchFiles: [], cacheMs: 30_000,
    async read() {
      const key = config && env[config.keyEnv];
      const token = config && env[config.tokenEnv];
      if (!config || !allowed(key) || !allowed(token)) {
        return { status: integration(name, 'disconnected', 'Configure a board and a read-scope token in Settings.') };
      }
      const get = async endpoint => {
        const response = await fetcher('https://api.trello.com/1/boards/' + config.boardId + endpoint, {
          method: 'GET', redirect: 'error', signal: AbortSignal.timeout(5000),
          headers: { Accept: 'application/json', Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"` }
        });
        if (!response.ok) throw new Error('Unavailable');
        const payload = await response.json();
        if (!Array.isArray(payload)) throw new Error('Invalid board response');
        return payload.slice(0, 100);
      };
      try {
        const [lists, cards] = await Promise.all([
          get('/lists/open?fields=name'), get('/cards/open?fields=name,idList,shortLink,dateLastActivity&limit=100')
        ]);
        const names = new Map(lists.map(list => [list.id, text(list.name, 100)]));
        const tasks = cards.filter(card => typeof card.name === 'string').map(card => ({
          id: text(card.id, 48), title: redact(text(card.name, 300)), status: redact(names.get(card.idList) || 'Open'),
          time: iso(card.dateLastActivity), source: name,
          url: /^[A-Za-z0-9]{8}$/.test(card.shortLink ?? '') ? 'https://trello.com/c/' + card.shortLink : ''
        }));
        return { status: integration(name, 'connected', tasks.length + ' open cards'), tasks };
      } catch {
        return { status: integration(name, 'unavailable', 'The configured board could not be read.') };
      }
    }
  };
}

export function systemAdapter(directory) {
  const name = 'System';
  let then = process.hrtime.bigint();
  let usage = process.cpuUsage();
  let cpuPercent = null;
  return {
    name, watchFiles: [],
    async read() {
      const now = process.hrtime.bigint();
      const elapsed = Number(now - then) / 1000;
      if (elapsed >= 100_000) {
        const used = process.cpuUsage(usage);
        cpuPercent = 100 * (used.user + used.system) / elapsed;
        usage = process.cpuUsage();
        then = now;
      }
      const disk = await statfs(directory).catch(() => null);
      return { status: integration(name, 'connected', platform() + ' · ' + arch()), resources: {
        cpuPercent, rssBytes: process.memoryUsage.rss(), memoryBytes: totalmem(), freeBytes: freemem(),
        load1: loadavg()[0], upSeconds: process.uptime(), diskFreeBytes: disk ? disk.bavail * disk.bsize : null
      } };
    }
  };
}
