// Checks and installs the app's packages (node_modules). Used at start-up and by updates.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const DEPS_CHECK = "require('express');require('multer');require('ws');new (require('better-sqlite3'))(':memory:').close()";

function run(cmd, args, options) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true, ...options });
    child.stdout?.pipe(process.stdout, { end: false });
    child.stderr?.pipe(process.stderr, { end: false });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}

const depsOk = (dir) => run(process.execPath, ['-e', DEPS_CHECK], { cwd: dir, stdio: 'ignore' });

// Install scripts are skipped: better-sqlite3 ships ready-made binaries, so nothing has to be compiled.
function installDeps(dir) {
  const nodeDir = path.dirname(process.execPath);
  const npmCli = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), // Windows
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'), // Linux, macOS
  ].find((p) => fs.existsSync(p));
  const args = ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-update-notifier', '--loglevel=error'];
  // Without a terminal, 'inherit' would open a window on Windows
  const options = { cwd: dir, stdio: process.stdout.isTTY ? 'inherit' : ['ignore', 'pipe', 'pipe'] };
  return npmCli ? run(process.execPath, [npmCli, ...args], options) : run('npm', args, { ...options, shell: process.platform === 'win32' });
}

module.exports = { depsOk, installDeps };
