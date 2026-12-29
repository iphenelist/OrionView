const express = require('express');
const http = require('http');
const os = require('os');
const dgram = require('dgram');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { WebSocketServer } = require('ws');
const multer = require('multer');
const presentationRoutes = require('./presentations');
const { ensureLibreOffice } = require('./libreoffice');
const updater = require('./updater');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const DEFAULT_BG_DIR = path.join(__dirname, 'public', 'backgrounds'); // come with the app, cannot be deleted from it
const UPLOADS_DIR = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => {
      cb(null, `bg-${Date.now()}${path.extname(file.originalname)}`);
    },
  }),
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    cb(null, file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/'));
  },
});

const BG_EXT_RE = /\.(png|jpe?g|gif|webp|mp4|webm|mov|m4v)$/i;

const db = new Database(path.join(__dirname, 'bibles.sqlite'), { readonly: true });

const EN_DIR = path.join(__dirname, 'songs', 'en');
// Swahili song books: sw is Nyimbo za Kristo, tzr is Tenzi za Rohoni
const SW_DIRS = {
  sw: path.join(__dirname, 'songs', 'sw'),
  tzr: path.join(__dirname, 'songs', 'tzr'),
};
const songBook = (lang) => (Object.hasOwn(SW_DIRS, lang) ? lang : 'en');

const BOOKS = JSON.parse(fs.readFileSync(path.join(__dirname, 'books.json'), 'utf8'));
const SWAHILI_TO_ENGLISH = new Map(
  BOOKS.map((b) => [b.swahili.toLowerCase(), b.english])
);

// ---------- Access ----------
//
// Only this computer may control the app. Other devices can open the display pages, nothing else.

const LOOPBACK_RE = /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/;
const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const PUBLIC_PATH_RE = /^\/(display|overlay\.html|(uploads|backgrounds)\/[\w.-]+|assets\/[\w-]+\.(woff2|png)|presentations\/ppt-\d+\/slides\.svg)$/;

function isLocalControl(req) {
  const { host = '', origin } = req.headers;
  return (
    LOOPBACK_RE.test(req.socket.remoteAddress || '') &&
    LOCAL_HOST_RE.test(host) &&
    // Stops other websites open in the operator's browser from sending commands
    (!origin || origin === `http://${host}`)
  );
}

app.use((req, res, next) => {
  const isPublic = (req.method === 'GET' || req.method === 'HEAD') && PUBLIC_PATH_RE.test(req.path);
  if (isPublic || isLocalControl(req)) return next();
  res.status(403).send('The control panel can only be opened on the computer running the app, at http://localhost');
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Full-screen display for a projector or second monitor. Same page as the OBS overlay, on black.
app.get('/display', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlay.html'));
});

// ---------- Settings ----------

const SETTINGS_PATH = path.join(__dirname, 'settings.json');

function loadSettings() {
  try {
    return { obsEnabled: JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')).obsEnabled === true };
  } catch {
    return { obsEnabled: false };
  }
}

const settings = loadSettings();

// ---------- WebSocket ----------
//
// Each client connects with ?role=
//   control  the control panel, the only role whose messages are accepted
//   display  the display window, receives only
//   monitor  the live monitor inside the control panel, a display that is not counted as a screen
//   obs      the OBS overlay, receives only, and only while OBS is switched on

let lastBgImage = null;
let lastBgColor = null;
let lastBannerColor = null;
let liveSince = null; // when the screen went from empty to showing something
let lastShow = null; // SHOW payload currently on screen, replayed when a screen (re)connects

function sendTo(ws, payload) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

function broadcast(payload) {
  wss.clients.forEach((ws) => {
    if (ws.role === 'display' || ws.role === 'monitor' || (ws.role === 'obs' && settings.obsEnabled)) sendTo(ws, payload);
  });
}

// Bring one screen fully up to date (or blank it, for OBS while switched off).
function sendState(ws) {
  sendTo(ws, { action: 'VERSION', version: updater.version }); // screens reload themselves after an update
  if (ws.role === 'obs' && !settings.obsEnabled) {
    sendTo(ws, { action: 'HIDE' });
    sendTo(ws, { action: 'SET_BG', url: null });
    return;
  }
  sendTo(ws, lastBgColor ? { action: 'SET_BG', color: lastBgColor } : { action: 'SET_BG', url: lastBgImage });
  sendTo(ws, { action: 'SET_BANNER_COLOR', color: lastBannerColor });
  sendTo(ws, lastShow || { action: 'HIDE' });
}

function sendStatus() {
  liveSince = lastShow ? liveSince || Date.now() : null;
  const clients = [...wss.clients].filter((ws) => ws.readyState === ws.OPEN);
  const count = (role) => clients.filter((ws) => ws.role === role).length;
  const status = {
    action: 'STATUS',
    version: updater.version,
    obsEnabled: settings.obsEnabled,
    obsCount: count('obs'),
    displayCount: count('display'),
    live: lastShow,
    liveSince,
    bgUrl: lastBgImage,
    bgColor: lastBgColor,
    bannerColor: lastBannerColor,
  };
  clients.filter((ws) => ws.role === 'control').forEach((ws) => sendTo(ws, status));
}

function setObsEnabled(enabled) {
  settings.obsEnabled = enabled;
  try {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2));
  } catch (err) {
    console.error('Could not save settings:', err.message);
  }
  wss.clients.forEach((ws) => {
    if (ws.role === 'obs') sendState(ws);
  });
  sendStatus();
}

wss.on('connection', (ws, req) => {
  const role = new URLSearchParams(req.url.split('?')[1]).get('role');
  ws.role = ['control', 'display', 'monitor'].includes(role) ? role : 'obs';

  ws.on('error', (err) => console.error('WebSocket error:', err.message));
  if (ws.role === 'control' && !isLocalControl(req)) {
    ws.role = 'blocked';
    ws.close(1008, 'Control is only allowed on this computer');
    return;
  }
  ws.on('close', sendStatus);

  if (ws.role !== 'control') sendState(ws);
  sendStatus();

  ws.on('message', (raw) => {
    if (ws.role !== 'control') return;

    let payload;
    try {
      payload = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!payload) return;

    switch (payload.action) {
      case 'SET_OBS':
        setObsEnabled(payload.enabled === true);
        return;
      case 'SET_BG':
        lastBgColor = payload.color || null;
        lastBgImage = lastBgColor ? null : payload.url || null;
        break;
      case 'SET_BANNER_COLOR':
        lastBannerColor = payload.color || null;
        break;
      case 'SHOW':
        lastShow = payload;
        break;
      case 'HIDE':
        lastShow = null;
        break;
      default:
        return;
    }
    broadcast(payload);
    sendStatus();
  });
});

app.post('/api/upload-bg', upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No image uploaded' });
  }
  res.json({ url: `/uploads/${req.file.filename}` });
});

function listBackgrounds(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => BG_EXT_RE.test(f)).sort() : [];
}

// The user's own uploads first, newest at the top, then the default images
app.get('/api/backgrounds', (req, res) => {
  res.json([
    ...listBackgrounds(UPLOADS_DIR).reverse().map((f) => `/uploads/${f}`),
    ...listBackgrounds(DEFAULT_BG_DIR).map((f) => `/backgrounds/${f}`),
  ]);
});

app.delete('/api/backgrounds/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  if (!/^bg-\d+\.(png|jpe?g|gif|webp|mp4|webm|mov|m4v)$/i.test(filename)) {
    return res.status(400).json({ error: 'Invalid filename' });
  }

  const filePath = path.join(UPLOADS_DIR, filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Background not found' });
  }

  fs.unlinkSync(filePath);

  const deletedUrl = `/uploads/${filename}`;
  if (lastBgImage === deletedUrl) {
    lastBgImage = null;
    broadcast({ action: 'SET_BG', url: null });
    sendStatus();
  }

  res.json({ ok: true });
});

// ---------- Presentations ----------

app.use(presentationRoutes((id) => {
  if (lastShow?.slides?.id !== id) return;
  lastShow = null;
  broadcast({ action: 'HIDE' });
  sendStatus();
}));

// ---------- Updates ----------

app.get('/api/update', (req, res) => res.json(updater.getStatus()));
app.post('/api/update/check', async (req, res) => res.json(await updater.checkForUpdate()));

app.post('/api/update', async (req, res) => {
  const busy = () => lastShow && res.status(409).json({ error: 'Something is on the screen. Clear the screen, then update.' });
  if (busy()) return;
  try {
    await updater.prepareUpdate();
  } catch (err) {
    return res.status(500).json({ error: `The update was not installed: ${err.message}` });
  }
  if (busy()) return; // went live during the download; the update is put in place at the next start
  res.json({ ok: true });
  setTimeout(() => process.exit(updater.RESTART_CODE), 500); // run.js installs it and starts the app again
});

// ---------- Network address ----------

// The address of this computer on the network, or null when it has none.
// A computer can have several (virtual machines, Docker), so ask the system which one it uses to
// reach other computers. Connecting a UDP socket only looks up the route: nothing is sent.
function networkAddress() {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    // Without internet there may be no such route, so take the first real network
    const first = () => Object.values(os.networkInterfaces()).flat()
      .find((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))?.address || null;
    socket.connect(53, '1.1.1.1', (err) => {
      resolve(err ? first() : socket.address().address);
      socket.close();
    });
  });
}

app.get('/api/address', async (req, res) => res.json({ address: await networkAddress() }));

// ---------- Quit ----------

app.post('/api/quit', (req, res) => {
  res.json({ ok: true });
  // The projector and OBS keep showing the last thing they got, so empty them first
  lastShow = null;
  broadcast({ action: 'HIDE' });
  broadcast({ action: 'SET_BG', url: null });
  sendStatus();
  setTimeout(() => process.exit(), 500);
});

// ---------- Bible API ----------

function findBook(name) {
  if (!name) return null;
  let needle = name.trim().toLowerCase();

  // Swahili name -> canonical English title, so lookups work regardless of language
  if (SWAHILI_TO_ENGLISH.has(needle)) {
    needle = SWAHILI_TO_ENGLISH.get(needle).toLowerCase();
  }

  return db
    .prepare(
      'SELECT * FROM books WHERE LOWER(title) = ? OR LOWER(short_title) = ? LIMIT 1'
    )
    .get(needle, needle) ||
    db
      .prepare('SELECT * FROM books WHERE LOWER(title) LIKE ? LIMIT 1')
      .get(`%${needle}%`);
}

app.get('/api/books', (req, res) => {
  res.json(BOOKS);
});

app.get('/api/bible', (req, res) => {
  const { book, chapter, verse } = req.query;
  if (!book || !chapter || !verse) {
    return res.status(400).json({ error: 'book, chapter and verse are required' });
  }

  const bookRow = findBook(String(book));
  if (!bookRow) {
    return res.status(404).json({ error: `Book "${book}" not found` });
  }

  const row = db
    .prepare(
      'SELECT english, swahili FROM verses WHERE book_id = ? AND chapter = ? AND verse = ?'
    )
    .get(bookRow.id, Number(chapter), Number(verse));

  if (!row) {
    return res.status(404).json({ error: 'Verse not found' });
  }

  res.json({
    book: bookRow.title,
    book_swahili: bookRow.swahili,
    chapter: Number(chapter),
    verse: Number(verse),
    english_text: row.english,
    swahili_text: row.swahili,
  });
});

app.get('/api/bible/chapter', (req, res) => {
  const { book, chapter } = req.query;
  if (!book || !chapter) {
    return res.status(400).json({ error: 'book and chapter are required' });
  }

  const bookRow = findBook(String(book));
  if (!bookRow) {
    return res.status(404).json({ error: `Book "${book}" not found` });
  }

  const rows = db
    .prepare(
      'SELECT verse, english, swahili FROM verses WHERE book_id = ? AND chapter = ? ORDER BY verse'
    )
    .all(bookRow.id, Number(chapter));

  if (!rows.length) {
    return res.status(404).json({ error: 'Chapter not found' });
  }

  res.json({
    book: bookRow.title,
    book_swahili: bookRow.swahili,
    chapter: Number(chapter),
    verses: rows.map((row) => ({
      verse: row.verse,
      english_text: row.english,
      swahili_text: row.swahili,
    })),
  });
});

// ---------- Songs API ----------

function loadEnglishMeta() {
  const metaPath = path.join(EN_DIR, 'meta.json');
  if (!fs.existsSync(metaPath)) return {};
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    return meta.songs || {};
  } catch {
    return {};
  }
}

const englishSongPath = (id) => path.join(EN_DIR, `${String(id).padStart(3, '0')}.md`);

// In the order of the song book: 2 before 10, and 26a right after 26
const byNumber = (a, b) => a.id.localeCompare(b.id, 'en', { numeric: true });

function englishSongList() {
  const songs = loadEnglishMeta();
  return Object.entries(songs)
    .map(([id, title]) => {
      const filePath = englishSongPath(id);
      const lyrics = fs.existsSync(filePath) ? stripHeaderBlock(fs.readFileSync(filePath, 'utf8')) : '';
      return { id, title: title.trim(), lyrics };
    })
    .sort(byNumber);
}

function swahiliTitleFromFirstLine(line) {
  return line.replace(/^﻿/, '').replace(/^\d+\s*[-–]\s*/, '').trim();
}

const SW_EXT_RE = /\.(txt|md)$/;

function swahiliSongPath(dir, id) {
  if (!/^[\w-]+$/.test(id)) return null;
  return ['.txt', '.md'].map((ext) => path.join(dir, id + ext)).find((p) => fs.existsSync(p)) || null;
}

function swahiliSongList(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => SW_EXT_RE.test(f));
  const list = [];
  for (const file of files) {
    const content = fs.readFileSync(path.join(dir, file), 'utf8');
    const firstLine = content.split('\n')[0] || '';
    const title = swahiliTitleFromFirstLine(firstLine);
    if (!title) continue;
    list.push({ id: file.replace(SW_EXT_RE, ''), title, lyrics: stripHeaderBlock(content) });
  }
  return list.sort(byNumber);
}

// Lyrics are included so the control panel can search the words inside songs
app.get('/api/songs', (req, res) => {
  const book = songBook(req.query.lang);
  res.json(book === 'en' ? englishSongList() : swahiliSongList(SW_DIRS[book]));
});

function stripHeaderBlock(content) {
  const lines = content.replace(/^﻿/, '').split('\n');
  let i = 0;
  while (i < lines.length && lines[i].trim() !== '') i++;
  while (i < lines.length && lines[i].trim() === '') i++;
  return lines.slice(i).join('\n').trim();
}

app.get('/api/songs/:id', (req, res) => {
  const book = songBook(req.query.lang);
  const id = req.params.id;

  if (book === 'en') {
    const meta = loadEnglishMeta();
    const title = meta[id];
    const filePath = englishSongPath(id);
    if (!title || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Song not found' });
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    res.json({ title: title.trim(), lyrics: stripHeaderBlock(raw) });
  } else {
    const filePath = swahiliSongPath(SW_DIRS[book], id);
    if (!filePath) {
      return res.status(404).json({ error: 'Song not found' });
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const firstLine = raw.replace(/^﻿/, '').split('\n')[0] || '';
    const title = swahiliTitleFromFirstLine(firstLine);
    res.json({ title, lyrics: stripHeaderBlock(raw) });
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`OrionView server running at http://localhost:${PORT}`);
  console.log(`Control panel:  http://localhost:${PORT}/control.html`);
  console.log(`Display window: http://localhost:${PORT}/display`);
  console.log(`OBS (optional): http://localhost:${PORT}/overlay.html`);
});

// Started by run.js, so by the setup files
if (process.send) {
  process.on('disconnect', () => process.exit()); // run.js was closed
  ensureLibreOffice();
  updater.checkForUpdate();
  setInterval(updater.checkForUpdate, 6 * 60 * 60 * 1000);
}
