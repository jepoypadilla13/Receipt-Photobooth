const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TOKEN_FILE = path.join(__dirname, '..', '.admin_token');

let cached = null;

function getToken() {
  if (cached) return cached;
  if (process.env.ADMIN_TOKEN) {
    cached = process.env.ADMIN_TOKEN.trim();
    return cached;
  }
  try {
    const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
    if (t) {
      cached = t;
      return cached;
    }
  } catch {}
  cached = crypto.randomBytes(24).toString('base64url');
  fs.writeFileSync(TOKEN_FILE, cached, { mode: 0o600 });
  return cached;
}

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireAuth(req, res, next) {
  const expected = getToken();
  const header = req.get('Authorization') || '';
  const [scheme, provided] = header.split(' ');
  if (scheme !== 'Bearer' || !provided || !timingSafeEqual(provided, expected)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

module.exports = { requireAuth, getToken };
