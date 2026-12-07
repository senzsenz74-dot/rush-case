// Мастерская авторского кейса: 3D-сцена с подиумом. Серый кейс падает на подиум,
// игрок крутит его, красит по частям (раскраски как у скинов CS2), меняет покрытие
// и клеит фото/логотипы. Оформление хранится в design (jsonb в author_cases.design):
//   design.parts[partId] = { p: узор, c: [цвет1, цвет2, цвет3], f: покрытие, s: масштаб, a: угол, r: зерно }
//   design.color — главный цвет (для старых экранов), design.stickers — фото (≤6), design.preview — jpeg.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';

export const PARTS = [
  { id: 'lid', name: 'Крышка', mat: /^RUSH2_Top$/ },
  { id: 'body', name: 'Корпус', mat: /^RUSH2_Btm$/ },
  { id: 'leather', name: 'Вставки', mat: /^RUSH2_Leather$/ },
  { id: 'metal', name: 'Металл', mat: /^RUSH2_M_(CASE_)?GOLD$/ },
  { id: 'lock', name: 'Замок', mat: /^RUSH2_M_GOLD_DARK$/ },
];
// n — сколько цветов использует узор
export const PATTERNS = [
  { id: 'solid', name: 'Однотон', n: 1 },
  { id: 'grad', name: 'Градиент', n: 2 },
  { id: 'drips', name: 'Потёки', n: 2 },
  { id: 'splat', name: 'Брызги', n: 3 },
  { id: 'camo', name: 'Камуфляж', n: 3 },
  { id: 'pixel', name: 'Цифра', n: 3 },
  { id: 'carbon', name: 'Карбон', n: 2 },
  { id: 'marble', name: 'Мрамор', n: 2 },
  { id: 'flame', name: 'Пламя', n: 3 },
  { id: 'tiger', name: 'Тигр', n: 2 },
];
export const FINISHES = [
  { id: 'matte', name: 'Матовое', m: { metalness: 0, roughness: .8, clearcoat: 0, iridescence: 0 } },
  { id: 'gloss', name: 'Глянец', m: { metalness: 0, roughness: .3, clearcoat: 1, clearcoatRoughness: .05, iridescence: 0 } },
  { id: 'metal', name: 'Металлик', m: { metalness: .85, roughness: .32, clearcoat: 0, iridescence: 0 } },
  { id: 'chrome', name: 'Хром', m: { metalness: 1, roughness: .05, clearcoat: 0, iridescence: 0 } },
  { id: 'holo', name: 'Голограмма', m: { metalness: .5, roughness: .2, clearcoat: .6, clearcoatRoughness: .1, iridescence: 1, iridescenceIOR: 1.7 }, holo: 1 },
  { id: 'glow', name: 'Свечение', m: { metalness: 0, roughness: .45, clearcoat: 0, iridescence: 0 }, glow: .45 },
];
const PAT_IX = Object.fromEntries(PATTERNS.map((p, i) => [p.id, i]));
const FIN = Object.fromEntries(FINISHES.map(f => [f.id, f]));

// Серый «грунт» — так кейс падает в мастерскую
export function blankParts() {
  const part = (c, f) => ({ p: 'solid', c: [c, '#84d9fd', '#f2f6f8'], f, s: 1, a: 135, r: 0 });
  return { lid: part('#767c84', 'matte'), body: part('#767c84', 'matte'), leather: part('#565c63', 'matte'), metal: part('#a9aeb5', 'metal'), lock: part('#5d636b', 'metal') };
}
// Старое оформление (только design.color) → части
export function ensureParts(design) {
  if (design.parts && PARTS.every(p => design.parts[p.id])) return design.parts;
  const parts = blankParts();
  if (design.color && design.preview) {   // кейс сохранён до мастерской
    for (const id of ['lid', 'body', 'leather']) parts[id].c[0] = design.color;
    parts.metal.c[0] = '#d8b45a'; parts.lock.c[0] = '#9a7a35';
  }
  design.parts = parts;
  return parts;
}

const GLSL_COMMON = /* glsl */`
uniform int uPat; uniform vec3 uA; uniform vec3 uB; uniform vec3 uC;
uniform float uScale; uniform float uAngle; uniform float uSeed; uniform float uGlow; uniform float uHolo; uniform float uSel;
varying vec3 vCase; varying vec3 vIso; varying vec3 vCaseN;
float h11(float n){ return fract(sin(n) * 43758.5453); }
float h31(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 x){ float v = 0., a = .5; for (int i = 0; i < 5; i++){ v += a * vn(x); x = x * 2.03 + 17.1; a *= .5; } return v; }
vec2 faceUV(){ vec3 n = abs(vCaseN); return n.x > max(n.y, n.z) ? vIso.zy : (n.y > n.z ? vIso.xz : vIso.xy); }
vec3 casePattern(){
  vec3 p = vCase, q = vIso; float sc = uScale; vec3 sd = vec3(uSeed * 7.31, uSeed * 3.17, uSeed * 5.53);
  float around = (q.x + q.z);
  if (uPat == 1) {            // градиент
    vec2 d = vec2(sin(uAngle), cos(uAngle));
    float t = clamp(dot(vec2(around * .5, p.y) - .5, d) * (1.25 / sc) + .5, 0., 1.);
    return mix(uA, uB, smoothstep(0., 1., t));
  }
  if (uPat == 2) {            // потёки сверху
    float u = around * 7. * sc + uSeed * 3.;
    float col = floor(u), fu = fract(u);
    float L = .12 + .72 * pow(h11(col * 1.7 + uSeed), 1.6);
    float w = .22 + .22 * h11(col + 3.1);
    float d = abs(fu - .5) / w;
    float body = d < 1. ? L * sqrt(1. - d * d) : 0.;
    float edge = .05 + body + .025 * (vn(q * 22. + sd) - .5);
    float m = 1. - smoothstep(0., .01, (1. - p.y) - edge);
    return mix(uA, uB, m);
  }
  if (uPat == 3) {            // брызги
    float big = smoothstep(.6, .62, fbm(q * 4.5 * sc + sd));
    float dots = smoothstep(.83, .85, vn(q * 38. * sc + sd * 2.));
    vec3 c = mix(uA, uB, big);
    return mix(c, uC, dots);
  }
  if (uPat == 4) {            // камуфляж
    float f = fbm(q * 3.2 * sc + sd), g = fbm(q * 5.1 * sc + sd + 9.);
    vec3 c = mix(uA, uB, smoothstep(.47, .49, f));
    return mix(c, uC, smoothstep(.56, .58, g));
  }
  if (uPat == 5) {            // цифровой камуфляж
    vec2 cell = floor(faceUV() * 34. * sc);
    float f = fbm(vec3(cell * .09, 0.) + sd), r = h31(vec3(cell, uSeed));
    float k = f + (r - .5) * .12;
    return k < .45 ? uA : (k < .56 ? uB : uC);
  }
  if (uPat == 6) {            // карбон
    vec2 g = faceUV() * 64. * sc, f = fract(g);
    float chk = mod(floor(g.x) + floor(g.y), 2.);
    float s = chk > .5 ? sin(f.x * 3.1416) : sin(f.y * 3.1416);
    return mix(uA, uB, s * .6);
  }
  if (uPat == 7) {            // мрамор
    float v = sin(q.x * 7. * sc + q.y * 3. + fbm(q * 2.6 * sc + sd) * 8.);
    float vein = 1. - smoothstep(0., .14, abs(v));
    return mix(uA, uB, vein * .9 + .1 * fbm(q * 9. + sd));
  }
  if (uPat == 8) {            // пламя снизу
    float u = around * 5. * sc + uSeed;
    float h = .18 + .48 * pow(vn(vec3(u, uSeed, 0.)), 1.4) + .1 * (fbm(q * 7. + sd) - .5);
    float outer = 1. - smoothstep(h - .015, h + .015, p.y);
    float inner = 1. - smoothstep(h * .55 - .015, h * .55 + .015, p.y);
    vec3 c = mix(uA, uB, outer);
    return mix(c, uC, inner);
  }
  if (uPat == 9) {            // тигр
    float v = sin(q.y * 26. * sc + fbm(q * 2.2 * sc + sd) * 10. + q.x * 3.);
    return mix(uA, uB, smoothstep(.45, .55, v));
  }
  return uA;
}
vec3 rainbow(float t){ return .55 + .45 * cos(6.2832 * (t + vec3(0., .33, .67))); }
`;

function patternMaterial(base, part, shared) {
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, envMapIntensity: 1.1 });
  if (base?.normalMap) { mat.normalMap = base.normalMap; mat.normalScale = base.normalScale?.clone() || new THREE.Vector2(1, 1); }
  if (base?.aoMap) mat.aoMap = base.aoMap;
  const u = {
    uPat: { value: 0 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uC: { value: new THREE.Color() },
    uScale: { value: 1 }, uAngle: { value: 0 }, uSeed: { value: 0 }, uGlow: { value: 0 }, uHolo: { value: 0 }, uSel: { value: 0 },
    ...shared,
  };
  mat.userData = { part, u };
  mat.customProgramCacheKey = () => 'rc-author-pattern';
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uInv; uniform vec3 uMin; uniform vec3 uSize;\nvarying vec3 vCase; varying vec3 vIso; varying vec3 vCaseN;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 cw = uInv * modelMatrix * vec4(transformed, 1.);
        vCase = (cw.xyz - uMin) / uSize;
        vIso = (cw.xyz - uMin) / max(uSize.x, max(uSize.y, uSize.z));
        vCaseN = normalize(mat3(uInv * modelMatrix) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_COMMON)
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = casePattern();')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uHolo > 0.) { float fr = 1. - abs(dot(normal, normalize(vViewPosition)));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * rainbow(fr * 1.6 + vCase.y * .8 + vCase.x * .5) * 1.5, uHolo * .6); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * uGlow + uSel * vec3(.16, .42, .6);`);
  };
  return mat;
}

function ringTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const g = c.getContext('2d'), m = 512;
  g.translate(m, m);
  g.strokeStyle = 'rgba(190,225,245,.16)'; g.lineWidth = 2;
  for (const r of [500, 430, 300]) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
  for (let i = 0; i < 120; i++) {
    const a = i / 120 * Math.PI * 2, long = i % 10 === 0;
    g.strokeStyle = long ? 'rgba(132,217,253,.5)' : 'rgba(190,225,245,.2)'; g.lineWidth = long ? 4 : 2;
    g.beginPath(); g.moveTo(Math.cos(a) * 440, Math.sin(a) * 440); g.lineTo(Math.cos(a) * (long ? 492 : 470), Math.sin(a) * (long ? 492 : 470)); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(132,217,253,.55)'); gr.addColorStop(.45, 'rgba(132,217,253,.16)'); gr.addColorStop(1, 'rgba(132,217,253,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function dotTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export async function mountStudio(canvas, design, hooks = {}) {
  ensureParts(design);
  const { scene: gltf } = await new GLTFLoader().loadAsync('assets/cs2case/case.glb');
  const root = gltf.getObjectByName('CASE_ROOT') || gltf;
  for (const name of ['LOGO_BLAST', 'KEY']) { const o = root.getObjectByName(name); if (o) o.visible = false; }
  if (root !== gltf) root.quaternion.identity();

  const world = new THREE.Scene();
  const caseGroup = new THREE.Group();   // падает и качается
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

  // Общие юниформы узора: координаты кейса не зависят от того, где он сейчас летит
  const shared = { uInv: { value: new THREE.Matrix4() }, uMin: { value: box.min.clone() }, uSize: { value: size.clone() } };
  const partMats = {};
  const meshes = [];
  root.traverseVisible(o => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    meshes.push(o);
    const part = PARTS.find(p => p.mat.test(o.material?.name || ''));
    if (!part) return;
    partMats[part.id] ||= patternMaterial(o.material, part.id, shared);
    o.material = partMats[part.id];
  });

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .95;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const room = new RoomEnvironment(), pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, .04); world.environment = env.texture; room.dispose(); pmrem.dispose();

  // Свет: ключевой сверху-спереди с тенью, голубой контровой сзади
  world.add(new THREE.HemisphereLight(0xdfe9f2, 0x1a2229, .55));
  const key = new THREE.DirectionalLight(0xfff3e6, 2.6);
  key.position.set(2.6, 6, -3.4); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 14 });
  key.shadow.bias = -.0004; key.shadow.radius = 4;
  world.add(key);
  const rim = new THREE.DirectionalLight(0x84d9fd, 2.4); rim.position.set(-3, 2.4, 4); world.add(rim);
  const fill = new THREE.DirectionalLight(0xbfd4e6, .7); fill.position.set(-4, 1.5, -2); world.add(fill);

  // Подиум
  const stage = new THREE.Group(); world.add(stage);
  const R = 1.95;
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(R, R + .08, .18, 128), new THREE.MeshStandardMaterial({ color: 0x1a2229, metalness: .7, roughness: .38 }));
  disc.position.y = -.09; disc.receiveShadow = true; stage.add(disc);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x84d9fd, toneMapped: false });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R + .01, .014, 8, 200), ringMat);
  ring.rotation.x = Math.PI / 2; ring.position.y = .001; stage.add(ring);
  const marks = new THREE.Mesh(new THREE.CircleGeometry(R, 96), new THREE.MeshBasicMaterial({ map: ringTexture(), transparent: true, depthWrite: false }));
  marks.rotation.x = -Math.PI / 2; marks.position.y = .002; stage.add(marks);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(R, 96), new THREE.ShadowMaterial({ opacity: .55 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = .003; shadow.receiveShadow = true; stage.add(shadow);
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.rotation.x = -Math.PI / 2; halo.position.y = -.19; stage.add(halo);
  // Луч прожектора сверху
  const beamMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'varying float vY; void main(){ gl_FragColor = vec4(vec3(.62,.84,1.), .07 * pow(vY, 1.6)); }',
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.35, R * .95, 7, 64, 1, true), beamMat);
  beam.position.y = 3.5; stage.add(beam);
  // Пылинки в луче
  const dustN = 140, dustPos = new Float32Array(dustN * 3), dustSpd = new Float32Array(dustN);
  for (let i = 0; i < dustN; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * R * .9;
    dustPos.set([Math.cos(a) * r, Math.random() * 5, Math.sin(a) * r], i * 3); dustSpd[i] = .05 + Math.random() * .12;
  }
  const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dot = dotTexture();
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: .035, map: dot, transparent: true, opacity: .55, depthWrite: false, color: 0xcfeaff, blending: THREE.AdditiveBlending }));
  stage.add(dust);
  // Облако при ударе
  const puffN = 90, puffPos = new Float32Array(puffN * 3), puffVel = new Float32Array(puffN * 3);
  const puffGeo = new THREE.BufferGeometry(); puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPos, 3));
  const puffMat = new THREE.PointsMaterial({ size: .16, map: dot, transparent: true, opacity: 0, depthWrite: false, color: 0xb8c7d2 });
  const puff = new THREE.Points(puffGeo, puffMat); stage.add(puff);
  let puffAge = 9;
  function burst(power) {
    for (let i = 0; i < puffN; i++) {
      const a = Math.random() * Math.PI * 2, r = .3 + Math.random() * .25;
      const x = Math.cos(a) * size.x * .5 * r * 2.2, z = Math.sin(a) * size.z * .5 * r * 2.2;
      puffPos.set([x, .03 + Math.random() * .05, z], i * 3);
      const v = (.8 + Math.random() * 1.6) * power;
      puffVel.set([Math.cos(a) * v, (.15 + Math.random() * .5) * power, Math.sin(a) * v], i * 3);
    }
    puffGeo.attributes.position.needsUpdate = true; puffAge = 0;
  }

  // Камера: орбита вокруг кейса
  const camera = new THREE.PerspectiveCamera(32, 1, .05, 60);
  const target = new THREE.Vector3(0, size.y * .3, 0);
  const view = { theta: Math.PI + .55, phi: 1.1, dist: 8.4, shiftX: 0 };
  const want = { ...view };
  let vTheta = 0, vPhi = 0, lastInput = performance.now(), shake = 0;

  // Падение
  const fall = { y: 4.2, v: 0, bounces: 0, tilt: .22, done: false };
  function drop() {
    Object.assign(fall, { y: 4.2, v: 0, bounces: 0, tilt: (Math.random() - .5) * .5, done: false });
    caseGroup.position.y = fall.y; decalBox.visible = false;
  }

  // Фото и логотипы на корпусе (как в первой версии, но приклеены к кейсу)
  const decalBox = new THREE.Group(); caseGroup.add(decalBox);
  const decals = new Map(), textures = new Map();
  const ray = new THREE.Raycaster();
  const faces = { front: [0, 0, -1], back: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0] };
  function atRest(fn) {
    const y = caseGroup.position.y, rz = caseGroup.rotation.z;
    caseGroup.position.y = 0; caseGroup.rotation.z = 0; caseGroup.updateMatrixWorld(true);
    try { return fn(); } finally { caseGroup.position.y = y; caseGroup.rotation.z = rz; caseGroup.updateMatrixWorld(true); }
  }
  function place(s) {
    atRest(() => {
      const normal = new THREE.Vector3(...(faces[s.face] || faces.front));
      const axis = normal.x ? 'x' : normal.y ? 'y' : 'z';
      const uA = axis === 'x' ? 'z' : 'x', vA = axis === 'y' ? 'z' : 'y';
      const point = normal.clone().multiplyScalar(6).add(center);
      point[uA] = box.min[uA] + s.u * size[uA];
      point[vA] = box.min[vA] + s.v * size[vA];
      ray.set(point, normal.clone().negate());
      const hit = ray.intersectObjects(meshes, false)[0];
      let decal = decals.get(s);
      if (!hit) { if (decal) decal.visible = false; return; }
      if (!decal) {
        const map = new THREE.TextureLoader().load(s.image);
        map.colorSpace = THREE.SRGBColorSpace; textures.set(s, map);
        decal = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map, transparent: true, polygonOffset: true, polygonOffsetFactor: -4, depthWrite: false, roughness: .55 }));
        decals.set(s, decal); decalBox.add(decal);
      }
      decal.visible = true;
      const orient = new THREE.Object3D(); orient.lookAt(normal);
      orient.rotateZ(THREE.MathUtils.degToRad(Number(s.rot) || 0));
      const side = .58 * THREE.MathUtils.clamp(Number(s.scale) || 1, .25, 3);
      const pieces = meshes.map(m => new DecalGeometry(m, hit.point, orient.rotation, new THREE.Vector3(side, side, .3)));
      const ok = pieces.filter(g => g.attributes.position.count);
      const geo = ok.length ? mergeGeometries(ok) : new THREE.BufferGeometry();
      geo.applyMatrix4(caseGroup.matrixWorld.clone().invert());
      decal.geometry.dispose(); decal.geometry = geo;
      pieces.forEach(g => g.dispose());
    });
  }
  function refreshStickers() {
    for (const [s, d] of decals) if (!design.stickers.includes(s)) {
      decalBox.remove(d); d.geometry.dispose(); d.material.dispose(); textures.get(s)?.dispose();
      decals.delete(s); textures.delete(s);
    }
    design.stickers.forEach(place);
  }

  // Применить оформление к материалам
  function applyDesign() {
    const parts = ensureParts(design);
    for (const p of PARTS) {
      const mat = partMats[p.id], d = parts[p.id]; if (!mat) continue;
      const u = mat.userData.u, fin = FIN[d.f] || FIN.matte;
      u.uPat.value = PAT_IX[d.p] ?? 0;
      u.uA.value.set(d.c[0]); u.uB.value.set(d.c[1] || d.c[0]); u.uC.value.set(d.c[2] || d.c[1] || d.c[0]);
      u.uScale.value = THREE.MathUtils.clamp(+d.s || 1, .3, 3);
      u.uAngle.value = THREE.MathUtils.degToRad(+d.a || 0);
      u.uSeed.value = +d.r || 0;
      u.uGlow.value = fin.glow || 0; u.uHolo.value = fin.holo || 0;
      const before = [mat.clearcoat > 0, mat.iridescence > 0];
      Object.assign(mat, { clearcoat: 0, clearcoatRoughness: 0, iridescence: 0 }, fin.m);
      if (before[0] !== mat.clearcoat > 0 || before[1] !== mat.iridescence > 0) mat.needsUpdate = true;
    }
    design.color = parts.body.c[0];
  }

  // Подсветка выбранной части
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
  function moveSticker(e, s) {
    atRest(() => {
      pointerRay(e);
      const hit = ray.intersectObjects(meshes, false)[0]; if (!hit) return;
      const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      const axis = ['x', 'y', 'z'].sort((a, b) => Math.abs(n[b]) - Math.abs(n[a]))[0];
      const uA = axis === 'x' ? 'z' : 'x', vA = axis === 'y' ? 'z' : 'y';
      s.face = axis === 'x' ? (n.x > 0 ? 'right' : 'left') : axis === 'y' ? (n.y > 0 ? 'top' : 'bottom') : (n.z < 0 ? 'front' : 'back');
      s.u = THREE.MathUtils.clamp((hit.point[uA] - box.min[uA]) / size[uA], 0, 1);
      s.v = THREE.MathUtils.clamp((hit.point[vA] - box.min[vA]) / size[vA], 0, 1);
    });
    place(s);
  }

  let drag = null, dragSticker = null, moved = 0, hoverAt = 0;
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = [e.clientX, e.clientY]; moved = 0; lastInput = performance.now(); vTheta = vPhi = 0;
    canvas.setPointerCapture(e.pointerId);
    const s = hooks.selectedSticker?.(), d = decals.get(s);
    if (d && fall.done) {
      pointerRay(e);
      const ph = ray.intersectObject(d)[0], bh = ray.intersectObjects(meshes, false)[0];
      if (ph && (!bh || ph.distance <= bh.distance + .02)) dragSticker = s;
    }
  };
  canvas.onpointermove = e => {
    if (!drag) {
      const now = performance.now();
      if (now - hoverAt > 70 && e.pointerType === 'mouse') { hoverAt = now; canvas.style.cursor = partAt(e) ? 'pointer' : 'grab'; }
      return;
    }
    const dx = e.clientX - drag[0], dy = e.clientY - drag[1];
    moved += Math.abs(dx) + Math.abs(dy); drag = [e.clientX, e.clientY]; lastInput = performance.now();
    if (dragSticker) return moveSticker(e, dragSticker);
    want.theta -= dx * .008; want.phi = THREE.MathUtils.clamp(want.phi - dy * .006, .35, 1.52);
    vTheta = -dx * .008; vPhi = -dy * .006;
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
    want.dist = THREE.MathUtils.clamp(want.dist * (1 + Math.sign(e.deltaY) * .08), 4.2, 12);
  }, { passive: false });

  const clock = new THREE.Clock();
  const tmpDir = new THREE.Vector3();
  function frame() {
    const dt = Math.min(clock.getDelta(), .05), now = performance.now();
    // падение с отскоками
    if (!fall.done) {
      fall.v -= 14 * dt; fall.y += fall.v * dt;
      if (fall.y <= 0) {
        fall.y = 0;
        const impact = -fall.v;
        if (fall.bounces === 0) { burst(1); shake = .3; ringMat.color.setRGB(1.6, 2.4, 3); }
        else if (impact > 1.2) burst(.35);
        fall.v = impact * .3; fall.bounces++;
        if (fall.bounces > 3 || fall.v < .25) {
          fall.done = true; fall.v = 0; decalBox.visible = true; refreshStickers(); hooks.onLanded?.();
        }
      }
      fall.tilt *= Math.exp(-dt * 3.2);
      caseGroup.position.y = fall.y;
      caseGroup.rotation.z = fall.done ? 0 : fall.tilt * Math.sin(now * .012);
    }
    ringMat.color.lerp(new THREE.Color(0x84d9fd), 1 - Math.exp(-dt * 3));
    // облако
    if (puffAge < 1.4) {
      puffAge += dt;
      for (let i = 0; i < puffN; i++) {
        puffVel[i * 3] *= .94; puffVel[i * 3 + 1] = puffVel[i * 3 + 1] * .94 - .2 * dt; puffVel[i * 3 + 2] *= .94;
        puffPos[i * 3] += puffVel[i * 3] * dt; puffPos[i * 3 + 1] = Math.max(.01, puffPos[i * 3 + 1] + puffVel[i * 3 + 1] * dt); puffPos[i * 3 + 2] += puffVel[i * 3 + 2] * dt;
      }
      puffGeo.attributes.position.needsUpdate = true;
      puffMat.opacity = Math.max(0, .5 * (1 - puffAge / 1.4));
    }
    // пылинки
    for (let i = 0; i < dustN; i++) { let y = dustPos[i * 3 + 1] + dustSpd[i] * dt; if (y > 5) y = 0; dustPos[i * 3 + 1] = y; }
    dustGeo.attributes.position.needsUpdate = true;
    // подсветка выбранной части
    selPulse = Math.max(0, selPulse - dt * 1.4);
    for (const p of PARTS) if (partMats[p.id]) partMats[p.id].userData.u.uSel.value = p.id === selPart ? selPulse * selPulse : 0;
    // камера
    if (!drag) {
      want.theta += vTheta; want.phi = THREE.MathUtils.clamp(want.phi + vPhi, .35, 1.52);
      vTheta *= .9; vPhi *= .9;
      if (now - lastInput > 5000) want.theta += dt * .12;
    }
    for (const k2 of ['theta', 'phi', 'dist', 'shiftX']) view[k2] += (want[k2] - view[k2]) * (1 - Math.exp(-dt * 9));
    shake = Math.max(0, shake - dt);
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300;
    const pw = Math.floor(w * renderer.getPixelRatio()), ph = Math.floor(h * renderer.getPixelRatio());
    if (canvas.width !== pw || canvas.height !== ph) renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // на узком экране отодвинуть камеру, чтобы кейс влез
    const fitDist = view.dist * Math.max(1, 1.25 / camera.aspect);
    tmpDir.set(Math.sin(view.theta) * Math.sin(view.phi), Math.cos(view.phi), Math.cos(view.theta) * Math.sin(view.phi));
    camera.position.copy(target).addScaledVector(tmpDir, fitDist);
    if (shake > 0) camera.position.add(new THREE.Vector3((Math.random() - .5) * shake * .12, (Math.random() - .5) * shake * .12, 0));
    camera.lookAt(target);
    // сдвиг кадра (на шаге «Дроп» кейс уезжает влево)
    if (Math.abs(view.shiftX) > .001) camera.setViewOffset(w, h, view.shiftX * w, 0, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    caseGroup.updateMatrixWorld(true);
    shared.uInv.value.copy(caseGroup.matrixWorld).invert();
    renderer.render(world, camera);
  }

  applyDesign();
  drop();
  renderer.setAnimationLoop(frame);

  let disposed = false;
  function dispose() {
    if (disposed) return; disposed = true;
    renderer.setAnimationLoop(null); removal.disconnect();
    world.traverse(o => {
      if (!o.isMesh && !o.isPoints) return;
      o.geometry.dispose();
      for (const m of [].concat(o.material)) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose(); }
    });
    env.dispose(); dot.dispose(); renderer.dispose();
  }
  const removal = new MutationObserver(() => { if (!canvas.isConnected) dispose(); });
  removal.observe(document.body, { subtree: true, childList: true });

  return {
    applyDesign, select, drop, dispose,
    refresh: () => { applyDesign(); if (fall.done) refreshStickers(); },
    resizeSticker: s => place(s),
    setShift: x => { want.shiftX = x; want.dist = x ? 11 : 8.4; },
    preview() {
      // Чистый снимок для витрины: без подиума, на ровном фоне (каталог вырежет фон)
      const keep = { ...view }, vis = stage.visible, y = caseGroup.position.y, rz = caseGroup.rotation.z;
      stage.visible = false; caseGroup.position.y = 0; caseGroup.rotation.z = 0; decalBox.visible = true;
      Object.assign(view, { theta: Math.PI + .5, phi: 1.2, dist: 6.2, shiftX: 0 });
      renderer.setClearColor(0x242931, 1);
      frameStill();
      const out = document.createElement('canvas'); out.width = 320; out.height = Math.round(320 * canvas.height / canvas.width);
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      renderer.setClearColor(0x000000, 0); stage.visible = vis; caseGroup.position.y = y; caseGroup.rotation.z = rz;
      Object.assign(view, keep);
      return out.toDataURL('image/jpeg', .82);
    },
  };
  function frameStill() {
    const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300;
    camera.aspect = w / h; camera.clearViewOffset();
    tmpDir.set(Math.sin(view.theta) * Math.sin(view.phi), Math.cos(view.phi), Math.cos(view.theta) * Math.sin(view.phi));
    camera.position.copy(target).addScaledVector(tmpDir, view.dist * Math.max(1, 1.25 / camera.aspect));
    camera.lookAt(target); camera.updateProjectionMatrix();
    world.updateMatrixWorld(true); shared.uInv.value.copy(caseGroup.matrixWorld).invert();
    renderer.render(world, camera);
  }
}
