const express = require('express');
const { getSettings, saveSettings } = require('../lib/settings');

const router = express.Router();

const VALID_KEYS = [
  'eventName', 'subtitle', 'footer', 'stripCount', 'countdown', 'frame', 'mode',
  'connectionMode', 'printerIp', 'printerPort', 'copies', 'autoPrint', 'paperWidth',
  'template',
];

router.get('/', (req, res) => {
  res.json(getSettings());
});

router.put('/', (req, res) => {
  const body = req.body || {};
  const filtered = {};
  for (const k of VALID_KEYS) {
    if (k in body) filtered[k] = body[k];
  }
  if (Object.keys(filtered).length === 0) {
    return res.status(400).json({ error: 'Body must include at least one valid field' });
  }
  const updated = saveSettings(filtered);
  res.json(updated);
});

module.exports = router;
