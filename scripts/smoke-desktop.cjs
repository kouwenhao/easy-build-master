// Runs the real debug WebView/Rust bridge against a project-owned fixture.
// The app is hidden and its config and WebView storage are isolated in .tools.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await wait(100);
  }
  throw new Error(`等待超时：${label}`);
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function portOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => { socket.destroy(); resolve(false); });
  });
}

async function main() {
  if (process.platform !== 'win32') throw new Error('原生回归检查需要 Windows 和 WebView2。');
  const testDir = path.join(root, '.tools', `native-smoke-${Date.now()}`);
  const projectDir = path.join(testDir, '中文 project');
  const dataDir = path.join(testDir, 'app-data');
  const roaming = path.join(testDir, 'roaming');
  const legacy = path.join(roaming, 'Front-End Deploy Master');
  await fs.mkdir(projectDir, { recursive: true });
  await fs.mkdir(legacy, { recursive: true });
  await fs.writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
    name: 'native-smoke-fixture', version: '1.2.3', packageManager: 'npm@10.9.2',
    scripts: { dev: 'node server.cjs', build: 'node build.cjs' },
  }, null, 2));
  await fs.writeFile(path.join(projectDir, 'child.cjs'), `
const fs = require('node:fs');
const http = require('node:http');
const server = http.createServer((_, response) => response.end('ok'));
server.listen(0, '127.0.0.1', () => {
  fs.writeFileSync('child-port.txt', String(server.address().port));
  console.log('Local: http://localhost:' + server.address().port + '/ 中文日志');
});
`);
  await fs.writeFile(path.join(projectDir, 'server.cjs'), `
const { spawn } = require('node:child_process');
spawn(process.execPath, ['child.cjs'], { stdio: 'inherit' });
setInterval(() => {}, 1000);
`);
  await fs.writeFile(path.join(projectDir, 'build.cjs'), `
const fs = require('node:fs');
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/index.json', JSON.stringify({ environment: process.env.APP_RELEASE }));
console.log('构建完成');
`);
  await fs.writeFile(path.join(projectDir, '.env.production'), 'APP_RELEASE="原生验证"\n');
  const legacyConfig = JSON.stringify({ projects: [{ id: 'fixture', rootPath: projectDir,
    alias: '迁移项目', groupName: '原生检查', buildCommand: 'npm run build',
    distDir: 'dist', releaseDir: 'releases',
    envFileName: '.env.production', shortcuts: [{ id: 'dev', label: '开发', command: 'npm run dev' }],
  }] }, null, 2);
  await fs.writeFile(path.join(legacy, 'projects.json'), legacyConfig);

  const debugPort = await freePort();
  const navPort = await freePort();
  const app = spawn(path.join(root, 'src-tauri', 'target', 'debug', 'easy-build-master.exe'), [], {
    cwd: root, windowsHide: true,
    env: { ...process.env, APPDATA: roaming, EASY_BUILD_DATA_DIR: dataDir, EASY_BUILD_SMOKE_TEST: '1',
      EASY_BUILD_NAV_PORT: String(navPort),
      EASY_BUILD_DEBUG_PORT: String(debugPort),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-debugging-address=127.0.0.1` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let exited = false;
  let exitCode;
  app.stdout.on('data', (chunk) => { output += chunk; });
  app.stderr.on('data', (chunk) => { output += chunk; });
  app.on('exit', (code) => { exited = true; exitCode = code; });
  app.on('error', (error) => { output += error.message; exited = true; });
  let browser;
  let page;
  let external;
  try {
    await until(async () => {
      if (exited) throw new Error(`桌面程序提前退出：${output}`);
      return fetch(`http://127.0.0.1:${debugPort}/json/version`).then((response) => response.ok).catch(() => false);
    }, 'WebView2 调试连接');
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
    page = await until(async () => browser.contexts()[0]?.pages()[0], 'Tauri 页面');
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.waitForFunction(() => Boolean(window.deployMaster), { timeout: 30_000 });
    const call = (method, ...args) => page.evaluate(async ({ method, args }) => window.deployMaster[method](...args), { method, args });
    const projects = await call('listProjects');
    assert.equal(projects.length, 1);
    assert.equal(projects[0].alias, '迁移项目');
    assert.equal(projects[0].version, '1.2.3');
    assert.equal(projects[0].publishProfiles[0].envFileName, '.env.production');
    assert.equal(await fs.readFile(path.join(legacy, 'projects.json'), 'utf8'), legacyConfig);
    console.log('PASS: Electron 配置复制迁移与项目检查');

    await call('saveEnvFile', 'fixture', '.env.test', 'VITE_TEST=中文\n');
    assert.equal((await call('readEnvFile', 'fixture', '.env.test')).content, 'VITE_TEST=中文\n');
    await assert.rejects(() => call('readEnvFile', 'fixture', '../package.json'));
    await call('deleteEnvFile', 'fixture', '.env.test');
    await call('saveVueConfigFile', 'fixture', 'vue.config.js', 'module.exports = {};\n');
    assert.match((await call('readVueConfigFile', 'fixture', 'vue.config.js')).content, /module.exports/);
    await call('deleteVueConfigFile', 'fixture', 'vue.config.js');
    const viteTemplate = await call('getBuildConfigTemplate', 'vite.config.ts');
    await call('saveBuildConfigFile', 'fixture', 'vite.config.ts', viteTemplate.content);
    assert.equal((await call('listBuildConfigFiles', 'fixture')).length, 1);
    assert.match((await call('readBuildConfigFile', 'fixture', 'vite.config.ts')).content, /defineConfig/);
    await call('deleteBuildConfigFile', 'fixture', 'vite.config.ts');
    const settingsSnap = await call('getSettings');
    const savedSettings = await call('saveSettings', { ...settingsSnap.settings, themePreference: 'dark' });
    assert.equal(savedSettings.settings.themePreference, 'dark');
    assert.equal((await call('updateProjectVersion', 'fixture', 'patch')).version, '1.2.4');
    console.log('PASS: env / Vite & Vue 构建配置读写、全局设置落盘、文件名限制、版本修改');

    await page.evaluate(() => {
      window.nativeSmokeTasks = {};
      window.nativeSmokeLogs = [];
      window.deployMaster.onTaskUpdate((task) => { window.nativeSmokeTasks[task.id] = task; });
      window.deployMaster.onTaskLog((log) => { window.nativeSmokeLogs.push(log); });
    });
    const taskState = (id) => page.evaluate((id) => window.nativeSmokeTasks[id], id);
    const taskDone = (id) => until(async () => { const task = await taskState(id); return task && task.status !== 'running' ? task : null; }, '任务完成');
    const startServer = async () => {
      await fs.rm(path.join(projectDir, 'child-port.txt'), { force: true });
      const result = await call('runShortcut', 'fixture', 'dev', '检查进程树');
      const port = await until(async () => fs.readFile(path.join(projectDir, 'child-port.txt'), 'utf8').then(Number).catch(() => null), '子进程服务');
      assert.equal(await portOpen(port), true);
      return { taskId: result.taskId, port };
    };
    const running = await startServer();
    await until(async () => {
      const ports = await fetch(`http://127.0.0.1:${navPort}/api/ports`).then((r) => r.json());
      return ports.some((info) => info.taskId === running.taskId && info.port === running.port);
    }, '导航页端口识别');
    const navigation = await fetch(`http://127.0.0.1:${navPort}/`).then((response) => response.text());
    assert.match(navigation, /开发服务导航/);
    assert.ok(!navigation.includes('__LAN_IP_JSON__'));
    const scanned = await call('scanPorts');
    const managed = scanned.find((entry) => entry.protocol === 'TCP' && entry.port === running.port);
    assert.equal(managed?.taskId, running.taskId);
    assert.equal(managed?.canStop, true);
    const ownPort = scanned.find((entry) => entry.port === navPort && entry.pid === app.pid);
    assert.equal(ownPort?.canStop, false);
    await assert.rejects(() => call('stopPortProcess', ownPort), /当前应用|不允许/);
    await page.getByRole('button', { name: '打开端口管理', exact: true }).click();
    await page.getByLabel('筛选端口').fill(String(running.port));
    await page.getByRole('button', { name: '结束进程', exact: true }).click();
    await page.screenshot({ path: path.join(testDir, 'ports.png') });
    await page.getByRole('button', { name: '确认结束', exact: true }).click();
    assert.equal((await taskDone(running.taskId)).status, 'cancelled');
    await until(async () => !await portOpen(running.port), '停止孙进程');
    await page.getByText('没有匹配的端口占用', { exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭端口管理', exact: true }).click();
    const logs = await page.evaluate(() => window.nativeSmokeLogs.map((log) => log.chunk).join(''));
    assert.match(logs, /中文日志/);
    console.log('PASS: cmd / npm 命令、中文日志、导航服务、整棵进程树停止');

    let externalInfo;
    external = spawn(process.execPath, ['-e', `
      const net = require('node:net');
      const dgram = require('node:dgram');
      const info = {}; let ready = 0;
      function report(key, server) { info[key] = server.address().port; if (++ready === 4) console.log(JSON.stringify(info)); }
      const tcp4 = net.createServer(); tcp4.listen(0, '127.0.0.1', () => report('tcp4', tcp4));
      const tcp6 = net.createServer(); tcp6.listen(0, '::1', () => report('tcp6', tcp6));
      const udp4 = dgram.createSocket('udp4'); udp4.bind(0, '127.0.0.1', () => report('udp4', udp4));
      const udp6 = dgram.createSocket('udp6'); udp6.bind(0, '::1', () => report('udp6', udp6));
    `], { cwd: projectDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let externalOutput = '';
    external.stdout.on('data', (chunk) => {
      externalOutput += chunk;
      try { externalInfo = JSON.parse(externalOutput.trim()); } catch {}
    });
    await until(() => externalInfo, '隔离的外部 TCP / UDP 服务');
    const externalPorts = (await call('scanPorts')).filter((entry) => entry.pid === external.pid);
    for (const [key, protocol, address] of [['tcp4', 'TCP', '127.0.0.1'], ['tcp6', 'TCP', '::1'], ['udp4', 'UDP', '127.0.0.1'], ['udp6', 'UDP', '::1']]) {
      assert.ok(externalPorts.some((entry) => entry.port === externalInfo[key] && entry.protocol === protocol && entry.address === address));
    }
    const target = externalPorts.find((entry) => entry.port === externalInfo.tcp4 && entry.protocol === 'TCP');
    assert.equal(target.canStop, true);
    assert.equal(target.taskId, undefined);
    await assert.rejects(() => call('stopPortProcess', { ...target, processStartedAt: 'stale' }), /占用已变化|重新扫描/);
    assert.equal(await portOpen(externalInfo.tcp4), true);
    await call('stopPortProcess', target);
    await until(async () => !await portOpen(externalInfo.tcp4), '外部端口释放');
    assert.ok(!(await call('scanPorts')).some((entry) => entry.pid === external.pid));
    console.log('PASS: 端口面板、受保护进程、IPv4 / IPv6 TCP / UDP 扫描、过期记录拒绝和外部进程结束');

    const { taskId } = await call('packageProject', 'fixture', projects[0].activeProfileId, '{displayName}_{version}');
    const packaged = await taskDone(taskId);
    assert.equal(packaged.status, 'success', packaged.errorMessage);
    assert.match(packaged.outputPath, /迁移项目_1\.2\.4\.zip$/);
    assert.ok(packaged.outputSize > 0);
    assert.equal(JSON.parse(await fs.readFile(path.join(projectDir, 'dist', 'index.json'), 'utf8')).environment, '原生验证');
    assert.ok((await fs.stat(packaged.outputPath)).size > 0);
    const stats = await call('getSystemStats');
    assert.ok(stats.memoryTotal > 0);
    assert.equal(await call('getAppVersion'), '1.1.0');
    await assert.rejects(() => call('checkForUpdates'), /尚未配置/);
    await page.screenshot({ path: path.join(testDir, 'native.png') });
    console.log('PASS: env 注入、构建、ZIP 输出、系统状态、更新配置提示');

    await fs.writeFile(path.join(projectDir, 'background.cjs'), "setInterval(() => process.stdout.write('后台日志\\n'.repeat(200)), 20);\n");
    await fs.writeFile(path.join(projectDir, 'burst.cjs'), "process.stdout.write(Array.from({length:40000}, (_,i) => 'burst-line-' + i + '\\n').join('') + 'LATEST-MARKER\\n');\n");
    const currentProject = (await call('listProjects'))[0];
    currentProject.shortcuts.push({ id: 'background', label: '后台输出', command: 'node background.cjs' }, { id: 'burst', label: '大量日志', command: 'node burst.cjs' });
    await call('updateProject', currentProject);
    const quiet = await startServer();
    const backgrounds = [];
    for (let index = 0; index < 3; index += 1) backgrounds.push((await call('runShortcut', 'fixture', 'background')).taskId);
    await page.locator(`[data-task-id="${quiet.taskId}"]`).click();
    await wait(350);
    await page.evaluate(() => {
      window.logMutations = 0;
      window.logObserver = new MutationObserver(() => { window.logMutations += 1; });
      window.logObserver.observe(document.querySelector('[data-testid="task-log-output"]'), { childList: true, characterData: true, subtree: true });
    });
    await wait(700);
    const mutations = await page.evaluate(() => { window.logObserver.disconnect(); return window.logMutations; });
    assert.equal(mutations, 0, 'background-only output must not redraw the visible log console');
    for (const background of backgrounds) await call('stopTask', background);
    await call('stopTask', quiet.taskId);
    const burstTask = await call('runShortcut', 'fixture', 'burst');
    assert.equal((await taskDone(burstTask.taskId)).status, 'success');
    await until(async () => (await page.getByTestId('task-log-output').textContent()).includes('LATEST-MARKER'), '大量日志的最新输出');
    const renderedLogs = await page.getByTestId('task-log-output').textContent();
    assert.ok(renderedLogs.trimEnd().split('\n').length <= 500);
    assert.ok(renderedLogs.length <= 64000);
    assert.match(await page.getByTestId('log-limit-notice').textContent(), /较早的日志已隐藏/);
    assert.ok(!renderedLogs.includes('burst-line-0\n'));
    await page.screenshot({ path: path.join(testDir, 'bounded-logs.png') });
    console.log('PASS: 三个后台日志任务不重绘当前控制台，四万行输出只显示最新 500 行并保留末尾');

    const closing = await startServer();
    await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('deploy_master', { command: 'app:test-close', payload: {} })).catch(() => undefined);
    await until(() => exited, '退出清理');
    assert.equal(exitCode, 0, output);
    await until(async () => !await portOpen(closing.port), '退出后的子进程清理');
    assert.deepEqual(errors, []);
    console.log('PASS: 退出应用时清理运行中的进程树');
    console.log(`原生验证产物：${testDir}`);
  } finally {
    if (external && external.exitCode === null) external.kill();
    await fs.writeFile(path.join(testDir, 'app.log'), output);
    if (!exited && page) {
      await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('deploy_master', { command: 'app:test-close', payload: {} })).catch(() => undefined);
      await until(() => exited, '验证失败后的应用清理', 10_000).catch(() => undefined);
    }
    // This handle belongs exclusively to the isolated test process.
    if (!exited) app.kill();
    if (browser) await browser.close().catch(() => undefined);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
