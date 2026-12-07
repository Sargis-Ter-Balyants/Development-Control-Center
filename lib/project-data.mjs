import { watch } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { codexAdapter, gitAdapter, integration, iso, redact, systemAdapter, text, trelloAdapter } from './adapters.mjs';
import { demo, demoProject, sampleDiff } from './demo.mjs';
import { idPattern, readJson, readLimited } from './config.mjs';

const rows = (value, limit = 100) => Array.isArray(value) ? value.slice(0, limit).filter(row => row && typeof row === 'object') : [];
const clean = (value, limit) => redact(text(value, limit));
const safeUrl = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash ? url.href : '';
  } catch { return ''; }
};
const entry = (value, index) => ({
  id: clean(value.id, 70) || String(index + 1), title: clean(value.title, 300) || 'Untitled',
  status: clean(value.status, 80), summary: clean(value.summary, 2000), time: iso(value.time),
  source: clean(value.source, 80), url: safeUrl(value.url)
});
const activity = value => ({
  time: iso(value.time), source: clean(value.source, 80) || 'Project',
  level: ['warning', 'error'].includes(value.level) ? value.level : 'info', message: clean(value.message, 1600)
});

function snapshotContent(raw) {
  const ids = new Set();
  const evidence = rows(raw.evidence, 30).flatMap(row => {
    if (typeof row.id !== 'string' || !idPattern.test(row.id) || ids.has(row.id) || typeof row.file !== 'string' || row.file.length > 300 ||
        isAbsolute(row.file) || row.file.split(/[\\/]/).some(part => !part || part === '..' || part.startsWith('.'))) return [];
    ids.add(row.id);
    return [{ ...entry(row), file: row.file }];
  });
  return {
    tasks: rows(raw.tasks).map(entry), decisions: rows(raw.decisions).map(entry),
    reviews: rows(raw.reviews, 30).map((row, i) => ({ ...entry(row, i), checks: rows(row.checks, 40).map(entry) })),
    history: rows(raw.history).map(entry), activity: rows(raw.activity, 160).map(activity), evidence
  };
}

async function localContent(project) {
  if (!project.snapshotFile) return { content: snapshotContent({}), status: 'disconnected' };
  try {
    return { content: snapshotContent(await readJson(project.snapshotFile)), status: 'connected' };
  } catch { return { content: snapshotContent({}), status: 'unavailable' }; }
}

function mediaType(data) {
  if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

function cached(adapter) {
  let result;
  let pending;
  let time = 0;
  return function refresh(force) {
    const age = Date.now() - time;
    if (pending) return pending;
    if (result && age < (adapter.cacheMs ?? (force ? 0 : 6000))) return result;
    pending = Promise.resolve().then(() => adapter.read()).catch(() => ({
      status: integration(adapter.name, 'unavailable', 'The integration could not be read.')
    })).then(value => {
      result = value;
      time = Date.now();
      return value;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

export function createProjectData(config, { integrations = [], ...services } = {}) {
  const system = systemAdapter(config.stateDirectory);
  const lookup = new Map(config.projects.map(project => {
    const git = gitAdapter(project);
    const adapters = [git, codexAdapter(project), trelloAdapter(project, services), ...integrations.map(create => create(project))];
    return [project.id, { project, git, adapters, reads: adapters.map(cached) }];
  }));
  const projects = [...lookup.values()].map(({ project: { id, name } }) => ({ id, name, demo: false })).concat(demoProject);
  const projectById = new Map(projects.map(project => [project.id, project]));

  return {
    projects,
    has: id => projectById.has(id),
    async snapshot(id, force = false) {
      const project = projectById.get(id);
      if (project.demo) return { project, ...demo, snapshotStatus: 'demo' };
      const registered = lookup.get(id);
      const [local, resources, ...results] = await Promise.all([
        localContent(registered.project), system.read(), ...registered.reads.map(read => read(force))
      ]);
      const { evidence, ...content } = local.content;
      return {
        project, ...content, snapshotStatus: local.status, resources: resources.resources,
        git: results.find(result => result.git)?.git ?? null, codex: results.find(result => result.codex)?.codex ?? null,
        integrations: results.map(result => result.status).concat(resources.status),
        tasks: content.tasks.concat(...results.map(result => result.tasks ?? [])).slice(0, 180),
        evidence: evidence.map(({ file, ...item }) => ({
          ...item, hasImage: Boolean(registered.project.evidenceDirectory)
        }))
      };
    },
    diff(id, scope) {
      if (id === 'demo') return { text: sampleDiff[scope], truncated: false };
      return lookup.get(id).git.diff(scope);
    },
    async evidence(id, image) {
      let file;
      if (id === 'demo') {
        if (!demo.evidence.some(item => item.id === image)) return null;
        file = new URL('../public/assets/' + image + '.png', import.meta.url);
      } else {
        const project = lookup.get(id).project;
        if (!project.evidenceDirectory) return null;
        const { content } = await localContent(project);
        const item = content.evidence.find(candidate => candidate.id === image);
        if (!item) return null;
        const root = await realpath(project.evidenceDirectory);
        file = await realpath(resolve(root, item.file));
        const fromRoot = relative(root, file);
        if (!fromRoot || fromRoot === '..' || fromRoot.startsWith('..' + sep) || isAbsolute(fromRoot)) return null;
      }
      const data = await readLimited(file, 8 * 1024 ** 2, true);
      const type = mediaType(data);
      return type ? { data, type } : null;
    },
    subscribe(id, changed) {
      if (id === 'demo') return () => {};
      const { project, adapters } = lookup.get(id);
      const grouped = new Map();
      for (const file of [project.snapshotFile, ...adapters.flatMap(adapter => adapter.watchFiles ?? [])].filter(Boolean)) {
        const directory = dirname(file);
        if (!grouped.has(directory)) grouped.set(directory, new Set());
        grouped.get(directory).add(basename(file));
      }
      const watchers = [];
      let delay;
      for (const [directory, names] of grouped) {
        try {
          const watcher = watch(directory, { persistent: false }, (event, filename) => {
            if (filename && !names.has(filename)) return;
            clearTimeout(delay);
            delay = setTimeout(changed, 250);
            delay.unref();
          });
          watcher.on('error', () => watcher.close());
          watchers.push(watcher);
        } catch {}
      }
      return () => {
        clearTimeout(delay);
        watchers.forEach(watcher => watcher.close());
      };
    }
  };
}
