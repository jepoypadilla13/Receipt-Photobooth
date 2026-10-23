export function getDitherHtml(
  imageBase64: string,
  width: number,
  overlayText?: string
): string {
  const safeOverlay = overlayText ? JSON.stringify(overlayText) : 'null';
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#000">
<canvas id="c"></canvas>
<script>
(function() {
  var overlayText = ${safeOverlay};
  var img = new Image();
  img.onload = function() {
    try {
      var w = ${width};
      var h = Math.round(img.height * (w / img.width));
      var canvas = document.getElementById('c');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      if (overlayText) {
        var fontSize = Math.max(20, Math.round(w / 16));
        ctx.font = 'bold ' + fontSize + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'alphabetic';
        var padX = Math.round(fontSize * 0.7);
        var padY = Math.round(fontSize * 0.35);
        var textW = ctx.measureText(overlayText).width;
        var rectW = textW + padX * 2;
        var rectH = fontSize + padY * 2;
        var rectX = (w - rectW) / 2;
        var rectY = h - rectH - padX;
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillRect(rectX, rectY, rectW, rectH);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(overlayText, w / 2, rectY + fontSize + padY * 0.3);
      }

      var imageData = ctx.getImageData(0, 0, w, h);
      var pixels = imageData.data;

      var gray = new Float32Array(w * h);
      for (var i = 0; i < w * h; i++) {
        var r = pixels[i * 4];
        var g = pixels[i * 4 + 1];
        var b = pixels[i * 4 + 2];
        gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      }

      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var idx = y * w + x;
          var old = gray[idx];
          var nw = old < 128 ? 0 : 255;
          gray[idx] = nw;
          var err = old - nw;
          if (x + 1 < w)               gray[idx + 1]         += err * 7 / 16;
          if (y + 1 < h && x - 1 >= 0) gray[(y+1)*w + x - 1] += err * 3 / 16;
          if (y + 1 < h)               gray[(y+1)*w + x]      += err * 5 / 16;
          if (y + 1 < h && x + 1 < w)  gray[(y+1)*w + x + 1]  += err * 1 / 16;
        }
      }

      var bytesPerRow = Math.ceil(w / 8);
      var rows = [];
      for (var y = 0; y < h; y++) {
        var rowBytes = new Uint8Array(bytesPerRow);
        for (var x = 0; x < w; x++) {
          var pixel = gray[y * w + x];
          if (pixel < 128) {
            var byteIdx = Math.floor(x / 8);
            var bitIdx = 7 - (x % 8);
            rowBytes[byteIdx] |= (1 << bitIdx);
          }
        }
        var binary = '';
        for (var i = 0; i < rowBytes.length; i++) {
          binary += String.fromCharCode(rowBytes[i]);
        }
        rows.push(btoa(binary));
      }

      for (var i = 0; i < w * h; i++) {
        var v = gray[i] < 128 ? 0 : 255;
        pixels[i * 4] = v;
        pixels[i * 4 + 1] = v;
        pixels[i * 4 + 2] = v;
        pixels[i * 4 + 3] = 255;
      }
      ctx.putImageData(imageData, 0, 0);
      var preview = canvas.toDataURL('image/png');

      window.ReactNativeWebView.postMessage(JSON.stringify({ rows: rows, preview: preview }));
    } catch (e) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ error: String(e) }));
    }
  };
  img.onerror = function() {
    window.ReactNativeWebView.postMessage(JSON.stringify({ error: 'Failed to load image' }));
  };
  img.src = 'data:image/jpeg;base64,${imageBase64}';
})();
</script>
</body>
</html>`;
}
