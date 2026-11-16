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

  // Renders all receipt blocks onto a portrait canvas, rotates 90° clockwise,
  // dithers the result, and returns a single raster ESC/POS byte block.
  // Used exclusively for the boarding pass layout so it prints landscape.
  async function buildBoardingPassReceipt(photoBlob, settings, logoBlob) {
    const paperWidth = normalizePaperWidth(settings.paperWidth);
    const threshold  = settings.connectionMode === 'usb' ? 105 : 125;
    const blocks = (Array.isArray(settings.template) && settings.template.length)
      ? settings.template : defaultTemplate(settings);

    const W      = paperWidth;
    const H_MAX  = 1800;
    const PAD    = Math.round(W * 0.038); // ~22px @ 576
    const USABLE = W - PAD * 2;
    const SZ_N   = Math.round(W * 0.031); // ~18px normal
    const SZ_L   = Math.round(W * 0.050); // ~29px double/large
    const LH_N   = Math.round(SZ_N * 1.45);
    const LH_L   = Math.round(SZ_L * 1.45);
    const FONT   = '"JetBrains Mono", "Courier New", monospace';

    const canvas = document.createElement('canvas');
    canvas.width  = W;
    canvas.height = H_MAX;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H_MAX);

    let y = PAD;

    const photoImg = photoBlob ? await loadImage(photoBlob) : null;
    let   logoImg  = null;
    if (logoBlob) { try { logoImg = await loadImage(logoBlob); } catch {} }

    for (const b of blocks) {
      if (b.type === 'text') {
        const sz   = b.double ? SZ_L : SZ_N;
        const lh   = b.double ? LH_L : LH_N;
        ctx.font      = `${b.bold ? '700' : '400'} ${sz}px ${FONT}`;
        ctx.fillStyle = '#1a1a1a';
        ctx.textAlign = b.align === 'left' ? 'left' : b.align === 'right' ? 'right' : 'center';
        const tx = b.align === 'left' ? PAD : b.align === 'right' ? W - PAD : W / 2;
        ctx.fillText(b.text || '', tx, y + sz);
        y += lh;
      } else if (b.type === 'separator') {
        const ch = (b.char || '-').slice(0, 1);
        ctx.font      = `400 ${SZ_N}px ${FONT}`;
        ctx.fillStyle = 'rgba(26,26,26,0.5)';
        ctx.textAlign = 'left';
        const cw    = ctx.measureText(ch).width || (SZ_N * 0.6);
        const count = Math.max(1, Math.floor(USABLE / cw));
        ctx.fillText(ch.repeat(count), PAD, y + SZ_N);
        ctx.fillStyle = '#1a1a1a';
        y += LH_N;
      } else if (b.type === 'feed') {
        y += (Math.max(1, Math.min(8, Number(b.lines) || 1))) * 10;
      } else if (b.type === 'photo') {
        if (photoImg) {
          const iw = photoImg.width  || photoImg.naturalWidth  || 1;
          const ih = photoImg.height || photoImg.naturalHeight || 1;
          const ph = Math.round(USABLE * ih / iw);
          ctx.drawImage(photoImg, PAD, y, USABLE, ph);
          y += ph + PAD;
        }
      } else if (b.type === 'logo') {
        if (logoImg) {
          const lh2 = Math.round(W * 0.1);
          const lw2 = Math.round(lh2 * ((logoImg.width || logoImg.naturalWidth || 1) / (logoImg.height || logoImg.naturalHeight || 1)));
          ctx.drawImage(logoImg, (W - lw2) / 2, y, lw2, lh2);
          y += lh2 + 4;
        }
      }
    }

    y += PAD; // bottom margin
    const contentH = Math.min(y, H_MAX);

    // Rotate 90° clockwise: portrait (W × contentH) → landscape (contentH × W)
    const rotated = document.createElement('canvas');
    rotated.width  = contentH;
    rotated.height = W;
    const rctx = rotated.getContext('2d');
    rctx.translate(contentH, 0);
    rctx.rotate(Math.PI / 2);
    rctx.drawImage(canvas, 0, 0, W, contentH, 0, 0, W, contentH);

    const rotatedBlob = await canvasToBlob(rotated);
    // Must pass W (paper width = 576), not contentH — the printer's raster line
    // width is fixed at the physical paper width regardless of rotation.
    const rasterBytes = await ditherToBitmapBytes(rotatedBlob, W, threshold);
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

  async function enqueueUpload(kind, blobs) {
    // kind: 'single' | 'strip' | 'grid'
    const existing = await queueList();
    if (existing.length >= QUEUE_CAP) {
      const overflow = existing.length - QUEUE_CAP + 1;
      for (let i = 0; i < overflow; i++) await queueRemove(existing[i].id);
    }
    return queueAdd({ kind, blobs: Array.isArray(blobs) ? blobs : [blobs], ts: Date.now() });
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
