// Мастерская авторского кейса: 3D-сцена с подиумом. Серый кейс падает на подиум,
// игрок крутит его, красит по частям (раскраски как у скинов CS2), меняет покрытие
// и клеит фото/логотипы. Оформление хранится в design (jsonb в author_cases.design):
//   design.parts[partId] = { p: узор, c: [цвет1, цвет2, цвет3], f: покрытие, s: масштаб, a: угол, r: зерно }
//   design.color — главный цвет (для старых экранов), design.stickers — наклейки, надписи и фото (≤8, js/author-stickers.js), design.preview — jpeg.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadArena } from './author-arena.js?v=21';

// Оформление (узоры, покрытия, износ, наклейки) — общий модуль: тот же вид в мастерской и в сцене открытия
import { dressCase, PARTS, ensureParts } from './author-look.js?v=5';
export { PARTS, PATTERNS, WEARS, FINISHES, blankParts, ensureParts } from './author-look.js?v=5';
export { LIB, LIB_BY, STICKER_GROUPS, STICKER_FINS, STICKER_MAX, TEXT_FONTS, TEXT_COLORS, stickerCanvas } from './author-stickers.js?v=1';

function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

export async function mountStudio(canvas, design, hooks = {}) {
  ensureParts(design);
  // экран загрузки (09.12): сколько файлов скачано — через общий менеджер загрузок three.js (арена, карты света, кейс)
  const LM = THREE.DefaultLoadingManager, lm = { l: 0, t: 0, done: null };
  LM.onStart = LM.onProgress = (u, l, t) => { lm.l = l; lm.t = t; hooks.onProgress?.(l, t); };
  LM.onLoad = () => { lm.l = lm.t; lm.done?.(); };
  const [{ scene: gltf }, arena] = await Promise.all([
    new GLTFLoader().loadAsync('assets/cs2case/case.glb'),
    loadArena().catch(err => { console.warn('арена не загрузилась', err); return null; }),
  ]);
  const root = gltf.getObjectByName('CASE_ROOT') || gltf;
  for (const name of ['LOGO_BLAST', 'KEY']) { const o = root.getObjectByName(name); if (o) o.visible = false; }
  if (root !== gltf) root.quaternion.identity();

  const world = new THREE.Scene();
  world.background = new THREE.Color(0x03050a);
  world.fog = new THREE.Fog(0x03050a, 22, 60);
  if (arena) world.add(arena.root);
  const BASE_Y = arena ? arena.PAD_TOP : 0;
  const caseGroup = new THREE.Group();   // падает, крутится, взлетает
  const fit = new THREE.Group();         // масштаб модели: дно на y=0, центр на оси
  fit.add(root); caseGroup.add(fit); world.add(caseGroup);
  world.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(root, true);
  const raw = box.getSize(new THREE.Vector3());
  const k = 2.3 / Math.max(raw.x, raw.y, raw.z);
  fit.scale.setScalar(k);
  const c0 = box.getCenter(new THREE.Vector3());
  fit.position.set(-c0.x * k, -box.min.y * k, -c0.z * k);
  world.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(root, true);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());

  const look = dressCase(root, design, { hide: ['LOGO_BLAST', 'KEY'] });
  const meshes = look.meshes;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  // Качество под компьютер: экономная графика сайта или слабое железо — сразу среднее; дальше следим за плавностью
  const weak = hooks.low || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  let tier = weak ? 1 : 2;
  const DPR = [.75, 1, 1.5];
  renderer.setPixelRatio(Math.min(devicePixelRatio, DPR[tier]));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .9;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, .04); world.environment = env.texture; room.dispose(); pmrem.dispose();

  // Кейс отражает арену: снимок окружения из центра сцены (раз в 2.5 с — экраны и лучи живые)
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
  const cubeCam = new THREE.CubeCamera(.1, 80, cubeRT); cubeCam.position.set(0, 1.3, 0);
  // Студийные софтбоксы: видны ТОЛЬКО в отражениях на кейсе (слой 1), чтобы металл не был чёрным в тёмном зале
  const SOFT = 1;
  cubeCam.children.forEach(c => c.layers.enable(SOFT));
  const softMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05, 1.05, 1.12), toneMapped: false, side: THREE.DoubleSide });
  for (const [w, h, x, y, z, rx, ry, k] of [[7, 4, 0, 7.5, 0, Math.PI / 2, 0, 1], [6, 3.5, 0, 2.6, -6.5, 0, 0, .8], [4, 5, -6, 2.5, 0, 0, Math.PI / 2, .55], [4, 5, 6, 2.5, 0, 0, Math.PI / 2, .55], [8, 2.5, 0, 2.2, 6.5, 0, 0, .35]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), k === 1 ? softMat : new THREE.MeshBasicMaterial({ color: new THREE.Color(1.05 * k, 1.05 * k, 1.12 * k), toneMapped: false, side: THREE.DoubleSide }));
    p.position.set(x, y, z); p.rotation.set(rx, ry, 0); p.layers.set(SOFT); world.add(p);
  }
  const envGen = new THREE.PMREMGenerator(renderer); let envRT = null, envAt = -99;
  function captureEnv(t) {
    if (!arena) return;
    envAt = t;
    const hide = [caseGroup, fx, arena.reflector].filter(Boolean), vis = hide.map(o => o.visible);
    hide.forEach(o => o.visible = false);
    cubeCam.update(renderer, world);
    hide.forEach((o, i) => o.visible = vis[i]);
    const rt = envGen.fromCubemap(cubeRT.texture); world.environment = rt.texture; envRT?.dispose(); envRT = rt;
  }
  // Свет для кейса (арена освещена запечённым светом и на эти лампы не реагирует)
  world.add(new THREE.HemisphereLight(0xc8d8ea, 0x1a2229, .3));
  const key = new THREE.SpotLight(0xfff1e2, 90, 16, .5, .55, 1.4);
  key.position.set(0, 8.5, -1.5); key.target.position.set(0, 0, 0); world.add(key, key.target);
  key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -.0004; key.shadow.radius = 5;
  const front = new THREE.DirectionalLight(0xdfe9ff, 1.1); front.position.set(1.5, 3, -6); world.add(front);
  const rim = new THREE.DirectionalLight(0x4ea4ff, 2.4); rim.position.set(-5, 3, 3); world.add(rim);
  const rim2 = new THREE.DirectionalLight(0xff8a3a, 2.4); rim2.position.set(5, 3, 3); world.add(rim2);

  // Тень кейса на подиуме + луч сверху (горит ярче при взлёте)
  const fx = new THREE.Group(); world.add(fx);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(2.05, 96), new THREE.ShadowMaterial({ opacity: .6 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = BASE_Y + .002; shadow.receiveShadow = true; fx.add(shadow);
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uA: { value: .012 } },
    vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'uniform float uA; varying float vY; void main(){ gl_FragColor = vec4(vec3(.6,.85,1.), uA * pow(vY, 1.5)); }',
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.5, 2.05, 8.2, 64, 1, true), beamMat);
  beam.position.y = BASE_Y + 4.1; fx.add(beam);
  const dot = dotTexture();
  // Облако пыли при ударе и искры при взлёте
  function particles(n, size, color, blending) {
    const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3);
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ size, map: dot, transparent: true, opacity: 0, depthWrite: false, color, blending });
    fx.add(new THREE.Points(geo, mat));
    return { n, pos, vel, geo, mat, age: 9, life: 1.4, grav: .2, drag: .94 };
  }
  const puff = particles(90, .2, 0xb8c7d2, THREE.NormalBlending);
  const sparks = particles(160, .07, 0x9fe6ff, THREE.AdditiveBlending); sparks.life = 1.2; sparks.grav = 3; sparks.drag = .985;
  function burst(p, power, up) {
    for (let i = 0; i < p.n; i++) {
      const a = Math.random() * Math.PI * 2, r = .5 + Math.random() * .6;
      p.pos.set([Math.cos(a) * size.x * .5 * r, BASE_Y + .05 + Math.random() * .1, Math.sin(a) * size.z * .5 * r * 1.6], i * 3);
      const v = (.8 + Math.random() * 1.6) * power;
      p.vel.set([Math.cos(a) * v, (up ? 2 + Math.random() * 5 : .15 + Math.random() * .5) * power, Math.sin(a) * v], i * 3);
    }
    p.geo.attributes.position.needsUpdate = true; p.age = 0;
  }
  function stepParticles(p, dt) {
    if (p.age >= p.life) return;
    p.age += dt;
    for (let i = 0; i < p.n; i++) {
      p.vel[i * 3] *= p.drag; p.vel[i * 3 + 1] = p.vel[i * 3 + 1] * p.drag - p.grav * dt; p.vel[i * 3 + 2] *= p.drag;
      p.pos[i * 3] += p.vel[i * 3] * dt; p.pos[i * 3 + 1] = Math.max(BASE_Y, p.pos[i * 3 + 1] + p.vel[i * 3 + 1] * dt); p.pos[i * 3 + 2] += p.vel[i * 3 + 2] * dt;
    }
    p.geo.attributes.position.needsUpdate = true;
    p.mat.opacity = Math.max(0, (p === sparks ? 1 : .5) * (1 - p.age / p.life));
  }

  // Камера зрителя: смотрит на сцену спереди, мышью крутим кейс, а не камеру
  const camera = new THREE.PerspectiveCamera(36, 1, .05, 90);
  const aim = new THREE.Vector3();
  const view = { yaw: 0, elev: .1, dist: 6.6, shiftX: 0, lift: 3.0 };   // по умолчанию кейс близко (владелец 09.12), колесо — отдалить
  const want = { ...view };
  let spin = 0, vSpin = 0, tilt = 0, lastInput = performance.now(), shake = 0, par = { x: 0, y: 0 };

  // Падение и взлёт
  const fall = { y: 4.6, v: 0, bounces: 0, tilt: .22, done: false };
  const fly = { on: false, t: 0, from: 0 };
  function drop(from = 4.6) {
    Object.assign(fall, { y: from, v: 0, bounces: 0, tilt: (Math.random() - .5) * .5, done: false });
    caseGroup.position.y = BASE_Y + fall.y;
  }
  function takeoff(on) {
    if (on === fly.on) return;
    fly.on = on; fly.t = 0;
    if (on) {
      fall.done = true; fly.from = caseGroup.position.y - BASE_Y;
      vSpin += .06; burst(sparks, 1, true); arena?.flash(); shake = .18;
      want.shiftX = innerWidth > 900 ? .29 : 0; want.dist = 7.6; want.lift = .9; want.elev = .1;   // шаг «Дроп»: кейс ближе, по центру левой части
    } else {
      want.shiftX = 0; want.dist = 6.6; want.lift = 3.0; want.elev = .1;
      drop(caseGroup.position.y - BASE_Y);
    }
  }

  // Фото и логотипы на корпусе — в общем модуле (кусочки наклейки крепятся к деталям)
  const ray = new THREE.Raycaster();
  const decalBox = { visible: true };   // совместимость: наклейки показываются после приземления
  const refreshStickers = () => look.stickers();
  const place = s => look.place(s);
  const applyDesign = () => look.apply();

  let selPart = null, selPulse = 0;
  function select(id) { selPart = id; selPulse = 1; }

  function pointerRay(e) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera);
  }
  function partAt(e) {
    pointerRay(e);
    const hit = ray.intersectObjects(meshes, false)[0];
    return hit?.object.material?.userData?.part || null;
  }
  function stickerAt(e) {
    if (!hooks.canGrab?.() || !fall.done || fly.on) return null;
    const pcs = look.allPieces(); if (!pcs.length) return null;
    pointerRay(e);
    const ph = ray.intersectObjects(pcs, false)[0], bh = ray.intersectObjects(meshes, false)[0];
    return ph && (!bh || ph.distance <= bh.distance + .02) ? ph.object.userData.sticker : null;
  }
  function moveSticker(e, s) {
    pointerRay(e);
    const hit = ray.intersectObjects(meshes, false)[0]; if (!hit) return;
    look.fromHit(hit, s); place(s);
  }

  let drag = null, dragSticker = null, moved = 0, hoverAt = 0;
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = [e.clientX, e.clientY]; moved = 0; lastInput = performance.now(); vSpin = 0;
    canvas.setPointerCapture(e.pointerId);
    // на вкладке «Наклейки» можно схватить любую наклейку — она сразу выбирается
    const s = hooks.selectedSticker?.(), pcs = hooks.canGrab?.() ? look.allPieces() : s ? look.pieces(s) : [];
    if (pcs.length && fall.done && !fly.on) {
      pointerRay(e);
      const ph = ray.intersectObjects(pcs, false)[0], bh = ray.intersectObjects(meshes, false)[0];
      if (ph && (!bh || ph.distance <= bh.distance + .02)) {
        dragSticker = ph.object.userData.sticker || s;
        if (dragSticker !== s) hooks.onStickerPick?.(dragSticker);
      }
    }
  };
  canvas.onpointermove = e => {
    const r = canvas.getBoundingClientRect();
    // без параллакса за мышью
    if (!drag) {
      const now = performance.now();
      if (now - hoverAt > 70 && e.pointerType === 'mouse') { hoverAt = now; canvas.style.cursor = stickerAt(e) ? 'move' : partAt(e) ? 'pointer' : 'grab'; }
      return;
    }
    const dx = e.clientX - drag[0], dy = e.clientY - drag[1];
    moved += Math.abs(dx) + Math.abs(dy); drag = [e.clientX, e.clientY]; lastInput = performance.now();
    if (dragSticker) return moveSticker(e, dragSticker);
    spin += dx * .01; vSpin = dx * .01;
    want.elev = THREE.MathUtils.clamp(want.elev + dy * .005, .02, 1.1);
  };
  canvas.onpointerup = canvas.onpointercancel = e => {
    if (!drag) return;
    if (e.type === 'pointerup' && moved < 6 && !dragSticker) {
      const id = partAt(e);
      if (id) { select(id); hooks.onPick?.(id); }
    }
    if (dragSticker) hooks.onStickerMoved?.(dragSticker);
    drag = null; dragSticker = null;
  };
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); lastInput = performance.now();
    want.dist = THREE.MathUtils.clamp(want.dist * (1 + Math.sign(e.deltaY) * .08), 4.5, 15);
  }, { passive: false });

  const ENV_EVERY = [9999, 8, 2.5];   // как часто обновлять отражения на кейсе (с)
  function setTier(t) {
    tier = t;
    renderer.setPixelRatio(Math.min(devicePixelRatio, DPR[t]));
    renderer.shadowMap.enabled = t > 0; key.castShadow = t > 0; shadow.visible = t > 0;
    arena?.quality(t); canvas.dataset.q = t;   // текущее качество видно в разметке (для проверки)
  }
  setTier(tier);
  // следим за плавностью: в среднем < 40 кадров/с за 2 с — снижаем качество на ступень (обратно не поднимаем, чтобы не мигало)
  const perf = { n: 0, t: 0, at: performance.now() + 3500, last: 0 };
  function watchFps(now) {   // настоящее время кадра (dt в анимации обрезан до 0.05)
    const real = perf.last ? (now - perf.last) / 1000 : 0; perf.last = now;
    if (now < perf.at || tier === 0 || document.hidden || real > 1) return;
    perf.n++; perf.t += real;
    if (perf.t < 2) return;
    const fps = perf.n / perf.t; perf.n = 0; perf.t = 0;
    if (fps < 40) { setTier(tier - 1); perf.at = now + 2500; }
  }
  const clock = new THREE.Clock();
  const eye = new THREE.Vector3();
  function frame() {
    const dt = Math.min(clock.getDelta(), .05), t = clock.elapsedTime, now = performance.now();
    if (fly.on) {
      fly.t += dt;
      const a = Math.min(1, fly.t / 1.1), hover = 2.3 + Math.sin(t * 1.4) * .05;
      // присел → рывок вверх → парит
      const crouch = fly.t < .16 ? Math.sin(fly.t / .16 * Math.PI) * .12 : 0;
      caseGroup.position.y = BASE_Y + (fly.t < .16 ? fly.from : fly.from + (hover - fly.from) * ease(Math.min(1, (fly.t - .16) / .95)));
      caseGroup.scale.set(1 + crouch * .5, 1 - crouch, 1 + crouch * .5);
      if (!drag && now - lastInput > 1200) vSpin += (.0035 - vSpin) * .03;   // спокойно крутится сам
      beamMat.uniforms.uA.value += ((a < 1 ? .22 : .1) - beamMat.uniforms.uA.value) * (1 - Math.exp(-dt * 6));
      arena?.hype(a < 1 ? 1 - a * .6 : .35);
    } else {
      caseGroup.scale.set(1, 1, 1);
      if (!fall.done) {
        fall.v -= 14 * dt; fall.y += fall.v * dt;
        if (fall.y <= 0) {
          fall.y = 0;
          const impact = -fall.v;
          if (fall.bounces === 0) { burst(puff, 1); shake = .3; arena?.flash(); hooks.onImpact?.(); }   // звук удара — ровно в момент касания (09.12)
          else if (impact > 1.2) burst(puff, .35);
          fall.v = impact * .3; fall.bounces++;
          if (fall.bounces > 3 || fall.v < .25) { fall.done = true; fall.v = 0; decalBox.visible = true; refreshStickers(); hooks.onLanded?.(); }
        }
        fall.tilt *= Math.exp(-dt * 3.2);
        caseGroup.position.y = BASE_Y + fall.y;
        caseGroup.rotation.z = fall.done ? 0 : fall.tilt * Math.sin(now * .012);
      }
      beamMat.uniforms.uA.value += (.012 - beamMat.uniforms.uA.value) * (1 - Math.exp(-dt * 3));
      arena?.hype(0);
    }
    stepParticles(puff, dt); stepParticles(sparks, dt);
    // вращение кейса с инерцией; в покое — медленно сам
    if (!drag) { spin += vSpin; vSpin *= fly.on ? .95 : .92; if (!fly.on && now - lastInput > 6000) spin += dt * .15; }
    caseGroup.rotation.y = spin;
    selPulse = Math.max(0, selPulse - dt * 1.4);
    look.highlight(selPart, selPulse * selPulse);
    arena?.update(t, dt);
    if (t - envAt > ENV_EVERY[tier]) captureEnv(t);
    watchFps(now);
    // камера
    for (const k2 of ['elev', 'dist', 'shiftX', 'lift']) view[k2] += (want[k2] - view[k2]) * (1 - Math.exp(-dt * 4));
    shake = Math.max(0, shake - dt);
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300;
    const pw = Math.floor(w * renderer.getPixelRatio()), ph = Math.floor(h * renderer.getPixelRatio());
    if (canvas.width !== pw || canvas.height !== ph) renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const d = view.dist * Math.max(1, 1.35 / camera.aspect);
    const yaw = view.yaw, el = view.elev;   // камера не следит за мышью (владелец 09.12)
    // колесо приближает к кейсу: чем ближе, тем ниже взгляд — прямо на кейс (и в полёте тоже)
    const caseY = caseGroup.position.y + size.y * .5;
    const zoomK = THREE.MathUtils.clamp((view.dist - 4.5) / 7, 0, 1);
    eye.set(Math.sin(yaw) * Math.cos(el) * d, caseY + Math.sin(el) * d, -Math.cos(yaw) * Math.cos(el) * d);
    eye.x += Math.sin(t * .53) * .03; eye.y += Math.sin(t * .81 + 1) * .022;   // «дыхание» ручной камеры
    if (shake > 0) eye.add(new THREE.Vector3((Math.random() - .5) * shake * .14, (Math.random() - .5) * shake * .14, 0));
    camera.position.copy(eye);
    const lift = caseY + (view.lift - .75) * zoomK, e9 = Math.min(1, el / .9);
    aim.set(0, lift * (1 - e9) + caseY * e9, 0);
    camera.lookAt(aim); camera.rotateZ(Math.sin(t * .37) * .0025);
    if (Math.abs(view.shiftX) > .001) camera.setViewOffset(w, h, view.shiftX * w, 0, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    caseGroup.updateMatrixWorld(true);
    renderer.render(world, camera);   // напрямую: чётко, со сглаживанием (свечение-постобработку владелец забраковал: «всё светится, размыто»)
  }

  applyDesign();
  // дождаться всех текстур (карты света грузятся после арены) и подготовить шейдеры в фоне — иначе страница «висит»
  if (lm.l < lm.t) await new Promise(r => { lm.done = r; setTimeout(r, 20000); });
  hooks.onStage?.('compile');
  try { await renderer.compileAsync(world, camera); } catch { /* старый three или нет параллельной сборки — соберётся при первом кадре */ }
  LM.onStart = LM.onProgress = LM.onLoad = undefined;
  renderer.render(world, camera);
  hooks.onReady?.();
  drop();   // кейс падает уже на глазах игрока, после экрана загрузки
  renderer.setAnimationLoop(frame);

  let disposed = false;
  function dispose() {
    if (disposed) return; disposed = true;
    renderer.setAnimationLoop(null); removal.disconnect();
    world.traverse(o => {
      if (!o.isMesh && !o.isPoints && !o.isSprite) return;
      o.geometry?.dispose();
      for (const m of [].concat(o.material)) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); }
    });
    arena?.dispose(); env.dispose(); envRT?.dispose(); cubeRT.dispose(); envGen.dispose(); dot.dispose(); renderer.dispose();
  }
  const removal = new MutationObserver(() => { if (!canvas.isConnected) dispose(); });
  removal.observe(document.body, { subtree: true, childList: true });

  return {
    applyDesign, select, dispose,
    drop: () => { if (!fly.on) drop(); },
    takeoff,
    refresh: () => { applyDesign(); if (fall.done) refreshStickers(); },
    resizeSticker: s => place(s),
    preview() {
      // Чистый снимок для витрины: только кейс на ровном фоне (каталог вырежет фон)
      const hide = [arena?.root, fx].filter(Boolean), bg = world.background, fog = world.fog;
      const keep = { p: caseGroup.position.clone(), r: caseGroup.rotation.clone(), s: caseGroup.scale.clone() };
      // дымку не убираем (world.fog = null пересобирал шейдеры всей арены — первое сохранение/оплата висели ~7 с), а отодвигаем за кейс
      const fogK = world.fog && [world.fog.near, world.fog.far]; if (world.fog) { world.fog.near = 1e4; world.fog.far = 2e4; }
      hide.forEach(o => o.visible = false); world.background = new THREE.Color(0x242931);
      caseGroup.position.set(0, 0, 0); caseGroup.rotation.set(0, 0, 0); caseGroup.scale.set(1, 1, 1); decalBox.visible = true;
      // снимок крупный и чёткий (владелец 09.12: «каким качеством выставляются картинки»): 1200×800, камера ближе к кейсу
      const keepSize = renderer.getSize(new THREE.Vector2()), keepPR = renderer.getPixelRatio(), W = 1200, H = 800;
      renderer.setPixelRatio(1); renderer.setSize(W, H, false);
      camera.aspect = W / H; camera.clearViewOffset();
      const D = 4.3;
      camera.position.set(Math.sin(Math.PI + .5) * Math.sin(1.2) * D, size.y * .42 + Math.cos(1.2) * D, Math.cos(Math.PI + .5) * Math.sin(1.2) * D); camera.lookAt(0, size.y * .42, 0); camera.updateProjectionMatrix();
      caseGroup.updateMatrixWorld(true);
      renderer.render(world, camera);
      const out = document.createElement('canvas'); out.width = W; out.height = H;
      out.getContext('2d').drawImage(canvas, 0, 0, W, H);
      renderer.setPixelRatio(keepPR); renderer.setSize(keepSize.x, keepSize.y, false);
      hide.forEach(o => o.visible = true); world.background = bg; if (fogK) { world.fog.near = fogK[0]; world.fog.far = fogK[1]; }
      caseGroup.position.copy(keep.p); caseGroup.rotation.copy(keep.r); caseGroup.scale.copy(keep.s);
      return out.toDataURL('image/jpeg', .9);
    },
  };
}
