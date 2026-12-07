import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const idPattern = /^[a-z0-9][a-z0-9-]{0,47}$/;
const envName = /^[A-Z_][A-Z0-9_]*$/;

export async function readLimited(file, limit, noFollow = false) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | (noFollow ? constants.O_NOFOLLOW : 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw new Error('File is not a bounded regular file');
    const data = Buffer.alloc(info.size + 1);
    let size = 0;
    while (size < data.length) {
      const { bytesRead } = await handle.read(data, size, data.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== info.size) throw new Error('File changed while being read');
    return data.subarray(0, size);
  } finally {
    await handle.close();
  }
}

export async function readJson(file, limit = 512_000) {
  const data = JSON.parse((await readLimited(file, limit)).toString('utf8'));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected a JSON object');
  return data;
}

const field = (value, condition, name) => {
  if (value !== undefined && !condition(value)) throw new Error('Invalid configuration field: ' + name);
  return value;
};
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const object = value => value && typeof value === 'object' && !Array.isArray(value);

export async function loadConfig(env = process.env) {
  const filename = env.DCC_CONFIG ? resolve(env.DCC_CONFIG) : resolve(projectRoot, 'config.json');
  const directory = dirname(filename);
  let raw;
  try {
    raw = await readJson(filename, 128_000);
  } catch (error) {
    if (error.code !== 'ENOENT' || env.DCC_CONFIG) throw error;
    raw = { projects: [{ id: 'local', name: 'Local workspace' }] };
  }
  const port = env.DCC_PORT === undefined ? raw.port ?? 38474 : Number(env.DCC_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('Invalid localhost port');
  if (!Array.isArray(raw.projects) || raw.projects.length === 0 || raw.projects.length > 40) {
    throw new Error('Configure between one and 40 projects');
  }
  const ids = new Set(['demo']);
  const projects = raw.projects.map(project => {
    if (!object(project) || typeof project.id !== 'string' || !idPattern.test(project.id) || ids.has(project.id) ||
        !nonempty(project.name) || project.name.length > 100) throw new Error('Invalid or duplicate project ID or name');
    ids.add(project.id);
    const file = (value, name) => {
      if (field(value, nonempty, name) === undefined) return undefined;
      if (value.startsWith('~/')) throw new Error('Use an absolute or configuration-relative path for ' + name);
      return resolve(directory, value);
    };
    const codex = field(project.codex, object, 'codex');
    const trello = field(project.trello, object, 'trello');
    if (trello && ![trello.boardId, trello.keyEnv, trello.tokenEnv].every(value => typeof value === 'string')) {
      throw new Error('Trello requires boardId, keyEnv and tokenEnv');
    }
    if (trello && (!/^(?:[a-f\d]{24}|[A-Za-z\d]{8})$/i.test(trello.boardId) ||
        !envName.test(trello.keyEnv) || !envName.test(trello.tokenEnv))) throw new Error('Invalid Trello configuration');
    return {
      id: project.id, name: project.name.trim(), repository: file(project.repository, 'repository'),
      snapshotFile: file(project.snapshotFile, 'snapshotFile'),
      evidenceDirectory: file(project.evidenceDirectory, 'evidenceDirectory'),
      codexStatusFile: file(codex?.statusFile, 'codex.statusFile'),
      trello: trello && { boardId: trello.boardId, keyEnv: trello.keyEnv, tokenEnv: trello.tokenEnv }
    };
  });
  return { port, projects, stateDirectory: resolve(env.DCC_STATE_DIR ?? resolve(projectRoot, '.local')) };
}
