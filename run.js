// Launcher used by setup_linux.sh and setup_windows.bat.
//
//   node run.js                sets up what is missing, starts the app in the background, opens the
//                              control panel and ends, so the terminal can be closed
//   node run.js icon           the same, started from the OrionView icon
//   node run.js start          only starts the app; the Windows installer opens the browser itself
//   node run.js --background   the part that stays: runs the server and restarts it after an update.
//                              Its messages go to orionview.log

const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const { depsOk, installDeps } = require('./deps');
const { RESTART_CODE, applyUpdate, undoUpdate } = require('./updater');
const { addShortcut } = require('./shortcut');

const APP_DIR = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const BACKGROUND = '--background';
const LOG_FILE = path.join(APP_DIR, 'orionview.log');
const MAX_LOG_SIZE = 1024 * 1024;
const START_TIMEOUT = 2 * 60 * 1000;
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
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => console.log(`Open this address in your browser: ${url}`));
  child.unref();
}

// Runs the server as a separate process, so an update can replace files that are in use.
// Resolves to { started, code } when it stops.
function runServer(onStarted) {
  return new Promise((resolve) => {
    // Pipes, not 'inherit': on Windows the server would otherwise get a window of its own
    const child = spawn(process.execPath, [path.join(APP_DIR, 'server.js')], { cwd: APP_DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.pipe(process.stderr, { end: false });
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

const alreadyRunning = async () => {
  const port = await checkPort();
  if (port === 'other') throw new Error(`Port ${PORT} is being used by another program. Close that program and run this again.`);
  return port === 'ours';
};

// ---------- In the background: starts the server, and again after an update ----------

async function keepRunning() {
  if (await alreadyRunning()) return;
  let justUpdated = applyWaitingUpdate();
  await preparePackages();
  for (;;) {
    const { started, code } = await runServer(() => console.log('[OK]  OrionView is running'));
    if (code === RESTART_CODE) {
      justUpdated = applyWaitingUpdate();
    } else if (!started && justUpdated) {
      console.log('[!]   The new version did not start. Going back to the version before it...');
      undoUpdate();
      justUpdated = false;
    } else {
      if (code) throw new Error('OrionView stopped because of an error.');
      return console.log('[OK]  OrionView was closed');
    }
  }
}

// ---------- In the terminal: sets up, starts the background part, and leaves ----------

async function startInBackground() {
  const isNew = !fs.existsSync(LOG_FILE) || fs.statSync(LOG_FILE).size > MAX_LOG_SIZE;
  const log = fs.openSync(LOG_FILE, isNew ? 'w' : 'a');
  fs.writeSync(log, `\n---------- ${new Date().toLocaleString('en-GB')} ----------\n`);
  const from = fs.fstatSync(log).size;
  const child = spawn(process.execPath, [__filename, BACKGROUND], { cwd: APP_DIR, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  let stopped = false;
  child.on('error', () => { stopped = true; });
  child.on('exit', () => { stopped = true; });

  const giveUpAt = Date.now() + START_TIMEOUT;
  while ((await checkPort()) !== 'ours') {
    if (stopped || Date.now() > giveUpAt) {
      const messages = fs.readFileSync(LOG_FILE).subarray(from).toString().trim();
      throw new Error(`OrionView could not start. These messages are also in ${LOG_FILE}:\n${messages}`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  fs.closeSync(log);
}

async function launch() {
  if (await alreadyRunning()) {
    console.log('[OK]  The app is already running. Opening the control panel...');
  } else {
    await preparePackages(); // here, so the first download can be seen
    console.log('[OK]  App packages');
    await startInBackground();
    console.log('[OK]  OrionView is running');
  }
  const onlyStart = process.argv.includes('start');
  if (!onlyStart && !process.argv.includes('icon')) {
    try {
      const place = await addShortcut();
      if (place) console.log(`[OK]  Next time, open OrionView with its icon ${place}`);
    } catch (err) {
      console.log(`[!]   The OrionView icon could not be added: ${err.message.split('\n')[0]}`);
    }
  }
  if (onlyStart) return;
  openBrowser(CONTROL_URL);
  console.log('\nYou can close this window. To stop the app, choose Quit in the control panel.');
}

(process.argv.includes(BACKGROUND) ? keepRunning() : launch()).then(
  () => process.exit(),
  (err) => {
    console.error(`[X]   ${err.message}`);
    // The Windows installer has no window for messages, and sends the user to this file
    if (process.argv.includes('start')) fs.appendFileSync(LOG_FILE, `[X]   ${err.message}\n`);
    process.exit(1);
  }
);
