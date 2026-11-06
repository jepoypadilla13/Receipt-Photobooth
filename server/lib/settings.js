const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = process.env.SETTINGS_PATH || path.join(__dirname, '..', 'settings.json');

const defaults = {
  eventName: 'Sulyap',
  subtitle: 'Snap it · Keep it',
  footer: 'Thanks for the memory',
  stripCount: 1,
  countdown: 3,
  paperWidth: 576,
  frame: 'none',
  mode: 'single',
  connectionMode: 'bluetooth', // 'wifi' | 'bluetooth' | 'usb' | 'none'
  printerIp: '',
  printerPort: 9100,
  usbVendorId: 0,
  usbProductId: 0,
  copies: 1,
  autoPrint: false,
  templateMode: 'open',        // 'open' = customer picks per session; 'locked' = use activeTemplateId
  activeTemplateId: 'default', // only honoured when templateMode === 'locked'
};

if (!fs.existsSync(SETTINGS_PATH)) {
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(defaults, null, 2));
}

function writeJsonAtomic(filePath, data) {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

let settingsLock = Promise.resolve();
function withLock(fn) {
  const run = () => Promise.resolve().then(fn);
  const next = settingsLock.then(run, run);
  settingsLock = next.catch(() => {});
  return next;
}

function getSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return { ...defaults };
  }
}

async function saveSettings(data) {
  return withLock(() => {
    const current = getSettings();
    const merged = { ...current, ...data };
    writeJsonAtomic(SETTINGS_PATH, merged);
    return merged;
  });
}

module.exports = { getSettings, saveSettings };
