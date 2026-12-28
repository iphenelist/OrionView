// Launcher used by setup_linux.sh and setup_windows.bat.
// Makes sure the app's packages work, starts the server and opens the control panel.
// Keeps watching the server, to restart it after an update.

const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { depsOk, installDeps } = require('./deps');
const { RESTART_CODE, applyUpdate, undoUpdate } = require('./updater');

const APP_DIR = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const CONTROL_URL = `http://localhost:${PORT}/control.html`;

// Resolves to 'free', 'ours' (this app is already running) or 'other'
function checkPort() {
  return new Promise((resolve) => {
    const req = http.get({ host: 'localhost', port: PORT, path: '/control.html', timeout: 3000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve(body.includes('<title>OrionView Control Panel</title>') ? 'ours' : 'other'));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => {
      const codes = [err.code, ...(err.errors || []).map((e) => e.code)];
      resolve(codes.includes('ECONNREFUSED') ? 'free' : 'other');
    });
  });
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]]
    : ['xdg-open', [url]];
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
  child.on('error', () => console.log(`Open this address in your browser: ${url}`));
  child.unref();
}

// Runs the server as a separate process, so an update can replace files that are in use.
// Resolves to { started, code } when it stops.
function runServer(onStarted) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(APP_DIR, 'server.js')], { cwd: APP_DIR, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
    let started = false;
    let stopped = false;
    const stop = () => child.kill();
    process.once('SIGTERM', stop);
    child.on('error', () => {});
    child.on('close', (code) => {
      stopped = true;
      process.off('SIGTERM', stop);
      resolve({ started, code });
    });
    (async () => {
      while (!stopped && !started) {
        started = (await checkPort()) === 'ours' && !stopped;
        if (!started) await new Promise((r) => setTimeout(r, 100));
      }
      if (started) onStarted();
    })();
  });
}

async function preparePackages() {
  if (await depsOk(APP_DIR)) return;
  // The packages normally ship inside the app folder; this only runs if they are missing or damaged
  console.log('[...] Installing app packages (needs internet, first run only)...');
  await installDeps(APP_DIR);
  if (!(await depsOk(APP_DIR))) throw new Error('The app packages could not be installed. Check the internet connection and run this again.');
}

// Puts a downloaded update in place. Returns true if there was one.
function applyWaitingUpdate() {
  try {
    const version = applyUpdate();
    if (version) console.log(`[OK]  Updated to OrionView ${version}`);
    return !!version;
  } catch (err) {
    console.log(`[!]   The update could not be installed, so nothing was changed: ${err.message}`);
    return false;
  }
}

async function main() {
  const port = await checkPort();
  if (port === 'other') throw new Error(`Port ${PORT} is being used by another program. Close that program and run this again.`);
  if (port === 'ours') {
    console.log('[OK]  The app is already running. Opening the control panel...');
    openBrowser(CONTROL_URL);
    return;
  }

  let justUpdated = applyWaitingUpdate();
  await preparePackages();
  console.log('[OK]  App packages');

  let browserOpened = false;
  for (;;) {
    const { started, code } = await runServer(() => {
      if (browserOpened) return console.log('[OK]  OrionView is running again');
      browserOpened = true;
      openBrowser(CONTROL_URL);
      console.log('\nKeep this window open while you use the app. Close it to stop the app.\n');
    });
    if (code === RESTART_CODE) {
      justUpdated = applyWaitingUpdate();
    } else if (!started && justUpdated) {
      console.log('[!]   The new version did not start. Going back to the version before it...');
      undoUpdate();
      justUpdated = false;
    } else {
      if (code) throw new Error('OrionView stopped because of an error.');
      return;
    }
  }
}

main().catch((err) => {
  console.error(`[X]   ${err.message}`);
  process.exit(1);
});
