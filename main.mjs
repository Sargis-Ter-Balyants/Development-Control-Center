import { loadConfig } from './lib/config.mjs';
import { openAuth } from './lib/auth.mjs';
import { createDashboard } from './lib/server.mjs';

async function main() {
  const command = process.argv[2];
  if (command !== undefined && command !== 'login') throw new Error('Use npm start or npm run login.');
  const config = await loadConfig();
  const auth = openAuth(config.stateDirectory);
  if (command === 'login') {
    try { console.log(auth.code()); } finally { auth.close(); }
    return;
  }
  try {
    const app = await createDashboard(config, auth);
    console.log('Development Control Center is listening at ' + await app.listen());
    console.log('Generate your sign-in code with npm run --silent login.');
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      try { await app.close(); } finally { auth.close(); }
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
  } catch (error) {
    auth.close();
    throw error;
  }
}

main().catch(error => {
  console.error(error.code === 'EADDRINUSE' ? 'The localhost port is already in use. Set a different port in config.json.' : error.message);
  process.exitCode = 1;
});
