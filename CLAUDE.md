# CLAUDE.md

## Commands

- `npm install` installs renderer, Tauri CLI and Playwright dependencies.
- `npm run dev` starts Vite on `127.0.0.1:5173` and the Tauri desktop app.
- `npm run dev:renderer` and `npm run preview` serve only the frontend; native APIs require Tauri.
- `npm run check` checks TypeScript.
- `npm run check:rust` checks the Rust backend.
- `npm run test:rust` runs Rust regression tests.
- `npm run test:logs` checks frontend log retention, newline handling and immutable snapshots.
- `npm run test:native` builds a debug app and runs the real WebView2/Rust workflow on Windows using isolated fixtures.
- `npm run build` builds the renderer into `dist/`.
- `npm run docs:screenshots` captures mock-data documentation screenshots with installed Edge and Playwright.
- `npm run brand:assets` regenerates Windows icon assets.
- `npm run dist:win` builds the Tauri NSIS installer into `src-tauri/target/release/bundle/nsis/`.

`scripts/desktop.cjs` prefers the project-local Rust toolchain in `.tools/` when present; otherwise it uses system Cargo. Windows development requires Rust stable MSVC, C++ Build Tools, Windows SDK and WebView2.

## Architecture

This is a Windows-focused Tauri 2 application with a React/TypeScript renderer.

- `src/desktop.ts` registers native event listeners (`task:update`, `task:log`, `system:stats`, `app:quit-state`, `app:drag-drop`) before React mounts and provides `window.deployMaster`. Keep its methods, `shared/types.ts`, and `scripts/docs-screenshot-mock.js` aligned with the Rust commands.
- `src-tauri/src/commands.rs` exposes a single `deploy_master` command and explicitly dispatches known API names. Filesystem and shell access stay in Rust.
- `src-tauri/src/model.rs` defines serializable camelCase models (`Project`, `Profile`, `AppSettings`) and legacy-record normalization.
- `src-tauri/src/store.rs` persists `projects.json` and `settings.json` via temporary-file replacement. It copies valid legacy Electron configuration only when the new configuration does not exist, and never overwrites invalid JSON with defaults.
- `src-tauri/src/projects.rs` inspects package manifests (`pnpm`, `npm`, `yarn`, `bun`), marks missing project paths without discarding metadata, batch-scans workspace subfolders, updates manifest versions, validates editable `.env*` and build config filenames (`vite.config.*`, `vue.config.*`, `next/nuxt.config.*`), and parses profile env overrides (stripping unquoted inline comments).
- `src-tauri/src/tasks.rs` manages task state, batched logs, port detection, build/env/ZIP workflows (deflate level 6, optional `*.map` exclusion) and cancellation. Merge completion metadata with the latest saved project rather than replacing edits made during a build.
- `src-tauri/src/process.rs` runs commands via Windows cmd.exe and uses a Job Object per task to clean up descendants. Keep editor launchers independent of task jobs.
- `src-tauri/src/output.rs` incrementally decodes UTF-8/GBK and removes ANSI sequences.
- `src-tauri/src/system.rs` samples CPU and memory, pausing background IPC emission while the window is minimized or hidden. `nav.rs` serves the dev navigation page on a configurable port (default 8000, automatic fallback on collision, localhost by default with optional LAN sharing).
- `src-tauri/src/ports.rs` scans Windows IPv4/IPv6 TCP listeners and UDP endpoints, maps descendant PIDs to managed tasks, and checks port ownership plus exact process creation time before termination. Keep system/application protections and stale-record rejection in the native layer.
- `src/taskLogs.ts` keeps at most 500 logical lines and 64,000 characters per task. Buffers stay outside React state; `TaskConsole` snapshots only the selected task every 200 ms. The Rust reader bounds each 80 ms IPC batch and marks dropped output. Do not restore whole-history rendering or per-background-task React state updates.
- `src-tauri/src/lib.rs` starts plugins/services, forwards native folder drag-and-drop events, and waits for task cleanup before application exit.
- Renderer state and modular components live in `src/App.tsx`, `src/hooks/useTheme.ts`, and `src/components/`. Styling and Tailwind v4 custom dark variant (`@custom-variant dark`) live in `src/index.css`.

## Validation and release

Run TypeScript checking and Rust tests for bridge/model changes. Use native smoke validation for command execution, cancellation, storage migration and event changes. Screenshot validation uses mock data and does not establish native behavior.

Native smoke testing is hidden and stores all fixtures, logs, application data and WebView data in a unique `.tools/native-smoke-*` directory. Test overrides and test-close command exist only in debug builds.

`.github/workflows/ci.yml` validates pushes/PRs, and `.github/workflows/release.yml` builds Windows NSIS releases (automatically enabling signed Tauri Updater artifacts when `TAURI_SIGNING_PUBLIC_KEY` and `TAURI_SIGNING_PRIVATE_KEY` secrets are configured). See `docs/Tauri迁移.md`.
