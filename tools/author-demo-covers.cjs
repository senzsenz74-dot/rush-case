// Снимки образцов для стенда биржи (09.12): сначала запустить стенд (node tools/author-stand.cjs 5197), потом
// node tools/author-demo-covers.cjs 5197 → tools/author-demo/<n>.jpg. Кейс одевается общим модулем js/author-look.js
// (как в мастерской и сцене открытия) и снимается с того же ракурса и на том же фоне, что model.preview() в мастерской.
// Браузер — Edge без окна (playwright-core из папки проверки Codex). Стенд перезапустить, чтобы взял новые снимки.
const fs = require('node:fs'), path = require('node:path');
const dep = 'C:/Users/Admin/AppData/Local/Temp/rush-author-verify/node_modules';
const { chromium } = require(dep + '/playwright-core');
const port = Number(process.argv[2] || 5197), root = path.resolve(__dirname, '..');
const demo = JSON.parse(fs.readFileSync(path.join(root, 'tools/author-demo.json'), 'utf8'));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true,
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-background-networking'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[браузер]', m.text().slice(0, 300)); });
    await page.route('**/*', r => {
      const h = new URL(r.request().url()).hostname;
      return h === '127.0.0.1' || h === 'fonts.googleapis.com' || h === 'fonts.gstatic.com' ? r.continue() : r.abort();
    });
    await page.goto(`http://127.0.0.1:${port}/#/cases`, { waitUntil: 'domcontentloaded' });
    const shots = await page.evaluate(async demo => {
      const THREE = await import('three');
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
      const { dressCase } = await import('/js/author-look.js?v=3');
      const W = 640, H = 400, canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
      const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
      renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .9;
      const env = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04);
      const out = [];
      for (const d of demo) {
        const { scene: g } = await new GLTFLoader().loadAsync('assets/cs2case/case.glb');
        const root = g.getObjectByName('CASE_ROOT') || g; if (root !== g) root.quaternion.identity();
        const world = new THREE.Scene(); world.background = new THREE.Color(0x242931); world.environment = env.texture; world.environmentIntensity = .45;
        const fit = new THREE.Group(); fit.add(root); world.add(fit); world.updateMatrixWorld(true);
        let box = new THREE.Box3().setFromObject(root, true);
        const raw = box.getSize(new THREE.Vector3()), k = 2.3 / Math.max(raw.x, raw.y, raw.z), c0 = box.getCenter(new THREE.Vector3());
        fit.scale.setScalar(k); fit.position.set(-c0.x * k, -box.min.y * k, -c0.z * k); world.updateMatrixWorld(true);
        box = new THREE.Box3().setFromObject(root, true); const size = box.getSize(new THREE.Vector3());
        world.add(new THREE.HemisphereLight(0xc8d8ea, 0x1a2229, .6));
        const key = new THREE.SpotLight(0xfff1e2, 90, 16, .5, .55, 1.4); key.position.set(0, 8.5, -1.5); world.add(key, key.target);
        const front = new THREE.DirectionalLight(0xdfe9ff, 1.4); front.position.set(1.5, 3, -6); world.add(front);
        const rim = new THREE.DirectionalLight(0x4ea4ff, 1.6); rim.position.set(-5, 3, 3); world.add(rim);
        const rim2 = new THREE.DirectionalLight(0xff8a3a, 1.6); rim2.position.set(5, 3, 3); world.add(rim2);
        dressCase(root, d.design, { hide: ['LOGO_BLAST', 'KEY'] }).stickers();
        const cam = new THREE.PerspectiveCamera(36, W / H, .05, 90);
        cam.position.set(Math.sin(Math.PI + .5) * Math.sin(1.2) * 6.2, size.y * .3 + Math.cos(1.2) * 6.2, Math.cos(Math.PI + .5) * Math.sin(1.2) * 6.2);
        cam.lookAt(0, size.y * .3, 0);
        renderer.render(world, cam);                       // первая отрисовка собирает шейдеры
        await new Promise(r => setTimeout(r, 2500));      // наклейки рисуются асинхронно (шрифты, svg)
        renderer.render(world, cam);
        out.push(canvas.toDataURL('image/jpeg', .86));
      }
      return out;
    }, demo);
    fs.mkdirSync(path.join(root, 'tools/author-demo'), { recursive: true });
    shots.forEach((s, i) => fs.writeFileSync(path.join(root, 'tools/author-demo/' + i + '.jpg'), Buffer.from(s.split(',')[1], 'base64')));
    console.log('готово:', shots.length);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
