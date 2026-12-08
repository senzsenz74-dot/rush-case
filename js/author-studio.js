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
import { loadArena } from './author-arena.js?v=20';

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
// Степень износа как в CS2 (флоат 0…1), середина диапазона — для быстрых кнопок
export const WEARS = [
  { id: 'FN', name: 'Прямо с завода', a: 0, b: .07, v: .02 },
  { id: 'MW', name: 'Немного поношенное', a: .07, b: .15, v: .11 },
  { id: 'FT', name: 'После полевых испытаний', a: .15, b: .38, v: .26 },
  { id: 'WW', name: 'Поношенное', a: .38, b: .45, v: .42 },
  { id: 'BS', name: 'Закалённое в боях', a: .45, b: 1.01, v: .75 },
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
// ---- Износ как в CS2 (реализм, 09.12): сколы краски до металла с рельефом, царапины-штрихи, грязь подтёками,
// ржавчина на голом металле, пулевые отверстия-кратеры. Рельеф — через производные высоты gH (как bump map).
uniform float uWear; uniform float uWearSeed;
vec4 gW;                 // x голый металл (скол/царапина), y грязь, z дыра, w вывернутая блестящая кромка
float gRust, gRim, gH;   // ржавчина; тень краски у края скола; высота рельефа
float edgeK(vec3 p){ vec3 d = min(p, 1. - p); float a = min(d.x, min(d.y, d.z)), c = max(d.x, max(d.y, d.z)), b = d.x + d.y + d.z - a - c; return 1. - smoothstep(0., .09, b); }
float segD(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.); return length(pa - ba * h); }
void wearMasks(){
  gW = vec4(0.); gRust = 0.; gRim = 0.; gH = 0.;
  if (uWear <= .001) return;
  float w = uWear; vec3 q = vIso + uWearSeed * .37; vec3 p = clamp(vCase, 0., 1.);
  float px = max(fwidth(vIso.x) + fwidth(vIso.y) + fwidth(vIso.z), 1e-4);
  // сколы: рваные края (шум с искажением), сначала по рёбрам и углам
  float warp = fbm(q * 5. + 3.);
  float n = fbm(q * 11. + warp * .9) * .8 + vn(q * 55.) * .2;
  float chipV = n + edgeK(p) * .6 * smoothstep(0., .3, w) - (1.1 - w * .66);
  float chip = smoothstep(-px * 3., px * 3., chipV);
  gRim = smoothstep(-.035, 0., chipV) * (1. - chip);
  // царапины: отдельные штрихи разной длины, направления и толщины
  vec2 uv = faceUV() * 2.2, cid = floor(uv); float scr = 0.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = cid + vec2(float(i), float(j));
    for (int k = 0; k < 4; k++) {
      if (h31(vec3(c, float(k) + uWearSeed * 3.1)) > w * 1.3) continue;
      vec2 o = c + vec2(h31(vec3(c, float(k) + 11.)), h31(vec3(c, float(k) + 23.)));
      float ang = h31(vec3(c, float(k) + 37.)) * 3.1416;
      vec2 dir = vec2(cos(ang), sin(ang)) * (.03 + .16 * pow(h31(vec3(c, float(k) + 51.)), 2.));
      float th = .0006 + .0016 * h31(vec3(c, float(k) + 67.));
      scr = max(scr, (1. - smoothstep(th, th + px * 2.2, segD(uv, o - dir, o + dir))) * (.35 + .4 * h31(vec3(c, float(k) + 79.))));
    }
  }
  float micro = smoothstep(.94, 1., vn(vec3(uv.x * 160., uv.y * 9., 3.))) * smoothstep(.1, .6, w) * .45;
  // пулевые отверстия: кратер, вывернутая кромка, трещины, сбитая вокруг краска
  vec2 hu = faceUV() * 3.2 + uWearSeed * 1.7, cell = floor(hu), f = fract(hu);
  float hole = 0., lip = 0., crater = 0., soot = 0.;
  if (h31(vec3(cell, uWearSeed + 3.)) < (w - .38) * .55) {
    vec2 c = .25 + .5 * vec2(h31(vec3(cell, 7.)), h31(vec3(cell, 9.)));
    vec2 dv = (f - c) / 3.2;
    float d = length(dv) * 2.3, ang = atan(dv.y, dv.x);
    float rr = .011 + .006 * h31(vec3(cell, 11.));                                  // меньше: ~3–4 мм в масштабе кейса
    float jag = 1. + .28 * (vn(vec3(ang * 3.2, cell * 1.7)) - .5) + .12 * (vn(vec3(ang * 9., cell)) - .5);   // рваный край
    float re = rr * jag;
    hole = 1. - smoothstep(re * .86, re, d);
    lip = exp(-pow((d - re * 1.12) / (rr * .22), 2.)) * (1. - hole) * (.6 + .4 * vn(vec3(ang * 6., cell)));   // тонкий вывернутый металл
    float chipR = rr * (1.7 + .9 * vn(vec3(ang * 2.5, cell + 5.)));                  // неровно сбитая краска
    chip = max(chip, (1. - smoothstep(chipR * .85, chipR, d)) * (1. - hole));
    float crack = step(.82, vn(vec3(ang * 5., cell))) * (1. - smoothstep(chipR, chipR * 2.2, d)) * smoothstep(chipR * .9, chipR, d);
    lip = max(lip, crack * .45);
    crater = smoothstep(rr * 3., rr, d);
    soot = (1. - smoothstep(rr, rr * 4.5, d)) * (1. - hole) * .55;                    // нагар вокруг
  }
  // грязь: подтёки сверху вниз, гуще у дна и в углах
  float streak = fbm(vec3(q.x * 16., q.y * 1.6, q.z * 16.) + 7.);
  float dirt = smoothstep(.45, .82, streak * .7 + fbm(q * 4. + 9.) * .5 + (1. - p.y) * .3 + edgeK(p) * .15) * smoothstep(0., .55, w) * (1. - chip * .5);
  gRust = chip * smoothstep(.45, .95, w) * smoothstep(.42, .75, fbm(q * 18. + 5.));
  gW = vec4(max(chip, max(scr, micro)), max(dirt * .85, soot), hole, lip);
  gH = -chip * .003 - scr * .0012 - crater * .006 + lip * .003 - hole * .02;
}
`;

function patternMaterial(base, part, shared) {
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, envMapIntensity: 1.6 });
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
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb = casePattern();
        wearMasks();
        vec3 steel = vec3(.56, .57, .6) * (.85 + .3 * vn(vIso * 300.));
        diffuseColor.rgb *= 1. - gRim * .35;
        diffuseColor.rgb = mix(diffuseColor.rgb, steel, gW.x);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.33, .15, .06) * (.7 + .5 * vn(vIso * 90.)), gRust);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.8, .79, .77), gW.w * .7);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.33, .29, .24), gW.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.004), gW.z);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 1., max(gW.x, gW.w) * (1. - gRust)); roughnessFactor = mix(roughnessFactor, .26 + .2 * vn(vIso * 120.), max(gW.x, gW.w));
        roughnessFactor = mix(roughnessFactor, .95, max(gRust, gW.y * .8)); metalnessFactor *= 1. - gW.y * .6;
        metalnessFactor = mix(metalnessFactor, 0., gW.z); roughnessFactor = mix(roughnessFactor, 1., gW.z);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uWear > .001) {   // рельеф износа: сколы, бороздки, кратеры
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          float hx = dFdx(gH), hy = dFdy(gH);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
          normal = normalize(abs(det) * normal - sign(det) * (hx * r1 + hy * r2));
        }
        if (uHolo > 0.) { float fr = 1. - abs(dot(normal, normalize(vViewPosition)));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * rainbow(fr * 1.6 + vCase.y * .8 + vCase.x * .5) * 1.5, uHolo * .6 * (1. - max(max(gW.x, gW.z), gW.w))); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * uGlow * (1. - max(max(gW.x, gW.z), gW.w)) * (1. - gW.y * .7) + uSel * vec3(.16, .42, .6);`);
  };
  return mat;
}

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

  const shared = { uInv: { value: new THREE.Matrix4() }, uMin: { value: box.min.clone() }, uSize: { value: size.clone() }, uWear: { value: 0 }, uWearSeed: { value: 0 } };
  const partMats = {};
  const meshes = [];
  root.traverseVisible(o => {
    if (!o.isMesh) return;
    o.castShadow = true;
    meshes.push(o);
    // подкладка (бархат) видна в щелях на углах — красим её вместе с деталью: на крышке как крышку, на корпусе как корпус
    let part = PARTS.find(p => p.mat.test(o.material?.name || ''));
    if (!part && /VELVET/i.test(o.material?.name || '')) {
      let n = o; while (n && !/Case_(Top|Btm)/.test(n.name)) n = n.parent;
      part = PARTS.find(p => p.id === (n && /Top/.test(n.name) ? 'lid' : 'body'));
    }
    if (!part) return;
    partMats[part.id] ||= patternMaterial(o.material, part.id, shared);
    o.material = partMats[part.id];
  });

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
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

  // Фото и логотипы на корпусе
  const decalBox = new THREE.Group(); caseGroup.add(decalBox);
  const decals = new Map(), textures = new Map();
  const ray = new THREE.Raycaster();
  const faces = { front: [0, 0, -1], back: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0] };
  function atRest(fn) {
    const p = caseGroup.position.clone(), r = caseGroup.rotation.clone(), s = caseGroup.scale.clone();
    caseGroup.position.set(0, 0, 0); caseGroup.rotation.set(0, 0, 0); caseGroup.scale.set(1, 1, 1); caseGroup.updateMatrixWorld(true);
    try { return fn(); } finally { caseGroup.position.copy(p); caseGroup.rotation.copy(r); caseGroup.scale.copy(s); caseGroup.updateMatrixWorld(true); }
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
    shared.uWear.value = THREE.MathUtils.clamp(+design.wear || 0, 0, 1);   // износ — общий для всего кейса
    shared.uWearSeed.value = +design.ws || 0;
    design.color = parts.body.c[0];
  }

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
    pointerRay(e);
    const hit = ray.intersectObjects(meshes, false)[0]; if (!hit) return;
    // точку и нормаль переводим в систему кейса «в покое»
    const inv = caseGroup.matrixWorld.clone().invert();
    const pt = hit.point.clone().applyMatrix4(inv);
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).transformDirection(inv);
    const axis = ['x', 'y', 'z'].sort((a, b) => Math.abs(n[b]) - Math.abs(n[a]))[0];
    const uA = axis === 'x' ? 'z' : 'x', vA = axis === 'y' ? 'z' : 'y';
    s.face = axis === 'x' ? (n.x > 0 ? 'right' : 'left') : axis === 'y' ? (n.y > 0 ? 'top' : 'bottom') : (n.z < 0 ? 'front' : 'back');
    s.u = THREE.MathUtils.clamp((pt[uA] - box.min[uA]) / size[uA], 0, 1);
    s.v = THREE.MathUtils.clamp((pt[vA] - box.min[vA]) / size[vA], 0, 1);
    place(s);
  }

  let drag = null, dragSticker = null, moved = 0, hoverAt = 0;
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    drag = [e.clientX, e.clientY]; moved = 0; lastInput = performance.now(); vSpin = 0;
    canvas.setPointerCapture(e.pointerId);
    const s = hooks.selectedSticker?.(), d = decals.get(s);
    if (d && fall.done && !fly.on) {
      pointerRay(e);
      const ph = ray.intersectObject(d)[0], bh = ray.intersectObjects(meshes, false)[0];
      if (ph && (!bh || ph.distance <= bh.distance + .02)) dragSticker = s;
    }
  };
  canvas.onpointermove = e => {
    const r = canvas.getBoundingClientRect();
    // без параллакса за мышью
    if (!drag) {
      const now = performance.now();
      if (now - hoverAt > 70 && e.pointerType === 'mouse') { hoverAt = now; canvas.style.cursor = partAt(e) ? 'pointer' : 'grab'; }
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
          if (fall.bounces === 0) { burst(puff, 1); shake = .3; arena?.flash(); }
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
    for (const p of PARTS) if (partMats[p.id]) partMats[p.id].userData.u.uSel.value = p.id === selPart ? selPulse * selPulse : 0;
    arena?.update(t, dt);
    if (t - envAt > 2.5) captureEnv(t);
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
    shared.uInv.value.copy(caseGroup.matrixWorld).invert();
    renderer.render(world, camera);   // напрямую: чётко, со сглаживанием (свечение-постобработку владелец забраковал: «всё светится, размыто»)
  }

  applyDesign();
  drop();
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
      hide.forEach(o => o.visible = false); world.background = new THREE.Color(0x242931); world.fog = null;
      caseGroup.position.set(0, 0, 0); caseGroup.rotation.set(0, 0, 0); caseGroup.scale.set(1, 1, 1); decalBox.visible = true;
      const w = canvas.clientWidth || 300, h = canvas.clientHeight || 300;
      camera.aspect = w / h; camera.clearViewOffset();
      camera.position.set(Math.sin(Math.PI + .5) * Math.sin(1.2) * 6.2, size.y * .3 + Math.cos(1.2) * 6.2, Math.cos(Math.PI + .5) * Math.sin(1.2) * 6.2); camera.lookAt(0, size.y * .3, 0); camera.updateProjectionMatrix();
      caseGroup.updateMatrixWorld(true); shared.uInv.value.copy(caseGroup.matrixWorld).invert();
      renderer.render(world, camera);
      const out = document.createElement('canvas'); out.width = 320; out.height = Math.round(320 * canvas.height / canvas.width);
      out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
      hide.forEach(o => o.visible = true); world.background = bg; world.fog = fog;
      caseGroup.position.copy(keep.p); caseGroup.rotation.copy(keep.r); caseGroup.scale.copy(keep.s);
      return out.toDataURL('image/jpeg', .82);
    },
  };
}
