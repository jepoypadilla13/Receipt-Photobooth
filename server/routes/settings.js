const express = require('express');
const { getSettings, saveSettings } = require('../lib/settings');

const router = express.Router();

const CONNECTION_MODES = new Set(['bluetooth', 'wifi', 'usb', 'none']);
const FRAME_TYPES = new Set(['none', 'classic', 'polaroid']);
const MODES = new Set(['single', 'strip', 'grid']);
const TEMPLATE_MODES = new Set(['open', 'locked']);

function str(max = 200) {
  return v => (typeof v === 'string' && v.length <= max) ? v : undefined;
}
function int(min, max) {
  return v => {
    const n = Number(v);
    if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) return undefined;
    return n;
  };
}
function bool(v) { return typeof v === 'boolean' ? v : undefined; }
function oneOf(set) {
  return v => (typeof v === 'string' && set.has(v)) ? v : undefined;
}
function templateArr(v) {
  if (!Array.isArray(v)) return undefined;
  const allowed = new Set(['text', 'separator', 'feed', 'logo', 'photo']);
  for (const block of v) {
    if (!block || typeof block !== 'object') return undefined;
    if (!allowed.has(block.type)) return undefined;
  }
  return v;
}

const VALIDATORS = {
  eventName: str(100),
  subtitle: str(100),
  footer: str(200),
  stripCount: int(1, 6),
  countdown: int(1, 30),
  frame: oneOf(FRAME_TYPES),
  mode: oneOf(MODES),
  connectionMode: oneOf(CONNECTION_MODES),
  printerIp: str(64),
  printerPort: int(1, 65535),
  copies: int(1, 10),
  autoPrint: bool,
  paperWidth: int(1, 1024),
  template: templateArr,
  usbVendorId: int(0, 0xffff),
  usbProductId: int(0, 0xffff),
  templateMode: oneOf(TEMPLATE_MODES),
  activeTemplateId: str(64),
};

router.get('/', (req, res) => {
  res.json(getSettings());
});

router.put('/', async (req, res) => {
  const body = req.body || {};
  const filtered = {};
  const invalid = [];
  for (const [k, validate] of Object.entries(VALIDATORS)) {
    if (!(k in body)) continue;
    const v = validate(body[k]);
    if (v === undefined) invalid.push(k);
    else filtered[k] = v;
  }
  if (invalid.length) {
    return res.status(400).json({ error: `Invalid values for: ${invalid.join(', ')}` });
  }
  if (Object.keys(filtered).length === 0) {
    return res.status(400).json({ error: 'Body must include at least one valid field' });
  }
  try {
    const updated = await saveSettings(filtered);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
