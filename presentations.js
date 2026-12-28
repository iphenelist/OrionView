// PowerPoint support. LibreOffice turns a presentation into one SVG file that carries its own player,
// so slide transitions and click animations keep working in the browser.
//
// Everything lives in folders, one per presentation:
//   presentations/ppt-<time>/original.pptx   the file the user added
//   presentations/ppt-<time>/slides.svg      what the screens show
//   presentations/ppt-<time>/meta.json       name, size, and the number of clicks on each slide
//
// LibreOffice is needed only to add a presentation, not to show one that was added before.

const express = require('express');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const multer = require('multer');
const { findLibreOffice, profileArg, setupProgress } = require('./libreoffice');

const DIR = path.join(__dirname, 'presentations');
const ID_RE = /^ppt-\d+$/;
const FILE_RE = /\.(pptx?|ppsx?|odp)$/i;
const CONVERT_TIMEOUT = 5 * 60 * 1000;

fs.mkdirSync(DIR, { recursive: true });

function runLibreOffice(exe, file, outDir) {
  // Its own profile, so this works while the user has LibreOffice open
  const args = [profileArg('orionview-libreoffice'), '--headless', '--convert-to', 'svg:impress_svg_Export', '--outdir', outDir, file];
  return new Promise((resolve, reject) => {
    execFile(exe, args, { timeout: CONVERT_TIMEOUT, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

// LibreOffice draws slides slightly smaller than the page (in 1/100 mm) and leaves the page white.
// Trim that edge, and make the space beside narrower slides black.
function tidyPage(svg) {
  return svg.replace(/(<svg [^>]*viewBox=")0 0 (\d+) (\d+)"/, (_, start, w, h) => `${start}14 14 ${w - 42} ${h - 42}" style="background:#000"`);
}

// What the control panel needs to draw thumbnails and count clicks
function readSlides(svg) {
  const [width, height] = attr(svg.match(/<svg [^>]*>/)[0], 'viewBox').split(' ').slice(2).map(Number);
  const slides = [...svg.matchAll(/<g id="ooo:meta_slide_\d+"[^>]*>/g)].map(([tag]) => {
    const id = attr(tag, 'ooo:slide');
    const master = attr(tag, 'ooo:master');
    const start = svg.indexOf(`<defs ooo:slide="${id}" id="${id}-animations"`);
    const animations = start === -1 ? '' : svg.slice(start, svg.indexOf('</defs>', start));
    const layers = [];
    if (attr(tag, 'ooo:background-visibility') !== 'hidden') {
      layers.push(`bg-${attr(tag, 'ooo:has-custom-background') === 'true' ? id : master}`);
    }
    if (attr(tag, 'ooo:master-objects-visibility') !== 'hidden') layers.push(`bo-${master}`);
    layers.push(id);
    return { layers, clicks: (animations.match(/smil:begin="next"/g) || []).length };
  });
  if (!slides.length) throw new Error('No slides were produced');
  return { width, height, slides };
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      req.presentationId = `ppt-${Date.now()}`;
      const dir = path.join(DIR, req.presentationId);
      fs.mkdir(dir, (err) => cb(err, dir));
    },
    filename: (req, file, cb) => cb(null, `original${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, FILE_RE.test(file.originalname)),
});

let queue = Promise.resolve(); // one conversion at a time

function readMeta(id) {
  try {
    return { id, ...JSON.parse(fs.readFileSync(path.join(DIR, id, 'meta.json'), 'utf8')) };
  } catch {
    return null; // still converting, or not a presentation folder
  }
}

// onDelete(id) lets the server take a deleted presentation off the screen
module.exports = function presentationRoutes(onDelete) {
  const router = express.Router();

  router.param('id', (req, res, next, id) => {
    if (ID_RE.test(id)) next();
    else res.status(400).json({ error: 'Invalid presentation' });
  });

  router.get('/api/presentations', (req, res) => {
    const list = fs.readdirSync(DIR).filter((f) => ID_RE.test(f)).map(readMeta).filter(Boolean);
    res.json({
      canAdd: !!findLibreOffice(),
      setup: setupProgress(), // LibreOffice being installed in the background
      presentations: list.reverse().map(({ id, name, slides }) => ({ id, name, slideCount: slides.length })),
    });
  });

  router.get('/api/presentations/:id', (req, res) => {
    const meta = readMeta(req.params.id);
    if (meta) res.json(meta);
    else res.status(404).json({ error: 'Presentation not found' });
  });

  router.post('/api/presentations', upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose a PowerPoint file (.pptx or .ppt).' });
    const id = req.presentationId;
    const dir = path.join(DIR, id);
    try {
      const exe = findLibreOffice();
      if (!exe) {
        fs.rmSync(dir, { recursive: true, force: true });
        return res.status(501).json({ error: 'Install LibreOffice to add PowerPoint files.' });
      }
      const job = queue.then(() => runLibreOffice(exe, req.file.path, dir));
      queue = job.catch(() => {});
      await job;

      const made = path.join(dir, 'original.svg');
      const svg = tidyPage(fs.readFileSync(made, 'utf8'));
      const info = readSlides(svg);
      fs.writeFileSync(path.join(dir, 'slides.svg'), svg);
      fs.rmSync(made);
      // Browsers send the file name as UTF-8, multer reads it as latin1
      const name = path.parse(Buffer.from(req.file.originalname, 'latin1').toString('utf8')).name;
      fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ name, ...info }));
      res.json({ id, name });
    } catch (err) {
      console.error('Could not convert the presentation:', err.message);
      fs.rmSync(dir, { recursive: true, force: true });
      res.status(500).json({ error: 'That file could not be opened. Check that it opens in PowerPoint, then try again.' });
    }
  });

  router.delete('/api/presentations/:id', (req, res) => {
    if (!readMeta(req.params.id)) return res.status(404).json({ error: 'Presentation not found' });
    fs.rmSync(path.join(DIR, req.params.id), { recursive: true, force: true });
    onDelete(req.params.id);
    res.json({ ok: true });
  });

  router.get('/presentations/:id/slides.svg', (req, res) => {
    // The file runs its own player script, so it gets no access to the network or the app's API
    res.set('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src data:");
    res.sendFile(path.join(DIR, req.params.id, 'slides.svg'), (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  });

  return router;
};
