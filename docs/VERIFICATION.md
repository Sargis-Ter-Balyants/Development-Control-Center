# Standalone verification

Verified on December 6, 2026 using Node v26.13.1 and Chromium 159 on an Apple Silicon Mac with 8 GiB of memory.

- The installed project passed `npm install`, the default `npm start` on 127.0.0.1:38474, one-time sign-in with `npm run --silent login`, and all 9 tests from `npm test`.
- A macOS sandbox blocked reads of the original project's checkout, bridge state and release directories, and Codex application-support data. The server also had outbound networking disabled. Startup, sign-in, disconnected integrations, and the demonstration project passed under those restrictions.
- Browser verification exercised the ten views, multiple registered projects, file-driven updates, sign-in and sign-out, activity filters, task search, working and staged diff previews, and screenshot comparison and zoom. No external browser requests or uncaught page errors occurred.
- Desktop and mobile layouts were visually inspected at 1440×1000 and 390×844. Seven views were also checked for horizontal document overflow at 320, 390, 768 and 1440 px. Axe found no WCAG 2 A/AA or WCAG 2.1 AA violations in the desktop overview, mobile overview and mobile evidence views.
- The installed files contain only standalone code, examples, synthetic demo images and verification artifacts. The project has its own local Git repository. The original checkout remained clean, and its Autopilot and continuous selection were verified stopped before and after extraction.

## Idle resource use

A signed-in browser displayed the disconnected project with one open event stream. Across 31 `ps` samples over 30.3 seconds, the Node server used **17.7–62.8 MiB RSS**. Sampled CPU was **0.0–0.4%**, and cumulative CPU time remained at **0.09 s** at the displayed precision. The measurements exclude Chromium and do not estimate load with large repositories or multiple active integrations. [Measurements](screenshots/measurements.json)

## Screenshots

- [Desktop overview with demo data](screenshots/desktop-demo.png)
- [Desktop review](screenshots/desktop-review.png)
- [Desktop disconnected state](screenshots/desktop-disconnected.png)
- [Mobile overview](screenshots/mobile-demo.png)
- [Mobile evidence](screenshots/mobile-evidence.png)

## Integration coverage

Git was verified against an independent fixture repository. The Trello adapter was verified with mocked HTTP responses. A live board requires an owner-provided read-scope credential. Codex displays an explicitly configured local status export, and no live Codex session was used. The browser checks used responsive viewports in Chromium.
