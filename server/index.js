const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const https = require('https');
const os = require('os');
const sharp = require('sharp');
const archiver = require('archiver');

const photosRouter = require('./routes/photos');
const settingsRouter = require('./routes/settings');
const printRouter = require('./routes/print');
const logoRouter = require('./routes/logo');
const { requireAuth, getToken } = require('./lib/auth');
const { getSettings } = require('./lib/settings');

const UPLOADS_DIR = path.join(__dirname, 'uploads');
function readPhotosIndex() {
  try { return JSON.parse(fs.readFileSync(path.join(UPLOADS_DIR, 'index.json'), 'utf8')); }
  catch { return []; }
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

const app = express();
const PORT = Number(process.env.PORT || 3005);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
const CERT_DIR = path.join(__dirname, 'certs');
const AUTH_ENABLED = process.env.AUTH_ENABLED === 'true';

app.use(cors());
app.use(express.json());
app.use('/', express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Public: tells the admin PWA whether to prompt for a token.
app.get('/auth-status', (_req, res) => res.json({ enabled: AUTH_ENABLED }));

// Public gallery — all photos taken, newest first. For posting on social so attendees can find their shot.
app.get('/gallery', (req, res) => {
  const entries = readPhotosIndex().slice().sort((a, b) => b.timestamp - a.timestamp);
  const s = getSettings();
  const latest = entries[0];
  const templateEventName = latest?.templateSnapshot?.find(b => b?.type === 'text' && b?.bold && b?.double)?.text;
  const eventName = templateEventName || latest?.brandSnapshot?.eventName || s.eventName || 'Sulyap';
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  const cards = entries.map(entry => {
    const shareUrl = `${baseUrl}/p/${entry.id}`;
    const thumb = `/uploads/${entry.filename}`;
    const time = new Date(entry.timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const date = new Date(entry.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const label = entry.isStrip ? `Strip ×${entry.frameCount}` : entry.isGrid ? 'Grid 2×2' : 'Photo';
    return `<div class="card" data-id="${escapeHtml(entry.id)}" onclick="toggleSelect(this,event)">
      <div class="check"></div>
      <a class="thumb" href="${escapeHtml(shareUrl)}" target="_blank" onclick="event.stopPropagation()">
        <img src="${escapeHtml(thumb)}" alt="" loading="lazy"/>
      </a>
      <div class="meta">
        <span class="label">${escapeHtml(label)}</span>
        <span class="time">${escapeHtml(date)} · ${escapeHtml(time)}</span>
      </div>
      <button class="copy" data-url="${escapeHtml(shareUrl)}" onclick="copyLink(this)">Copy link</button>
      <a class="dl" href="/p/${escapeHtml(entry.id)}/download">Download</a>
    </div>`;
  }).join('');

  const empty = entries.length === 0
    ? '<p class="empty">No photos yet.</p>'
    : '';

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(eventName)} — gallery</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&display=swap" rel="stylesheet">
<style>
  *{box-sizing:border-box;}
  html,body{margin:0;padding:0;background:#1b1915;color:#f0ece8;font-family:'JetBrains Mono',monospace;}
  header{padding:24px 20px 16px;border-bottom:1px solid rgba(240,236,232,0.1);}
  header h1{margin:0;font-size:18px;letter-spacing:0.15em;text-transform:uppercase;}
  header p{margin:4px 0 0;font-size:11px;color:rgba(240,236,232,0.45);letter-spacing:0.08em;}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px;padding:20px;}
  .card{background:#262118;display:flex;flex-direction:column;overflow:hidden;}
  .card .thumb{display:block;aspect-ratio:1;overflow:hidden;background:#1b1915;}
  .card img{width:100%;height:100%;object-fit:cover;display:block;filter:grayscale(1) contrast(1.05);transition:filter .2s;}
  .card:hover img{filter:none;}
  .meta{padding:8px 10px 4px;display:flex;flex-direction:column;gap:2px;}
  .label{font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:rgba(240,236,232,0.5);}
  .time{font-size:11px;color:rgba(240,236,232,0.7);}
  .copy{margin:6px 10px 10px;padding:8px;background:transparent;border:1px solid rgba(240,236,232,0.2);
    color:#f0ece8;font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:0.15em;
    text-transform:uppercase;cursor:pointer;transition:background .15s,border-color .15s;}
  .copy:hover{background:rgba(240,236,232,0.08);border-color:rgba(240,236,232,0.4);}
  .copy.copied{color:#7fcf87;border-color:#7fcf87;}
  .dl{display:block;margin:0 10px 10px;padding:8px;text-align:center;background:transparent;border:none;
    color:rgba(240,236,232,0.45);font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:0.15em;
    text-transform:uppercase;text-decoration:none;transition:color .15s;}
  .dl:hover{color:#f0ece8;}
  .card.selected{outline:2px solid #f0ece8;}
  .card .check{position:absolute;top:6px;left:6px;width:18px;height:18px;border:1.5px solid rgba(240,236,232,0.5);
    background:rgba(27,25,21,0.6);display:flex;align-items:center;justify-content:center;z-index:2;}
  .card.selected .check::after{content:'';width:10px;height:10px;background:#f0ece8;display:block;}
  .card{position:relative;}
  .bulk-bar{position:fixed;bottom:0;left:0;right:0;background:#262118;border-top:1px solid rgba(240,236,232,0.1);
    padding:12px 20px;display:none;align-items:center;gap:12px;z-index:100;}
  .bulk-bar.visible{display:flex;}
  .bulk-bar span{flex:1;font-size:11px;letter-spacing:0.1em;color:rgba(240,236,232,0.7);}
  .bulk-bar button{padding:10px 18px;font-family:'JetBrains Mono',monospace;font-size:10px;letter-spacing:0.15em;
    text-transform:uppercase;cursor:pointer;border:1px solid rgba(240,236,232,0.3);background:transparent;color:#f0ece8;}
  .bulk-bar button.primary{background:#f0ece8;color:#1b1915;border-color:#f0ece8;}
  .bulk-bar button:disabled{opacity:0.4;cursor:not-allowed;}
  .empty{padding:60px 20px;text-align:center;color:rgba(240,236,232,0.3);font-size:13px;letter-spacing:0.1em;}
  .count{font-size:11px;color:rgba(240,236,232,0.4);padding:0 20px 8px;letter-spacing:0.08em;}
</style>
</head><body>
<header>
  <h1>${escapeHtml(eventName)}</h1>
  <p>Scan a receipt QR code or find your photo below</p>
</header>
<div class="count">${entries.length} photo${entries.length !== 1 ? 's' : ''}</div>
<div class="grid">${cards}</div>
${empty}
<div class="bulk-bar" id="bulkBar">
  <span id="bulkCount">0 selected</span>
  <button onclick="selectAll()">Select all</button>
  <button onclick="clearAll()">Clear</button>
  <button class="primary" id="bulkBtn" onclick="bulkDownload()">Download</button>
</div>
<script>
function copyLink(btn) {
  navigator.clipboard.writeText(btn.dataset.url).then(function() {
    btn.textContent = 'Copied!';
    btn.classList.add('copied');
    setTimeout(function(){ btn.textContent = 'Copy link'; btn.classList.remove('copied'); }, 2000);
  });
}
var lastIndex = -1;
function toggleSelect(card, e) {
  if (e.target.closest('.copy,.dl')) return;
  var cards = Array.from(document.querySelectorAll('.card'));
  var idx = cards.indexOf(card);
  if (e.shiftKey && lastIndex >= 0) {
    var from = Math.min(lastIndex, idx), to = Math.max(lastIndex, idx);
    var selecting = !card.classList.contains('selected');
    for (var i = from; i <= to; i++) cards[i].classList.toggle('selected', selecting);
  } else {
    card.classList.toggle('selected');
    lastIndex = idx;
  }
  updateBar();
}
function updateBar() {
  const sel = document.querySelectorAll('.card.selected');
  const bar = document.getElementById('bulkBar');
  const btn = document.getElementById('bulkBtn');
  document.getElementById('bulkCount').textContent = sel.length + ' selected';
  bar.classList.toggle('visible', sel.length > 0);
  btn.textContent = 'Download (' + sel.length + ')';
}
function selectAll() {
  document.querySelectorAll('.card').forEach(c => c.classList.add('selected'));
  updateBar();
}
function clearAll() {
  document.querySelectorAll('.card.selected').forEach(c => c.classList.remove('selected'));
  updateBar();
}
function bulkDownload() {
  const ids = Array.from(document.querySelectorAll('.card.selected')).map(c => c.dataset.id);
  if (!ids.length) return;
  const btn = document.getElementById('bulkBtn');
  btn.disabled = true;
  btn.textContent = 'Preparing…';
  fetch('/gallery/download', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ids})
  }).then(r => r.blob()).then(blob => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'receipts.zip';
    a.click();
    btn.disabled = false;
    updateBar();
  }).catch(function() {
    btn.disabled = false;
    updateBar();
  });
}
</script>
</body></html>`);
});

// Wrap text into lines of at most maxChars characters (word-aware).
function wrapText(text, maxChars) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? line + ' ' + word : word;
    if (candidate.length > maxChars) {
      if (line) lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

// Shared: render one receipt entry as a PNG buffer.
async function generateReceiptPng(entry, filter = 'bw') {
  const snap = entry.brandSnapshot || {};
  const s = getSettings();
  const templateTitle = Array.isArray(entry.templateSnapshot)
    ? entry.templateSnapshot.find(b => b?.type === 'text' && b?.bold && b?.double)?.text : null;
  const currentTemplateTitle = Array.isArray(s.template)
    ? s.template.find(b => b?.type === 'text' && b?.bold && b?.double)?.text : null;
  const eventName = templateTitle || currentTemplateTitle || snap.eventName || s.eventName || 'Sulyap';
  const date = new Date(entry.timestamp).toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric', year:'numeric' });
  const receiptNum = entry.id.replace(/_strip|_grid/, '').slice(-6);

  const todayStart = new Date(); todayStart.setHours(0,0,0,0);
  const isToday = entry.timestamp >= todayStart.getTime();
  const blocks = Array.isArray(entry.templateSnapshot) && entry.templateSnapshot.length
    ? entry.templateSnapshot
    : (isToday && Array.isArray(s.template) && s.template.length)
      ? s.template
      : [
          { type: 'text', text: eventName, align: 'center', bold: true, double: true },
          snap.subtitle ? { type: 'text', text: snap.subtitle, align: 'center' } : null,
          { type: 'separator', char: '-' },
          { type: 'photo' },
          { type: 'separator', char: '-' },
          { type: 'text', text: (snap.footer || s.footer || 'Thanks for the memory'), align: 'center', bold: true },
          { type: 'feed', lines: 2 },
        ].filter(Boolean);

  const W = 400, PAD = 24, photoW = W - PAD * 2;
  const FONT = `'DejaVu Sans Mono',monospace`;
  const sep = escapeHtml('- '.repeat(22).trim());

  const photoPath = path.join(UPLOADS_DIR, entry.filename);
  const photoMeta = await sharp(photoPath).metadata();
  const photoH = Math.round(photoW * (photoMeta.height / photoMeta.width));
  let photoSharp = sharp(photoPath).resize(photoW);
  if      (filter === 'bw')       photoSharp = photoSharp.grayscale();
  else if (filter === 'sepia')    photoSharp = photoSharp.grayscale().tint({ r: 112, g: 76, b: 40 });
  else if (filter === 'polaroid') photoSharp = photoSharp.modulate({ brightness: 1.08, saturation: 0.85 });
  else if (filter === 'fade')     photoSharp = photoSharp.modulate({ brightness: 1.1, saturation: 0.35 }).linear(0.72, 25);
  // 'color': no transform
  const photoBuffer = await photoSharp.png().toBuffer();

  function blockHeight(b) {
    if (!b || typeof b !== 'object') return 0;
    if (b.type === 'text') {
      const lines = wrapText(String(b.text || ''), b.double ? (b.bold ? 20 : 22) : (b.bold ? 36 : 38));
      return lines.length * (b.double ? 26 : 18) + 6;
    }
    if (b.type === 'separator') return 18;
    if (b.type === 'feed') return Math.max(1, Math.min(8, Number(b.lines) || 1)) * 10;
    if (b.type === 'photo') return photoH + 8;
    if (b.type === 'logo') return 70;
    return 0;
  }

  let y = PAD;
  const dateY = y + 14; y += 22;
  const positioned = blocks.map(b => { const top = y; y += blockHeight(b); return { b, top }; });
  y += 8;
  const receiptLabelY = y + 12; y += 20;
  const totalH = y + PAD;

  const svgParts = [
    `<svg width="${W}" height="${totalH}" xmlns="http://www.w3.org/2000/svg">`,
    `<rect width="${W}" height="${totalH}" fill="white"/>`,
    `<text x="${W/2}" y="${dateY}" text-anchor="middle" font-family="${FONT}" font-size="12" fill="rgba(23,19,16,0.5)">${escapeHtml(date)}</text>`,
  ];
  const composites = [];

  for (const { b, top } of positioned) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text') {
      const lines = wrapText(String(b.text || ''), b.double ? (b.bold ? 20 : 22) : (b.bold ? 36 : 38));
      const lineH = b.double ? 26 : 18;
      const fontSize = b.double ? 18 : 13;
      const fontWeight = b.bold ? 'bold' : 'normal';
      const align = b.align === 'left' ? 'left' : b.align === 'right' ? 'right' : 'center';
      const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
      const xPos = align === 'left' ? PAD : align === 'right' ? W - PAD : W / 2;
      lines.forEach((line, i) => {
        svgParts.push(`<text x="${xPos}" y="${top + (i + 1) * lineH}" text-anchor="${anchor}" font-family="${FONT}" font-size="${fontSize}" font-weight="${fontWeight}" fill="#171310">${escapeHtml(line)}</text>`);
      });
    } else if (b.type === 'separator') {
      svgParts.push(`<text x="${W/2}" y="${top + 12}" text-anchor="middle" font-family="${FONT}" font-size="10" fill="rgba(23,19,16,0.3)">${sep}</text>`);
    } else if (b.type === 'photo') {
      svgParts.push(`<rect x="${PAD}" y="${top + 4}" width="${photoW}" height="${photoH}" fill="#f5ede0"/>`);
      composites.push({ input: photoBuffer, top: top + 4, left: PAD });
    } else if (b.type === 'logo') {
      const logoPath = path.join(UPLOADS_DIR, '_logo.png');
      if (fs.existsSync(logoPath)) {
        const logoBuf = await sharp(logoPath).resize(160, 50, { fit: 'inside' }).png().toBuffer();
        const lm = await sharp(logoBuf).metadata();
        composites.push({ input: logoBuf, top: top + 10, left: Math.round((W - lm.width) / 2) });
      }
    }
  }

  svgParts.push(`<text x="${W/2}" y="${receiptLabelY}" text-anchor="middle" font-family="${FONT}" font-size="10" fill="rgba(23,19,16,0.4)">RECEIPT #${escapeHtml(receiptNum)}</text>`);
  svgParts.push(`</svg>`);

  const bgBuffer = await sharp(Buffer.from(svgParts.join('\n'))).png().toBuffer();
  return composites.length
    ? sharp(bgBuffer).composite(composites).png().toBuffer()
    : bgBuffer;
}

app.get('/p/:id/download', async (req, res) => {
  try {
    const entry = readPhotosIndex().find(e => e.id === req.params.id);
    if (!entry) return res.status(404).send('Not found');
    const receiptNum = entry.id.replace(/_strip|_grid/, '').slice(-6);
    const allowed = ['bw','color','polaroid','sepia','fade'];
    const filter = allowed.includes(req.query.filter) ? req.query.filter : 'bw';
    const buf = await generateReceiptPng(entry, filter);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="receipt-${receiptNum}.png"`);
    res.send(buf);
  } catch (err) {
    res.status(500).send(err.message);
  }
});

// Bulk download: POST /gallery/download with { ids: [...] } → ZIP of receipt PNGs.
app.post('/gallery/download', async (req, res) => {
  try {
    const all = readPhotosIndex();
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids : all.map(e => e.id);
    const entries = ids.map(id => all.find(e => e.id === id)).filter(Boolean);
    if (!entries.length) return res.status(400).send('No entries found');

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="receipts.zip"');

    const archive = archiver('zip', { zlib: { level: 1 } });

    archive.on('error', err => { if (!res.headersSent) res.status(500).send(err.message); });
    archive.pipe(res);

    for (const entry of entries) {
      try {
        const receiptNum = entry.id.replace(/_strip|_grid/, '').slice(-6);
        const buf = await generateReceiptPng(entry);
        archive.append(buf, { name: `receipt-${receiptNum}.png` });
      } catch (_) { /* skip failed entries */ }
    }

    archive.finalize();
  } catch (err) {
    if (!res.headersSent) res.status(500).send(err.message);
  }
});

// Public receipt-styled share page for QR scans.
function renderTemplateBlocks(blocks, photoUrl) {
  const out = [];
  for (const b of (blocks || [])) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text') {
      const align = b.align === 'left' ? 'left' : b.align === 'right' ? 'right' : 'center';
      const weight = b.bold ? '700' : '400';
      const size = b.double ? '20px' : '13px';
      out.push(`<div class="b-text" style="text-align:${align};font-weight:${weight};font-size:${size};">${escapeHtml(b.text || '')}</div>`);
    } else if (b.type === 'separator') {
      const ch = (b.char || '-').toString().slice(0, 1);
      out.push(`<div class="b-sep">${escapeHtml(ch.repeat(32))}</div>`);
    } else if (b.type === 'feed') {
      const h = Math.max(1, Math.min(8, Number(b.lines) || 1)) * 10;
      out.push(`<div style="height:${h}px"></div>`);
    } else if (b.type === 'photo') {
      out.push(`<div class="b-photo"><img src="${photoUrl}" alt=""/></div>`);
    } else if (b.type === 'logo') {
      out.push(`<div class="b-logo"><img src="/uploads/_logo.png" alt=""/></div>`);
    }
  }
  return out.join('');
}

app.get('/p/:id', (req, res) => {
  const entry = readPhotosIndex().find(e => e.id === req.params.id);
  if (!entry) return res.status(404).send('Not found');
  const s = getSettings();
  const snap = entry.brandSnapshot || {};
  const templateTitle = Array.isArray(entry.templateSnapshot)
    ? entry.templateSnapshot.find(b => b?.type === 'text' && b?.bold && b?.double)?.text
    : null;
  const currentTemplateTitle = Array.isArray(s.template)
    ? s.template.find(b => b?.type === 'text' && b?.bold && b?.double)?.text
    : null;
  const eventName = templateTitle || currentTemplateTitle || snap.eventName || s.eventName || 'Sulyap';
  const photoUrl = `/uploads/${entry.filename}`;
  const date = new Date(entry.timestamp).toLocaleDateString(undefined, { weekday:'short', day:'numeric', month:'short', year:'numeric' });

  // Prefer the exact template that was printed.
  // For photos taken today without a saved template, use the current settings template.
  // Older photos fall back to a simple classic layout to avoid cross-event bleed.
  const todayStart = new Date(); todayStart.setHours(0,0,0,0);
  const isToday = entry.timestamp >= todayStart.getTime();
  const template = Array.isArray(entry.templateSnapshot) && entry.templateSnapshot.length
    ? entry.templateSnapshot
    : (isToday && Array.isArray(s.template) && s.template.length)
      ? s.template
      : [
          { type:'text', text:eventName, align:'center', bold:true, double:true },
          snap.subtitle ? { type:'text', text:snap.subtitle, align:'center' } : null,
          { type:'separator', char:'-' },
          { type:'photo' },
          { type:'separator', char:'-' },
          { type:'text', text:(snap.footer || s.footer || 'Thanks for the memory'), align:'center', bold:true },
          { type:'feed', lines:2 },
        ].filter(Boolean);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(eventName)} — your receipt</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&display=swap" rel="stylesheet">
<style>
  * { box-sizing:border-box; }
  html,body { margin:0; padding:0; background:#1b1915; color:#171310; font-family:'JetBrains Mono',monospace; }
  body { min-height:100svh; display:flex; align-items:center; justify-content:center; padding:24px; }
  .card { background:#fff; width:100%; max-width:380px; padding:20px 20px 24px; position:relative;
    box-shadow:0 24px 70px rgba(0,0,0,0.35); }
  .date { text-align:center; font-size:11px; color:rgba(23,19,16,0.55); margin-bottom:6px; letter-spacing:0.05em; }
  .b-text { line-height:1.35; margin:2px 0; font-family:'JetBrains Mono',monospace; font-variant-ligatures:none; }
  .b-sep { text-align:center; color:rgba(23,19,16,0.4); letter-spacing:0.05em; margin:4px 0; font-size:10px; overflow:hidden; white-space:nowrap; }
  .b-photo { margin:8px 0; background:#f5ede0; padding:4px; }
  .b-photo img { width:100%; display:block; }
  .b-logo { display:flex; justify-content:center; margin:4px 0; }
  .b-logo img { width:100%; height:auto; object-fit:contain; }
  .meta { text-align:center; font-size:10px; color:rgba(23,19,16,0.45); letter-spacing:0.15em;
    text-transform:uppercase; margin-top:16px; padding-top:10px; border-top:1px dashed rgba(23,19,16,0.15); }
  .filters { display:flex; gap:6px; justify-content:center; flex-wrap:wrap; padding:14px 0 2px; }
  .filter-btn { padding:5px 13px; border-radius:999px; border:1.5px solid rgba(23,19,16,0.22);
    background:transparent; font-family:'JetBrains Mono',monospace; font-size:10px;
    letter-spacing:0.08em; cursor:pointer; color:#171310; text-transform:uppercase; transition:background 0.12s,color 0.12s; }
  .filter-btn.active { background:#171310; color:#fff; border-color:#171310; }
  .save { display:block; text-align:center; margin:12px auto 0; padding:12px 20px;
    background:#171310; color:#fff; border-radius:999px; text-decoration:none;
    font-size:12px; letter-spacing:0.2em; text-transform:uppercase; }
</style>
</head><body>
  <main class="card">
    <div class="date">${escapeHtml(date)}</div>
    ${renderTemplateBlocks(template, photoUrl)}
    <div class="meta">Receipt #${escapeHtml(entry.id.replace(/_strip|_grid/,'').slice(-6))}</div>
    <div class="filters">
      <button class="filter-btn active" data-filter="bw"       data-css="grayscale(1) contrast(1.05)">B&amp;W</button>
      <button class="filter-btn"        data-filter="color"    data-css="none">Color</button>
      <button class="filter-btn"        data-filter="polaroid" data-css="contrast(0.9) brightness(1.08) saturate(0.85)">Polaroid</button>
      <button class="filter-btn"        data-filter="sepia"    data-css="sepia(0.75) contrast(1.05)">Sepia</button>
      <button class="filter-btn"        data-filter="fade"     data-css="contrast(0.75) brightness(1.1) saturate(0.35) grayscale(0.2)">Fade</button>
    </div>
    <a class="save" id="saveBtn" href="/p/${escapeHtml(entry.id)}/download?filter=bw">Save photo</a>
  </main>
<script>
  var img = document.querySelector('.b-photo img');
  img.style.filter = 'grayscale(1) contrast(1.05)';
  document.querySelectorAll('.filter-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.filter-btn').forEach(function(b) { b.classList.remove('active'); });
      btn.classList.add('active');
      img.style.filter = btn.dataset.css === 'none' ? '' : btn.dataset.css;
      document.getElementById('saveBtn').href = '/p/${escapeHtml(entry.id)}/download?filter=' + btn.dataset.filter;
    });
  });
</script>
</body></html>`);
});

// Serve the mkcert root CA so a phone can download + install it once.
// Deliberately public (no auth) — users on-LAN need it to trust the cert.
app.get('/_rootCA.pem', (_req, res) => {
  const caRoot = process.env.MKCERT_CAROOT ||
    path.join(os.homedir(), 'Library', 'Application Support', 'mkcert');
  const pemPath = path.join(caRoot, 'rootCA.pem');
  if (!fs.existsSync(pemPath)) return res.status(404).send('rootCA.pem not found');
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="receipt-photobooth-rootCA.pem"');
  fs.createReadStream(pemPath).pipe(res);
});

if (AUTH_ENABLED) app.use('/api', requireAuth);
app.use('/api/photos', photosRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/print', printRouter);
app.use('/api/logo', logoRouter);

app.listen(PORT, () => {
  console.log(`[http]  http://localhost:${PORT}`);
  if (AUTH_ENABLED) {
    console.log(`[auth]  ENABLED — admin token: ${getToken()}`);
  } else {
    console.log(`[auth]  DISABLED — set AUTH_ENABLED=true before public deployment`);
  }
});

// Optional HTTPS listener using mkcert-generated certs under server/certs/.
try {
  const certs = fs.readdirSync(CERT_DIR);
  const keyFile = certs.find(f => f.endsWith('-key.pem'));
  const crtFile = certs.find(f => f.endsWith('.pem') && !f.endsWith('-key.pem'));
  if (keyFile && crtFile) {
    const httpsServer = https.createServer({
      key: fs.readFileSync(path.join(CERT_DIR, keyFile)),
      cert: fs.readFileSync(path.join(CERT_DIR, crtFile)),
    }, app);
    httpsServer.listen(HTTPS_PORT, () => {
      console.log(`[https] https://localhost:${HTTPS_PORT}  (also valid on your LAN IP)`);
    });
  }
} catch {
  // No certs dir — HTTPS disabled, no-op.
}
