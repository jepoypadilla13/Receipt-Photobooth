const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');

const { getSettings } = require('../lib/settings');
const { processImage, processStrip, processGrid, createCompositeStrip, createCompositeGrid } = require('../lib/dither');

const router = express.Router();
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
const upload = multer({ dest: UPLOADS_DIR, limits: { fileSize: 20 * 1024 * 1024 } });

const INDEX_PATH = path.join(UPLOADS_DIR, 'index.json');

function readIndex() {
  try { return JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8')); }
  catch { return []; }
}

function writeIndex(entries) {
  const tmp = INDEX_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(entries, null, 2));
  fs.renameSync(tmp, INDEX_PATH);
}

let indexLock = Promise.resolve();
function withIndexLock(fn) {
  const run = () => Promise.resolve().then(fn);
  const next = indexLock.then(run, run);
  indexLock = next.catch(() => {});
  return next;
}

// Validate a filename from index.json before touching the filesystem.
// Returns the safe absolute path, or throws if the name looks tampered.
const SAFE_FILENAME = /^[A-Za-z0-9_.-]+\.(jpg|jpeg|png)$/i;
function safeUploadsPath(filename) {
  if (typeof filename !== 'string' || !SAFE_FILENAME.test(filename)) {
    throw new Error('Invalid filename');
  }
  const resolved = path.join(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) && resolved !== UPLOADS_DIR) {
    throw new Error('Filename escapes uploads dir');
  }
  return resolved;
}

function getBaseUrl(req) {
  return `${req.protocol}://${req.get('host')}`;
}

async function makeQR(url) {
  return QRCode.toDataURL(url, { width: 300, margin: 2 });
}

// Single photo upload
router.post('/upload', upload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No photo uploaded' });
  try {
    const buffer = fs.readFileSync(req.file.path);
    const settings = getSettings();
    const escposBytes = await processImage(buffer, settings);

    const timestamp = Date.now();
    const filename = `${timestamp}.jpg`;
    const destPath = path.join(__dirname, '..', 'uploads', filename);
    fs.renameSync(req.file.path, destPath);

    const id = String(timestamp);
    const brandSnapshot = {
      eventName: (req.body.eventName || settings.eventName || '').toString().slice(0, 120),
      subtitle: (req.body.subtitle || settings.subtitle || '').toString().slice(0, 120),
      footer: (req.body.footer || settings.footer || '').toString().slice(0, 120),
    };
    let templateSnapshot = null;
    if (req.body.template) {
      try {
        const parsed = JSON.parse(req.body.template);
        if (Array.isArray(parsed) && parsed.length <= 40) templateSnapshot = parsed;
      } catch {}
    }
    await withIndexLock(() => {
      const index = readIndex();
      index.push({ id, filename, timestamp, originalName: req.file.originalname || 'photo.jpg', brandSnapshot, templateSnapshot });
      writeIndex(index);
    });

    const photoUrl = `/uploads/${filename}`;
    const qr = await makeQR(`${getBaseUrl(req)}/p/${id}`);

    res.json({ id, escpos: Buffer.from(escposBytes).toString('base64'), photoUrl, qr });
  } catch (err) {
    try { fs.unlinkSync(req.file.path); } catch {}
    res.status(500).json({ error: err.message });
  }
});

// Strip upload (multiple photos) — saves ONE gallery entry (the composite),
// with frame filenames tracked inside it for cascade delete.
router.post('/upload-strip', upload.array('photos', 4), async (req, res) => {
  if (!req.files || req.files.length < 2) {
    req.files?.forEach(f => { try { fs.unlinkSync(f.path); } catch {} });
    return res.status(400).json({ error: 'Need at least 2 photos for a strip' });
  }
  try {
    const settings = getSettings();
    const buffers = req.files.map(f => fs.readFileSync(f.path));
    const escposBytes = await processStrip(buffers, settings);
    const compositeBuffer = await createCompositeStrip(buffers, settings.frame, settings.paperWidth);

    const timestamp = Date.now();
    const stripFilename = `${timestamp}_strip.jpg`;
    const stripPath = path.join(__dirname, '..', 'uploads', stripFilename);
    fs.writeFileSync(stripPath, compositeBuffer);

    // Save individual frame files on disk only (not as gallery entries)
    const frameFilenames = [];
    const frameUrls = [];
    for (let i = 0; i < req.files.length; i++) {
      const frameFilename = `${timestamp}_frame${i + 1}.jpg`;
      const framePath = path.join(__dirname, '..', 'uploads', frameFilename);
      fs.renameSync(req.files[i].path, framePath);
      frameFilenames.push(frameFilename);
      frameUrls.push(`/uploads/${frameFilename}`);
    }

    // Single gallery entry for the strip; track frames for cleanup
    const stripId = `${timestamp}_strip`;
    const brandSnapshot = {
      eventName: (req.body.eventName || settings.eventName || '').toString().slice(0, 120),
      subtitle: (req.body.subtitle || settings.subtitle || '').toString().slice(0, 120),
      footer: (req.body.footer || settings.footer || '').toString().slice(0, 120),
    };
    let templateSnapshot = null;
    if (req.body.template) {
      try {
        const parsed = JSON.parse(req.body.template);
        if (Array.isArray(parsed) && parsed.length <= 40) templateSnapshot = parsed;
      } catch {}
    }
    await withIndexLock(() => {
      const index = readIndex();
      index.push({
        id: stripId,
        filename: stripFilename,
        timestamp,
        isStrip: true,
        frameCount: req.files.length,
        frameFilenames,
        brandSnapshot,
        templateSnapshot,
      });
      writeIndex(index);
    });

    const stripUrl = `/uploads/${stripFilename}`;
    const qr = await makeQR(`${getBaseUrl(req)}/p/${stripId}`);

    res.json({
      id: stripId,
      escpos: Buffer.from(escposBytes).toString('base64'),
      stripUrl,
      frameUrls,
      qr,
    });
  } catch (err) {
    req.files?.forEach(f => { try { fs.unlinkSync(f.path); } catch {} });
    res.status(500).json({ error: err.message });
  }
});

// Grid upload — exactly 4 photos composited as a 2x2.
router.post('/upload-grid', upload.array('photos', 4), async (req, res) => {
  if (!req.files || req.files.length !== 4) {
    req.files?.forEach(f => { try { fs.unlinkSync(f.path); } catch {} });
    return res.status(400).json({ error: 'Grid requires exactly 4 photos' });
  }
  try {
    const settings = getSettings();
    const buffers = req.files.map(f => fs.readFileSync(f.path));
    const escposBytes = await processGrid(buffers, settings);
    const compositeBuffer = await createCompositeGrid(buffers, settings.frame, settings.paperWidth);

    const timestamp = Date.now();
    const gridFilename = `${timestamp}_grid.jpg`;
    const gridPath = path.join(__dirname, '..', 'uploads', gridFilename);
    fs.writeFileSync(gridPath, compositeBuffer);

    const frameFilenames = [];
    const frameUrls = [];
    for (let i = 0; i < req.files.length; i++) {
      const frameFilename = `${timestamp}_frame${i + 1}.jpg`;
      const framePath = path.join(__dirname, '..', 'uploads', frameFilename);
      fs.renameSync(req.files[i].path, framePath);
      frameFilenames.push(frameFilename);
      frameUrls.push(`/uploads/${frameFilename}`);
    }

    const gridId = `${timestamp}_grid`;
    const brandSnapshot = {
      eventName: (req.body.eventName || settings.eventName || '').toString().slice(0, 120),
      subtitle: (req.body.subtitle || settings.subtitle || '').toString().slice(0, 120),
      footer: (req.body.footer || settings.footer || '').toString().slice(0, 120),
    };
    let templateSnapshot = null;
    if (req.body.template) {
      try {
        const parsed = JSON.parse(req.body.template);
        if (Array.isArray(parsed) && parsed.length <= 40) templateSnapshot = parsed;
      } catch {}
    }
    await withIndexLock(() => {
      const index = readIndex();
      index.push({
        id: gridId,
        filename: gridFilename,
        timestamp,
        isGrid: true,
        frameCount: 4,
        frameFilenames,
        brandSnapshot,
        templateSnapshot,
      });
      writeIndex(index);
    });

    const gridUrl = `/uploads/${gridFilename}`;
    const qr = await makeQR(`${getBaseUrl(req)}/p/${gridId}`);

    res.json({
      id: gridId,
      escpos: Buffer.from(escposBytes).toString('base64'),
      gridUrl,
      frameUrls,
      qr,
    });
  } catch (err) {
    req.files?.forEach(f => { try { fs.unlinkSync(f.path); } catch {} });
    res.status(500).json({ error: err.message });
  }
});

router.get('/', (req, res) => {
  const index = readIndex();
  res.json(index.slice().sort((a, b) => b.timestamp - a.timestamp));
});

router.get('/:id', (req, res) => {
  const index = readIndex();
  const entry = index.find(e => e.id === req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  try {
    safeUploadsPath(entry.filename);
  } catch {
    return res.status(500).json({ error: 'Entry has invalid filename' });
  }
  res.json({ ...entry, photoUrl: `/uploads/${entry.filename}` });
});

router.delete('/:id', async (req, res) => {
  try {
    const entry = await withIndexLock(() => {
      const index = readIndex();
      const i = index.findIndex(e => e.id === req.params.id);
      if (i === -1) return null;
      const [removed] = index.splice(i, 1);
      writeIndex(index);
      return removed;
    });
    if (!entry) return res.status(404).json({ error: 'Not found' });
    try { fs.unlinkSync(safeUploadsPath(entry.filename)); } catch {}
    if (entry.frameFilenames && Array.isArray(entry.frameFilenames)) {
      for (const fn of entry.frameFilenames) {
        try { fs.unlinkSync(safeUploadsPath(fn)); } catch {}
      }
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
