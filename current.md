# Receipt Photobooth — Current State (2026-11-13)

Live snapshot of the app as deployed, 1 day before DevFest Bacolod.

## Deploy architecture

- **Public URL**: `https://photobooth.jepoybiz.com`
- **Serves**: Hetzner (`root@128.140.33.137`, Docker container `receipt-photobooth`)
- **Cloudflare tunnel**: `sulyapbooth` (UUID `ee5115fa-7811-43e5-93b9-51f83506b903`) — runs as sidecar container `receipt-photobooth-tunnel` on Hetzner
- **Mac tunnel + Node server**: killed. Mac is free to go anywhere during event.
- **Repo on Hetzner**: `/opt/photobooth/` (NOT a git repo; files pushed via scp)
- **Deploy a change**:
  ```
  scp <local-file> root@128.140.33.137:/opt/photobooth/<path>
  ssh root@128.140.33.137 'cd /opt/photobooth && docker compose up -d --build photobooth'
  ```
- **Hetzner `.env`**: `AUTH_ENABLED=false`, `ADMIN_TOKEN=…`, `TUNNEL_TOKEN=…`, `TIMEZONE=Asia/Manila`
- **Data volumes** (persisted on Hetzner host):
  - `/opt/photobooth/data/uploads/` → `/app/uploads` (photos)
  - `/opt/photobooth/data/` → `/app/data` (settings.json)

## APK

- Points at `https://photobooth.jepoybiz.com` (hardcoded in `src/WebViewScreen.tsx:23`)
- Native bridge exposes `usbList/usbConnect/usbDisconnect/usbIsConnected/usbPrintBytes` + BLE equivalents
- USB tuning: `USB_CHUNK_SIZE = 1024`, `USB_CHUNK_DELAY_MS = 5` (`src/lib/usb-printer.ts`)
- Current build: 1.0.3, `newArchEnabled: true`, `expo-updates` wired for OTA (branch `preview`)
- **Tag "Use by default for this USB device"** on first USB permission dialog so Android auto-launches the app on printer replug.

## Admin PWA (`server/public/index.html`) — current state

### Home / idle screen
- Classic receipt card with `<h1 id="idleBrand">Sulyap</h1>` wordmark + `#idleSubtitle` ("Est. 2026 · Vol. 01") + "tap anywhere to begin"
- **Instagram QR block** between subtitle and tap text: `/img/ig-qr.png` at 200×200, "Scan to follow **@sulyapphotobooth**" caption
- Settings gear bottom-left
- Experimental Canva hero / vintage paper / HTML-rendered variant was prototyped then reverted — original receipt card is back.

### Status UI
- **Top-right status chip** (`#statusStrip`: Printer / Online / Sync badge) — now **hidden except on Settings screen** (CSS: `body:not(:has(#screen-settings.screen.active)) #statusStrip { display:none !important; }`)
- **Top "Printer disconnected" banner** (`#printerStatusBanner`) — now:
  - Hidden on idle screen (CSS: `body:has(#screen-idle.screen.active) #printerStatusBanner { display:none !important; }`)
  - Re-styled as a draggable rounded pill, centered top by default, drag anywhere horizontally; position saved to `localStorage['printerBanner_left']`
  - Drag wiring is pointerdown/move/up on the banner element (ignores clicks on inner buttons)

### Digital copy (`/p/:id`) — `server/index.js:63`
- Receipt-card page shown when guests scan the QR
- **Photo is grayscale**: `.b-photo img { filter:grayscale(1) contrast(1.05); }` (server/index.js:104) so it visually matches the printed B&W dither

### PIN gate on Settings
- Already implemented: `enterSettings()` at `index.html:3987` prompts for a 4-digit PIN when `localStorage['photobooth_pin']` is set
- Set/change/clear PIN from Settings → Security tab

### Null-guarded `applyBranding`
- `idleBrand` / `idleSubtitle` updates in `applyBranding()` are null-guarded (survives if home-screen DOM is restructured)

## Printer

- Mode: `connectionMode: 'usb'` in `/opt/photobooth/data/settings.json`
- usbVendorId `1048` / usbProductId `20497`
- Receipt template in settings.json still has the pre-DevFest "COCO VERDE / November 12 2026 / DJI OSMO BrennFlix / @sulyap.photobooth" copy — **operator will edit live on-site via admin PWA → Settings → Receipt Layout**

## Asset files (served from `/img/`)

- `sulyap-hero.png` (1.7 MB — unused after revert, safe to delete)
- `sulyap-portraits.png` (528 KB — unused after revert, safe to delete)
- `sulyap-paper.jpg` (1.5 MB — unused after revert, safe to delete)
- `ig-qr.png` (1.9 MB — **in use** on home screen)

## Kiosk / event notes

- Kiosk: wooden box, tablet in top portrait window, printer slot below
- Use Android **Screen Pinning** (Settings → Security → Pin windows → ON + "Ask for PIN before unpinning") to lock guests into the app. Exit: hold Back + Recents + PIN.
- Tablet: Settings → Display → Screen timeout → longest. DND ON. Volume muted.
- Mac can go anywhere (not serving the domain anymore).

## Unchanged / long-standing items

- Dither pipeline: client-side in `offline.js::buildReceipt`, threshold 125, pre-dither filter `blur(0.6px) brightness(1.2) contrast(0.85)`, `× 1.15 + 10` boost
- Auth: `AUTH_ENABLED=false` (APK-only guest access, acceptable for a 1-day event)
- Template snapshot stored on upload; `/p/:id` prefers `entry.templateSnapshot` over current settings so old QRs render correctly
- BLE path: still available in code, not the active mode
