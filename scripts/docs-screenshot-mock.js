(() => {
  const sampleProjects = [
    {
      id: 'project-admin',
      rootPath: 'D:\\项目库\\示例项目\\数字居委后台管理端ADMIN',
      projectName: '数字居委后台管理端ADMIN',
      alias: 'ADMIN',
      version: '2.8.4',
      packageManager: 'pnpm',
      distDir: 'dist',
      releaseDir: 'dist-releases',
      buildCommand: 'pnpm build:prod',
      availableScripts: [
        { name: 'dev', label: '开发', command: 'pnpm dev' },
        { name: 'build', label: '构建', command: 'pnpm build' },
        { name: 'build:prod', label: 'build:prod', command: 'pnpm build:prod' },
        { name: 'preview', label: '预览', command: 'pnpm preview' },
      ],
      shortcuts: [
        { id: 'shortcut-admin-dev', label: '开发', command: 'pnpm dev' },
        { id: 'shortcut-admin-build', label: '构建', command: 'pnpm build' },
        { id: 'shortcut-admin-prod', label: '生产', command: 'pnpm build:prod' },
      ],
      updatedAt: '2026-04-07T13:08:00.000Z',
      lastPackagedAt: '2026-04-07T13:30:45.000Z',
      lastPackagePath:
        'D:\\项目库\\示例项目\\数字居委后台管理端ADMIN\\dist-releases\\ADMIN_2026年04月07日_21时30分45秒.zip',
    },
    {
      id: 'project-master',
      rootPath: 'D:\\项目库\\工具集\\quickPackTool',
      projectName: 'front-end-deploy-master',
      alias: 'EASY-BUILD',
      version: '1.0.0',
      packageManager: 'npm',
      distDir: 'dist',
      releaseDir: 'dist-releases',
      buildCommand: 'npm run build',
      availableScripts: [
        { name: 'dev', label: '开发', command: 'npm run dev' },
        { name: 'build', label: '构建', command: 'npm run build' },
        { name: 'dist:win', label: 'dist:win', command: 'npm run dist:win' },
      ],
      shortcuts: [
        { id: 'shortcut-master-dev', label: '开发', command: 'npm run dev' },
        { id: 'shortcut-master-build', label: '构建', command: 'npm run build' },
      ],
      updatedAt: '2026-04-07T12:18:00.000Z',
      lastPackagedAt: '2026-04-06T08:12:11.000Z',
      lastPackagePath:
        'D:\\项目库\\工具集\\quickPackTool\\dist-releases\\EASY-BUILD_2026年04月06日_16时12分11秒.zip',
    },
    {
      id: 'project-care',
      rootPath: 'D:\\项目库\\养老项目\\care-dashboard',
      projectName: '养老大屏展示端',
      alias: '',
      version: '0.9.7',
      packageManager: 'yarn',
      distDir: 'dist',
      releaseDir: 'dist-releases',
      buildCommand: 'yarn build',
      availableScripts: [
        { name: 'dev', label: '开发', command: 'yarn dev' },
        { name: 'build', label: '构建', command: 'yarn build' },
        { name: 'preview', label: '预览', command: 'yarn preview' },
      ],
      shortcuts: [
        { id: 'shortcut-care-dev', label: '开发', command: 'yarn dev' },
        { id: 'shortcut-care-build', label: '构建', command: 'yarn build' },
      ],
      updatedAt: '2026-04-07T09:12:00.000Z',
    },
  ];

  const envStore = {
    'project-admin': {
      '.env': '# 基础配置\nVITE_API_BASE=https://api.demo.local\nVITE_APP_NAME=ADMIN\n',
      '.env.production':
        '# 生产环境\nVITE_API_BASE=https://api.prod.example.com\nVITE_ENABLE_MOCK=false\n',
      '.env.staging':
        '# 预发布环境\nVITE_API_BASE=https://api.staging.example.com\nVITE_ENABLE_MOCK=false\n',
    },
    'project-master': {
      '.env': '# 工具配置\nVITE_ENABLE_TELEMETRY=false\nVITE_BRAND_NAME=Easy Build Master\n',
    },
    'project-care': {
      '.env': '# 大屏接口\nVITE_SCREEN_API=https://screen.example.com\n',
    },
  };

  const buildConfigStore = {
    'project-admin': {
      'vite.config.ts':
        "import { defineConfig } from 'vite';\n\nexport default defineConfig({\n  server: {\n    port: 5173,\n  },\n});\n",
    },
  };

  let mockSettings = {
    themePreference: 'light',
    editorOptions: [
      { id: 'vscode', label: 'VS Code', command: 'code' },
      { id: 'antigravity', label: 'Antigravity', command: 'antigravity' },
      { id: 'trae', label: 'Trae', command: 'trae' },
    ],
    globalNamingRule: '{displayName}_{profile}_{datetime}',
    shortcutAliases: ['本地联调', '预发验证'],
    navPort: 8000,
    navLanShare: false,
  };

  const navStatus = {
    configuredPort: 8000,
    activePort: 8000,
    lanShare: false,
    lanIp: '192.168.1.18',
    fallbackUsed: false,
  };

  const sampleTaskUpdates = [
    {
      id: 'task-running-dev',
      projectId: 'project-care',
      projectName: '养老大屏展示端',
      title: '养老大屏展示端 · 开发',
      kind: 'shortcut',
      status: 'running',
      command: 'yarn dev',
      startedAt: '2026-04-07T13:32:11.000Z',
      detectedPort: 5173,
      detectedUrl: 'http://localhost:5173',
    },
    {
      id: 'task-package-success',
      projectId: 'project-admin',
      projectName: 'ADMIN',
      title: 'ADMIN · 正式 发布',
      kind: 'package',
      status: 'success',
      command: 'pnpm build:prod',
      startedAt: '2026-04-07T13:28:02.000Z',
      endedAt: '2026-04-07T13:30:45.000Z',
      exitCode: 0,
      outputSize: 4281981,
      outputPath:
        'D:\\项目库\\示例项目\\数字居委后台管理端ADMIN\\dist-releases\\ADMIN_2026年04月07日_21时30分45秒.zip',
    },
  ];

  const sampleTaskLogs = [
    {
      taskId: 'task-running-dev',
      chunk: '正在启动开发服务...\n',
      stream: 'system',
      timestamp: '2026-04-07T13:32:11.000Z',
    },
    {
      taskId: 'task-running-dev',
      chunk: 'Local: http://127.0.0.1:5173/\n',
      stream: 'stdout',
      timestamp: '2026-04-07T13:32:13.000Z',
    },
    {
      taskId: 'task-package-success',
      chunk: '执行命令: pnpm build:prod\n',
      stream: 'system',
      timestamp: '2026-04-07T13:28:02.000Z',
    },
    {
      taskId: 'task-package-success',
      chunk: 'vite v8.0.5 building for production...\n',
      stream: 'stdout',
      timestamp: '2026-04-07T13:28:05.000Z',
    },
    {
      taskId: 'task-package-success',
      chunk: '等待构建产物目录: D:\\项目库\\示例项目\\数字居委后台管理端ADMIN\\dist\n',
      stream: 'system',
      timestamp: '2026-04-07T13:30:10.000Z',
    },
    {
      taskId: 'task-package-success',
      chunk: '压缩完成，共 4281981 字节\n',
      stream: 'system',
      timestamp: '2026-04-07T13:30:45.000Z',
    },
  ];

  const systemStats = {
    cpuUsage: 38.2,
    memoryUsed: 10.8 * 1024 * 1024 * 1024,
    memoryTotal: 32 * 1024 * 1024 * 1024,
    memoryUsage: 34.1,
    timestamp: '2026-04-07T13:30:45.000Z',
  };

  for (const project of sampleProjects) {
    project.groupName = '';
    project.platformLabel = '';
    project.editorId = 'vscode';
    project.editorCommand = 'code';
    project.activeProfileId = `${project.id}-production`;
    project.pathMissing = false;
    project.publishProfiles = [
      {
        id: project.activeProfileId,
        name: '正式',
        buildCommand: project.buildCommand,
        distDir: project.distDir,
        releaseDir: project.releaseDir,
        envFileName: '',
        namingRule: '{displayName}_{profile}_{datetime}',
        useCustomNamingRule: false,
        excludeSourcemaps: false,
        lastPackagedAt: project.lastPackagedAt,
        lastPackagePath: project.lastPackagePath,
      },
    ];
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function getSummaries(store, projectId) {
    const files = store[projectId] || {};
    return Object.keys(files).map((fileName, index) => ({
      fileName,
      size: new TextEncoder().encode(files[fileName] || '').length,
      updatedAt: new Date(Date.UTC(2026, 3, 7, 10, 15 + index, 10)).toISOString(),
    }));
  }

  window.deployMaster = {
    getAppVersion: async () => '1.1.0',
    onAppQuitState: () => () => {},
    onUpdateProgress: () => () => {},
    onDragDrop: () => () => {},
    checkForUpdates: async () => {},
    installUpdate: async () => {},
    getSettings: async () => ({
      settings: clone(mockSettings),
      persisted: false,
      navStatus: clone(navStatus),
    }),
    saveSettings: async (settings) => {
      mockSettings = clone(settings);
      return { settings: clone(mockSettings), navStatus: clone(navStatus) };
    },
    getNavStatus: async () => clone(navStatus),
    listProjects: async () => clone(sampleProjects),
    addProject: async () => null,
    scanWorkspaceProjects: async () => null,
    addProjectPaths: async () => ({
      addedCount: 0,
      updatedCount: 0,
      skippedCount: 0,
      projects: clone(sampleProjects),
    }),
    relocateProject: async () => null,
    updateProject: async (project) => clone(project),
    updateProjectVersion: async (projectId) =>
      clone(sampleProjects.find((project) => project.id === projectId) || sampleProjects[0]),
    refreshProject: async (projectId) =>
      clone(sampleProjects.find((project) => project.id === projectId) || sampleProjects[0]),
    removeProject: async () => undefined,
    reorderProjects: async (projectIds) => {
      const projectMap = new Map(sampleProjects.map((project) => [project.id, project]));
      return projectIds.map((projectId) => clone(projectMap.get(projectId))).filter(Boolean);
    },
    exportConfigFile: async () => null,
    importConfigFile: async () => null,
    listEnvFiles: async (projectId) => clone(getSummaries(envStore, projectId)),
    readEnvFile: async (projectId, fileName) => ({
      fileName,
      content: envStore[projectId]?.[fileName] || '',
    }),
    saveEnvFile: async (projectId, fileName, content) => {
      if (!envStore[projectId]) envStore[projectId] = {};
      envStore[projectId][fileName] = content;
      return {
        fileName,
        size: new TextEncoder().encode(content || '').length,
        updatedAt: new Date().toISOString(),
      };
    },
    deleteEnvFile: async () => {},
    listVueConfigFiles: async () => [],
    readVueConfigFile: async (_projectId, fileName) => ({ fileName, content: '' }),
    saveVueConfigFile: async (_projectId, fileName, content) => ({
      fileName,
      size: new TextEncoder().encode(content || '').length,
      updatedAt: new Date().toISOString(),
    }),
    deleteVueConfigFile: async () => {},
    listBuildConfigCandidates: async () => [
      'vite.config.ts',
      'vite.config.js',
      'vue.config.js',
      'vue.config.ts',
      'nuxt.config.ts',
      'next.config.mjs',
    ],
    getBuildConfigTemplate: async (fileName) => ({
      fileName,
      content: "import { defineConfig } from 'vite';\n\nexport default defineConfig({});\n",
    }),
    listBuildConfigFiles: async (projectId) => clone(getSummaries(buildConfigStore, projectId)),
    readBuildConfigFile: async (projectId, fileName) => ({
      fileName,
      content: buildConfigStore[projectId]?.[fileName] || '',
    }),
    saveBuildConfigFile: async (projectId, fileName, content) => {
      if (!buildConfigStore[projectId]) buildConfigStore[projectId] = {};
      buildConfigStore[projectId][fileName] = content;
      return {
        fileName,
        size: new TextEncoder().encode(content || '').length,
        updatedAt: new Date().toISOString(),
      };
    },
    deleteBuildConfigFile: async () => {},
    getSystemStats: async () => clone(systemStats),
    runShortcut: async () => ({ taskId: 'task-running-dev' }),
    packageProject: async () => ({ taskId: 'task-package-success' }),
    stopTask: async () => undefined,
    scanPorts: async () => [
      {
        protocol: 'TCP',
        address: '127.0.0.1',
        port: 5173,
        pid: 12864,
        processName: 'node.exe',
        processStartedAt: 'mock-dev',
        canStop: true,
        taskId: 'task-running-dev',
        taskTitle: '养老大屏展示端 · 开发',
      },
      {
        protocol: 'TCP',
        address: '127.0.0.1',
        port: 8000,
        pid: 14520,
        processName: 'easy-build-master.exe',
        processStartedAt: 'mock-app',
        canStop: false,
        blockedReason: '当前应用及其运行环境',
      },
      {
        protocol: 'UDP',
        address: '0.0.0.0',
        port: 5353,
        pid: 9040,
        processName: 'example.exe',
        processStartedAt: 'mock-external',
        canStop: true,
      },
    ],
    stopPortProcess: async () => undefined,
    openDevNavigation: async () => clone(navStatus),
    openUrl: async () => undefined,
    openPath: async () => undefined,
    openInEditor: async () => {},
    onSystemStats: (listener) => {
      const timer = setTimeout(() => listener(clone(systemStats)), 40);
      return () => clearTimeout(timer);
    },
    onTaskUpdate: (listener) => {
      const timers = sampleTaskUpdates.map((task, index) =>
        setTimeout(() => listener(clone(task)), 60 + index * 140),
      );
      return () => {
        timers.forEach((timer) => clearTimeout(timer));
      };
    },
    onTaskLog: (listener) => {
      const timers = sampleTaskLogs.map((log, index) =>
        setTimeout(() => listener(clone(log)), 80 + index * 90),
      );
      return () => {
        timers.forEach((timer) => clearTimeout(timer));
      };
    },
  };
})();
