// Runs the app from a temporary copy, so the tests never touch the user's own files.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');
const { once } = require('events');
const WebSocket = require('ws');

const APP_DIR = path.join(__dirname, '..');
const NOT_COPIED = ['.git', '.github', 'node_modules', 'runtime', 'libreoffice', 'settings.json', 'presentations', 'update', 'previous-version', 'bible.sqlite', 'test', path.join('public', 'uploads')];

let dir;
let port;
let server;

function copyApp() {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'orionview-test-'));
  fs.cpSync(APP_DIR, copy, { recursive: true, filter: (from) => !NOT_COPIED.includes(path.relative(APP_DIR, from)) });
  fs.symlinkSync(path.join(APP_DIR, 'node_modules'), path.join(copy, 'node_modules'), 'junction');
  return copy;
}

async function freePort() {
  const probe = net.createServer().listen(0);
  await once(probe, 'listening');
  const free = probe.address().port;
  probe.close();
  await once(probe, 'close');
  return free;
}

// Not fetch: it does not allow a different Host header, and it tidies up paths like /../
function request(url, { method = 'GET', headers = {}, host = '127.0.0.1', body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path: url, method, headers: { Host: `localhost:${port}`, ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text) }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

// Keeps every message, so none is missed between opening and reading
async function connect(role, options = {}) {
  const ws = new WebSocket(`ws://localhost:${port}/?role=${role}`, options);
  ws.messages = [];
  ws.on('message', (raw) => ws.messages.push(JSON.parse(raw)));
  await once(ws, 'open');
  return ws;
}

async function waitFor(check, what) {
  for (let i = 0; i < 100; i++) {
    const found = await check();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out: ${what}`);
}

before(async () => {
  dir = copyApp();
  port = await freePort();
  server = spawn(process.execPath, ['server.js'], { cwd: dir, env: { ...process.env, PORT: port }, stdio: ['ignore', 'ignore', 'inherit'] });
  await waitFor(() => request('/control.html').then(() => true, () => false), 'the server to start');
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  if (dir) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

test('the pages open', async () => {
  for (const page of ['/control.html', '/control.js', '/control.css', '/display', '/overlay.html']) {
    assert.equal((await request(page)).status, 200, page);
  }
});

test('Bible verses are found by English and Swahili book names', async () => {
  for (const book of ['John', 'Yohana']) {
    const verse = (await request(`/api/bible?book=${book}&chapter=3&verse=16`)).json();
    assert.match(verse.english_text, /God so loved the world/);
    assert.match(verse.swahili_text, /Mungu aliupenda ulimwengu/);
  }
  assert.equal((await request('/api/bible?book=John&chapter=99&verse=1')).status, 404);
});

test('songs are listed in both languages, with their words', async () => {
  for (const lang of ['en', 'sw']) {
    const songs = (await request(`/api/songs?lang=${lang}`)).json();
    assert.ok(songs.length > 100, `${lang}: ${songs.length} songs`);
    assert.ok(songs.every((s) => s.title && s.lyrics), lang);
    const numbers = songs.map((s) => parseInt(s.id.replace(/^\D+/, ''), 10));
    assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b), `${lang}: in the order of the song book`);
    if (lang === 'sw') assert.equal(songs[songs.findIndex((s) => s.id === 'n26') + 1].id, 'n26a');
  }
});

test('Tenzi za Rohoni is a song book of its own', async () => {
  const folder = path.join(dir, 'songs', 'tzr');
  fs.rmSync(folder, { recursive: true, force: true });
  assert.deepEqual((await request('/api/songs?lang=tzr')).json(), [], 'no folder, no songs');

  fs.mkdirSync(folder);
  for (const n of [10, 2]) fs.writeFileSync(path.join(folder, `t${n}.txt`), `${n}-Wimbo wa jaribio ${n}\n\nMstari wa kwanza`);
  const songs = (await request('/api/songs?lang=tzr')).json();
  assert.deepEqual(songs.map((s) => s.id), ['t2', 't10']);
  assert.deepEqual((await request('/api/songs/t2?lang=tzr')).json(), { title: 'Wimbo wa jaribio 2', lyrics: 'Mstari wa kwanza' });
  assert.equal((await request('/api/songs/t2?lang=sw')).status, 404);
});

test('what the control panel shows reaches the display, and only the control panel can send', async () => {
  const [control, display] = [await connect('control'), await connect('display')];
  const shown = (text) => display.messages.some((m) => m.action === 'SHOW' && m.text === text);

  display.send(JSON.stringify({ action: 'SHOW', text: 'from a display' }));
  await new Promise((r) => setTimeout(r, 200));
  control.send(JSON.stringify({ action: 'SHOW', text: 'from the control panel' }));

  await waitFor(() => shown('from the control panel'), 'the text to reach the display');
  assert.ok(!shown('from a display'));
  control.close();
  display.close();
});

test('other websites cannot use the app', async () => {
  const blocked = [{ Origin: 'https://example.com' }, { Host: `example.com:${port}` }];
  for (const headers of blocked) {
    assert.equal((await request('/api/songs', { headers })).status, 403);
    assert.equal((await request('/api/quit', { method: 'POST', headers })).status, 403);
    assert.equal((await request('/api/update', { method: 'POST', headers })).status, 403);
  }
  const ws = await connect('control', { origin: 'https://example.com' });
  const [code] = await once(ws, 'close');
  assert.equal(code, 1008);
});

const lanAddress = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal)?.address;

test('other devices can open the display but not the control panel', { skip: !lanAddress && 'no network' }, async () => {
  // A pretended Host must not help either
  for (const Host of [`${lanAddress}:${port}`, `localhost:${port}`]) {
    const options = { host: lanAddress, headers: { Host } };
    assert.equal((await request('/display', options)).status, 200);
    assert.equal((await request('/control.html', options)).status, 403);
    assert.equal((await request('/api/songs', options)).status, 403);
  }
});

test('the address shown for OBS opens the overlay', async () => {
  const { address } = (await request('/api/address')).json();
  assert.equal(address === null, !lanAddress);
  if (address) assert.equal((await request('/overlay.html', { host: address, headers: { Host: `${address}:${port}` } })).status, 200);
});

test('files outside the public folder cannot be read or deleted', async () => {
  for (const url of ['/../package.json', '/..%2fpackage.json', '/uploads/..%2f..%2fpackage.json', '/presentations/..%2f..%2fpackage.json/slides.svg']) {
    assert.doesNotMatch((await request(url)).text, /"orionview"/, url);
  }
  await request('/api/backgrounds/..%2f..%2fpackage.json', { method: 'DELETE' });
  await request('/api/presentations/..%2f..%2fsongs', { method: 'DELETE' });
  assert.ok(fs.existsSync(path.join(dir, 'package.json')));
  assert.ok(fs.existsSync(path.join(dir, 'songs')));
});

test('only pictures and videos can be added as backgrounds', async () => {
  const upload = (name, type) => {
    const body = `--x\r\nContent-Disposition: form-data; name="image"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\ntest\r\n--x--\r\n`;
    return request('/api/upload-bg', { method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': Buffer.byteLength(body) }, body });
  };
  assert.equal((await upload('page.html', 'text/html')).status, 400);
  const added = await upload('photo.png', 'image/png');
  assert.equal(added.status, 200);
  assert.equal((await request(added.json().url)).text, 'test');
});

test('an update replaces the app, keeps the user\'s files, and can be undone', () => {
  const copy = copyApp();
  try {
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true });
      fs.writeFileSync(path.join(copy, rel), text);
    };
    const read = (rel) => fs.readFileSync(path.join(copy, rel), 'utf8');
    const oldServer = read('server.js');
    write('settings.json', 'mine');
    write('public/uploads/bg-1.png', 'mine');
    write('update/app/server.js', 'new');
    write('update/app/added.js', 'new');
    write('update/app/settings.json', 'not mine');
    write('update/app/public/uploads/bg-1.png', 'not mine');
    write('update/ready.json', '{"version":"99.0.0"}');

    const updater = require(path.join(copy, 'updater.js'));
    assert.equal(updater.applyUpdate(), '99.0.0');
    assert.equal(read('server.js'), 'new');
    assert.equal(read('added.js'), 'new');
    assert.equal(read('settings.json'), 'mine');
    assert.equal(read('public/uploads/bg-1.png'), 'mine');

    updater.undoUpdate();
    assert.equal(read('server.js'), oldServer);
    assert.ok(!fs.existsSync(path.join(copy, 'added.js')));
    assert.equal(read('settings.json'), 'mine');
  } finally {
    fs.rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('the version is the same in package.json and package-lock.json', () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.join(APP_DIR, file), 'utf8'));
  assert.equal(read('package-lock.json').version, read('package.json').version);
});

// Last, because it stops the server
test('quitting empties the screens and stops the app', async () => {
  const [control, display] = [await connect('control'), await connect('display')];
  control.send(JSON.stringify({ action: 'SHOW', text: 'last words' }));
  await waitFor(() => display.messages.some((m) => m.text === 'last words'), 'the text to reach the display');
  display.messages.length = 0;

  const exited = server.exitCode === null ? once(server, 'exit') : [server.exitCode];
  assert.equal((await request('/api/quit', { method: 'POST' })).status, 200);
  assert.deepEqual((await exited)[0], 0);
  assert.deepEqual(display.messages.map((m) => m.action), ['HIDE', 'SET_BG']);
});
