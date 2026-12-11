# AGENTS.md

This file provides guidance to AI coding agents working in this repository.

## Commands

- `npm install` - install renderer, Tauri CLI, and Playwright dependencies from `package-lock.json`.
- `npm run dev` - start Vite (`127.0.0.1:5173`) and the Tauri 2 desktop app together.
- `npm run dev:renderer` / `npm run preview` - serve only the React frontend; native APIs require Tauri.
- `npm run check` - run TypeScript type checking (`tsc --noEmit`).
- `npm run check:rust` - check the Rust backend (`cargo check`).
- `npm run test:rust` - run Rust unit and regression tests (`cargo test --lib`).
- `npm run test:logs` - verify frontend bounded log retention, CRLF handling, and immutable snapshots.
- `npm run test:native` - build the debug Tauri executable and run the end-to-end WebView2 + Rust smoke suite (`scripts/smoke-desktop.cjs`) in an isolated `.tools/native-smoke-*` workspace.
- `npm run build` - build the React renderer into `dist/`.
- `npm run docs:screenshots` - regenerate `docs/images/*.png` using installed Edge, Playwright, and `scripts/docs-screenshot-mock.js`.
- `npm run brand:assets` - regenerate Windows icon assets via `scripts/generate-brand-assets.ps1`.
- `npm run dist:win` - build the frontend and package the Windows NSIS installer into `src-tauri/target/release/bundle/nsis/`.

`scripts/desktop.cjs` prefers a project-local Rust toolchain in `.tools/` when present; otherwise it falls back to system Cargo.

## Architecture

This is a Windows-focused **Tauri 2 + Rust** desktop application with a **React 19 + TypeScript + Tailwind CSS v4** renderer for managing local front-end projects, running shortcut/build commands, editing `.env*` and front-end build config files (`vite.config.*`, `vue.config.*`, `next/nuxt.config.*`), managing local TCP/UDP ports, and exporting zipped `dist` releases.

### Bridge and shared contract

- `shared/types.ts` defines the TypeScript contract for projects, publish profiles, app settings, navigation server status, task state/log events, port records, and `DeployMasterApi`.
- `src/desktop.ts` registers Tauri event listeners (`task:update`, `task:log`, `system:stats`, `app:quit-state`, `app:drag-drop`) before React mounts and exposes `window.deployMaster`.
- `src-tauri/src/commands.rs` exposes a single `deploy_master` Tauri command and dispatches all API actions. Keep `commands.rs`, `src/desktop.ts`, `shared/types.ts`, and `scripts/docs-screenshot-mock.js` aligned whenever adding or changing IPC methods.

### Rust backend (`src-tauri/src/`)

- `lib.rs` initializes Tauri plugins, loads stores, tracks window visibility/minimization for idle throttling, forwards native folder drag-and-drop events (`app:drag-drop`), and coordinates graceful task cleanup on exit.
- `model.rs` defines camelCase models (`Project`, `Profile`, `Shortcut`, `AppSettings`) and legacy-record normalization (up to 8 shortcuts per project, per-profile custom naming rules, and sourcemap filtering).
- `store.rs` persists `projects.json` and `settings.json` atomically via `.json.tmp` replacement and migrates valid legacy Electron `projects.json` on first run.
- `projects.rs` inspects `package.json`, detects package managers (`pnpm`, `npm`, `yarn`, `bun`), marks missing directories without losing saved metadata, batch-scans workspace subfolders, validates `.env*` and build config filenames (rejecting symlinks/traversal), updates semver versions, and parses `.env` overrides (including inline comment stripping).
- `tasks.rs` and `process.rs` execute commands via `cmd.exe` attached to per-task Windows Job Objects for full descendant tree termination, batch IPC logs every 80 ms, detect active dev server ports (IPv4, IPv6, LAN), and write release archives atomically via `.partial` files (level 6 deflate with optional `*.map` exclusion).
- `output.rs` incrementally decodes UTF-8/GBK streams and strips ANSI escape sequences.
- `ports.rs` scans IPv4/IPv6 TCP listeners and UDP endpoints, maps descendant PIDs to managed tasks, and verifies socket ownership and process creation time before termination.
- `nav.rs` hosts the local dev navigation page with configurable port, automatic conflict fallback, and localhost-by-default binding (optional LAN `0.0.0.0` sharing).
- `system.rs` samples CPU and memory usage and pauses background IPC broadcasts while the main window is minimized or hidden.

### Renderer (`src/`)

- `src/hooks/useTheme.ts` synchronizes `[data-theme]` and `.dark` on `<html>` (paired with `@custom-variant dark` in `src/index.css`) and provides reactive dark-mode state for CodeMirror editors.
- `src/App.tsx` coordinates project list state, search/filter modes, FLIP group/project reordering, native drag-and-drop batch imports, settings persistence/migration, and task history.
- `src/components/TopBar.tsx`, `SettingsModal.tsx`, `RunAliasModal.tsx`, and `PortManager.tsx` encapsulate top-level controls and dialogs.
- `src/components/ProjectCard.tsx` manages per-project actions: 1-click shortcut execution (with optional Shift/icon run-note prompt and automatic dirty-draft saving), directory relocation for missing paths, version bumping, publish profile configuration, `EnvEditor.tsx`, and `BuildConfigEditor.tsx`.
- `src/components/TaskConsole.tsx` and `src/taskLogs.ts` keep bounded log buffers (500 lines / 64,000 chars) outside React state, refreshing only the selected task every 200 ms, with keyword log filtering, clipboard copy, elapsed duration, archive size, and quick port links.
