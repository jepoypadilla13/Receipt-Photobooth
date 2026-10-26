const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const LOGO_PATH = path.join(__dirname, '..', 'uploads', '_logo.png');

function getFrameSvg(frameType, width, height) {
  if (frameType === 'classic') {
    return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${width}" height="${height}" fill="none" stroke="white" stroke-width="16"/>
      <rect x="8" y="8" width="${width - 16}" height="${height - 16}" fill="none" stroke="black" stroke-width="4"/>
    </svg>`;
  }
  if (frameType === 'polaroid') {
    const side = 14;
    const bottom = 48;
    return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${width}" height="${side}" fill="white"/>
      <rect x="0" y="0" width="${side}" height="${height}" fill="white"/>
      <rect x="${width - side}" y="0" width="${side}" height="${height}" fill="white"/>
      <rect x="0" y="${height - bottom}" width="${width}" height="${bottom}" fill="white"/>
    </svg>`;
  }
  return null;
}

async function applyFrame(buffer, frameType) {
  if (!frameType || frameType === 'none') return buffer;
  const { width, height } = await sharp(buffer).metadata();
  const svg = getFrameSvg(frameType, width, height);
  if (!svg) return buffer;
  const frameBuffer = await sharp(Buffer.from(svg)).png().toBuffer();
  return sharp(buffer)
    .composite([{ input: frameBuffer, blend: 'over' }])
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function ditherBuffer(inputBuffer, paperWidth = 576) {
  // Enhancement pipeline before dithering. Tuned to match the lighter output
  // of the client-side (BT) pipeline — sharpen() was crushing shadows into
  // too much black ink; linear() offset lifts midtones.
  const { data, info } = await sharp(inputBuffer)
    .resize(paperWidth, null, { fit: 'inside' })
    .normalize()
    .linear(1.0, 30)
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const gray = new Float32Array(data);

  // Floyd-Steinberg threshold. 128 = neutral midpoint.
  // Lower = fewer pixels fall below the cutoff = lighter output.
  const THRESHOLD = 128;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const old = gray[idx];
      const nw = old < THRESHOLD ? 0 : 255;
      gray[idx] = nw;
      const err = old - nw;
      if (x + 1 < width)                   gray[idx + 1]                  += err * 7 / 16;
      if (y + 1 < height && x - 1 >= 0)    gray[(y + 1) * width + x - 1] += err * 3 / 16;
      if (y + 1 < height)                   gray[(y + 1) * width + x]     += err * 5 / 16;
      if (y + 1 < height && x + 1 < width) gray[(y + 1) * width + x + 1] += err * 1 / 16;
    }
  }

  const bytesPerRow = Math.ceil(width / 8);
  const ditherRows = [];
  for (let y = 0; y < height; y++) {
    const row = new Uint8Array(bytesPerRow);
    for (let x = 0; x < width; x++) {
      if (gray[y * width + x] < THRESHOLD) {
        const byteIdx = Math.floor(x / 8);
        const bitIdx = 7 - (x % 8);
        row[byteIdx] |= (1 << bitIdx);
      }
    }
    ditherRows.push(row);
  }

  return { ditherRows, width, height, bytesPerRow };
}

function escposInit()          { return Buffer.from([0x1b, 0x40]); }
function escposAlign(a)        { return Buffer.from([0x1b, 0x61, a]); }
function escposBold(on)        { return Buffer.from([0x1b, 0x45, on ? 0x01 : 0x00]); }
function escposFeed(n = 1)     { return Buffer.from(new Array(n).fill(0x0a)); }
function escposCut()           { return Buffer.from([0x1d, 0x56, 0x42, 0x00]); }

// Map common Unicode punctuation and accented letters to ASCII before the
// printer's single-byte codepage drops them to '?'.
const TRANSLIT = {
  '–': '-', '—': '-', '−': '-',
  '‘': "'", '’': "'", '‚': ',', '′': "'",
  '“': '"', '”': '"', '„': '"', '″': '"',
  '…': '...', ' ': ' ', '·': '.',
  'á': 'a', 'à': 'a', 'ä': 'a', 'â': 'a', 'ã': 'a', 'å': 'a',
  'é': 'e', 'è': 'e', 'ë': 'e', 'ê': 'e',
  'í': 'i', 'ì': 'i', 'ï': 'i', 'î': 'i',
  'ó': 'o', 'ò': 'o', 'ö': 'o', 'ô': 'o', 'õ': 'o',
  'ú': 'u', 'ù': 'u', 'ü': 'u', 'û': 'u',
  'ñ': 'n', 'ç': 'c', 'ß': 'ss',
  'Á': 'A', 'À': 'A', 'Ä': 'A', 'Â': 'A', 'Ã': 'A', 'Å': 'A',
  'É': 'E', 'È': 'E', 'Ë': 'E', 'Ê': 'E',
  'Í': 'I', 'Ì': 'I', 'Ï': 'I', 'Î': 'I',
  'Ó': 'O', 'Ò': 'O', 'Ö': 'O', 'Ô': 'O', 'Õ': 'O',
  'Ú': 'U', 'Ù': 'U', 'Ü': 'U', 'Û': 'U',
  'Ñ': 'N', 'Ç': 'C',
};

function transliterate(str) {
  let out = '';
  for (const ch of str) out += TRANSLIT[ch] ?? ch;
  return out;
}

function textBytes(str) {
  const normalized = transliterate(str);
  const bytes = [];
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    bytes.push(code < 256 ? code : 63);
  }
  return Buffer.from(bytes);
}

function bitmapBlock(ditherRows, height, bytesPerRow) {
  const xL = bytesPerRow & 0xff;
  const xH = (bytesPerRow >> 8) & 0xff;
  const yL = height & 0xff;
  const yH = (height >> 8) & 0xff;
  return [
    Buffer.from([0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH]),
    Buffer.concat(ditherRows.map(r => Buffer.from(r))),
  ];
}

/* ─────── Template renderer ─────── */

const ALIGN_MAP = { left: 0, center: 1, right: 2 };

function defaultTemplate(settings) {
  const blocks = [];
  if (settings.eventName) blocks.push({ type: 'text', text: settings.eventName, align: 'center', bold: true });
  if (settings.subtitle)  blocks.push({ type: 'text', text: settings.subtitle, align: 'center' });
  blocks.push({ type: 'separator' });
  blocks.push({ type: 'photo' });
  blocks.push({ type: 'separator' });
  if (settings.footer)    blocks.push({ type: 'text', text: settings.footer, align: 'center' });
  blocks.push({ type: 'feed', lines: 4 });
  return blocks;
}

function renderText(block) {
  const align = ALIGN_MAP[block.align] ?? 1;
  const parts = [escposAlign(align)];
  if (block.bold) parts.push(escposBold(true));
  if (block.double) parts.push(Buffer.from([0x1d, 0x21, 0x11])); // GS ! double w+h
  parts.push(textBytes(block.text || ''));
  if (block.double) parts.push(Buffer.from([0x1d, 0x21, 0x00]));
  if (block.bold) parts.push(escposBold(false));
  parts.push(escposFeed(1));
  return Buffer.concat(parts);
}

function renderSeparator(block, paperWidth) {
  const ch = (block.char || '-').slice(0, 1);
  const cols = paperWidth >= 576 ? 48 : 32;
  return Buffer.concat([escposAlign(1), textBytes(ch.repeat(cols)), escposFeed(1)]);
}

function renderFeed(block) {
  return escposFeed(Math.max(1, Math.min(8, Number(block.lines) || 1)));
}

async function renderLogo(paperWidth) {
  if (!fs.existsSync(LOGO_PATH)) return Buffer.alloc(0);
  const raw = fs.readFileSync(LOGO_PATH);
  const maxH = Math.floor(paperWidth * 0.6);
  const prepped = await sharp(raw)
    .resize(paperWidth, maxH, { fit: 'inside', background: { r: 255, g: 255, b: 255 } })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .toBuffer();
  const { ditherRows, height, bytesPerRow } = await ditherBuffer(prepped, paperWidth);
  return Buffer.concat([escposAlign(1), ...bitmapBlock(ditherRows, height, bytesPerRow), escposFeed(1)]);
}

function renderPhoto(photoParts) {
  if (!photoParts) return Buffer.alloc(0);
  return Buffer.concat([escposAlign(1), ...photoParts]);
}

async function renderBlock(block, ctx, paperWidth) {
  switch (block.type) {
    case 'text':      return renderText(block);
    case 'separator': return renderSeparator(block, paperWidth);
    case 'feed':      return renderFeed(block);
    case 'logo':      return renderLogo(paperWidth);
    case 'photo':     return renderPhoto(ctx.photoParts);
    default:          return Buffer.alloc(0);
  }
}

async function renderTemplate(blocks, ctx, paperWidth) {
  const parts = [escposInit()];
  for (const block of blocks) parts.push(await renderBlock(block, ctx, paperWidth));
  parts.push(escposCut());
  return Buffer.concat(parts);
}

function normalizePaperWidth(w) {
  const n = Number(w) || 576;
  // Snap to printer-native dot widths to avoid odd byte alignment.
  if (n <= 384) return 384; // 58mm
  return 576;               // 80mm
}

async function processImage(inputBuffer, settings) {
  const paperWidth = normalizePaperWidth(settings.paperWidth);
  const framed = await applyFrame(inputBuffer, settings.frame || 'none');
  const { ditherRows, height, bytesPerRow } = await ditherBuffer(framed, paperWidth);
  const photoParts = bitmapBlock(ditherRows, height, bytesPerRow);
  const blocks = (Array.isArray(settings.template) && settings.template.length)
    ? settings.template
    : defaultTemplate(settings);
  return renderTemplate(blocks, { photoParts }, paperWidth);
}

async function processStrip(inputBuffers, settings) {
  const paperWidth = normalizePaperWidth(settings.paperWidth);
  const composite = await createCompositeStrip(inputBuffers, settings.frame || 'none', paperWidth);
  const { ditherRows, height, bytesPerRow } = await ditherBuffer(composite, paperWidth);
  const photoParts = bitmapBlock(ditherRows, height, bytesPerRow);
  const blocks = (Array.isArray(settings.template) && settings.template.length)
    ? settings.template
    : defaultTemplate(settings);
  return renderTemplate(blocks, { photoParts }, paperWidth);
}

async function createCompositeStrip(inputBuffers, frame = 'none', paperWidth = 576) {
  const width = normalizePaperWidth(paperWidth);
  const gap = 8;
  const processed = [];
  for (const buf of inputBuffers) {
    const framed = await applyFrame(buf, frame);
    const resized = await sharp(framed)
      .resize(width, null, { fit: 'inside' })
      .jpeg({ quality: 85 })
      .toBuffer();
    processed.push(resized);
  }
  const metas = await Promise.all(processed.map(b => sharp(b).metadata()));
  const totalHeight = metas.reduce((h, m) => h + m.height, 0) + gap * (processed.length - 1);
  const compositeOps = [];
  let y = 0;
  for (let i = 0; i < processed.length; i++) {
    compositeOps.push({ input: processed[i], top: y, left: 0 });
    y += metas[i].height + gap;
  }
  return sharp({
    create: { width, height: totalHeight, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite(compositeOps)
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function buildGridBuffer(inputBuffers, frame, paperWidth) {
  // 2x2 grid. Each cell is (paperWidth - gap) / 2 wide; we composite as a
  // single JPEG so the existing dither pipeline can render one bitmap block.
  if (inputBuffers.length !== 4) throw new Error('Grid requires exactly 4 photos');
  const width = normalizePaperWidth(paperWidth);
  const gap = 8;
  const cell = Math.floor((width - gap) / 2);
  const processed = [];
  for (const buf of inputBuffers) {
    const framed = await applyFrame(buf, frame);
    const cropped = await sharp(framed)
      .resize(cell, cell, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 88 })
      .toBuffer();
    processed.push(cropped);
  }
  const totalHeight = cell * 2 + gap;
  const ops = [
    { input: processed[0], top: 0,           left: 0 },
    { input: processed[1], top: 0,           left: cell + gap },
    { input: processed[2], top: cell + gap,  left: 0 },
    { input: processed[3], top: cell + gap,  left: cell + gap },
  ];
  return sharp({
    create: { width, height: totalHeight, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .composite(ops)
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function processGrid(inputBuffers, settings) {
  const paperWidth = normalizePaperWidth(settings.paperWidth);
  const composite = await buildGridBuffer(inputBuffers, settings.frame || 'none', paperWidth);
  const { ditherRows, height, bytesPerRow } = await ditherBuffer(composite, paperWidth);
  const photoParts = bitmapBlock(ditherRows, height, bytesPerRow);
  const blocks = (Array.isArray(settings.template) && settings.template.length)
    ? settings.template
    : defaultTemplate(settings);
  return renderTemplate(blocks, { photoParts }, paperWidth);
}

async function createCompositeGrid(inputBuffers, frame = 'none', paperWidth = 576) {
  return buildGridBuffer(inputBuffers, frame, paperWidth);
}

module.exports = { processImage, processStrip, processGrid, createCompositeStrip, createCompositeGrid, defaultTemplate, LOGO_PATH };
