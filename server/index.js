const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const https = require('https');
const os = require('os');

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
  const eventName = snap.eventName || s.eventName || 'Sulyap';
  const photoUrl = `/uploads/${entry.filename}`;
  const date = new Date(entry.timestamp).toLocaleDateString(undefined, { weekday:'short', day:'numeric', month:'short', year:'numeric' });

  // Prefer the exact template that was printed. Fallback = classic brand layout.
  const template = Array.isArray(entry.templateSnapshot) && entry.templateSnapshot.length
    ? entry.templateSnapshot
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
  .card::before, .card::after { content:''; display:block; position:absolute; left:0; right:0; height:14px;
    background-image:linear-gradient(135deg, transparent 50%, #fff 50%), linear-gradient(45deg, transparent 50%, #fff 50%);
    background-size:14px 14px; background-repeat:repeat-x; }
  .card::before { top:-14px; transform:rotate(180deg); }
  .card::after  { bottom:-14px; }
  .date { text-align:center; font-size:11px; color:rgba(23,19,16,0.55); margin-bottom:6px; letter-spacing:0.05em; }
  .b-text { line-height:1.35; margin:2px 0; font-family:'JetBrains Mono',monospace; }
  .b-sep { text-align:center; color:rgba(23,19,16,0.4); letter-spacing:0.05em; margin:4px 0; font-size:10px; overflow:hidden; white-space:nowrap; }
  .b-photo { margin:8px 0; background:#f5ede0; padding:4px; }
  .b-photo img { width:100%; display:block; }
  .b-logo { display:flex; justify-content:center; margin:4px 0; }
  .b-logo img { max-width:60%; max-height:60px; object-fit:contain; }
  .meta { text-align:center; font-size:10px; color:rgba(23,19,16,0.45); letter-spacing:0.15em;
    text-transform:uppercase; margin-top:16px; padding-top:10px; border-top:1px dashed rgba(23,19,16,0.15); }
  .save { display:block; text-align:center; margin:16px auto 0; padding:12px 20px;
    background:#171310; color:#fff; border-radius:999px; text-decoration:none;
    font-size:12px; letter-spacing:0.2em; text-transform:uppercase; }
</style>
</head><body>
  <main class="card">
    <div class="date">${escapeHtml(date)}</div>
    ${renderTemplateBlocks(template, photoUrl)}
    <div class="meta">Receipt #${escapeHtml(entry.id.replace(/_strip|_grid/,'').slice(-6))}</div>
    <a class="save" href="${photoUrl}" download>Save photo</a>
  </main>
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
