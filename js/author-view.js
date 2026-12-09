// Живой 3D-кейс для карточки биржи (09.12, владелец: «давай тут всё-таки 3D»): case.glb, одетый общим модулем вида
// js/author-look.js (тот же вид, что в мастерской и в сцене открытия), стоит неподвижно передом (владелец 09.12), мышью можно повернуть — потом вернётся.
// Один WebGL на страницу: canvas переезжает между карточками, show() меняет кейс. Рисует только когда canvas виден.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { dressCase } from './author-look.js?v=3';

let glb;
const loadCase = () => glb ||= new GLTFLoader().loadAsync('assets/cs2case/case.glb');

function shadowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,.65)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export async function mountView() {
  const { scene: src } = await loadCase();
  const canvas = document.createElement('canvas'); canvas.className = 'mk-3d';
  canvas.setAttribute('aria-label', '3D-кейс: потяните, чтобы повернуть');
  // непрозрачный холст: прозрачный WebGL во встроенном окне приложения не выводится; фон = цвет панели, подложки нет
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .9;
  const world = new THREE.Scene();
  const bgC = document.createElement('canvas'); bgC.width = bgC.height = 256;
  { const g = bgC.getContext('2d'), gr = g.createRadialGradient(128, 150, 10, 128, 140, 190);
    gr.addColorStop(0, '#2a3a46'); gr.addColorStop(.55, '#151e26'); gr.addColorStop(1, '#0c1116'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); }
  const bgTex = new THREE.CanvasTexture(bgC); bgTex.colorSpace = THREE.SRGBColorSpace; world.background = new THREE.Color(0x10161c);   // цвет панели .mk-term — фон сливается, подложки не видно (владелец 09.12)
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromScene(new RoomEnvironment(), .04); pm.dispose();
  world.environment = env.texture; world.environmentIntensity = .5;
  world.add(new THREE.HemisphereLight(0xc8d8ea, 0x1a2229, .6));
  const key = new THREE.SpotLight(0xfff1e2, 90, 16, .5, .55, 1.4); key.position.set(0, 8.5, -1.5); world.add(key, key.target);
  const front = new THREE.DirectionalLight(0xdfe9ff, 1.4); front.position.set(1.5, 3, -6); world.add(front);
  const rim = new THREE.DirectionalLight(0x4ea4ff, 1.8); rim.position.set(-5, 3, 3); world.add(rim);
  const rim2 = new THREE.DirectionalLight(0xff8a3a, 1.8); rim2.position.set(5, 3, 3); world.add(rim2);
  const shTex = shadowTexture();
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.6), new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = .002; world.add(shadow);
  const spinner = new THREE.Group(); world.add(spinner);
  const cam = new THREE.PerspectiveCamera(30, 1, .05, 60);

  let holder = null, look = null, shown = null, height = 1.3;
  const POSE = .45;   // владелец 09.12: кейс стоит неподвижно — передом, чуть вполоборота
  let spin = POSE, vSpin = 0, tilt = 0, drag = null, lastInput = -1e9, visible = true, alive = true, detached = 0, raf = 0, prev = performance.now();
  const aim = () => { // кейс по центру кадра, чуть сверху; расстояние — чтобы кейс влезал и в узкую карточку
    const t = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), d = Math.max(1.4 / (t * cam.aspect), 1.2 / t);
    cam.position.set(0, height * .55 + Math.sin(.32 + tilt) * d, -Math.cos(.32 + tilt) * d);
    cam.lookAt(0, height * .42, 0);
  };
  function show(design, id) {
    if (shown === id) return Promise.resolve();
    shown = id;
    if (holder) { spinner.remove(holder); look?.dispose(); }
    holder = src.clone(true);
    const root = holder.getObjectByName('CASE_ROOT') || holder; if (root !== holder) root.quaternion.identity();
    const fit = new THREE.Group(); fit.add(holder); spinner.add(fit); holder = fit;
    spinner.rotation.y = 0;   // центр кейса меряем без поворота, иначе новый кейс «улетал» из кадра (смена кейса, 09.12)
    world.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(root, true);
    const raw = box.getSize(new THREE.Vector3()), k = 2.3 / Math.max(raw.x, raw.y, raw.z), c0 = box.getCenter(new THREE.Vector3());
    fit.scale.setScalar(k); fit.position.set(-c0.x * k, -box.min.y * k, -c0.z * k); world.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root, true); height = box.getSize(new THREE.Vector3()).y;
    look = dressCase(root, structuredClone(design || {}), { hide: ['LOGO_BLAST', 'KEY'] });
    look.stickers();
    spin = POSE; vSpin = 0; tilt = 0;
    return new Promise(r => requestAnimationFrame(() => { frame(); r(); }));
  }
  function resize() {
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 220;
    if (canvas.width !== Math.round(w * renderer.getPixelRatio()) || canvas.height !== Math.round(h * renderer.getPixelRatio())) {
      renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
    }
  }
  function frame() {
    const now = performance.now(), dt = Math.min(.05, (now - prev) / 1000); prev = now;
    if (!drag) {
      spin += vSpin; vSpin *= .85;
      // сам не крутится; после поворота мышью плавно возвращается в исходную позу (кратчайшим путём)
      if (now - lastInput > 600) { const d = Math.atan2(Math.sin(POSE - spin), Math.cos(POSE - spin)); spin += d * Math.min(1, dt * 4); }
      tilt *= .96;
    }
    spinner.rotation.y = spin; aim(); resize();
    renderer.render(world, cam);
  }
  function loop() {
    raf = 0; if (!alive) return;
    // вне страницы больше минуты (ушли с биржи) — освобождаем; пока грузится новый кейс, canvas тоже вне страницы,
    // поэтому считаем время, а не кадры (09.12: на 144 Гц и медленной загрузке графика кейс «пропадал»)
    if (!canvas.isConnected) { detached ||= performance.now(); if (performance.now() - detached > 60000) return dispose(); }
    else detached = 0;
    // видимость — по положению на экране в каждом кадре (IntersectionObserver после переезда холста в другую карточку
    // мог оставить «не виден», и после смены кейса оставался кадр только с тенью — владелец 09.12)
    if (canvas.isConnected) { const r = canvas.getBoundingClientRect(); visible = r.width > 0 && r.bottom > 0 && r.top < innerHeight; }
    if (visible && canvas.isConnected && !document.hidden) frame(); else prev = performance.now();
    raf = requestAnimationFrame(loop);
  }
  canvas.onpointerdown = e => { if (e.button) return; drag = [e.clientX, e.clientY]; vSpin = 0; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing'; };
  canvas.onpointermove = e => {
    if (!drag) return;
    const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; drag = [e.clientX, e.clientY];
    spin += dx * .012; vSpin = dx * .012; tilt = THREE.MathUtils.clamp(tilt + dy * .004, -.25, .5); lastInput = performance.now();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { drag = null; lastInput = performance.now(); canvas.style.cursor = ''; };
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); dispose(); });   // видеокарта сбросила 3D — биржа создаст новый
  function dispose() {
    if (!alive) return;
    alive = false;
    canvas.parentElement?.classList.remove('is-3d'); canvas.remove();   // в карточке снова видна картинка
    cancelAnimationFrame(raf); look?.dispose();
    env.dispose(); shTex.dispose(); bgTex.dispose(); shadow.geometry.dispose(); shadow.material.dispose(); renderer.dispose();
  }
  loop();
  return { canvas, show, dispose, get alive() { return alive; } };
}

// Снимок кейса для витрины (09.12, кнопка «Обновить снимки» в модерации): как preview() мастерской — 1200×800,
// ракурс и расстояние те же, ровный фон 0x242931 (витрина вырежет фон). Один скрытый WebGL на все снимки.
let snapR = null;
export async function snapshot(design) {
  const { scene: src } = await loadCase();
  if (!snapR) {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const r = new THREE.WebGLRenderer({ canvas: c, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(1); r.setSize(1200, 800, false); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = .9;
    const pm = new THREE.PMREMGenerator(r), env = pm.fromScene(new RoomEnvironment(), .04); pm.dispose();
    snapR = { r, env };
  }
  const { r, env } = snapR, world = new THREE.Scene();
  world.background = new THREE.Color(0x242931); world.environment = env.texture; world.environmentIntensity = .45;
  world.add(new THREE.HemisphereLight(0xc8d8ea, 0x1a2229, .6));
  const key = new THREE.SpotLight(0xfff1e2, 90, 16, .5, .55, 1.4); key.position.set(0, 8.5, -1.5); world.add(key, key.target);
  const front = new THREE.DirectionalLight(0xdfe9ff, 1.4); front.position.set(1.5, 3, -6); world.add(front);
  const rim = new THREE.DirectionalLight(0x4ea4ff, 1.6); rim.position.set(-5, 3, 3); world.add(rim);
  const rim2 = new THREE.DirectionalLight(0xff8a3a, 1.6); rim2.position.set(5, 3, 3); world.add(rim2);
  const holder = src.clone(true), root = holder.getObjectByName('CASE_ROOT') || holder; if (root !== holder) root.quaternion.identity();
  const fit = new THREE.Group(); fit.add(holder); world.add(fit); world.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root, true);
  const raw = box.getSize(new THREE.Vector3()), k = 2.3 / Math.max(raw.x, raw.y, raw.z), c0 = box.getCenter(new THREE.Vector3());
  fit.scale.setScalar(k); fit.position.set(-c0.x * k, -box.min.y * k, -c0.z * k); world.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(root, true); const sy = box.getSize(new THREE.Vector3()).y;
  const look = dressCase(root, structuredClone(design || {}), { hide: ['LOGO_BLAST', 'KEY'] }); look.stickers();
  const cam = new THREE.PerspectiveCamera(36, 1.5, .05, 90), D = 4.3;
  cam.position.set(Math.sin(Math.PI + .5) * Math.sin(1.2) * D, sy * .42 + Math.cos(1.2) * D, Math.cos(Math.PI + .5) * Math.sin(1.2) * D); cam.lookAt(0, sy * .42, 0);
  r.render(world, cam);                               // собрать шейдеры
  await new Promise(res => setTimeout(res, 1500));    // наклейки рисуются асинхронно
  r.render(world, cam);
  const url = r.domElement.toDataURL('image/jpeg', .9);
  look.dispose();
  return url;
}
