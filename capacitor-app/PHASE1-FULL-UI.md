# Phase 1 — Full Photobooth UI in Capacitor APK

Replace the spike test page (`www/index.html`) with the full Sulyap
photobooth UI from `server/public/`, bundled into the APK so the app
loads instantly offline. API calls still go to Hetzner.

## Decisions (locked)

- **Sync strategy:** build script copies `server/public/* → capacitor-app/www/` on demand (no symlink, no git-tracked snapshot).
- **Bridge:** UI already uses `window.__NATIVE_BRIDGE__`. Wire the Kotlin `UsbPrinterPlugin` to match the existing method signatures — zero UI code changes.

## Steps

1. **Add `npm run build:www` script** in `capacitor-app/package.json`
   - Copies `../server/public/*` → `./www/` (excludes `uploads/`, `.admin_token`, etc. — only static assets)
   - Cross-platform: use `cpx` or a tiny Node script, not `cp -r`
2. **Inject API base** into bundled `www/index.html` (or via a `window.PHOTOBOOTH_API_BASE` script tag prepended by the build script)
   - Value: `https://sulyapbooth.jepoybiz.com`
3. **Audit `window.__NATIVE_BRIDGE__` surface** in `server/public/`
   - Grep for `__NATIVE_BRIDGE__` usage
   - List every method called (print, isConnected, listDevices, …)
4. **Match Kotlin plugin method names** to the bridge surface
   - Current plugin exposes: `listDevices`, `connect`, `print`, `isConnected`, `disconnect`
   - If UI expects different names, add thin shim in a `www/bridge.js`
5. **Rebuild + sideload**
   - `npm run build:www`
   - `npx cap sync android`
   - Android Studio ▶ Run (or `./gradlew installDebug`)
6. **Test on tablet**
   - Full photobooth flow: idle → capture → preview → print
   - Power-cycle printer mid-session → auto-reconnect
   - Kill WiFi → UI still loads, API calls fail gracefully (offline queue)

## Phase 2 (defer)

Option B hybrid loading: check network, fetch latest UI from Hetzner,
cache locally, fall back to bundle when offline. Gives live UI updates
without rebuilding APK. Do after Phase 1 is solid.

## Scaling notes (future)

Per `business-scale.md` memory: multi-tablet rollout needs license key
per device, OTA update mechanism, local-first data. Phase 1 is the
foundation — bundled UI means each tablet is self-sufficient at events.
