const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = path.join(__dirname, '..', 'settings.json');

const defaults = {
  eventName: 'Photo Booth',
  subtitle: '',
  footer: 'Thank you!',
  stripCount: 1,
  countdown: 3,
  paperWidth: 576,
  frame: 'none',
  mode: 'single',
  connectionMode: 'bluetooth', // 'wifi' | 'bluetooth' | 'none'
  printerIp: '',
  printerPort: 9100,
  copies: 1,
  autoPrint: false,
};

if (!fs.existsSync(SETTINGS_PATH)) {
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(defaults, null, 2));
}

function getSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return { ...defaults };
  }
}

function saveSettings(data) {
  const current = getSettings();
  const merged = { ...current, ...data };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(merged, null, 2));
  return merged;
}

module.exports = { getSettings, saveSettings };
