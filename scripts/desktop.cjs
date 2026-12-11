const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const tools = path.join(root, '.tools');
const cargoHome = path.join(tools, 'cargo');
const cargoBin = path.join(cargoHome, 'bin');
const env = { ...process.env };
if (fs.existsSync(path.join(cargoBin, process.platform === 'win32' ? 'cargo.exe' : 'cargo'))) {
  env.CARGO_HOME = cargoHome;
  env.RUSTUP_HOME = path.join(tools, 'rustup');
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = cargoBin + path.delimiter + (env[pathKey] || '');
}

const [mode, ...args] = process.argv.slice(2);
const cargo = mode === 'cargo';
const executable = cargo ? (process.platform === 'win32' ? 'cargo.exe' : 'cargo') : process.execPath;
const parameters = cargo ? args : [require.resolve('@tauri-apps/cli/tauri.js'), ...(mode ? [mode, ...args] : [])];
const child = spawn(executable, parameters, { cwd: root, env, stdio: 'inherit', windowsHide: true });
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code) => { process.exitCode = code ?? 1; });
