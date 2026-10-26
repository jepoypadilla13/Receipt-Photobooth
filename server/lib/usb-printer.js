// USB printer transport. Enumerates printer-class USB devices and sends
// ESC/POS bytes to a chosen device. Requires libusb (brew install libusb).
//
// Lazy-loads the 'usb' module so a server running without USB support doesn't
// crash at startup — only on actual USB use.

let usb = null;
function getUsb() {
  if (usb) return usb;
  try { usb = require('usb'); return usb; }
  catch (e) { throw new Error("USB support not installed. Run `npm install usb@^2.14.0` in server/ and ensure libusb is present."); }
}

function hex(n, pad = 4) { return '0x' + n.toString(16).padStart(pad, '0'); }

// Chunk + delay on USB sends to match the BLE path's cadence. Without gaps,
// the thermal head accumulates heat and prints darker. The tested printer
// ignores ESC/POS density commands, so throttling data rate is the only lever.
// Lighter prints = larger delay / smaller chunks.
const USB_CHUNK_SIZE = 512;
const USB_CHUNK_DELAY_MS = 20;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function listPrinters() {
  const u = getUsb();
  const devs = u.getDeviceList();
  // Printer class = 7 at the device level, OR class = 0 (per-interface) with
  // an interface that declares class 7. Include both; let the caller/UI decide.
  const results = [];
  for (const d of devs) {
    const { idVendor, idProduct, bDeviceClass } = d.deviceDescriptor;
    let isPrinter = bDeviceClass === 7;
    let ifaceClasses = [];
    if (bDeviceClass === 0) {
      try {
        d.open();
        const cfg = d.configDescriptor;
        if (cfg) {
          for (const iface of cfg.interfaces) {
            for (const alt of iface) {
              ifaceClasses.push(alt.bInterfaceClass);
              if (alt.bInterfaceClass === 7) isPrinter = true;
            }
          }
        }
        d.close();
      } catch {}
    }
    results.push({
      vendorId: idVendor,
      productId: idProduct,
      vendorIdHex: hex(idVendor),
      productIdHex: hex(idProduct),
      deviceClass: bDeviceClass,
      interfaceClasses: ifaceClasses,
      isPrinter,
    });
  }
  return results;
}

async function sendUsb(vendorId, productId, bytes, { timeout = 15000 } = {}) {
  const u = getUsb();
  const dev = u.findByIds(vendorId, productId);
  if (!dev) throw new Error(`USB printer ${hex(vendorId)}:${hex(productId)} not found`);

  try {
    dev.open();
  } catch (e) {
    try { dev.open(false); } catch (e2) { throw new Error(`USB open failed: ${e2.message}`); }
  }

  let claimed = null;
  try {
    const iface = dev.interface(0);
    if (!iface) throw new Error('USB device has no interface 0');
    if (iface.isKernelDriverActive && iface.isKernelDriverActive()) {
      try { iface.detachKernelDriver(); } catch {}
    }
    iface.claim();
    claimed = iface;

    const outEp = iface.endpoints.find(e => e.direction === 'out');
    if (!outEp) throw new Error('USB device has no OUT endpoint');

    outEp.timeout = timeout;
    const buf = Buffer.from(bytes);
    for (let offset = 0; offset < buf.length; offset += USB_CHUNK_SIZE) {
      const chunk = buf.slice(offset, offset + USB_CHUNK_SIZE);
      await new Promise((resolve, reject) => {
        outEp.transfer(chunk, (err) => err ? reject(err) : resolve());
      });
      if (offset + USB_CHUNK_SIZE < buf.length) {
        await sleep(USB_CHUNK_DELAY_MS);
      }
    }
  } finally {
    if (claimed) {
      try { await new Promise(r => claimed.release(true, r)); } catch {}
    }
    try { dev.close(); } catch {}
  }
}

module.exports = { listPrinters, sendUsb };
