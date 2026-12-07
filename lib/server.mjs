import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { cookie, equals } from './auth.mjs';
import { createProjectData } from './project-data.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/dashboard.css', ['dashboard.css', 'text/css']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript']],
  ['/components.js', ['components.js', 'text/javascript']]
]);
const route = /^\/api\/projects\/([a-z0-9][a-z0-9-]{0,47})(?:\/(diff|refresh|events)|\/images\/([a-z0-9][a-z0-9-]{0,47}))?$/;
const browserPolicy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

async function body(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Expected JSON');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4096) {
      request.resume();
      throw new Error('Body too large');
    }
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
  return value;
}

export async function createDashboard(config, auth, services) {
  const data = createProjectData(config, services);
  const staticFiles = new Map(await Promise.all([...assets].map(async ([path, [file, type]]) => [
    path, { type, content: await readFile(new URL('../public/' + file, import.meta.url)) }
  ])));
  const streams = new Set();
  let attempts = 0;
  let resets = 0;

  const server = createServer({ requestTimeout: 15_000, headersTimeout: 9000, maxHeaderSize: 8192 }, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', browserPolicy);
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    const reply = (status, result, headers) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
      response.end(JSON.stringify(result));
    };
    const fail = (status, error) => reply(status, { error });
    const host = request.headers.host;
    const port = server.address()?.port;
    const origin = 'http://' + host;
    const post = request.method === 'POST';
    const loopback = request.socket.remoteAddress === '127.0.0.1';
    if (!loopback || !['127.0.0.1:' + port, 'localhost:' + port].includes(host) ||
        Object.keys(request.headers).some(name => name === 'forwarded' || name === 'x-real-ip' || name.startsWith('x-forwarded-')) ||
        (request.headers.origin && request.headers.origin !== origin) || (post && request.headers.origin !== origin) ||
        request.headers['sec-fetch-site'] === 'cross-site') return fail(403, 'Local same-origin access required.');
    if (!request.url?.startsWith('/') || request.url.startsWith('//')) return fail(400, 'Invalid route.');
    if (request.method !== 'GET' && !post) return fail(405, 'Method unavailable.');

    try {
      const url = new URL(request.url, origin);
      const path = url.pathname;
      const asset = staticFiles.get(path);
      if (asset && !post) {
        response.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
        return response.end(asset.content);
      }
      if (path === '/api/login' && post) {
        if (Date.now() >= resets) {
          attempts = 0;
          resets = Date.now() + 60_000;
        }
        if (++attempts > 12) return fail(429, 'Sign-in rate limit reached. Try again in a minute.');
        const value = auth.login((await body(request)).code);
        if (!value) return fail(401, 'Use a fresh sign-in code from the terminal.');
        attempts = 0;
        for (const client of streams) client.signOut();
        return reply(200, { signedIn: true }, { 'Set-Cookie': cookie(value) });
      }
      if (!path.startsWith('/api/')) return fail(404, 'Page unavailable.');
      const owner = auth.session(request.headers.cookie);
      if (!owner) return fail(401, 'Sign in to continue.');
      if (post && !equals(request.headers['x-csrf-token'], owner.csrf)) return fail(403, 'Request token is invalid.');
      if (path === '/api/session' && !post) return reply(200, { csrf: owner.csrf });
      if (path === '/api/logout' && post) {
        auth.logout(owner);
        for (const client of streams) client.signOut();
        return reply(200, { signedIn: false }, { 'Set-Cookie': cookie('') });
      }
      if (path === '/api/projects' && !post) return reply(200, { projects: data.projects });

      const match = route.exec(path);
      if (!match || !data.has(match[1])) return fail(404, 'Project or route unavailable.');
      const [, project, operation, image] = match;
      if (!post && image) {
        const evidence = await data.evidence(project, image).catch(() => null);
        if (!evidence) return fail(404, 'Image unavailable.');
        response.writeHead(200, { 'Content-Type': evidence.type });
        return response.end(evidence.data);
      }
      if (operation === 'refresh' && post) return reply(200, await data.snapshot(project, true));
      if (operation === 'diff' && !post) {
        const scope = url.searchParams.get('scope') ?? 'working';
        if (!['working', 'staged'].includes(scope)) return fail(400, 'Unknown diff scope.');
        return reply(200, await data.diff(project, scope));
      }
      if (operation === 'events' && !post) {
        if (streams.size >= 8) return fail(429, 'Too many open event streams.');
        response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
        const emit = (event, payload = {}) => {
          if (!response.destroyed && !response.write('event: ' + event + '\ndata: ' + JSON.stringify(payload) + '\n\n')) response.end();
        };
        const client = { signOut() { emit('signed-out'); response.end(); } };
        const close = data.subscribe(project, () => emit('change'));
        const pulse = setInterval(() => {
          if (!auth.session(request.headers.cookie)) return client.signOut();
          if (!response.write(': keepalive\n\n')) response.end();
        }, 25_000);
        pulse.unref();
        streams.add(client);
        response.on('close', () => { clearInterval(pulse); close(); streams.delete(client); });
        emit('ready');
        return;
      }
      if (!operation && !post) return reply(200, await data.snapshot(project));
      return fail(404, 'Route unavailable.');
    } catch {
      if (response.headersSent) return response.destroy();
      return fail(400, 'Request could not be processed.');
    }
  });

  return {
    server,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
      });
      return 'http://127.0.0.1:' + server.address().port;
    },
    close() {
      for (const client of streams) client.signOut();
      return new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  };
}
