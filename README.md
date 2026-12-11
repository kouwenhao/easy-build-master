# Front-End Deploy Master

Windows 桌面端前端项目管理与发布工具。  
用于统一管理本地前端项目、执行快捷命令、编辑 `.env` 文件，并将构建产物一键压缩为 zip 发布包。

**最新版本 v1.1.0** 采用 Tauri 2 + Rust，提供 Windows x64 安装包。
可在 [GitHub 发行页](https://github.com/kouwenhao/easy-build-master/releases/tag/v1.1.0) 下载，或 [从 Gitee 直接下载安装包](https://gitee.com/baolongge/easy-build/releases/download/v1.1.0/Front-End%20Deploy%20Master_1.1.0_x64-setup.exe)。版本变更见 [更新日志](./CHANGELOG.md)。

![应用总览](./docs/images/overview.png)

> 当前文档中的界面截图由内置模拟项目数据生成，便于稳定展示主要功能和交互布局。

## 核心能力

- 添加本地前端项目目录（支持单个选择、工作区父目录批量扫描或直接拖入文件夹），自动识别 `pnpm` / `npm` / `yarn` / `bun`
- 支持项目全局搜索与状态过滤（运行中 / 已打包 / 目录异常），目录移动后支持一键重新定位路径并保留原配置
- 支持项目别名、分组、端类型、多套发布方案（Build 命令、产物目录、导出目录、方案独立命名规则、可选过滤 `.map` 文件）
- 快捷指令支持最多 8 条（手动输入或从 `package.json scripts` 导入），左键一键直跑，也可按需附加运行备注
- 应用内实时查看任务日志、执行耗时与产物大小，支持日志关键字筛选、一键复制、清理已完成记录及停止命令
- 控制台仅保留最近 500 行日志；后台任务输出不会触发当前日志视图刷新，窗口最小化时自动休眠后台采样推送
- 顶部端口管理图标可扫描 TCP / UDP 占用，按端口、PID、进程名搜索并结束占用进程
- 点击顶部地球图标打开开发服务导航页（可在设置中自定义端口与局域网共享开关，端口冲突自动顺延）
- 一键构建并导出发布 zip（默认导出目录为 `dist-releases`）
- 支持读取与编辑项目根目录下的 `.env` / `.env.*` 及 `vite.config.*` / `vue.config.*` / `next.config.*` / `nuxt.config.*` 等构建配置
- 全局设置与项目配置统一落盘到应用数据目录，支持单个 JSON 完整备份导入与导出

## 界面预览

### 项目详情与快捷指令

![项目详情](./docs/images/project-detail.png)

### 环境变量编辑器

![环境变量编辑器](./docs/images/env-editor.png)

### 缩略项目栏

![缩略项目栏](./docs/images/compact-rail.png)

## 适用场景

- 同时维护多个前端项目，需要统一入口管理
- 经常执行 `dev`、`build`、`preview`、`test` 等命令
- 需要重复导出 `dist` 构建产物并打包为发布 zip
- 需要在发版前快速调整 `.env` 文件

## 技术栈

- Tauri 2 + Rust
- React
- Vite
- TypeScript
- Tailwind CSS
- Rust `zip`

## 开发环境要求

- Windows 10 / 11
- Node.js 22.12+
- Rust stable（MSVC 工具链）
- Visual Studio C++ Build Tools 与 Windows SDK
- Microsoft Edge WebView2 Runtime
- 项目本身所需包管理器：`pnpm` / `npm` / `yarn` / `bun`

## 本地调试运行

```bash
npm install
npm run dev
```

说明：

- 会同时启动 Vite 与 Tauri 桌面应用
- 修改前端界面文件通常可热更新
- 修改 `src-tauri/src/` 内的 Rust 文件后，Tauri 会重新编译并重启桌面应用
- 如果项目内存在 `.tools/cargo` 工具链，启动脚本会优先使用它，不需要修改全局 PATH

## 生产构建

```bash
npm run build
npm run dist:win
```

默认安装包输出目录：

```text
src-tauri/target/release/bundle/nsis/Front-End Deploy Master_1.1.0_x64-setup.exe
```

## 文档导航

- [项目介绍](./docs/项目介绍.md)
- [使用教程](./docs/使用教程.md)
- [Tauri 迁移与发布](./docs/Tauri迁移.md)

## 常用命令

```bash
npm run check
npm run build
npm run docs:screenshots
npm run dist:win
```

其中：

- `npm run check`：TypeScript 类型检查
- `npm run build`：构建前端产物
- `npm run docs:screenshots`：重新生成文档截图
- `npm run dist:win`：构建 Windows 安装包

## 数据存储

项目配置与全局偏好分别保存在 `%APPDATA%/com.codex.frontenddeploymaster/projects.json` 与 `settings.json` 中，配置导出功能会将两者合并备份到同一个 JSON 文件。通常包括：

- 项目路径
- 项目别名
- 构建配置
- 快捷指令
- 最近导出产物路径
- 项目排序结果

## 目录说明

```text
docs/               图文文档与截图
docs/images/        README / 教程截图
src-tauri/          Tauri 配置与 Rust 后端
src/desktop.ts      前端桌面 API 适配层
scripts/            桌面开发启动、原生回归测试与文档截图脚本
shared/             前后端共享类型
src/                React 前端界面
src-tauri/target/   Rust 编译产物与 Windows 安装包（忽略提交）
```

## 常见说明

### 修改 Rust 后端后如何生效？

`npm run dev` 会监听 Rust 源码并重新编译、启动桌面应用。`npm run dev:renderer` 和 `npm run preview` 只提供前端服务，本地文件与命令执行功能需要 Tauri 桌面环境。

### 为什么默认导出目录是 `dist-releases`？

如果压缩源目录是 `dist`，同时又把导出目录设置到 `dist` 内部，压缩输入与输出会发生重叠，容易造成压缩过程异常或卡住。  
默认使用 `dist-releases` 可以稳定避免这个问题。

## Electron 迁移说明

首次运行会检查旧版 `%APPDATA%/Front-End Deploy Master`、`front-end-deploy-master` 和 `Easy Build Master` 下的 `projects.json`，验证后复制到新数据目录。新目录已有配置时不会覆盖，旧版数据始终保留。也可以继续使用配置导入、导出功能。

旧版 Chromium localStorage 中的主题、编辑器列表、全局命名规则和运行别名历史不会自动迁移，需要在设置中重新配置。

v1.1.0 请从发行页下载安装包手动更新。配置应用内更新的步骤见 [Tauri 迁移与发布](./docs/Tauri迁移.md)。
