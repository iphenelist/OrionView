// Updates OrionView from the GitHub releases of the repository named in package.json:
//   "repository": "github:owner/name"
//
// 1. The server looks for a newer release and the control panel offers it.
// 2. "Update now" downloads it into the "update" folder and checks it. Nothing else changes yet.
// 3. The app restarts, and run.js puts the new files in place before starting the server.
//    The files it replaces are kept in "previous-version", and come back if the new version does not start.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const { depsOk, installDeps } = require('./deps');

const APP_DIR = __dirname;
const UPDATE_DIR = path.join(APP_DIR, 'update');
const NEW_DIR = path.join(UPDATE_DIR, 'app');
const READY_FILE = path.join(UPDATE_DIR, 'ready.json');
const BACKUP_DIR = path.join(APP_DIR, 'previous-version');
const RESTART_CODE = 75; // the server exits with this to be restarted by run.js

// Never touched by an update: what the user added, and what was downloaded for this computer
const KEEP = ['settings.json', 'public/uploads', 'presentations', 'runtime', 'libreoffice', 'node_modules', 'update', 'previous-version', '.git'];
const isKept = (rel) => KEEP.some((k) => rel === k || rel.startsWith(`${k}/`));

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const { version, repository } = readJson(path.join(APP_DIR, 'package.json'));
const repo = String(repository?.url || repository || '').match(/github(?:\.com\/|:)([\w-]+\/[\w.-]+?)(?:\.git)?$/)?.[1] || null;

// ---------- Looking for a new version ----------

let status = { version, supported: false, reason: null, available: null, notes: '', checkedAt: null, error: null };

function whyNot() {
  if (!repo) return 'Updates are not set up for this copy of OrionView yet.';
  if (fs.existsSync(path.join(APP_DIR, '.git'))) return 'This copy is a Git folder. Update it with git pull.';
  if (!process.send) return 'Start OrionView with the setup file to use updates.';
  return null;
}

const parts = (v) => v.split('.').map(Number);
function isNewer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, idx) => n !== y[idx]);
  return i !== -1 && x[i] > y[i];
}

async function checkForUpdate() {
  const reason = whyNot();
  status = { ...status, supported: !reason, reason, error: null };
  if (reason) return status;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OrionView' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok && res.status !== 404) throw new Error(`GitHub answered ${res.status}`);
    const release = res.ok ? await res.json() : {}; // 404: nothing released yet
    const found = /^v?(\d+\.\d+\.\d+)$/.exec(release.tag_name || '')?.[1];
    const newer = found && isNewer(found, version);
    status = { ...status, available: newer ? found : null, tag: release.tag_name, notes: newer ? String(release.body || '').slice(0, 5000) : '', checkedAt: Date.now() };
  } catch (err) {
    console.log(`[!]   Could not check for updates: ${err.cause?.code || err.message}`);
    status = { ...status, error: 'Could not check for updates. Check the internet connection.' };
  }
  return status;
}

// ---------- Downloading it ----------

function untar(file, dir) {
  // Windows has its own tar; one from another program may not understand C:\ paths
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  return new Promise((resolve, reject) => {
    execFile(tar, ['-xzf', file, '-C', dir, '--strip-components=1'], { windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

const sameFile = (a, b) => fs.existsSync(a) && fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));

// The packages in a lock file, without the app's own version number
function packagesIn(dir) {
  const { '': app, ...packages } = readJson(path.join(dir, 'package-lock.json')).packages;
  return JSON.stringify([app.dependencies, packages]);
}

let preparing = false;

async function prepareUpdate() {
  if (preparing) throw new Error('The update is already being downloaded.');
  preparing = true;
  try {
    const { available, tag } = await checkForUpdate();
    if (!available) throw new Error(status.reason || status.error || 'This is already the newest version.');
    console.log(`[...] Downloading OrionView ${available}...`);

    fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
    fs.mkdirSync(NEW_DIR, { recursive: true });
    const file = path.join(UPDATE_DIR, 'app.tar.gz');
    const res = await fetch(`https://github.com/${repo}/archive/refs/tags/${encodeURIComponent(tag)}.tar.gz`, { headers: { 'User-Agent': 'OrionView' } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
    await untar(file, NEW_DIR);

    const pkg = readJson(path.join(NEW_DIR, 'package.json'));
    if (pkg.name !== 'orionview' || !['server.js', 'run.js', 'public/control.html'].every((f) => fs.existsSync(path.join(NEW_DIR, f)))) {
      throw new Error('the download is not OrionView');
    }
    if (pkg.version !== available) throw new Error(`release ${tag} contains version ${pkg.version}`);

    // New packages are fetched and tried here, while the running app is still untouched
    if (packagesIn(NEW_DIR) !== packagesIn(APP_DIR)) {
      console.log('[...] Getting the packages for the new version...');
      if (!(await installDeps(NEW_DIR)) || !(await depsOk(NEW_DIR))) throw new Error('the packages could not be downloaded');
    }
    fs.writeFileSync(READY_FILE, JSON.stringify({ version: available }));
  } catch (err) {
    console.log(`[!]   The update was not installed: ${err.cause?.code || err.message}`);
    fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
    throw err;
  } finally {
    preparing = false;
  }
}

// ---------- Putting it in place (run.js, while the server is stopped) ----------

function listFiles(dir, base = '') {
  return fs.readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((entry) => {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (isKept(rel)) return [];
    if (entry.isDirectory()) return listFiles(dir, rel);
    return entry.isFile() ? [rel] : []; // links are not followed
  });
}

function putFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const temp = `${to}.new`;
  fs.copyFileSync(from, temp);
  fs.renameSync(temp, to); // whole files only, even if the power goes out
}

// Returns the new version, or null when no update was waiting
function applyUpdate() {
  if (!fs.existsSync(READY_FILE)) {
    fs.rmSync(UPDATE_DIR, { recursive: true, force: true }); // an unfinished download
    return null;
  }
  const next = readJson(READY_FILE).version;
  const changed = listFiles(NEW_DIR).filter((rel) => !sameFile(path.join(NEW_DIR, rel), path.join(APP_DIR, rel)));
  const added = changed.filter((rel) => !fs.existsSync(path.join(APP_DIR, rel)));
  const newPackages = fs.existsSync(path.join(NEW_DIR, 'node_modules'));

  fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
  fs.mkdirSync(BACKUP_DIR);
  fs.writeFileSync(path.join(BACKUP_DIR, 'update.json'), JSON.stringify({ from: version, to: next, added }, null, 2));
  try {
    for (const rel of changed) {
      if (!added.includes(rel)) {
        fs.mkdirSync(path.dirname(path.join(BACKUP_DIR, 'files', rel)), { recursive: true });
        fs.copyFileSync(path.join(APP_DIR, rel), path.join(BACKUP_DIR, 'files', rel));
      }
    }
    if (newPackages) {
      fs.renameSync(path.join(APP_DIR, 'node_modules'), path.join(BACKUP_DIR, 'node_modules'));
      fs.renameSync(path.join(NEW_DIR, 'node_modules'), path.join(APP_DIR, 'node_modules'));
    }
    for (const rel of changed) putFile(path.join(NEW_DIR, rel), path.join(APP_DIR, rel));
  } catch (err) {
    undoUpdate();
    throw err;
  } finally {
    fs.rmSync(UPDATE_DIR, { recursive: true, force: true });
  }
  return next;
}

function undoUpdate() {
  const { added } = readJson(path.join(BACKUP_DIR, 'update.json'));
  const files = path.join(BACKUP_DIR, 'files');
  if (fs.existsSync(files)) for (const rel of listFiles(files)) putFile(path.join(files, rel), path.join(APP_DIR, rel));
  for (const rel of added) fs.rmSync(path.join(APP_DIR, rel), { force: true });
  if (fs.existsSync(path.join(BACKUP_DIR, 'node_modules'))) {
    fs.rmSync(path.join(APP_DIR, 'node_modules'), { recursive: true, force: true });
    fs.renameSync(path.join(BACKUP_DIR, 'node_modules'), path.join(APP_DIR, 'node_modules'));
  }
}

module.exports = { version, RESTART_CODE, getStatus: () => status, checkForUpdate, prepareUpdate, applyUpdate, undoUpdate };
