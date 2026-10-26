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
