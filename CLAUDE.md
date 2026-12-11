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

This is a Windows-focused Tauri 2 application with a React/TypeScript renderer. `electron/` contains the previous implementation and pre-migration local changes; it is not used by current scripts or installation bundles.

- `src/desktop.ts` registers native event listeners before React mounts and provides `window.deployMaster`. Keep its methods and `shared/types.ts` aligned with the Rust commands.
- `src-tauri/src/commands.rs` exposes a single `deploy_master` command and explicitly dispatches known API names. Filesystem and shell access stay in Rust.
- `src-tauri/src/model.rs` defines serializable camelCase models and legacy-record normalization.
- `src-tauri/src/store.rs` persists `projects.json` via temporary-file replacement. It copies valid legacy Electron configuration only when the new configuration does not exist, and never overwrites invalid JSON with defaults.
- `src-tauri/src/projects.rs` inspects package manifests, detects package managers, updates manifest versions, validates editable filenames, and parses profile env overrides.
- `src-tauri/src/tasks.rs` manages task state, batched logs, build/env/ZIP workflows and cancellation. Merge completion metadata with the latest saved project rather than replacing edits made during a build.
- `src-tauri/src/process.rs` runs commands via Windows cmd.exe and uses a Job Object per task to clean up descendants. Keep editor launchers independent of task jobs.
- `src-tauri/src/output.rs` incrementally decodes UTF-8/GBK and removes ANSI sequences.
- `src-tauri/src/system.rs` samples CPU and memory. `nav.rs` serves the existing LAN navigation page and active ports on port 8000.
- `src-tauri/src/ports.rs` scans Windows IPv4/IPv6 TCP listeners and UDP endpoints, maps descendant PIDs to managed tasks, and checks port ownership plus exact process creation time before termination. Keep system/application protections and stale-record rejection in the native layer.
- `src/components/PortManager.tsx` shows the searchable port list and a concrete confirmation before stopping the selected process.
- `src/taskLogs.ts` keeps at most 500 logical lines and 64,000 characters per task. Buffers stay outside React state; `TaskConsole` snapshots only the selected task every 200 ms. The Rust reader bounds each 80 ms IPC batch and marks dropped output. Do not restore whole-history rendering or per-background-task React state updates.
- `src-tauri/src/lib.rs` starts plugins/services and waits for task cleanup before application exit.
- Renderer state and components remain in `src/App.tsx` and `src/components/`. Styling remains in `src/index.css`.

## Validation and release

Run TypeScript checking and Rust tests for bridge/model changes. Use native smoke validation for command execution, cancellation, storage migration and event changes. Screenshot validation uses mock data and does not establish native behavior.

Native smoke testing is hidden and stores all fixtures, logs, application data and WebView data in a unique `.tools/native-smoke-*` directory. Test overrides and test-close command exist only in debug builds.

Tauri Updater requires a signing public key and Tauri release metadata. The default build has no update endpoint. Use `src-tauri/tauri.updater.example.json` as a release-config template and keep private keys outside the repository. See `docs/Tauri迁移.md`.

`dist/`, `.tools/`, `src-tauri/target/`, `src-tauri/gen/`, `node_modules/` and legacy release output directories are generated and ignored. Commit `src-tauri/Cargo.lock` for reproducible application builds.
