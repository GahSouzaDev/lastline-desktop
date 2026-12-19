// Tira o fundo BRANCO do logo do estúdio: só o branco de FORA do desenho (a cara branca do panda, cercada pelo contorno, fica).
// Uso: npx electron tools/recortar-logo.js build/studio-original.jpg build/studio-logo.png
const { app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

app.whenReady().then(() => {
  const [src, dst] = process.argv.slice(-2).map((p) => path.resolve(p));
  const img = nativeImage.createFromPath(src);
  const { width: W, height: H } = img.getSize();
  const px = Buffer.from(img.toBitmap());   // BGRA
  const low = (i) => Math.min(px[i], px[i + 1], px[i + 2]);
  const WHITE = 228;                         // "branco" do fundo (o JPG tem ruído)
  const bg = new Uint8Array(W * H);          // 1 = fundo
  const q = new Int32Array(W * H); let qh = 0, qt = 0;
  const seed = (x, y) => { const k = y * W + x; if (!bg[k] && low(k * 4) >= WHITE) { bg[k] = 1; q[qt++] = k; } };
  for (let x = 0; x < W; x++) { seed(x, 0); seed(x, H - 1); }
  for (let y = 0; y < H; y++) { seed(0, y); seed(W - 1, y); }
  while (qh < qt) { const k = q[qh++], x = k % W, y = (k / W) | 0; if (x > 0) seed(x - 1, y); if (x < W - 1) seed(x + 1, y); if (y > 0) seed(x, y - 1); if (y < H - 1) seed(x, y + 1); }
  // fundo = transparente; a beirada do desenho perde o "halo" branco do JPG aos poucos (sem serrilhado)
  for (let k = 0; k < W * H; k++) {
    const i = k * 4;
    if (bg[k]) { px[i + 3] = 0; continue; }
    const x = k % W, y = (k / W) | 0;
    let near = 0; for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < W && yy < H && bg[yy * W + xx]) { near = 1; break; } }
    if (near) px[i + 3] = Math.max(0, Math.min(255, Math.round((255 - low(i)) * 255 / 95)));
  }
  fs.writeFileSync(dst, nativeImage.createFromBitmap(px, { width: W, height: H }).toPNG());
  const n = bg.reduce((a, b) => a + b, 0);
  console.log(`ok ${W}x${H} · fundo removido: ${Math.round(n * 100 / (W * H))}% · ${dst}`);
  app.quit();
});
