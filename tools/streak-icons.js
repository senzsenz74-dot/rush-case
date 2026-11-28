// RUSH CASE — значки стрика (владелец 29.11): assets/streak/src/2..8.png (64×64, картинки владельца) →
// assets/streak/s1..s7.webp (уровни 1–7) и assets/streak/bolt.webp — силуэт молнии (общий для всех уровней) для свечения.
// Запуск из корня проекта: node tools/streak-icons.js  (нужен sharp; без него: NODE_PATH=D:/Кейсы/promo-video/node_modules node tools/streak-icons.js)
let sharp; try { sharp = require('sharp'); } catch (e) { sharp = require('../promo-video/node_modules/sharp'); }
const src = 'assets/streak/src', out = 'assets/streak';
(async () => {
  for (let i = 2; i <= 8; i++) await sharp(`${src}/${i}.png`).webp({ quality: 92, alphaQuality: 100, effort: 6 }).toFile(`${out}/s${i - 1}.webp`);
  // молния: светлые тёплые пиксели внутри круга (без золотого ободка), есть хотя бы у 4 из 7 значков; +1 px по краю
  const W = 64, cnt = new Uint8Array(W * W);
  for (let i = 2; i <= 8; i++) {
    const { data } = await sharp(`${src}/${i}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4, r = data[p], g = data[p + 1], b = data[p + 2], a = data[p + 3];
      if (a > 100 && r - b > 60 && .3 * r + .59 * g + .11 * b > 150 && Math.hypot(x - 31.5, y - 26) < 19.5) cnt[y * W + x]++;
    }
  }
  const rgba = Buffer.alloc(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    let v = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < W && xx >= 0 && xx < W && cnt[yy * W + xx] >= 4) v = 255; }
    const k = (y * W + x) * 4; rgba[k] = rgba[k + 1] = rgba[k + 2] = 255; rgba[k + 3] = v;
  }
  await sharp(rgba, { raw: { width: W, height: W, channels: 4 } }).blur(0.6).webp({ lossless: true }).toFile(`${out}/bolt.webp`);
  console.log('ok');
})();
