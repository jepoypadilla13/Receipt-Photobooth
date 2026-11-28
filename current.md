# Receipt Photobooth — Current State (2026-11-17)

## Deploy architecture

- **Public URL**: `https://sulyapbooth.jepoybiz.com`
- **Serves**: Hetzner (`root@128.140.33.137`, Docker container `receipt-photobooth`)
- **Cloudflare tunnel**: sidecar container `receipt-photobooth-tunnel` on Hetzner
- **Repo**: `https://github.com/jepoypadilla13/Receipt-Photobooth.git`
- **Deploy a change**:
  ```
  rsync -az --delete --exclude 'node_modules' --exclude '.git' \
    --exclude 'server/node_modules' --exclude 'server/uploads' \
    --exclude '.expo' --exclude 'ios' --exclude 'android' \
    --exclude '.claude' --exclude '*.apk' --exclude '.env' --exclude 'data' \
    -e ssh ./ root@128.140.33.137:/opt/photobooth/
  ssh root@128.140.33.137 'cd /opt/photobooth && docker compose up -d --build'
  ```
- **Hetzner `.env`**: `AUTH_ENABLED=false`, `ADMIN_TOKEN=…`, `TUNNEL_TOKEN=…`, `TIMEZONE=Asia/Manila`
- **Data volumes** (persisted on Hetzner host):
  - `/opt/photobooth/data/uploads/` → `/app/uploads` (photos)
  - `/opt/photobooth/data/` → `/app/data` (settings.json)
- **Port binding**: `3005:3005` (exposed on all interfaces for LAN access — changed from `127.0.0.1:3005:3005`)

## Current APK (Expo — still active)

- Points at `https://sulyapbooth.jepoybiz.com` (hardcoded in `src/WebViewScreen.tsx:23`)
- Native bridge exposes `usbList/usbConnect/usbDisconnect/usbIsConnected/usbPrintBytes` + BLE equivalents
- USB tuning: `USB_CHUNK_SIZE = 1024`, `USB_CHUNK_DELAY_MS = 5` (`src/lib/usb-printer.ts`)
- **Offline limitation**: requires internet to load (Cloudflare Tunnel). USB prints fine once loaded.
- **WebView cache**: service worker at `photobooth-shell-v47` — clear app cache in Android Settings if old code persists

## Capacitor port (in progress)

- `capacitor-app/` committed to main — Capacitor 6 Android project
- `UsbPrinterPlugin.kt` — Kotlin USB Host API plugin
- **Spike status**: code ready, needs `npx cap add android` + Android Studio build on desktop PC
- **Next**: test USB print from Capacitor app, then implement online/offline hybrid (Hetzner when online, bundle when offline)
- See `capacitor-app/SETUP.md` for build steps

## Admin PWA (`server/public/index.html`) — current state

### Layouts
- **Classic, Minimal, Portrait, Elegant** — standard receipt layouts, selectable in layout picker
- **Boarding Pass** — WIP, hidden from layout picker (commented out in `DEFAULT_THEME_PRESETS` and `RECEIPT_LAYOUTS`). Code is in `offline.js:buildBoardingPassReceipt` — custom portrait canvas layout matching ticket design (barcode strip | FROM/TO/FLIGHT/GATE/SEAT | BOARDING PASS rotated). Uncomment both entries to re-enable.
- Receipt preview panel hidden from layout picker screen
- Custom layout blocks override preset per-session

### Home / idle screen
- Sulyap wordmark + "Est. 2026 · Vol. 01" + "tap anywhere to begin"
- Instagram QR block: `/img/ig-qr.png` at 200×200, "Scan to follow @sulyapphotobooth"
- Settings gear bottom-left

### Gallery (`/gallery`)
- Server-rendered grid of all photos, newest first
- Per-photo: thumbnail, copy link, download (receipt PNG)
- Bulk download as ZIP with checkbox selection + shift-click range
- Receipt PNG generated server-side via `sharp` + SVG using `templateSnapshot` blocks

### Digital copy (`/p/:id`)
- Receipt-card page shown when guests scan the QR
- Photo is grayscale (matches printed B&W)
- Download button generates receipt PNG (same as gallery)
- **QR screen auto-return disabled** — stays up until operator taps Done (no countdown timer)

### Status UI
- Status chip hidden except on Settings screen
- Printer banner: draggable red pill, hidden on idle screen
  - Shows "Printer disconnected" on disconnect, "Print failed" on print error
  - Print failures force the banner open (bypasses dismiss mute)
  - USB auto-reconnects silently every 20s before showing the banner
  - Monitor polls every 5s (was 15s)

### PIN gate on Settings
- 4-digit PIN via `localStorage['photobooth_pin']`

## Printer
- Mode: `connectionMode: 'usb'`
- usbVendorId `1048` / usbProductId `20497`
- Printer model: RP30A

## Kiosk / event notes
- Kiosk: wooden box, tablet in top portrait window, printer slot below
- Android Screen Pinning to lock guests into the app
- Tablet: longest screen timeout, DND ON, volume muted
- Current event: **Paskuhan sa Saludad by The Spot Market** (2026-11-28)

## Paskuhan event state (2026-11-28) — REVERT AFTER EVENT

Hetzner server runtime config was changed for this event. **Code changes are committed, but runtime config (logo + template) only exists on the Hetzner host — revert via UI or PUT to `/api/settings` and `/api/logo` DELETE.**

### Code changes shipped (keep or revert explicitly)
- `da2410e` — idle screen: removed Benson Market collab block, Sulyap QR only
- `e330bf3` — soft copy: `.b-logo img` full width (was 60% / 60px), `font-variant-ligatures:none` on `.b-text`
- Untracked at time of event: `.r-collab-label`, `.r-collab-sub`, `.r-qr-divider` CSS orphans in `server/public/index.html` (styles unused after idle revert)

### Runtime config on Hetzner (will reset to COCO VERDE defaults)
- Logo PNG: `receipt-header.png` (576×320 crop from Canva — Paskuhan title + tagline + stars + corner snowflakes). Original Canva design: `https://www.canva.com/design/DAHcL9VBLUc/edit`
- Template active (`/api/settings` PUT):
  - logo → sep `-` → photo → sep `-` → "November 28, 2026" (bold center)
  - "@sulyap.photobooth" (center) → feed 1
  - ASCII tree 5 lines + "|||" trunk (center, bold)
  - "~ MERRY CHRISTMAS ~" (bold center) → feed 3

### To revert after the event
1. Overwrite the logo: `curl -F "logo=@/path/to/original-logo.png" https://sulyapbooth.jepoybiz.com/api/logo` (or DELETE to remove)
2. Restore template via PUT `/api/settings` with the original COCO VERDE blocks (or whatever the next event uses — reference `server/settings.json` in repo for the pre-event shape)
3. Optional: revert `da2410e` to bring Benson back if the next collab needs it
4. Optional: revert `e330bf3` if the soft-copy logo scaling was intentional at 60%

### Local staged files (not deployed)
- Desktop artifacts (safe to keep): `~/Desktop/receipt-paskuhan.png` (full Canva export), `~/Desktop/receipt-header.png` (cropped logo actually uploaded), `~/Desktop/receipt-mock.html` (early layout mock)

### Known caveat
- Printer pauses mid-photo on dense/dark images → thermal head throttling, not a bug. Consider lowering print density on the printer firmware if it becomes a complaint.
