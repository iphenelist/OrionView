// Finds LibreOffice, which is needed to add PowerPoint files, and installs a private copy
// into the app's "libreoffice" folder when the computer has none.
//
// The private copy needs no administrator password and changes nothing else on the computer.
// Delete the "libreoffice" folder to remove it.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { once } = require('events');

const VERSION = '26.8.4';
const BUILD = '26.8.4.1'; // the same files, kept forever in the LibreOffice archive
const PACKAGES = {
  'win32-x64': { dir: 'win/x86_64', name: 'Win_x86-64.msi', size: 376360960, sha256: 'ee44cbdb322e78eb730ccc4f6a3363443f71918b8ac7970dd3297a44da4588db' },
  'win32-arm64': { dir: 'win/aarch64', name: 'Win_aarch64.msi', size: 362225664, sha256: '87def4bd1dd8ad78cd7db9e0e16e0ee0e0035232afbca424668279a959c1e1d0' },
  'linux-x64': { dir: 'deb/x86_64', name: 'Linux_x86-64_deb.tar.gz', size: 222768289, sha256: '85f94dd96f82406b84270e3818666ef3a906a5963105fcf4c8e7724d3e6bff75' },
  'linux-arm64': { dir: 'deb/aarch64', name: 'Linux_aarch64_deb.tar.gz', size: 210465428, sha256: '8e9b795a09cd27ada8c588e2427485b6fa69d2bd672a733f0811e798b949bc86' },
};
const SPACE_NEEDED = 3 * 1024 ** 3; // the download, the unpacked files and some room to work

const PRIVATE_DIR = path.join(__dirname, 'libreoffice');
const TEMP_DIR = path.join(__dirname, 'libreoffice.tmp');
const isWindows = process.platform === 'win32';

// null, or { state: 'downloading' | 'unpacking' | 'failed', percent }
let progress = null;

// ---------- Finding it ----------

// soffice.com is the Windows version that waits until the work is done
const PROGRAMS = isWindows ? ['soffice.com', 'soffice.exe'] : ['soffice'];
const inFolder = (dir) => PROGRAMS.map((p) => path.join(dir, 'program', p)).find((p) => fs.existsSync(p));

function findLibreOffice() {
  const own = inFolder(PRIVATE_DIR);
  if (own) return own;
  if (isWindows) {
    return [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432]
      .filter(Boolean).map((base) => inFolder(path.join(base, 'LibreOffice'))).find(Boolean) || null;
  }
  const candidates = ['/Applications/LibreOffice.app/Contents/MacOS/soffice'];
  for (const dir of [...(process.env.PATH || '').split(':'), '/usr/bin', '/usr/local/bin', '/snap/bin']) {
    if (dir) candidates.push(path.join(dir, 'soffice'), path.join(dir, 'libreoffice'));
  }
  return candidates.find((p) => fs.existsSync(p)) || null;
}

// ---------- Installing it ----------

function run(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, ...options }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

async function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// Continues a download that was interrupted, also after the app was closed
async function download(url, file, size) {
  let have = fs.existsSync(file) ? fs.statSync(file).size : 0;
  if (have >= size) return;
  const res = await fetch(url, have ? { headers: { Range: `bytes=${have}-` } } : {});
  if (!res.ok) throw new Error(`the server answered ${res.status}`);
  if (res.status !== 206) have = 0; // this server starts from the beginning

  const out = fs.createWriteStream(file, { flags: have ? 'a' : 'w' });
  const failed = once(out, 'error').then(([err]) => { throw err; });
  failed.catch(() => {});
  try {
    for await (const chunk of res.body) {
      if (!out.write(chunk)) await Promise.race([once(out, 'drain'), failed]);
      have += chunk.length;
      report('downloading', Math.floor((have / size) * 100));
    }
  } finally {
    out.end();
    await Promise.race([once(out, 'close'), failed]);
  }
  if (have < size) throw new Error('the connection was interrupted');
}

let lastPrinted = -1;
function report(state, percent = null) {
  progress = { state, percent };
  if (state === 'downloading' && percent !== lastPrinted && percent && percent % 10 === 0) {
    lastPrinted = percent;
    console.log(`[...] PowerPoint support: ${percent}% downloaded`);
  }
}

// Installers keep the program at different depths, so look for it
function findProgramFolder(dir, depth = 4) {
  if (inFolder(dir)) return dir;
  if (!depth) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const found = entry.isDirectory() && findProgramFolder(path.join(dir, entry.name), depth - 1);
    if (found) return found;
  }
  return null;
}

// A .deb is an "ar" archive. Copies its data.tar.* out, so no Debian tools are needed.
function extractDebData(deb, outDir) {
  const fd = fs.openSync(deb, 'r');
  try {
    const header = Buffer.alloc(60);
    for (let at = 8; fs.readSync(fd, header, 0, 60, at) === 60;) {
      const name = header.toString('latin1', 0, 16).trim().replace(/\/$/, '');
      const size = Number(header.toString('latin1', 48, 58));
      if (name.startsWith('data.tar')) {
        const data = Buffer.alloc(size);
        fs.readSync(fd, data, 0, size, at + 60);
        const file = path.join(outDir, name);
        fs.writeFileSync(file, data);
        return file;
      }
      at += 60 + size + (size % 2);
    }
  } finally {
    fs.closeSync(fd);
  }
  throw new Error('a package inside the download could not be read');
}

const NOT_NEEDED_RE = /-dict-|debian-menus|kde-integration|gnome-integration|firebird|postgresql|onlineupdate/;

async function unpack(file, dir) {
  if (isWindows) {
    // /a only copies the files out: nothing is installed and no administrator is needed
    await run('msiexec', [`/a "${file}" /qn TARGETDIR="${dir}"`], { windowsVerbatimArguments: true });
    // The Microsoft runtime files land in a separate folder. A normal install puts them in
    // Windows itself; here they go next to the program, so it starts on a fresh computer too.
    const folder = findProgramFolder(dir);
    const runtime = path.join(dir, 'System64');
    if (folder && fs.existsSync(runtime)) {
      for (const dll of fs.readdirSync(runtime)) {
        const target = path.join(folder, 'program', dll);
        if (!fs.existsSync(target)) fs.copyFileSync(path.join(runtime, dll), target);
      }
    }
    for (const extra of ['System', 'System64', 'help', path.basename(file)]) {
      fs.rmSync(path.join(dir, extra), { recursive: true, force: true });
    }
    return;
  }
  const debs = path.join(dir, 'debs');
  fs.mkdirSync(debs, { recursive: true });
  await run('tar', ['-xzf', file, '-C', debs, '--strip-components=2']);
  for (const name of fs.readdirSync(debs).filter((f) => f.endsWith('.deb') && !NOT_NEEDED_RE.test(f))) {
    const data = extractDebData(path.join(debs, name), debs);
    await run('tar', ['-xf', data, '-C', dir]);
    fs.rmSync(data);
  }
  fs.rmSync(debs, { recursive: true });
}

// Virus scanners can hold new files for a moment on Windows
async function move(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return fs.renameSync(from, to);
    } catch (err) {
      if (attempt === 10) throw err;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

function profileArg(name) {
  return `-env:UserInstallation=${require('url').pathToFileURL(path.join(os.tmpdir(), name)).href}`;
}

async function install(pkg) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
  const { bavail, bsize } = fs.statfsSync(TEMP_DIR);
  if (bavail * bsize < SPACE_NEEDED) throw new Error('at least 3 GB of free disk space is needed');

  const file = path.join(TEMP_DIR, `LibreOffice_${VERSION}_${pkg.name}`);
  const urls = [
    `https://download.documentfoundation.org/libreoffice/stable/${VERSION}/${pkg.dir}/LibreOffice_${VERSION}_${pkg.name}`,
    `https://downloadarchive.documentfoundation.org/libreoffice/old/${BUILD}/${pkg.dir}/LibreOffice_${BUILD}_${pkg.name}`,
  ];
  for (let attempt = 0; ; attempt++) {
    try {
      await download(urls[attempt % 2], file, pkg.size);
      break;
    } catch (err) {
      if (attempt === 5) throw new Error(`the download stopped (${err.cause?.code || err.message}). It continues the next time OrionView starts`);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }

  report('unpacking');
  console.log('[...] PowerPoint support: unpacking, this takes a minute...');
  if ((await sha256Of(file)) !== pkg.sha256) {
    fs.rmSync(file);
    throw new Error('the download was damaged. It starts again the next time OrionView starts');
  }
  const unpacked = path.join(TEMP_DIR, 'files');
  fs.rmSync(unpacked, { recursive: true, force: true });
  fs.mkdirSync(unpacked);
  await unpack(file, unpacked);

  const folder = findProgramFolder(unpacked);
  if (!folder) throw new Error('the program was not found in the download');
  // Make sure it really starts on this computer before using it
  await run(inFolder(folder), [profileArg('orionview-libreoffice-check'), '--headless', '--version'], { timeout: 120000 });

  fs.rmSync(PRIVATE_DIR, { recursive: true, force: true });
  await move(folder, PRIVATE_DIR);
  try {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true, maxRetries: 5 });
  } catch {} // only leftovers
}

// Runs in the background: the Bible and songs work while this goes on
async function ensureLibreOffice() {
  if (findLibreOffice()) return;
  const pkg = PACKAGES[`${process.platform}-${process.arch}`];
  if (!pkg) return; // the control panel shows where to download it
  progress = { state: 'downloading', percent: 0 };
  console.log(`[...] Setting up PowerPoint support (one time, about ${Math.round(pkg.size / 1e6)} MB). You can use the app while it downloads.`);
  try {
    await install(pkg);
    progress = null;
    console.log('[OK]  PowerPoint support is ready');
  } catch (err) {
    progress = { state: 'failed', percent: null };
    console.log(`[!]   PowerPoint support was not set up: ${err.message}. The Bible and songs still work.`);
  }
}

module.exports = { findLibreOffice, ensureLibreOffice, profileArg, setupProgress: () => progress };
