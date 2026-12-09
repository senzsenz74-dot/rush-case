// часть 1 ролика (мастерская, 10,2 с): пролёт → падение → смена расцветок → «Далее: дроп», подлёт кейса, выбор оружия
const { open } = require('./lib.cjs');
const fs = require('fs'), path = require('path');
const FPS = 30, DUR = 10.2, OUT = path.join(__dirname, 'frames-ws');
const A = 3.2, B = 6.4;   // границы сцен
const only = process.argv[2] ? process.argv[2].split(',').map(Number) : null;
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const { browser, page } = await open();
  await page.evaluate(([A, B]) => {
    const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const F = window.__F = { T: 0, flash: 0, punch: 0, shake: 0, lastSwap: -1, picks: 0 };
    const fl = document.createElement('div'); fl.style.cssText = 'position:fixed;inset:0;z-index:9998;pointer-events:none;background:#fff;opacity:0';
    const vg = document.createElement('div'); vg.style.cssText = 'position:fixed;inset:0;z-index:9997;pointer-events:none;background:radial-gradient(ellipse at 50% 50%,transparent 55%,rgba(0,0,0,.5))';
    const bk = document.createElement('div'); bk.style.cssText = 'position:fixed;inset:0;z-index:9999;pointer-events:none;background:#000;opacity:0';
    const cur = document.createElement('div');
    cur.innerHTML = '<svg width="30" height="38" viewBox="0 0 30 38"><path d="M2 2 L2 30 L9 23 L14 35 L19 33 L14 21 L24 21 Z" fill="#fff" stroke="#000" stroke-width="2" stroke-linejoin="round"/></svg>';
    cur.style.cssText = 'position:fixed;left:0;top:0;z-index:10000;pointer-events:none;opacity:0;filter:drop-shadow(0 3px 6px rgba(0,0,0,.6));transform-origin:2px 2px';
    document.body.append(vg, fl, bk, cur);
    F.cur = { x: 1500, y: 900, tx: 1500, ty: 900, s: 1 };
    const PATH0 = [[-9, 9.5, -31], [-6, 5.5, -17], [-3.2, 2.9, -7.5], [-2.6, 2.4, -5.4]];
    const bez = (P, t) => { let a = P.map(p => p.slice()); while (a.length > 1) a = a.slice(1).map((p, i) => p.map((v, j) => lerp(a[i][j], v, t))); return a[0]; };
    window.__awFilm = {
      spin() { const T = F.T; return T < A ? .35 : .35 + (T - A) * .22; },
      cam(c, { caseGroup, size }) {
        const T = F.T, cy = caseGroup.position.y + size.y * .5;
        if (T < A) {
          const t = ease(clamp(T / A, 0, 1)), p = bez(PATH0, t);
          c.position.set(p[0], p[1], p[2]);
          c.lookAt(0, lerp(3.4, cy, ease(clamp(T / (A * .75), 0, 1))), 0);
          c.fov = lerp(44, 36, t);
        } else {
          const t = (T - A) / (B - A), a = lerp(-.8, .8, ease(t)), r = 4.7 - Math.sin(t * Math.PI) * .45;
          c.position.set(Math.sin(a) * r, cy + .85 - t * .2, -Math.cos(a) * r);
          c.lookAt(0, cy - .05, 0);
          c.fov = 36 - F.punch * 3;
        }
        if (F.shake > 0) { c.position.x += (Math.random() - .5) * F.shake * .16; c.position.y += (Math.random() - .5) * F.shake * .16; }
        const s = 1 + F.punch * .05; caseGroup.scale.set(s, s, s);
      },
    };
    window.__frame = (T, presets) => {
      F.T = T;
      if (T >= A && T < B) {
        let k = 0, acc = A; while (k < 40) { const iv = .5 - Math.min(1, k / 7) * .26; if (acc + iv > T) break; acc += iv; k++; }
        if (k !== F.lastSwap) { F.lastSwap = k; document.querySelector(`[data-preset="${presets[k % presets.length]}"]`)?.click(); F.flash = .22; F.punch = 1; }
      }
      if (T >= B && !F.s2) {   // переход к выбору оружия: интерфейс виден, кейс взлетает
        F.s2 = 1; F.flash = .5;
        document.querySelector(`[data-preset="${presets[presets.length - 1]}"]`)?.click();
        window.__awFilm = { spin: null, cam: null };
        document.body.classList.remove('film-clean');
        document.querySelector('.aw-next[data-go="2"]')?.click();
      }
      if (T >= B + .55) {   // курсор летит к карточке скина и жмёт
        if (!F.targets) { const cards = [...document.querySelectorAll('.awd-card[data-item][aria-pressed="false"]')]; F.targets = [0, 6, 2, 9, 4, 13, 7, 1, 11, 15, 5, 18].map(i => cards[i]).filter(Boolean); }
        const iv = .29, n = Math.floor((T - B - .55) / iv), tg = F.targets[Math.min(n, F.targets.length - 1)];
        F.cur.vis = 1;
        if (tg) {
          const r = tg.getBoundingClientRect(); F.cur.tx = r.left + r.width * .55; F.cur.ty = r.top + r.height * .45;
          const ph = (T - B - .55) - n * iv;
          if (n >= F.picks && ph > iv * .6 && n < F.targets.length) { F.picks = n + 1; tg.click(); F.cur.s = .8; }
        }
      }
      F.cur.x += (F.cur.tx - F.cur.x) * .35; F.cur.y += (F.cur.ty - F.cur.y) * .35; F.cur.s += (1 - F.cur.s) * .3;
      cur.style.opacity = F.cur.vis ? '1' : '0';
      cur.style.transform = `translate(${F.cur.x}px,${F.cur.y}px) scale(${F.cur.s})`;
      F.flash = Math.max(0, F.flash - 1 / 30 * 8); F.punch = Math.max(0, F.punch - 1 / 30 * 6); F.shake = Math.max(0, F.shake - 1 / 30 * 2.2);
      fl.style.opacity = F.flash.toFixed(3);
      bk.style.opacity = (T < .3 ? 1 - T / .3 : 0).toFixed(3);
    };
  }, [A, B]);
  const presets = ['Неон', 'Лёд', 'Пламя', 'Голограмма', 'Токсик', 'Кровь', 'Пустыня', 'Золото', 'Лёд', 'Пламя', 'Голограмма', 'Токсик', 'Кровь', 'Неон'];
  await page.evaluate(() => { document.querySelector('[data-act="drop"],[data-action="drop"]')?.click(); });
  const total = Math.round(FPS * DUR);
  for (let f = 0; f < total; f++) {
    const T = f / FPS;
    await page.evaluate(([T, presets]) => { window.__frame(T, presets); window.__step(1000 / 30); }, [T, presets]);
    if (Math.abs(T - .93) < .02) await page.evaluate(() => { window.__F.shake = 1; });
    if (only && !only.includes(f)) continue;
    await page.screenshot({ path: path.join(OUT, String(f).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 93 });
    if (f % 30 === 0) console.log('кадр', f, '/', total);
  }
  await browser.close();
  console.log('готово');
})().catch(e => { console.error(e); process.exit(1); });
