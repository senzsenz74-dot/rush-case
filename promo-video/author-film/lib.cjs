// общий запуск для съёмки ролика: Edge без окна на видеокарте, виртуальное время, мастерская на стенде 5197
const dep = 'C:/Users/Admin/AppData/Local/Temp/rush-author-verify/node_modules';
const { chromium } = require(dep + '/playwright-core');
async function open(hash = '#/author-editor') {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => console.log('[ошибка страницы]', e.message));
  await page.addInitScript(() => {
    sessionStorage.setItem('rc.intro', '1');
    let vt = 0; const q = [];
    performance.now = () => vt;
    window.requestAnimationFrame = cb => { q.push(cb); return q.length; };
    window.cancelAnimationFrame = () => {};
    window.__vt = () => vt;
    window.__step = ms => { vt += ms; const cbs = q.splice(0); for (const cb of cbs) { try { cb(vt); } catch (e) { console.error(e); } } };
  });
  await page.goto('http://127.0.0.1:5197/' + hash, { waitUntil: 'domcontentloaded' });
  // пока грузится — «крутим» кадры по 16 мс в реальном времени
  for (let i = 0; i < 400; i++) {
    await page.evaluate(() => window.__step(16));
    const ready = await page.evaluate(() => !!document.querySelector('canvas.aw-scene') && !document.querySelector('[data-load]'));
    if (ready && i > 20) break;
    await new Promise(r => setTimeout(r, 50));
  }
  await page.evaluate(() => document.body.classList.add('film-clean'));
  await page.addStyleTag({ content: '.film-x{}' + 'body.film-clean .aw-panel,body.film-clean .aw-head,body.film-clean .aw-foot,body.film-clean .aw-hint,body.film-clean .aw-edge,#chatBtn,.chat-btn,[class*="sup-fab"],.toast,#toasts{display:none!important}' });
  return { browser, page };
}
module.exports = { open };
