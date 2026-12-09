// часть 2 ролика (биржа, 4,8 с): настоящая страница #/case-market, график кейса быстро растёт, падает и снова растёт
const dep = 'C:/Users/Admin/AppData/Local/Temp/rush-author-verify/node_modules';
const { chromium } = require(dep + '/playwright-core');
const fs = require('fs'), path = require('path');
const FPS = 30, DUR = 4.8, OUT = path.join(__dirname, 'frames-mk');
const only = process.argv[2] ? process.argv[2].split(',').map(Number) : null;
fs.mkdirSync(OUT, { recursive: true });
// цена: 22 точки истории спокойно, дальше живые точки — рывок вверх, обвал, новый рост
const HIST = Array.from({ length: 22 }, (_, i) => 300 + Math.sin(i * .9) * 6 + i * .8);
const LIVE = []; { let v = HIST.at(-1); for (let i = 0; i < 60; i++) { const x = i / 59;
  const tgt = x < .45 ? 318 + 260 * Math.pow(x / .45, 1.5) : x < .62 ? 578 - 210 * Math.sin((x - .45) / .17 * Math.PI / 2) : 368 + 300 * Math.pow((x - .62) / .38, 1.25);
  v = tgt + Math.sin(i * 1.9) * 7 + Math.sin(i * .7) * 5; LIVE.push(Math.round(v * 100) / 100); } }
let shown = 0;
const points = () => { const all = HIST.concat(LIVE.slice(0, shown)), end = Date.now(), step = 3600e3 * 2;
  return all.map((v, i) => ({ at: new Date(end - (all.length - 1 - i) * step).toISOString(), value: v, volume: i < 22 ? 1 + (i % 3) : 4 + Math.round(Math.abs(v - (all[i - 1] || v)) / 6) })); };
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', e => console.log('[ошибка]', e.message));
  await page.addInitScript(() => {
    sessionStorage.setItem('rc.intro', '1');
    const si = window.setInterval;
    window.setInterval = (fn, ms, ...a) => { if (ms === 10000) { window.__live = fn; return 0; } return si(fn, ms, ...a); };
    let vt = 0; const q = [];
    performance.now = () => vt;
    window.requestAnimationFrame = cb => { q.push(cb); return q.length; };
    window.__step = ms => { vt += ms; for (const cb of q.splice(0)) { try { cb(vt); } catch (e) { console.error(e); } } };
  });
  await page.route('**/_rpc', async r => {
    const body = JSON.parse(r.request().postData() || '{}'), res = await r.fetch(), j = await res.json();
    if (body.fn === 'author_market_chart' && j.data && j.data.title === 'Токсичный дым') j.data.points = points();
    r.fulfill({ response: res, json: j });
  });
  await page.goto('http://127.0.0.1:5197/#/case-market', { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 80; i++) { await page.evaluate(() => window.__step(16)); await new Promise(r => setTimeout(r, 50)); }
  await page.addStyleTag({ content: '.mk-test,[class*="mk-demo"],#chatBtn,.chat-btn,[class*="sup-fab"],.toast,#toasts{display:none!important}' });
  // скрыть надпись «Тестовые данные»
  await page.evaluate(() => { for (const el of document.querySelectorAll('header *')) if (el.children.length === 0 && /Тестовые данные/.test(el.textContent)) el.style.display = 'none'; });
  // открыть «Токсичный дым»
  await page.evaluate(() => { [...document.querySelectorAll('[data-id]')].find(c => /Токсичный дым/.test(c.textContent))?.click(); });
  for (let i = 0; i < 60; i++) { await page.evaluate(() => window.__step(16)); await new Promise(r => setTimeout(r, 50)); }
  const total = Math.round(FPS * DUR);
  for (let f = 0; f < total; f++) {
    const T = f / FPS;
    const want = Math.min(LIVE.length, Math.max(0, Math.floor((T - .25) / 4.3 * LIVE.length)));
    if (want !== shown) { shown = want; await page.evaluate(() => window.__live?.()); await page.waitForTimeout(60);
      const all = HIST.concat(LIVE.slice(0, shown)), p = (all.at(-1) / all[Math.max(0, all.length - 13)] - 1) * 100;
      await page.evaluate(p => { const c = document.querySelector('.mk-quote .mk-chip'); if (!c) return;
        c.className = 'mk-chip ' + (p > 0 ? 'is-up' : 'is-down');
        c.innerHTML = (p > 0 ? '▲ +' : '▼ ') + p.toFixed(2).replace('.', ',') + '% <small>24 ч</small>'; }, p); }
    await page.evaluate(() => window.__step(1000 / 30));
    if (only && !only.includes(f)) continue;
    await page.screenshot({ path: path.join(OUT, String(f).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 93 });
    if (f % 30 === 0) console.log('кадр', f, '/', total);
  }
  await browser.close();
  console.log('готово');
})().catch(e => { console.error(e); process.exit(1); });
