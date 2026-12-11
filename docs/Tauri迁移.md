# Tauri 迁移与发布

桌面运行时已改为 Tauri 2。React、TypeScript、Tailwind 和 CodeMirror 继续使用现有实现，`src/desktop.ts` 在 React 挂载前连接 Rust，并保留 `window.deployMaster` 接口。

## 开发与验证

开发机需要 Node.js 22.12+、Rust stable MSVC、Visual Studio C++ Build Tools、Windows SDK 和 WebView2。安装 Rust 可使用 [官方 rustup](https://rustup.rs/)。

```powershell
npm install
npm run dev
npm run check
npm run check:rust
npm run test:rust
npm run test:logs
npm run test:native
npm run docs:screenshots
npm run dist:win
```

`scripts/desktop.cjs` 优先使用项目内 `.tools/cargo` 和 `.tools/rustup`；不存在时使用系统 Rust。`.tools` 不提交到仓库，其他开发机应自行安装工具链。

`npm run build` 只构建前端。`npm run dist:win` 会构建前端、Rust 应用和 NSIS 安装包。输出位于 `src-tauri/target/release/bundle/nsis/`。

文档截图使用 Playwright 和已安装的 Edge，以模拟数据验证布局。它不验证原生文件对话框、进程管理或系统通知。

## 后端结构

| 文件 | 职责 |
| --- | --- |
| `src-tauri/src/lib.rs` | 应用启动、插件注册、退出清理 |
| `commands.rs` | 桌面 API 分发、对话框、配置导入导出、配置文件编辑 |
| `model.rs` / `store.rs` | 数据结构、旧记录兼容、`projects.json` 与 `settings.json` 原子持久化 |
| `projects.rs` | 项目检查、包管理器（含 bun）、目录扫描、版本修改、`.env` 与构建配置校验解析 |
| `tasks.rs` / `process.rs` | 命令、Windows 进程树、ZIP（等级 6 与可选 `.map` 过滤）、任务取消 |
| `output.rs` | 流式 UTF-8 / GBK 解码、ANSI 清理 |
| `system.rs` / `nav.rs` | CPU / 内存按需采样、可配置端口与局域网开关的开发导航页 |
| `ports.rs` | TCP / UDP 占用扫描、任务关联、进程身份核对与结束 |

任务通过 Windows `cmd.exe /D /S /C` 执行，沿用 UTF-8 代码页与用户的 shell 命令。每个任务使用 Windows Job Object 管理子进程树。日志以约 80 ms 为间隔合并推送。

ZIP 先写入唯一的 `.partial` 文件，成功后再替换目标文件；取消或失败会移除临时文件。导出目录不能位于压缩源目录内，压缩源中的符号链接会报错。

## 端口管理与日志显示

顶部连接图标打开“端口管理”。打开面板即扫描本机 TCP 监听端口和 UDP 占用，覆盖 IPv4 / IPv6；支持按端口、地址、PID、进程名和关联任务筛选，也可手动重新扫描。

点击“结束进程”并确认后，软件内启动的任务会停止整个任务进程树；外部进程会结束对应的占用进程。结束前重新核对端口归属和进程创建时间，避免误操作已经变化的占用记录。系统关键进程、软件自身及当前权限无法结束的进程会禁用结束操作。

每个任务的日志最多保留最近 500 行，并有 64,000 字符和 1,000 个流片段的上限；超出部分会移除并显示“较早的日志已隐藏”。当前任务的日志视图每 200 ms 批量更新，后台任务仅更新有界缓存，不触发当前日志区域重绘。Rust 也会限制每个 80 ms 日志批次的体积，避免大量输出持续挤占界面通信。此视图不提供完整历史日志归档。

## 旧数据

新配置路径为 `%APPDATA%/com.codex.frontenddeploymaster/projects.json`。首次启动时按以下顺序查找并复制旧配置：

1. `%APPDATA%/Front-End Deploy Master/projects.json`
2. `%APPDATA%/front-end-deploy-master/projects.json`
3. `%APPDATA%/Easy Build Master/projects.json`

只有新配置不存在时才执行迁移。旧文件始终保留；损坏的 JSON 会报告错误，不会静默重置。配置导入支持旧版导出的对象和直接包含项目的数组。

主题、编辑器列表、全局命名规则、运行别名历史位于旧版 Chromium localStorage，未自动迁移，需要重新设置。

## 自动更新

Electron 的 `latest.yml` 与 Tauri 更新协议不同，旧发布文件不能直接复用。普通开发与安装包构建不要求配置更新签名；未配置时，“检查更新”会明确显示配置缺失。

发布签名更新的步骤：

1. 使用 `npm run tauri -- signer generate -w <仓库外的私钥路径>` 生成密钥，安全保存私钥。
2. 将 `src-tauri/tauri.updater.example.json` 复制到本地发布配置文件，把 `pubkey` 替换成公钥文件内容，确认 GitHub 仓库地址。
3. 在发布环境设置 `TAURI_SIGNING_PRIVATE_KEY` 和需要时的 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。
4. 执行 `npm run dist:win -- --config <本地发布配置文件>`。
5. 向 GitHub Release 上传安装包、`.sig` 签名和 `latest.json`。可使用官方 [Tauri Action](https://github.com/tauri-apps/tauri-action) 生成发布元数据。

安装更新前会先停止运行中的任务并等待 ZIP 清理。配置格式和签名说明参见 [Tauri Updater 文档](https://v2.tauri.app/plugin/updater/)。

Tauri 的更新签名与 Windows Authenticode 代码签名是两个不同配置；面向公开分发时按既有发行要求配置安装包代码签名。
