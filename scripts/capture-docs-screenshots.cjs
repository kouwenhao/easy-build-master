const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const outputDir = process.env.DOCS_SCREENSHOTS_DIR
  ? path.resolve(process.env.DOCS_SCREENSHOTS_DIR) : path.join(rootDir, 'docs', 'images');

async function startServer() {
  const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2' };
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      const target = path.resolve(distDir, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      const relative = path.relative(distDir, target);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        response.writeHead(403).end(); return;
      }
      const content = await fs.readFile(target);
      response.writeHead(200, { 'Content-Type': mime[path.extname(target)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      response.end(content);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function main() {
  await fs.mkdir(outputDir, { recursive: true });
  const { server, url } = await startServer();
  let browser;
  try {
    // Use the installed Edge browser; no Electron or additional browser download.
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1760, height: 980 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message); });
    await page.addInitScript({ path: path.join(__dirname, 'docs-screenshot-mock.js') });
    await page.addInitScript(() => localStorage.setItem('front-end-deploy-master-theme', 'light'));
    await page.goto(url);
    await page.waitForTimeout(1000);
    if (errors.length) throw new Error(errors.join('; '));
    await page.locator('article').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(outputDir, 'overview.png') });

    await page.setViewportSize({ width: 1760, height: 1650 });
    const expand = page.locator('[aria-label="展开详情"]').first();
    if (await expand.count()) await expand.click();
    const article = page.locator('article').first();
    await article.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await article.screenshot({ path: path.join(outputDir, 'project-detail.png') });

    const envSection = page.locator('section').filter({ has: page.getByText('环境变量', { exact: true }) }).last();
    await envSection.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await envSection.screenshot({ path: path.join(outputDir, 'env-editor.png') });

    await page.setViewportSize({ width: 1760, height: 980 });
    await page.locator('[aria-label="隐藏项目列表"]').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(outputDir, 'compact-rail.png') });

    await page.locator('[aria-label="打开设置"]').click();
    await page.getByText('当前版本 v1.1.0', { exact: true }).waitFor();
    if (errors.length) throw new Error(`页面运行错误：${errors.join('; ')}`);
    console.log(`截图已保存：${outputDir}`);
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
