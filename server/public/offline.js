// Receipt Photobooth — offline engine
// Client-side dithering + ESC/POS rendering + IndexedDB cache + upload queue.
// Single global: window.PhotoboothOffline
(function (global) {
  /* ─────────── ESC/POS primitives ─────────── */
  const ESC = 0x1b, GS = 0x1d, LF = 0x0a;
  const u = (...bytes) => new Uint8Array(bytes);
  const concat = (...arrs) => {
    let n = 0;
    for (const a of arrs) n += a.length;
    const out = new Uint8Array(n);
    let off = 0;
    for (const a of arrs) { out.set(a, off); off += a.length; }
    return out;
  };
  const E = {
    init:   () => u(ESC, 0x40),
    align:  (a) => u(ESC, 0x61, a),
    bold:   (on) => u(ESC, 0x45, on ? 1 : 0),
    double: (on) => u(GS, 0x21, on ? 0x11 : 0x00),
    feed:   (n = 1) => new Uint8Array(new Array(n).fill(LF)),
    cut:    () => u(GS, 0x56, 0x42, 0x00),
  };
  const ALIGN_MAP = { left: 0, center: 1, right: 2 };

  function textBytes(str) {
    const s = String(str || '');
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      out[i] = c < 256 ? c : 63;
    }
    return out;
  }

  function bitmapBlock(rows, height, bytesPerRow) {
    const header = u(
      GS, 0x76, 0x30, 0x00,
      bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff,
      height & 0xff, (height >> 8) & 0xff,
    );
    const data = new Uint8Array(rows.length * bytesPerRow);
    for (let i = 0; i < rows.length; i++) data.set(rows[i], i * bytesPerRow);
    return concat(header, data);
  }

  /* ─────────── Image processing (canvas-based) ─────────── */
  function normalizePaperWidth(w) {
    const n = Number(w) || 576;
    return n <= 384 ? 384 : 576;
  }

  async function loadImage(blob) {
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(blob); } catch {}
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
      img.src = url;
    });
  }

  async function ditherToBitmapBytes(blob, paperWidth, threshold = 125) {
    const t0 = performance.now();
    const img = await loadImage(blob);
    const srcW = img.width || img.naturalWidth;
    const srcH = img.height || img.naturalHeight;
    const targetW = paperWidth;
    const targetH = Math.max(1, Math.round(srcH * targetW / srcW));
    const srcCropH = srcH;
    const srcCropY = 0;
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.filter = 'blur(0.6px) brightness(1.2) contrast(0.85)';
    ctx.drawImage(img, 0, srcCropY, srcW, srcCropH, 0, 0, targetW, targetH);
    ctx.filter = 'none';
    const { data } = ctx.getImageData(0, 0, targetW, targetH);
    const t1 = performance.now();

    const gray = new Float32Array(targetW * targetH);
    let minV = 255, maxV = 0;
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const g = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      gray[p] = g;
      if (g < minV) minV = g;
      if (g > maxV) maxV = g;
    }
    const range = (maxV - minV) || 1;
    for (let i = 0; i < gray.length; i++) {
      const stretched = (gray[i] - minV) * 255 / range;
      const boosted = stretched * 1.15 + 10;
      gray[i] = boosted < 0 ? 0 : boosted > 255 ? 255 : boosted;
    }
    const t2 = performance.now();

    const THRESHOLD = threshold;
    const w = targetW, h = targetH;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const old = gray[idx];
        const nw = old < THRESHOLD ? 0 : 255;
        gray[idx] = nw;
        const err = old - nw;
        if (x + 1 < w)                gray[idx + 1]             += err * 7 / 16;
        if (y + 1 < h && x > 0)       gray[(y + 1) * w + x - 1] += err * 3 / 16;
        if (y + 1 < h)                gray[(y + 1) * w + x]     += err * 5 / 16;
        if (y + 1 < h && x + 1 < w)   gray[(y + 1) * w + x + 1] += err * 1 / 16;
      }
    }
    const t3 = performance.now();

    const bytesPerRow = Math.ceil(w / 8);
    const rows = new Array(h);
    for (let y = 0; y < h; y++) {
      const row = new Uint8Array(bytesPerRow);
      for (let x = 0; x < w; x++) {
        if (gray[y * w + x] < THRESHOLD) {
          row[x >> 3] |= 1 << (7 - (x & 7));
        }
      }
      rows[y] = row;
    }
    const t4 = performance.now();
    console.log(`[dither] ${targetW}×${targetH}px  total=${(t4-t0).toFixed(0)}ms  decode+draw=${(t1-t0).toFixed(0)}ms  gray+normalize=${(t2-t1).toFixed(0)}ms  floyd-steinberg=${(t3-t2).toFixed(0)}ms  pack=${(t4-t3).toFixed(0)}ms`);
    return bitmapBlock(rows, h, bytesPerRow);
  }

  /* ─────────── Template renderer ─────────── */
  function renderText(b) {
    const align = ALIGN_MAP[b.align] ?? 1;
    const parts = [E.align(align)];
    if (b.bold)   parts.push(E.bold(true));
    if (b.double) parts.push(E.double(true));
    parts.push(textBytes(b.text || ''));
    if (b.double) parts.push(E.double(false));
    if (b.bold)   parts.push(E.bold(false));
    parts.push(E.feed(1));
    return concat(...parts);
  }

  function renderSeparator(b, paperWidth) {
    const ch = (b.char || '-').slice(0, 1);
    const cols = paperWidth >= 576 ? 48 : 32;
    return concat(E.align(1), textBytes(ch.repeat(cols)), E.feed(1));
  }

  function renderFeed(b) {
    const lines = Math.max(1, Math.min(8, Number(b.lines) || 1));
    return E.feed(lines);
  }

  async function renderLogo(logoBlob, paperWidth, threshold) {
    if (!logoBlob) return new Uint8Array(0);
    const bytes = await ditherToBitmapBytes(logoBlob, paperWidth, threshold);
    return concat(E.align(1), bytes, E.feed(1));
  }

  function defaultTemplate(s) {
    const blocks = [];
    if (s.eventName) blocks.push({ type: 'text', text: s.eventName, align: 'center', bold: true });
    if (s.subtitle)  blocks.push({ type: 'text', text: s.subtitle, align: 'center' });
    blocks.push({ type: 'separator' });
    blocks.push({ type: 'photo' });
    blocks.push({ type: 'separator' });
    if (s.footer)    blocks.push({ type: 'text', text: s.footer, align: 'center' });
    blocks.push({ type: 'feed', lines: 4 });
    return blocks;
  }

  async function renderTemplate(blocks, ctx, paperWidth) {
    const parts = [E.init()];
    for (const b of blocks) {
      switch (b.type) {
        case 'text':      parts.push(renderText(b)); break;
        case 'separator': parts.push(renderSeparator(b, paperWidth)); break;
        case 'feed':      parts.push(renderFeed(b)); break;
        case 'logo':      parts.push(await renderLogo(ctx.logoBlob, paperWidth, ctx.threshold)); break;
        case 'photo':     if (ctx.photoBytes) parts.push(concat(E.align(1), ctx.photoBytes)); break;
      }
    }
    parts.push(E.cut());
    return concat(...parts);
  }

  /* ─────────── Multi-photo composites (strip + grid) ─────────── */
  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('toBlob failed')), 'image/jpeg', 0.92);
    });
  }

  async function compositeStrip(blobs, paperWidth) {
    const width = normalizePaperWidth(paperWidth);
    const gap = 8;
    // Shrink each frame to 75% of paper width to shorten the overall strip
    // without cropping. Shots are centered on the paper.
    const frameW = Math.round(width * 0.75);
    const marginX = Math.round((width - frameW) / 2);
    const imgs = [];
    for (const b of blobs) imgs.push(await loadImage(b));
    const sized = imgs.map(img => {
      const sw = img.width || img.naturalWidth;
      const sh = img.height || img.naturalHeight;
      return { img, w: frameW, h: Math.max(1, Math.round(sh * frameW / sw)) };
    });
    const totalH = sized.reduce((s, x) => s + x.h, 0) + gap * (sized.length - 1);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, totalH);
    let y = 0;
    for (const s of sized) {
      ctx.drawImage(s.img, marginX, y, s.w, s.h);
      y += s.h + gap;
    }
    return canvasToBlob(canvas);
  }

  async function compositeGrid(blobs, paperWidth) {
    if (blobs.length !== 4) throw new Error('Grid requires exactly 4 photos');
    const width = normalizePaperWidth(paperWidth);
    const gap = 8;
    const cell = Math.floor((width - gap) / 2);
    const imgs = [];
    for (const b of blobs) imgs.push(await loadImage(b));
    const totalH = cell * 2 + gap;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, totalH);
    const positions = [
      [0,           0],
      [cell + gap,  0],
      [0,           cell + gap],
      [cell + gap,  cell + gap],
    ];
    for (let i = 0; i < 4; i++) {
      // cover-fit each image into the cell square (centred crop)
      const img = imgs[i];
      const sw = img.width || img.naturalWidth;
      const sh = img.height || img.naturalHeight;
      const scale = Math.max(cell / sw, cell / sh);
      const dw = sw * scale, dh = sh * scale;
      const [dx, dy] = positions[i];
      ctx.save();
      ctx.beginPath();
      ctx.rect(dx, dy, cell, cell);
      ctx.clip();
      ctx.drawImage(img, dx + (cell - dw) / 2, dy + (cell - dh) / 2, dw, dh);
      ctx.restore();
    }
    return canvasToBlob(canvas);
  }

  // Custom portrait boarding-pass canvas layout (matches the printed ticket design).
  // No rotation — the "BOARDING PASS" label is drawn rotated inline on the right column.
  async function buildBoardingPassReceipt(photoBlob, settings, logoBlob) {
    const W         = normalizePaperWidth(settings.paperWidth);
    const threshold = settings.connectionMode === 'usb' ? 105 : 125;

    const PAD  = Math.round(W * 0.038);
    const xs   = Math.round(W * 0.026);
    const sm   = Math.round(W * 0.033);
    const md   = Math.round(W * 0.042);
    const lg   = Math.round(W * 0.052);
    const xl   = Math.round(W * 0.069);
    const xxl  = Math.round(W * 0.100);
    const MONO = '"JetBrains Mono", "Courier New", monospace';

    const fromCode  = settings.boardingFrom      || 'BCD';
    const toCode    = settings.boardingTo        || 'MNL';
    const flight    = settings.boardingFlight    || 'SY 001';
    const gate      = settings.boardingGate      || 'B4';
    const seat      = settings.boardingSeat      || '12A';
    const dateStr   = settings.boardingDate      || new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
    const passenger = settings.boardingPassenger || 'GUEST';
    const eventName = (settings.eventName || '').toUpperCase();
    const subtitle  = (settings.subtitle  || '').toUpperCase();

    const canvas  = document.createElement('canvas');
    canvas.width  = W;
    canvas.height = 2400;
    const ctx     = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, 2400);
    ctx.textBaseline = 'top';

    let y = 0;

    function drawBarcode(bx, top, bW, bH) {
      let seed = 0x1337beef;
      const lcg = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0xffffffff; };
      ctx.fillStyle = '#000';
      let x = bx;
      while (x < bx + bW) {
        const barW = 1 + Math.round(lcg() * 2);   // 1–3px bars
        const gap  = 3 + Math.round(lcg() * 3);   // 3–6px gaps — cleaner look
        ctx.fillRect(x, top, barW, bH);
        x += barW + gap;
      }
    }

    function dashedLine(lineY) {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#000';
      ctx.lineWidth   = 1;
      ctx.beginPath();
      ctx.moveTo(sm + 4, lineY);
      ctx.lineTo(W, lineY);
      ctx.stroke();
      ctx.restore();
      ctx.font         = `400 ${sm}px ${MONO}`;
      ctx.fillStyle    = '#000';
      ctx.textAlign    = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('✂', 2, lineY);
      ctx.textBaseline = 'top';
    }

    function rotText(text, cx, cy, sz, bold) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-Math.PI / 2);
      ctx.font         = `${bold ? '700' : '400'} ${sz}px ${MONO}`;
      ctx.fillStyle    = '#000';
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }

    // ── 1. HEADER ──
    y += PAD;
    ctx.textAlign = 'center';

    ctx.font = `400 ${xs}px ${MONO}`;
    ctx.fillStyle = '#000';
    ctx.fillText('THE', W / 2, y);
    y += xs + 2;

    ctx.font = `700 italic ${xxl}px ${MONO}`;
    ctx.fillText('Receipt', W / 2, y);
    y += xxl + 4;

    ctx.font = `400 ${sm}px ${MONO}`;
    ctx.fillText('PHOTOBOOTH', W / 2, y);
    y += sm + 6;

    if (eventName) {
      ctx.font = `400 ${xs}px ${MONO}`;
      ctx.fillStyle = '#444';
      ctx.fillText(eventName, W / 2, y);
      y += xs + 4;
    }
    if (subtitle) {
      ctx.font = `400 ${xs}px ${MONO}`;
      ctx.fillStyle = '#888';
      ctx.fillText(subtitle, W / 2, y);
      y += xs + 4;
    }
    y += PAD / 2;

    // ── 2. PHOTO ──
    const photoImg = photoBlob ? await loadImage(photoBlob) : null;
    if (photoImg) {
      const iw = photoImg.naturalWidth  || photoImg.width  || 1;
      const ih = photoImg.naturalHeight || photoImg.height || 1;
      const ph = Math.round(W * ih / iw);
      ctx.strokeStyle = '#000';
      ctx.lineWidth   = 2;
      ctx.strokeRect(0, y, W, ph);
      ctx.save();
      ctx.filter = 'brightness(1.4) contrast(0.85)';
      ctx.drawImage(photoImg, 0, y, W, ph);
      ctx.restore();
      y += ph;
    }
    y += PAD / 2;

    // ── 3. TEAR LINE ──
    dashedLine(y);
    y += PAD;

    // ── 4. INFO SECTION (barcode | flight info | BOARDING PASS) ──
    const BC_W   = Math.round(W * 0.07);
    const BP_W   = Math.round(W * 0.07);
    const INFO_W = W - BC_W - BP_W;
    const INFO_H = Math.round(W * 0.60);
    const infoY  = y;

    drawBarcode(0, infoY, BC_W, INFO_H);
    rotText('BOARDING PASS', W - BP_W / 2, infoY + INFO_H / 2, sm, true);

    const cPad = Math.round(INFO_W * 0.04);
    const cL   = BC_W + cPad;
    const cR   = BC_W + INFO_W - cPad;
    const cMid = BC_W + INFO_W / 2;

    let iy = infoY + PAD / 2;
    ctx.textBaseline = 'top';

    // Airport codes
    ctx.font = `700 ${xl}px ${MONO}`;
    ctx.fillStyle = '#000';
    ctx.textAlign = 'left';
    ctx.fillText(fromCode, cL, iy);
    ctx.textAlign = 'right';
    ctx.fillText(toCode, cR, iy);
    ctx.textAlign = 'center';
    ctx.font = `400 ${lg}px ${MONO}`;
    ctx.fillText('✈', cMid, iy + Math.round((xl - lg) / 2));

    // FROM / TO labels
    ctx.font = `400 ${xs}px ${MONO}`;
    ctx.fillStyle = '#666';
    ctx.textAlign = 'left';
    ctx.fillText('FROM', cL, iy + xl + 2);
    ctx.textAlign = 'right';
    ctx.fillText('TO', cR, iy + xl + 2);

    iy += xl + xs + 10;

    // Divider
    ctx.strokeStyle = '#ccc';
    ctx.lineWidth   = 0.5;
    ctx.beginPath();
    ctx.moveTo(cL, iy);
    ctx.lineTo(cR, iy);
    ctx.stroke();
    iy += 8;

    // Flight / Gate / Seat
    const col3W = Math.floor((cR - cL) / 3);
    const fcols = [
      { lbl: 'FLIGHT', val: flight, x: cL },
      { lbl: 'GATE',   val: gate,   x: cL + col3W },
      { lbl: 'SEAT',   val: seat,   x: cL + col3W * 2 },
    ];
    for (const c of fcols) {
      ctx.font = `400 ${xs}px ${MONO}`;
      ctx.fillStyle = '#666';
      ctx.textAlign = 'left';
      ctx.fillText(c.lbl, c.x, iy);
      ctx.font = `700 ${md}px ${MONO}`;
      ctx.fillStyle = '#000';
      ctx.fillText(c.val, c.x, iy + xs + 2);
    }
    iy += xs + md + 10;

    // Date
    ctx.font = `400 ${xs}px ${MONO}`;
    ctx.fillStyle = '#666';
    ctx.textAlign = 'left';
    ctx.fillText('DATE', cL, iy);
    ctx.font = `400 ${sm}px ${MONO}`;
    ctx.fillStyle = '#000';
    ctx.fillText(dateStr, cL, iy + xs + 2);
    iy += xs + sm + 10;

    // Passenger
    ctx.font = `400 ${xs}px ${MONO}`;
    ctx.fillStyle = '#666';
    ctx.fillText('PASSENGER', cL, iy);
    ctx.font = `400 ${sm}px ${MONO}`;
    ctx.fillStyle = '#000';
    ctx.fillText(passenger.toUpperCase(), cL, iy + xs + 2);

    y = infoY + INFO_H + PAD / 2;

    // ── 5. TEAR LINE ──
    dashedLine(y);
    y += PAD;

    // ── 6. STUB SECTION ──
    const STUB_H = Math.round(W * 0.26);
    const stubY  = y;

    drawBarcode(0, stubY, BC_W, STUB_H);

    const tktNum = settings.ticketNumber ? String(settings.ticketNumber).padStart(3, '0') : '001';
    rotText(`No. ${tktNum}`, W - BP_W / 2, stubY + STUB_H / 2, xs, false);

    let sy = stubY + Math.round((STUB_H - xl - lg - xs) / 2);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'center';

    ctx.font = `700 ${xl}px ${MONO}`;
    ctx.fillStyle = '#000';
    ctx.fillText(`${fromCode} ✈ ${toCode}`, cMid, sy);
    sy += xl + 6;

    ctx.font = `700 italic ${lg}px ${MONO}`;
    ctx.fillText('Receipt', cMid, sy);
    sy += lg + 4;

    ctx.font = `400 ${xs}px ${MONO}`;
    ctx.fillStyle = '#555';
    ctx.fillText('PHOTOBOOTH', cMid, sy);

    y = stubY + STUB_H + PAD;

    // ── CROP + DITHER ──
    const contentH    = Math.min(y, 2400);
    const cropped     = document.createElement('canvas');
    cropped.width     = W;
    cropped.height    = contentH;
    cropped.getContext('2d').drawImage(canvas, 0, 0);
    const croppedBlob = await canvasToBlob(cropped);
    const rasterBytes = await ditherToBitmapBytes(croppedBlob, W, threshold);
    return concat(E.init(), E.align(1), rasterBytes, E.cut());
  }

  async function buildReceipt(photoBlob, settings, logoBlob) {
    const paperWidth = normalizePaperWidth(settings.paperWidth);
    // USB prints darker on this printer (firmware heat accumulation) — use a
    // lower threshold to pre-lighten the bitmap. BLE/WiFi stay at the baseline.
    const threshold = settings.connectionMode === 'usb' ? 105 : 125;
    const photoBytes = await ditherToBitmapBytes(photoBlob, paperWidth, threshold);
    const blocks = (Array.isArray(settings.template) && settings.template.length)
      ? settings.template
      : defaultTemplate(settings);
    return renderTemplate(blocks, { photoBytes, logoBlob, threshold }, paperWidth);
  }

  /* ─────────── IndexedDB cache ─────────── */
  const DB_NAME = 'photobooth';
  const DB_VERSION = 1;
  // Hard cap so a long network outage can't balloon IDB. At ~100 KB per JPEG
  // this bounds queue storage to ~50 MB. Oldest-first eviction.
  const QUEUE_CAP = 500;

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv'))    db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id', autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function kvGet(key) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readonly');
      const r = tx.objectStore('kv').get(key);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function kvSet(key, value) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }
  async function queueAdd(item) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const tx = db.transaction('queue', 'readwrite');
      const r = tx.objectStore('queue').add(item);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function queueList() {
    const db = await openDb();
    return new Promise((res, rej) => {
      const tx = db.transaction('queue', 'readonly');
      const r = tx.objectStore('queue').getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => rej(r.error);
    });
  }
  async function queueRemove(id) {
    const db = await openDb();
    return new Promise((res, rej) => {
      const tx = db.transaction('queue', 'readwrite');
      tx.objectStore('queue').delete(id);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  }

  /* ─────────── Sync ─────────── */
  async function refreshCacheFromServer() {
    try {
      const r = await fetch('/api/settings', { cache: 'no-store' });
      if (r.ok) await kvSet('settings', await r.json());
    } catch {}
    try {
      const r = await fetch('/api/logo', { cache: 'no-store' });
      const meta = r.ok ? await r.json() : { exists: false };
      if (meta.exists) {
        const b = await fetch('/uploads/_logo.png?t=' + Date.now(), { cache: 'no-store' });
        if (b.ok) await kvSet('logo', await b.blob());
      } else {
        await kvSet('logo', null);
      }
    } catch {}
  }

  async function getCachedSettings() { return (await kvGet('settings')) || null; }
  async function getCachedLogo()     { return (await kvGet('logo'))     || null; }

  async function enqueueUpload(kind, blobs, meta) {
    // kind: 'single' | 'strip' | 'grid'
    // meta: { eventName, subtitle, footer, template } — snapshot of receipt settings at shoot time
    const existing = await queueList();
    if (existing.length >= QUEUE_CAP) {
      const overflow = existing.length - QUEUE_CAP + 1;
      for (let i = 0; i < overflow; i++) await queueRemove(existing[i].id);
    }
    return queueAdd({ kind, blobs: Array.isArray(blobs) ? blobs : [blobs], meta: meta || null, ts: Date.now() });
  }

  async function tryDrainQueue() {
    const items = await queueList();
    let synced = 0;
    for (const item of items) {
      try {
        const kind = item.kind || 'single';
        const blobs = item.blobs || (item.blob ? [item.blob] : []);
        if (!blobs.length) { await queueRemove(item.id); continue; }
        const fd = new FormData();
        let url;
        if (kind === 'strip') {
          url = '/api/photos/upload-strip';
          blobs.forEach((b, i) => fd.append('photos', b, `queued_${item.id}_${i + 1}.jpg`));
        } else if (kind === 'grid') {
          url = '/api/photos/upload-grid';
          blobs.forEach((b, i) => fd.append('photos', b, `queued_${item.id}_${i + 1}.jpg`));
        } else {
          url = '/api/photos/upload';
          fd.append('photo', blobs[0], `queued_${item.id}.jpg`);
        }
        if (item.meta) {
          const m = item.meta;
          if (m.eventName) fd.append('eventName', m.eventName);
          if (m.subtitle)  fd.append('subtitle',  m.subtitle);
          if (m.footer)    fd.append('footer',     m.footer);
          if (m.template)  fd.append('template',   typeof m.template === 'string' ? m.template : JSON.stringify(m.template));
        }
        const r = await fetch(url, { method: 'POST', body: fd });
        if (r.ok) { await queueRemove(item.id); synced++; continue; }
        // 4xx = this specific item is unretriable (bad shape, too big, etc.);
        // drop it so it doesn't block the rest of the queue forever.
        // 5xx or network error = the server/connection is the problem, stop.
        if (r.status >= 400 && r.status < 500) { await queueRemove(item.id); continue; }
        break;
      } catch { break; }
    }
    return { synced, remaining: items.length - synced };
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  global.PhotoboothOffline = {
    buildReceipt,
    buildBoardingPassReceipt,
    compositeStrip,
    compositeGrid,
    normalizePaperWidth,
    refreshCacheFromServer,
    getCachedSettings,
    getCachedLogo,
    enqueueUpload,
    tryDrainQueue,
    queueList,
    bytesToBase64,
  };
})(window);
