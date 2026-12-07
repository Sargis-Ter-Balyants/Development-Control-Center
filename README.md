# Development Control Center

A local, read-only dashboard for development projects. It has a Node HTTP server, a small SQLite database for local authentication, and a browser UI with no runtime packages.

## Start

Use Node.js 24 or newer.

```sh
npm install
npm start
```

Open **http://127.0.0.1:38474**. In another terminal in this directory, generate a five-minute, single-use sign-in code.

```sh
npm run --silent login
npm test
```

The server runs in the foreground. Stop it with Ctrl+C. The default project opens with Git, Codex and Trello disconnected. Select **Release Notes Studio (Demo)** to preview labeled sample data independently of your projects.

## Register projects

Copy `examples/config.json` to `config.json` and edit the `projects` array. Restart after changing the project list. Each entry has a unique lowercase `id` and a display `name`. Use absolute paths or paths relative to the configuration file. `DCC_CONFIG` can point to a different configuration file and `DCC_PORT` can select another loopback port. Use the same configuration and state environment when starting the server and issuing sign-in codes.

| Optional field | What it enables |
| --- | --- |
| `repository` | Existing local Git worktree. Git changes includes file status, recent commits, staged and working tracked diffs. Use **Refresh** to rescan. |
| `snapshotFile` | A JSON document supplying tasks, activities, decisions, reviews, history, and evidence. See `examples/snapshot.json`. |
| `evidenceDirectory` | Directory for images referenced by that project's snapshot. Each evidence entry uses a unique lowercase `id`, a `title`, and an image `file` relative to this directory. PNG, JPEG and WebP up to 8 MiB are supported. |
| `codex.statusFile` | A local status export with `state`, optional `summary` and `updatedAt`. See `examples/codex-status.json`. The application displays that export without launching Codex or reading account files. |
| `trello` | A board ID or short link, plus environment variable names for a new API key and a token with read scope. The adapter reads up to 100 open cards. |

Example Trello configuration with placeholder environment variable names.

```json
{
  "boardId": "BOARD_ID",
  "keyEnv": "DCC_TRELLO_KEY",
  "tokenEnv": "DCC_TRELLO_READ_TOKEN"
}
```

Provide those values in the launching shell or your own secret manager. Use Trello's read scope when authorizing the token. The adapter sends credentials to Trello in the Authorization header. [Trello authorization](https://developer.atlassian.com/cloud/trello/guides/rest-api/authorization/) · [Trello boards API](https://developer.atlassian.com/cloud/trello/rest/api-group-boards/)

Project snapshots contain normalized summaries. Supply them from a tool you run independently or maintain them by hand. The app watches only configured snapshot and Codex status files while a real project is open. A browser reconnect or **Refresh** fetches current values. Git is read in place, and Trello reads are cached for 30 seconds. System readings are sampled on request.

## Integration interface

`lib/adapters.mjs` defines the independent Git, Codex, Trello and system readers. An adapter factory takes a project and returns `{ name, read(), watchFiles?, cacheMs? }`. The asynchronous reader returns a normalized `status` and optional data such as `tasks`, `git`, `codex` or `resources`. Git also provides `diff(scope)`. Additional factories can be passed through the `integrations` option in `createDashboard`. See `lib/project-data.mjs` for the interface in use.

## Local security and storage

The server binds to IPv4 loopback on `127.0.0.1`. The HTTP server checks Host and Origin, uses a strict HttpOnly session cookie, and checks a CSRF token for authenticated POST requests. Static and evidence routes are allowlisted. Use a trusted OS account and keep the server on loopback.

The SQLite database under `.local/` contains only new sign-in and session records. `DCC_STATE_DIR` optionally points to a dedicated private storage directory. Keep `config.json` and `.local/` local. The app reads only the workspace, snapshots and evidence you explicitly configure. Use summaries free of credentials and review a diff before sharing its contents.

There are no task execution, write integrations, automatic imports, account authentication flows or background services. Live Codex status requires an external exporter. Git previews omit untracked file bodies and known credential filenames. The panel shows only the first 200 status entries and bounds diff previews.

## Verification

`npm test` covers authorization, CSRF, project isolation, Git status and diff, file-driven events, evidence paths, disconnected and demo responses, and Trello against a mocked read-only API. Browser screenshots and measured process use are in [docs/VERIFICATION.md](docs/VERIFICATION.md).
