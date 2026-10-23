const express = require('express');
const multer = require('multer');
const fs = require('fs');
const sharp = require('sharp');
const { LOGO_PATH } = require('../lib/dither');

const router = express.Router();
const upload = multer({ dest: 'uploads/', limits: { fileSize: 5 * 1024 * 1024 } });

router.get('/', (req, res) => {
  res.json({ exists: fs.existsSync(LOGO_PATH) });
});

router.post('/', upload.single('logo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No logo uploaded' });
  try {
    // Normalize to PNG so the dither pipeline always reads the same format.
    await sharp(req.file.path).png().toFile(LOGO_PATH);
    fs.unlinkSync(req.file.path);
    res.json({ exists: true });
  } catch (err) {
    try { fs.unlinkSync(req.file.path); } catch {}
    res.status(500).json({ error: err.message });
  }
});

router.delete('/', (req, res) => {
  try { fs.unlinkSync(LOGO_PATH); } catch {}
  res.json({ exists: false });
});

module.exports = router;
