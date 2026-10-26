# Receipt Photobooth — Session Log (2026-10-23)

Status snapshot of changes made in this session, ready to reference / commit / push.

## What changed in the React Native app (`App.tsx`, `src/`)

Shipped seven features on top of the existing camera + BT + settings flow:

1. **Settings schema** — added `kioskMode`, `cameraFacing`, `overlayEventName`, `serverToken` (`src/lib/settings.ts`).
2. **Camera flip toggle** — icon in `PhotoboothScreen` header, persists via settings.
3. **Dither preview before print** — `dither.ts` now returns `{ rows, preview }` (PNG data URL). `PhotoboothScreen` runs the dither pipeline eagerly on last capture (`'processing'` phase) and shows the dithered image in `StripPreview`. On web platform the pipeline short-circuits (no WebView available).
4. **Event name overlay on photo** — `dither.ts` optionally draws `eventName` as a text block onto the canvas before thresholding, so it gets dithered into the printed image.
5. **Per-shot retake + print-another** — `StripPreview` thumbnails are tappable (retake just that frame); after a successful print the primary button becomes "Print Another" + a "Done" ghost button.
6. **Kiosk / attract mode** — toggleable in Settings. When on: a full-screen "Tap to Start" receipt-style landing replaces idle, and a 60s idle timer in `preview` phase auto-resets back.
7. **QR code on receipt** — `escpos.ts` takes optional `qrUrl`; emits native ESC/POS QR commands (`GS ( k`, model 2, size 6, EC M). Receipt is now always built client-side; server upload is only for persisting photos + obtaining `photoUrl`.

**Collateral refactors:**
- Removed `printViaServer` — `handlePrint` always builds bytes locally using cached dither rows; server upload is now opt-in to get a QR URL.
- Added `serverToken` input (secureTextEntry) in Settings → Server section.
- `src/lib/api.ts` all three functions accept + send `Authorization: Bearer <token>` header.
- Web stubs under `src/lib/`: `ble-plx-web-stub.ts`, `webview-web-stub.tsx`, `expo-camera-web-stub.tsx` for Metro web mode.
- `metro.config.js` aliases those three native modules on the `web` platform.

## What changed on the Express server (`server/`)

Server audit identified ~10 issues. Two highest-priority ones fixed this session:

### 1. Shared-secret auth on `/api/*`
- `server/lib/auth.js` — token mgmt + `requireAuth` middleware with `crypto.timingSafeEqual`.
- Token sourced from `ADMIN_TOKEN` env var, or auto-generated to `server/.admin_token` (mode 0600, in `.gitignore`).
- `server/index.js` mounts `app.use('/api', requireAuth)` before all four routers.
- Token prints to the console on startup.

### 2. Settings PUT whitelist lockdown
- `server/routes/settings.js` now filters `req.body` through `VALID_KEYS` before calling `saveSettings`, so unknown fields can no longer be persisted.

### 3. Admin UI token flow
- `server/public/index.html` injects a `fetch` wrapper near the top that attaches `Authorization: Bearer <token>` to any `/api/*` request. Prompts for the token on first visit; stores in `localStorage`; 401 clears + alerts.
- `window.__resetAdminToken()` helper exposed for manual rotation.

### 4. Idle screen redesign — "receipt-aesthetic" (first screen of a planned pass)
- `server/public/index.html` idle screen replaced with a narrow 420px receipt column: JetBrains Mono throughout, dashed rules, live-updating date/time, session number, pulsing READY dot, perforated bottom edge, paper grain SVG noise overlay.
- Service worker cache bumped to `photobooth-shell-v2` so clients re-fetch the HTML.

## Infra / dev setup

- `.gitignore` added (node_modules, uploads, admin token, etc.)
- Git repo initialized, initial commit landed.
- `watchman` installed via Homebrew (Metro needs it on macOS).
- `expo-dev-client` installed; `eas.json` added with `development`, `preview`, `production` profiles.
- Project linked to EAS cloud project `@jepoyjeff123/receipt-photobooth` (project ID in `app.json extra.eas.projectId`).
- Removed broken `assets/*.png` references from `app.json` (dir doesn't exist).
- Pinned `@expo/vector-icons@14.0.4` + hoisted `expo-font@~12.0.10` to fix an `expo-modules-core` version mismatch surfaced only on web.

## What's currently running locally

- `node server/index.js` → `http://localhost:3005/` (admin PWA + API)
- `npx expo start --dev-client` → Metro on `:8081`, waiting for the dev-client APK
- Mac LAN IP: `172.20.10.3` (same WiFi required for device → Metro)

## EAS build

- Successful Android development APK built on 2026-10-23 (build `a764dac8-d160-4b3a-b672-11364527bcfe`).
- APK URL from EAS (expires per EAS retention policy): see dashboard at `https://expo.dev/accounts/jepoyjeff123/projects/receipt-photobooth/builds/a764dac8-d160-4b3a-b672-11364527bcfe`

## Audit items still open (from the server review)

1. Move `uploads/index.json` out of the public static path (currently anyone can list the gallery metadata).
2. Pick a single dither authority — server-side (sharp) vs client-side (canvas). Right now both exist; the app ignores the server's ESC/POS.
3. File-lock around `index.json` writes (sync races on concurrent uploads).
4. Replace Tailwind CDN with a real build step for prod.
5. Rate limiting + upload MIME-type validation on `/api/photos/upload`.
6. CORS is wide open (`app.use(cors())`) — scope to app origins if ever public.
7. `queue.copyIndex` reports mid-copy failures as if the failed copy finished.
8. Settings sync between the RN app and server only covers a subset of keys; the two schemas can drift silently.

## Secrets to be aware of (DO NOT COMMIT)

- `server/.admin_token` — gitignored; contains the shared secret for `/api/*`.
- Any Expo access tokens — used only in-session via `EXPO_TOKEN` env var; nothing was written to disk by me.

## Release process (APK)

The APK is a WebView wrapping `photobooth.jepoybiz.com`. Most changes land as PWA edits (instant via SW cache bump). The APK only needs rebuilding when native code changes — new bridge methods, dep bumps, `app.json` changes.

**When you do release a new APK:**

1. Bump `expo.version` in `app.json` (e.g. `1.0.0` → `1.0.1`).
2. `eas build --profile preview --platform android` (needs `EXPO_TOKEN`).
3. Copy the resulting install URL from EAS.
4. Edit `server/public/apk-latest.json`:
   - Set `version` to match `app.json`.
   - Replace `apkUrl` with the new install URL.
5. Commit + push.

Tablets running the previous APK will fetch `/apk-latest.json` on next page load, see the newer version, and show an "Update available" banner at the top with a one-tap Download button that opens the APK URL in the system browser. User taps the downloaded APK → installs over the old one. (Full silent install isn't possible for sideloaded APKs — this is as automatic as it gets without Device Owner / MDM.)

## 2026-10-26 — Pinned: Bluetooth as the chosen print path (PSD-200I)

**Decision:** Use **Bluetooth**, not USB-OTG, for the PSD-200I.

**Why:**
- USB-OTG prints are consistently too dark on this printer vs the same bytes over BLE.
- Confirmed as a printer firmware / hardware behavior, not an app bug — **Ambooth has the same darkness problem** on this printer over OTG. Not fixable in our software.
- The BLE horizontal seam on photo prints is still present but **tolerable now** — doesn't bother the user the way it used to.

**Settings pinned (do not change):**
- Connection mode: `bluetooth`
- Admin PWA dither threshold: `125` (in `server/public/offline.js::buildReceipt`)
- Pre-dither filter: `blur(0.6px) brightness(1.2) contrast(0.85)` + linear boost `× 1.15 + 10` (unchanged)

**Dormant USB code paths preserved for when the RP30 arrives:**
- `server/lib/usb-printer.js` — chunked USB sends (512-byte chunks + 20 ms gaps). Only runs when `connectionMode === 'usb'`.
- `src/lib/usb-printer.ts` — same chunking on the RN client USB path.
- `server/public/offline.js::buildReceipt` — mode-aware dither threshold (`105` for USB, `125` for BLE). Branch only triggered when `connectionMode === 'usb'`.

**When testing the RP30 (expected: USB works cleanly thanks to larger buffer):**
- If USB prints at the right density, flip the USB threshold back to `125` in `offline.js::buildReceipt` — one line.
- If USB chunking adds visible lag at 200 mm/s, drop the delay to 10 ms or remove it.
- RP30 may support `ESC 7` density commands even though PSD-200I ignores them — worth retrying.

---

## Design direction for the UI pass (receipt-analog)

The redesigned idle screen is the first application of this concept. Principles for the remaining four screens (viewfinder, printing, gallery, settings):

- Monospace primary; serif used only for a single logotype moment, not body.
- Left-aligned, column-based layout — receipts aren't centered.
- Dashed/dotted horizontal rules made of real characters where it reads, CSS otherwise.
- Perforated/scalloped edges on card bottoms via CSS gradient masks.
- Paper grain SVG noise overlay at ~6-8% opacity.
- Confident use of exactly one accent (stamp-red) + ink black + warm paper white.
- Tabular numerals for anything numeric.
- Copy sounds instructional/official, not friendly ("PRESS TO BEGIN", "NO. 00042", "STATUS ● READY").
- No gradients, no soft neumorphic shadows, no generic rounded cards.
