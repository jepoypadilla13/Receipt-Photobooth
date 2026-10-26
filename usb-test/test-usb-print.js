// USB sanity test — sends a dithered test photo to a USB-connected thermal
// printer, using the same dither pipeline the production server uses.
//
// Usage:
//   node test-usb-print.js                   # list all USB devices
//   node test-usb-print.js <vid> <pid> <img> # print image to printer at vid:pid

const path = require('path');
const fs = require('fs');
const usb = require('usb');
const { processImage } = require(path.join(__dirname, '..', 'server', 'lib', 'dither'));

function listDevices() {
  const devs = usb.getDeviceList();
  console.log(`Found ${devs.length} USB device(s):\n`);
  for (const d of devs) {
    const { idVendor, idProduct, bDeviceClass } = d.deviceDescriptor;
    const classHint = bDeviceClass === 7 ? ' (printer class)' : bDeviceClass === 0 ? ' (per-interface class)' : '';
    const vidHex = '0x' + idVendor.toString(16).padStart(4, '0');
    const pidHex = '0x' + idProduct.toString(16).padStart(4, '0');
    console.log(`  ${vidHex}:${pidHex}  class=${bDeviceClass}${classHint}`);
  }
}

async function printToDevice(vid, pid, imagePath) {
  const dev = usb.findByIds(vid, pid);
  if (!dev) {
    console.error(`No USB device at vid=0x${vid.toString(16)} pid=0x${pid.toString(16)}`);
    process.exit(1);
  }

  console.log(`Loading image: ${imagePath}`);
  const imgBuf = fs.readFileSync(imagePath);

  console.log('Building ESC/POS bytes via server dither pipeline...');
  const bytes = await processImage(imgBuf, { paperWidth: 576, eventName: 'USB TEST', frame: 'none' });
  console.log(`  Built ${bytes.length} bytes`);

  console.log('Opening USB device...');
  try {
    dev.open();
  } catch (e) {
    console.log('  open() failed, retrying with open(false)...');
    dev.open(false);
  }
  const iface = dev.interface(0);
  if (iface.isKernelDriverActive()) {
    console.log('  Detaching kernel driver...');
    try { iface.detachKernelDriver(); } catch (e) { console.log('  (detach not supported on macOS — may still work)'); }
  }
  iface.claim();

  const outEp = iface.endpoints.find(e => e.direction === 'out');
  if (!outEp) {
    console.error('No OUT endpoint found');
    dev.close();
    process.exit(1);
  }
  console.log(`  Using endpoint 0x${outEp.address.toString(16)}`);

  console.log('Sending bytes...');
  await new Promise((resolve, reject) => {
    outEp.transfer(Buffer.from(bytes), (err) => err ? reject(err) : resolve());
  });

  console.log('Done. Closing device.');
  iface.release(true, () => {
    try { dev.close(); } catch {}
    process.exit(0);
  });
}

const args = process.argv.slice(2);
if (args.length === 0) {
  listDevices();
} else if (args.length === 3) {
  const vid = parseInt(args[0], 16);
  const pid = parseInt(args[1], 16);
  const img = args[2];
  printToDevice(vid, pid, img).catch(e => { console.error('ERROR:', e.message || e); process.exit(1); });
} else {
  console.error('Usage:');
  console.error('  node test-usb-print.js                    # list devices');
  console.error('  node test-usb-print.js <vid> <pid> <img>  # print');
  process.exit(1);
}
