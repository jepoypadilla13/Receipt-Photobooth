# Receipt Photobooth — Feature Roadmap

Inspired by LumaBooth. Keeping it simple — thermal receipt printer as the output.

---

## Already Built

| Feature | Where |
|---|---|
| Live camera feed (front/back flip) | `server/public/index.html` |
| Mirror toggle (preview only, saved photo unmirrored) | `index.html` |
| Countdown timer + flash effect | `index.html` |
| Single photo capture → upload → dither → ESC/POS | `server/routes/photos.js`, `server/lib/dither.js` |
| Photo gallery with lightbox + delete | `index.html` |
| Settings: event name, subtitle, footer, strip count, countdown | `server/routes/settings.js` |
| ESC/POS bytes returned as base64 (ready for BT printing) | `server/lib/dither.js` |

---

## Phase 1 — Core Booth Experience

Simple additions that make it feel like a real photobooth product.

### 1. Multi-shot GIF Strip
- Take 3–4 photos in a sequence (one countdown per shot)
- Stitch into an animated GIF on the server
- Print the GIF frames as a strip on the receipt (like a film roll)
- **Why:** The classic photobooth experience — nobody wants just one photo

**Files to touch:**
- `index.html` — add "GIF Strip" mode toggle, show each shot in a mini preview strip
- `server/routes/photos.js` — accept multi-shot upload, stitch GIF with `sharp` or `gifencoder`
- `server/lib/dither.js` — layout multiple frames for receipt print

### 2. Frame / Overlay Picker
- A small set of built-in frames (e.g. "Birthday", "Wedding", "Party", blank)
- Overlay is composited onto the photo before dithering
- Shown as a thumbnail picker in the UI Settings section
- **Why:** Branding for events — LumaBooth's most-used feature

**Files to touch:**
- `index.html` — add frame picker thumbnails in Settings
- `server/routes/settings.js` — add `frame` field
- `server/lib/dither.js` — composite overlay PNG before dithering with `sharp`
- `server/frames/` — add a few PNG overlay files (transparent background, receipt-width)

### 3. QR Code After Capture
- After each capture, display a QR code on screen that links to the saved photo
- Guest scans it to get their photo on their phone
- **Why:** Digital takeaway when the printer is slow or out of paper

**Files to touch:**
- `index.html` — show QR code overlay after upload success
- `server/routes/photos.js` — return `photoUrl` in upload response (already done partially)
- Add `qrcode` npm package to generate QR on the server, or use a client-side library

---

## Phase 2 — Sharing & Output

### 4. Email / SMS Share
- After capture, prompt guest to enter their number or email
- Server sends them a link to their photo
- Requires: Twilio (SMS) or Resend/Nodemailer (email)

### 5. Multiple Print Layouts
- 1-photo (full width), 2-photo strip, 4-photo grid — selectable in Settings
- All formatted for the ~58mm or 80mm receipt width

### 6. Event Gallery Page
- Simple public web page at `/event/:slug` showing all photos from a session
- Guest can browse, download, or share their shot

---

## Phase 3 — Nice to Have (Later)

| Feature | Notes |
|---|---|
| Filters (B&W, vintage, glam) | Apply via `sharp` before dithering |
| Green screen / background swap | Chroma-key or AI removal |
| Boomerang / short video | Capture 1–2s clip, loop it |
| Kiosk / fullscreen mode | Hide browser UI, auto-attract screen |
| 360 booth | Separate hardware — out of scope for now |

---

## Out of Scope (for now)

- Android support (this is a web app, works in any browser)
- DSLR camera integration (using device camera only)
- Paid subscription tiers
