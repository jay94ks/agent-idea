(async () => {
  const result = document.querySelector('#result');
  const lines = [];
  let passed = true;
  for (const [id, expectedW, expectedH, portrait] of [
    ['luna', 1024, 1536, true], ['ruins', 1536, 1024, false],
  ]) {
    try {
      const image = document.getElementById(id);
      await image.decode();
      const { naturalWidth: w, naturalHeight: h } = image;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const { data } = ctx.getImageData(0, 0, w, h);
      let clear = 0, partial = 0, solid = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
      let centerSum = 0, centerCount = 0, sidesSum = 0, sidesCount = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = 4 * (y * w + x), a = data[i + 3];
        if (a === 0) clear++; else if (a === 255) solid++; else partial++;
        if (a >= 128) {
          x0 = Math.min(x0, x); y0 = Math.min(y0, y);
          x1 = Math.max(x1, x); y1 = Math.max(y1, y);
        }
        if (!portrait) {
          const luma = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
          if (x >= w * .33 && x < w * .67 && y >= h * .25 && y < h * .75) { centerSum += luma; centerCount++; }
          if (x < w * .2 || x >= w * .8) { sidesSum += luma; sidesCount++; }
        }
      }
      // Ensure meaningful foreground and background areas, not just one stray transparent pixel.
      const ok = w === expectedW && h === expectedH && (portrait ? clear > w * h * .05 && solid > w * h * .05 : solid === w * h);
      passed &&= ok;
      const values = portrait ? '' : ` central/side mean luma=${(centerSum / centerCount).toFixed(1)}/${(sidesSum / sidesCount).toFixed(1)}`;
      lines.push(`${id} ${ok ? 'PASS' : 'FAIL'} ${w}×${h} alpha clear=${clear} partial=${partial} opaque=${solid} bounds=${x0},${y0}–${x1},${y1}${values}`);
    } catch (error) {
      passed = false;
      lines.push(`${id} FAIL ${error.name}: ${error.message}`);
    }
    result.textContent = lines.join('\n');
  }
  result.dataset.status = passed ? 'pass' : 'fail';
})();
