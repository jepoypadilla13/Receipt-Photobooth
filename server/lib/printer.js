const net = require('net');

const DEFAULT_TIMEOUT = 8000;

function sendTcp(host, port, bytes, { timeout = DEFAULT_TIMEOUT } = {}) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      err ? reject(err) : resolve();
    };
    socket.setTimeout(timeout);
    socket.once('timeout', () => finish(new Error(`Printer timeout (${host}:${port})`)));
    socket.once('error', finish);
    socket.connect(port, host, () => {
      socket.write(bytes, (err) => {
        if (err) return finish(err);
        // Give the printer a moment to drain before closing.
        setTimeout(() => finish(null), 250);
      });
    });
  });
}

// ESC/POS real-time status: DLE EOT n
//   n=1 printer status, n=2 offline cause, n=3 error cause, n=4 paper sensor
function queryStatus(host, port, { timeout = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    const result = { online: false, paperOk: null, coverOpen: null, error: null, raw: {} };
    let step = 0;
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      err ? reject(err) : resolve(result);
    };
    socket.setTimeout(timeout);
    socket.once('timeout', () => finish(null)); // resolve with whatever we have
    socket.once('error', finish);
    socket.once('data', (buf) => {
      const byte = buf[0];
      if (step === 1) {
        result.raw.printer = byte;
        result.online = (byte & 0x08) === 0;
        result.coverOpen = (byte & 0x04) !== 0;
        // ask paper sensor next
        step = 4;
        socket.write(Buffer.from([0x10, 0x04, 0x04]));
      } else if (step === 4) {
        result.raw.paper = byte;
        // bits 2&3 set => roll-paper near-end; bits 5&6 set => paper end
        result.paperOk = (byte & 0x60) === 0;
        finish(null);
      }
    });
    socket.connect(port, host, () => {
      step = 1;
      socket.write(Buffer.from([0x10, 0x04, 0x01]));
    });
  });
}

module.exports = { sendTcp, queryStatus };
