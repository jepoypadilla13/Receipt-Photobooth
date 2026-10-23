const express = require('express');
const fs = require('fs');
const path = require('path');

const { getSettings } = require('../lib/settings');
const { processImage, processStrip, processGrid } = require('../lib/dither');
const { sendTcp, queryStatus } = require('../lib/printer');
const { enqueue, snapshot } = require('../lib/queue');

const router = express.Router();
const UPLOADS = path.join(__dirname, '..', 'uploads');
const INDEX_PATH = path.join(UPLOADS, 'index.json');

function readIndex() {
  try { return JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8')); }
  catch { return []; }
}

async function buildEscposForEntry(entry, settings) {
  if (entry.isGrid && entry.frameFilenames?.length === 4) {
    const buffers = entry.frameFilenames.map(fn => fs.readFileSync(path.join(UPLOADS, fn)));
    return processGrid(buffers, settings);
  }
  if (entry.isStrip && entry.frameFilenames?.length) {
    const buffers = entry.frameFilenames.map(fn => fs.readFileSync(path.join(UPLOADS, fn)));
    return processStrip(buffers, settings);
  }
  const buffer = fs.readFileSync(path.join(UPLOADS, entry.filename));
  return processImage(buffer, settings);
}

// POST /api/print
// Body: { id?: string, escpos?: base64, copies?: number }
// When connectionMode === 'wifi', server sends via TCP. Otherwise returns the
// ESC/POS bytes (base64) so the client can send via Web Bluetooth / BLE.
router.post('/', express.json({ limit: '10mb' }), async (req, res) => {
  const settings = getSettings();
  const copies = Math.max(1, Math.min(10, Number(req.body.copies) || settings.copies || 1));

  let bytes;
  try {
    if (req.body.escpos) {
      bytes = Buffer.from(req.body.escpos, 'base64');
    } else if (req.body.id) {
      const entry = readIndex().find(e => e.id === req.body.id);
      if (!entry) return res.status(404).json({ error: 'Photo not found' });
      bytes = await buildEscposForEntry(entry, settings);
    } else {
      return res.status(400).json({ error: 'Provide id or escpos' });
    }
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  const mode = settings.connectionMode || 'bluetooth';

  if (mode === 'wifi') {
    if (!settings.printerIp) return res.status(400).json({ error: 'printerIp not configured' });
    const host = settings.printerIp;
    const port = settings.printerPort || 9100;
    try {
      await enqueue(() => sendTcp(host, port, bytes), { copies, label: req.body.id || 'adhoc' });
      return res.json({ ok: true, mode: 'wifi', copies });
    } catch (err) {
      return res.status(502).json({ error: err.message, mode: 'wifi' });
    }
  }

  // bluetooth (or 'none') — client handles delivery
  return res.json({
    ok: true,
    mode,
    copies,
    escpos: bytes.toString('base64'),
  });
});

// GET /api/print/status — printer health (wifi only)
router.get('/status', async (req, res) => {
  const settings = getSettings();
  const mode = settings.connectionMode || 'bluetooth';
  if (mode !== 'wifi') return res.json({ mode, available: null, reason: 'Status probe only available in wifi mode' });
  if (!settings.printerIp) return res.json({ mode, available: false, reason: 'printerIp not configured' });
  try {
    const status = await queryStatus(settings.printerIp, settings.printerPort || 9100);
    res.json({ mode, available: status.online, ...status });
  } catch (err) {
    res.json({ mode, available: false, reason: err.message });
  }
});

// GET /api/print/queue — current job + pending
router.get('/queue', (req, res) => res.json(snapshot()));

module.exports = router;
