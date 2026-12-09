// Оформление авторского кейса — общее для мастерской (js/author-studio.js) и сцены открытия (c2Mount в js/app.js):
// узоры, покрытия, износ (шейдер поверх материалов case.glb) и фото/логотипы (наклейки). design — из author_cases.design.
import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { stickerCanvas, stickerKey } from './author-stickers.js?v=1';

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
export const PAT_IX = Object.fromEntries(PATTERNS.map((p, i) => [p.id, i]));
export const FIN = Object.fromEntries(FINISHES.map(f => [f.id, f]));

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
uniform float uWear; uniform float uWearSeed; uniform float uWorld;   // uWorld — размер кейса в сцене / 2.3 (масштаб рельефа)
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


// ---- Материал детали: узор, покрытие, износ. Координаты узора — в системе CASE_ROOT «в покое» (uRest = деталь → корень),
// поэтому при открытии крышки/падении узор не плывёт, а вид совпадает в мастерской и в сцене открытия.
function partMaterial(base, u, rest, part) {
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, envMapIntensity: 1.6 });
  if (base?.normalMap) { mat.normalMap = base.normalMap; mat.normalScale = base.normalScale?.clone() || new THREE.Vector2(1, 1); }
  if (base?.aoMap) mat.aoMap = base.aoMap;
  const uu = { ...u, uRest: { value: rest } };
  mat.userData = { u, part };
  mat.customProgramCacheKey = () => 'rc-author-look-1';
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uu);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uRest; uniform vec3 uMin; uniform vec3 uSize;\nvarying vec3 vCase; varying vec3 vIso; varying vec3 vCaseN;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 cw = uRest * vec4(transformed, 1.);
        vCase = (cw.xyz - uMin) / uSize;
        vIso = (cw.xyz - uMin) / max(uSize.x, max(uSize.y, uSize.z));
        vCaseN = normalize(mat3(uRest) * objectNormal);`);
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
          float hx = dFdx(gH * uWorld), hy = dFdy(gH * uWorld);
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

// ---- Материал наклейки (этап 2, 09.12): покрытие как в CS2 (обычная / голо / фольга / блёстки) и износ вместе с кейсом —
// те же маски, что у краски (сколы, царапины, дыры, грязь в тех же местах), плюс наклейка стирается пятнами по флоату.
const STK_FIN = { paper: 0, holo: 1, foil: 2, glitter: 3 };
function stickerMaterial(tex, S, rest, fin, seed) {
  const f = STK_FIN[fin] ?? 0;
  const mat = new THREE.MeshPhysicalMaterial({ map: tex, transparent: true, polygonOffset: true, polygonOffsetFactor: -4, depthWrite: false,
    roughness: [.55, .22, .26, .32][f], metalness: [0, .35, .6, .25][f], clearcoat: [.15, .8, .7, .7][f], clearcoatRoughness: .1, envMapIntensity: 1.6 });
  const uu = { ...S, uRest: { value: rest }, uFin: { value: f }, uStkSeed: { value: seed } };
  mat.userData = { sticker: true };
  mat.customProgramCacheKey = () => 'rc-author-sticker-1';
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uu);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform mat4 uRest; uniform vec3 uMin; uniform vec3 uSize;\nvarying vec3 vCase; varying vec3 vIso; varying vec3 vCaseN; varying vec2 vStk;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 cw = uRest * vec4(transformed, 1.);
        vCase = (cw.xyz - uMin) / uSize;
        vIso = (cw.xyz - uMin) / max(uSize.x, max(uSize.y, uSize.z));
        vCaseN = normalize(mat3(uRest) * objectNormal);
        vStk = uv;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_COMMON + '\nuniform int uFin; uniform float uStkSeed; varying vec2 vStk; float gSpark;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        wearMasks();
        // наклейка стирается пятнами, сильнее по краям; даже при BS остаётся ~2/3 (er приведён к 0…1)
        float sw = smoothstep(.07, 1., uWear);
        float er = clamp((fbm(vec3(vStk * 5.5, uStkSeed)) * .75 + vn(vec3(vStk * 40., uStkSeed + 3.)) * .25 - .32) / .34, 0., 1.);
        float edge = 1. - min(min(vStk.x, 1. - vStk.x), min(vStk.y, 1. - vStk.y)) * 2.;
        float amt = sw * (.35 + .3 * edge * edge);
        float scrape = (1. - smoothstep(amt - .04, amt + .04, er)) * step(.001, amt);
        diffuseColor.a *= (1. - scrape) * (1. - max(gW.x * .85, gW.z)) * (1. - gW.w);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.33, .29, .24), gW.y);
        if (diffuseColor.a < .02) discard;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        gSpark = 0.;
        if (uFin == 1) {   // голо: радуга зависит от угла взгляда
          float fr = 1. - abs(dot(normal, normalize(vViewPosition)));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * rainbow(fr * 2.2 + vStk.x * .9 + vStk.y * .6) * 1.7, .6);
        } else if (uFin == 3) {   // блёстки: у каждой крупинки свой наклон, вспыхивает под своим углом
          vec2 cell = floor(vStk * 150.);
          vec3 jit = vec3(h31(vec3(cell, 1.)), h31(vec3(cell, 2.)), h31(vec3(cell, 3.))) - .5;
          vec3 nP = normalize(normal + jit * .7);
          gSpark = pow(max(dot(nP, normalize(vViewPosition)), 0.), 160.) * step(.5, h31(vec3(cell, 4.)));
          normal = normalize(mix(normal, nP, .18));
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += gSpark * (diffuseColor.rgb * .5 + .8) * diffuseColor.a;
        if (uFin == 2) totalEmissiveRadiance += diffuseColor.rgb * .12;   // фольга не тонет в тёмной арене`);
  };
  return mat;
}
const hashS = str => { let h = 7; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 9973; return h / 97; };

const FACES = { front: [0, 0, -1], back: [0, 0, 1], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 1, 0], bottom: [0, -1, 0] };
const under = (o, name, stop) => { for (let p = o; p && p !== stop; p = p.parent) if (p.name === name) return true; return false; };

/* Одеть кейс (CASE_ROOT из case.glb) в оформление игрока: и в мастерской, и в сцене открытия.
   hide — узлы, которые прячем (эмблема BLAST всегда; ключ — только в мастерской). */
export function dressCase(root, design, { hide = ['LOGO_BLAST'] } = {}) {
  ensureParts(design);
  for (const n of hide) { const o = root.getObjectByName(n); if (o) o.visible = false; }
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const meshes = [], box = new THREE.Box3(), tb = new THREE.Box3();
  root.traverse(o => {
    if (!o.isMesh || hide.some(n => under(o, n, root.parent)) || under(o, 'KEY', root.parent)) return;
    meshes.push(o);
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(tb.copy(o.geometry.boundingBox).applyMatrix4(rootInv.clone().multiply(o.matrixWorld)));
  });
  const size = box.getSize(new THREE.Vector3());
  const sc = new THREE.Vector3(); root.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), sc);
  const worldK = Math.max(size.x * sc.x, size.y * sc.y, size.z * sc.z) / 2.3;
  const S = { uMin: { value: box.min.clone() }, uSize: { value: size.clone() }, uWear: { value: 0 }, uWearSeed: { value: 0 }, uWorld: { value: worldK } };
  const partU = {}, mats = {};
  for (const p of PARTS) {
    partU[p.id] = { uPat: { value: 0 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uC: { value: new THREE.Color() },
      uScale: { value: 1 }, uAngle: { value: 0 }, uSeed: { value: 0 }, uGlow: { value: 0 }, uHolo: { value: 0 }, uSel: { value: 0 }, ...S };
    mats[p.id] = [];
  }
  const rests = new Map();   // деталь → её положение «в покое» относительно CASE_ROOT (для узора, износа и наклеек)
  for (const o of meshes) {
    o.castShadow = true;
    rests.set(o, rootInv.clone().multiply(o.matrixWorld));
    let part = PARTS.find(p => p.mat.test(o.material?.name || ''));
    // подкладка (бархат) видна в щелях на углах — красим её вместе с деталью
    if (!part && /VELVET/i.test(o.material?.name || '')) part = PARTS.find(p => p.id === (under(o, 'Case_Top', root.parent) ? 'lid' : 'body'));
    if (!part) continue;
    const m = partMaterial(o.material, partU[part.id], rests.get(o), part.id);
    mats[part.id].push(m); o.material = m;
  }
  function apply() {
    const parts = ensureParts(design);
    for (const p of PARTS) {
      const d = parts[p.id], u = partU[p.id], fin = FIN[d.f] || FIN.matte;
      u.uPat.value = PAT_IX[d.p] ?? 0;
      u.uA.value.set(d.c[0]); u.uB.value.set(d.c[1] || d.c[0]); u.uC.value.set(d.c[2] || d.c[1] || d.c[0]);
      u.uScale.value = THREE.MathUtils.clamp(+d.s || 1, .3, 3);
      u.uAngle.value = THREE.MathUtils.degToRad(+d.a || 0);
      u.uSeed.value = +d.r || 0;
      u.uGlow.value = fin.glow || 0; u.uHolo.value = fin.holo || 0;
      // лак и радужка всегда чуть-чуть включены (незаметно): тогда шейдер один на все покрытия и не пересобирается
      // при смене покрытия/стиля — раньше первый выбор «Голограммы» подвешивал страницу на ~13 с (владелец 09.12)
      for (const mat of mats[p.id]) {
        Object.assign(mat, { clearcoat: 0, clearcoatRoughness: 0, iridescence: 0 }, fin.m);
        mat.clearcoat = Math.max(mat.clearcoat, 1e-4); mat.iridescence = Math.max(mat.iridescence, 1e-4);
      }
    }
    S.uWear.value = THREE.MathUtils.clamp(+design.wear || 0, 0, 1);
    S.uWearSeed.value = +design.ws || 0;
    design.color = parts.body.c[0];
  }
  // ---- фото и логотипы: кусочки наклейки крепятся к своим деталям (крышка открывается вместе с наклейкой)
  const decals = new Map(), ray = new THREE.Raycaster();
  function clearPieces(d) { d.pieces.forEach(p => { p.parent?.remove(p); p.geometry.dispose(); p.material.dispose(); }); d.pieces = []; }
  function unstick(s) {
    const d = decals.get(s); if (!d) return;
    clearPieces(d); d.tex.dispose(); decals.delete(s);
  }
  function texFor(s) {   // пока картинка рисуется — прозрачная заглушка (не чёрный квадрат)
    const blank = document.createElement('canvas'); blank.width = blank.height = 2;
    const tex = new THREE.CanvasTexture(blank); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    // размер меняется (2×2 → 512): старую текстуру в видеокарте освобождаем, иначе подмена не загрузится (GL_INVALID_VALUE)
    stickerCanvas(s).then(c => { tex.dispose(); tex.image = c; tex.needsUpdate = true; }).catch(() => {});
    return tex;
  }
  function place(s) {
    const key = stickerKey(s);
    let d = decals.get(s);
    if (d && d.key !== key) { unstick(s); d = null; }
    if (!d) { d = { key, tex: texFor(s), pieces: [] }; decals.set(s, d); }
    clearPieces(d);
    root.updateMatrixWorld(true);
    const n = new THREE.Vector3(...(FACES[s.face] || FACES.front));
    const axis = n.x ? 'x' : n.y ? 'y' : 'z', uA = axis === 'x' ? 'z' : 'x', vA = axis === 'y' ? 'z' : 'y';
    const pL = box.getCenter(new THREE.Vector3()).addScaledVector(n, Math.max(size.x, size.y, size.z) * 3);
    pL[uA] = box.min[uA] + s.u * size[uA]; pL[vA] = box.min[vA] + s.v * size[vA];
    const nW = n.clone().transformDirection(root.matrixWorld);
    ray.set(pL.applyMatrix4(root.matrixWorld), nW.clone().negate());
    const hit = ray.intersectObjects(meshes, false)[0]; if (!hit) return;
    const orient = new THREE.Object3D(); orient.lookAt(nW); orient.rotateZ(THREE.MathUtils.degToRad(+s.rot || 0));
    const side = .58 * THREE.MathUtils.clamp(+s.scale || 1, .25, 3) * worldK, seed = hashS(key);
    for (const m of meshes) {
      const g = new DecalGeometry(m, hit.point, orient.rotation, new THREE.Vector3(side, side, .3 * worldK));
      if (!g.attributes.position.count) { g.dispose(); continue; }
      g.applyMatrix4(m.matrixWorld.clone().invert());
      const piece = new THREE.Mesh(g, stickerMaterial(d.tex, S, rests.get(m), s.fin, seed));
      piece.renderOrder = 1; piece.userData.sticker = s; m.add(piece); d.pieces.push(piece);
    }
  }
  function stickers() {
    for (const s of [...decals.keys()]) if (!design.stickers.includes(s)) unstick(s);
    design.stickers.forEach(place);
  }
  // точка на кейсе (луч из камеры) → сторона и положение наклейки
  function fromHit(hit, s) {
    const inv = root.matrixWorld.clone().invert();
    const pt = hit.point.clone().applyMatrix4(inv);
    const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).transformDirection(inv);
    const axis = ['x', 'y', 'z'].sort((a, b) => Math.abs(n[b]) - Math.abs(n[a]))[0];
    const uA = axis === 'x' ? 'z' : 'x', vA = axis === 'y' ? 'z' : 'y';
    s.face = axis === 'x' ? (n.x > 0 ? 'right' : 'left') : axis === 'y' ? (n.y > 0 ? 'top' : 'bottom') : (n.z < 0 ? 'front' : 'back');
    s.u = THREE.MathUtils.clamp((pt[uA] - box.min[uA]) / size[uA], 0, 1);
    s.v = THREE.MathUtils.clamp((pt[vA] - box.min[vA]) / size[vA], 0, 1);
  }
  apply();
  return {
    meshes, apply, stickers, place, fromHit,
    pieces: s => decals.get(s)?.pieces || [],
    allPieces: () => [...decals.values()].flatMap(d => d.pieces),
    highlight(id, k) { for (const p of PARTS) partU[p.id].uSel.value = p.id === id ? k : 0; },
    dispose() { for (const s of [...decals.keys()]) unstick(s); Object.values(mats).flat().forEach(m => m.dispose()); },
  };
}

/* Картинка кейса для окна «Открыть» и страницы кейса — как рендеры обычных кейсов (900×691, прозрачный фон, вид в три четверти).
   Рисуется в браузере один раз из той же модели и того же оформления, что в мастерской. */
export async function renderCaseImage(design, { w = 900, h = 691 } = {}) {
  const [{ GLTFLoader }, { RoomEnvironment }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'), import('three/addons/environments/RoomEnvironment.js'),
  ]);
  const { scene: g } = await new GLTFLoader().loadAsync('assets/cs2case/case.glb');
  const root = g.getObjectByName('CASE_ROOT') || g;
  if (root !== g) root.quaternion.identity();
  const scene = new THREE.Scene(); scene.add(g); g.updateMatrixWorld(true);
  const look = dressCase(root, design, { hide: ['LOGO_BLAST', 'KEY'] }); look.stickers();
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  try {
    renderer.setPixelRatio(1); renderer.setSize(w, h, false); renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    const pm = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
    const env = pm.fromScene(room, .04); scene.environment = env.texture; room.dispose(); pm.dispose();
    scene.add(new THREE.HemisphereLight(0xe6eef8, 0x2a2f36, .7));
    const key = new THREE.DirectionalLight(0xfff4e8, 2.6); key.position.set(2.5, 4, -4); scene.add(key);
    const rim = new THREE.DirectionalLight(0xcfe6ff, 1.2); rim.position.set(-4, 2.5, 3); scene.add(rim);
    // рамка — по видимым деталям (без ключа и эмблемы)
    const box = new THREE.Box3(); look.meshes.forEach(m => box.expandByObject(m));
    const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
    const cam = new THREE.PerspectiveCamera(26, w / h, r * .05, r * 40);
    const dir = new THREE.Vector3(.62, .42, -1).normalize();   // спереди-справа и чуть сверху, как у рендеров обычных кейсов
    // приблизить так, чтобы углы рамки заняли ~90% кадра (как у рендеров обычных кейсов)
    const corners = []; for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    let d = r / Math.sin(THREE.MathUtils.degToRad(13)), p = new THREE.Vector3();
    for (let i = 0; i < 6; i++) {
      cam.position.copy(c).addScaledVector(dir, d); cam.lookAt(c); cam.updateMatrixWorld(true);
      let m = 0; for (const k of corners) { p.copy(k).project(cam); m = Math.max(m, Math.abs(p.x), Math.abs(p.y)); }
      d *= .25 + .75 * (m / .9);
    }
    cam.position.copy(c).addScaledVector(dir, d); cam.lookAt(c);
    renderer.render(scene, cam);
    const url = canvas.toDataURL('image/webp', .92);
    env.dispose();
    return url;
  } finally {
    look.dispose(); g.traverse(o => { if (o.isMesh) o.geometry.dispose(); }); renderer.dispose();
  }
}
