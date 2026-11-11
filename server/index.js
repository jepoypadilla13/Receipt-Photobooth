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
app.get('/p/:id', (req, res) => {
  const entry = readPhotosIndex().find(e => e.id === req.params.id);
  if (!entry) return res.status(404).send('Not found');
  // Prefer the snapshot captured at upload time; fall back to current settings
  // (older entries that pre-date the snapshot feature).
  const s = getSettings();
  const snap = entry.brandSnapshot || {};
  const eventName = snap.eventName || s.eventName || 'Sulyap';
  const subtitle = snap.subtitle || s.subtitle || '';
  const footer = snap.footer || s.footer || 'Thanks for the memory';
  const photoUrl = `/uploads/${entry.filename}`;
  const date = new Date(entry.timestamp).toLocaleDateString(undefined, { weekday:'short', day:'numeric', month:'short', year:'numeric' });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(eventName)} — your receipt</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:wght@400;700&family=JetBrains+Mono:wght@400;700&display=swap" rel="stylesheet">
<style>
  :root { --ink:#171310; --cream:#fdfaf2; --cream2:#f5ede0; }
  * { box-sizing:border-box; }
  html,body { margin:0; padding:0; background:#1b1915; color:var(--ink); font-family:'Fraunces',serif; }
  body { min-height:100svh; display:flex; align-items:center; justify-content:center; padding:24px; }
  .card { background:#fff; width:100%; max-width:380px; padding:24px 22px 28px; border-radius:6px;
    box-shadow:0 24px 70px rgba(0,0,0,0.35); font-family:'JetBrains Mono',monospace;
    position:relative; }
  .card::before, .card::after { content:''; display:block; position:absolute; left:0; right:0; height:14px;
    background-image:linear-gradient(135deg, transparent 50%, #fff 50%), linear-gradient(45deg, transparent 50%, #fff 50%);
    background-size:14px 14px; background-position:0 0; background-repeat:repeat-x; }
  .card::before { top:-14px; transform:rotate(180deg); }
  .card::after  { bottom:-14px; }
  .title { font-family:'Fraunces',serif; font-weight:700; font-size:28px; text-align:center;
    line-height:1.1; margin:0 0 4px; letter-spacing:0.01em; }
  .subtitle { text-align:center; font-size:12px; letter-spacing:0.14em; text-transform:uppercase;
    color:rgba(23,19,16,0.65); }
  .date { text-align:center; font-size:11px; color:rgba(23,19,16,0.55); margin-top:6px; }
  .sep { border:0; border-top:1.5px dashed rgba(23,19,16,0.3); margin:16px -4px; }
  .photo-wrap { background:#f5ede0; padding:6px; border-radius:2px; }
  .photo-wrap img { width:100%; display:block; border-radius:1px; }
  .footer { text-align:center; font-size:13px; font-family:'Fraunces',serif; font-weight:700;
    margin-top:14px; letter-spacing:0.01em; }
  .meta { text-align:center; font-size:10px; color:rgba(23,19,16,0.45); letter-spacing:0.15em;
    text-transform:uppercase; margin-top:14px; }
  .save { display:block; text-align:center; margin:18px auto 0; padding:12px 20px;
    background:var(--ink); color:#fff; border-radius:999px; text-decoration:none; font-family:'JetBrains Mono',monospace;
    font-size:12px; letter-spacing:0.2em; text-transform:uppercase; }
  .save:active { transform:scale(0.98); }
</style>
</head><body>
  <main class="card">
    <h1 class="title">${escapeHtml(eventName)}</h1>
    ${subtitle ? `<div class="subtitle">${escapeHtml(subtitle)}</div>` : ''}
    <div class="date">${escapeHtml(date)}</div>
    <hr class="sep"/>
    <div class="photo-wrap"><img src="${photoUrl}" alt="Your photo"/></div>
    <hr class="sep"/>
    <div class="footer">${escapeHtml(footer)}</div>
    <div class="meta">Receipt #${escapeHtml(entry.id.slice(-6))}</div>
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
