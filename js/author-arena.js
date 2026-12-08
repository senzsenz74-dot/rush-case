// Арена мейджора для мастерской: модель из Blender (blender/scripts/author_arena.py) со светом,
// запечённым в карты освещения (вторая UV), живые LED-экраны, лучи голов и дым.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { Lensflare, LensflareElement } from 'three/addons/objects/Lensflare.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

const BASE = 'assets/author/';
// Оттенки текстур Poly Haven (в Blender — узел «умножить», он в .glb не попадает)
const TINT = { AR_Velvet: 0x2a2a30, AR_ChairLeather: 0x1c1c22, AR_Concrete: 0x5a6068, AR_MetalPlate: 0x9aa0aa, AR_StageWood: 0xffffff, AR_Aluminium: 0xb8bcc2,
  AR_BlackMatte: 0x16171b, AR_StageBlack: 0x30323a, AR_ChairO: 0xff7a2a, AR_ChairB: 0x3a8cff };
const DARK = .32;   // общий свет зала приглушён: остаются цветные пятна, лучи и неон
export const PAD_TOP = 0.004;   // сцена: верх на 0, корона-«плент» краской

function cloudTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 18; i++) {
    const x = 34 + Math.random() * 60, y = 34 + Math.random() * 60, r = 18 + Math.random() * 30;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const LED_VERT = 'varying vec2 vUv; void main(){ vUv = vec2(uv.x, 1. - uv.y); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }';
const LED_FRAG = /* glsl */`
uniform sampler2D uLogo; uniform float uT; uniform float uHype; uniform vec2 uGrid; uniform float uAspect; uniform float uLogoW;
varying vec2 vUv;
float hash(float n){ return fract(sin(n) * 43758.5453); }
float hash2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec4 logoAt(vec2 uv){
  vec2 lu = (uv - .5) * vec2(1. / uLogoW, 2.01 / (uLogoW * uAspect)) + .5;
  if (lu.x < 0. || lu.x > 1. || lu.y < 0. || lu.y > 1.) return vec4(0.);
  return texture2D(uLogo, lu);
}
void main(){
  vec2 uv = vUv;
  float tick = floor(uT * 9.);
  float g = step(.9, hash(tick)) * (.4 + .6 * hash(tick + 3.)) + uHype * .6;        // всплески помех
  float sl = floor(uv.y * 46.);
  uv.x += (hash(sl + tick * 7.) - .5) * .09 * g * step(.55, hash(sl * 3. + tick));   // сдвиг полос
  uv.x += sin(uv.y * 30. + uT * 4.) * .002;                                           // лёгкая волна
  float ca = .004 + .02 * g;
  vec4 lr = logoAt(uv + vec2(ca, 0.)), lg = logoAt(uv), lb = logoAt(uv - vec2(ca, 0.));
  vec3 bg = vec3(.002, .003, .006) + vec3(.004, .012, .028) * max(0., 1. - length(vUv - .5) * 1.6);
  vec3 c = mix(bg, vec3(lr.r, lg.g, lb.b) * .95, max(lg.a, max(lr.a, lb.a)));
  c *= .86 + .14 * sin(vUv.y * 520.);                                                 // строки развёртки
  c += (hash2(vUv * vec2(640., 360.) + fract(uT * 13.)) - .5) * (.012 + .06 * g);       // шум
  c += vec3(.5, .8, 1.) * step(.985, hash(sl + tick)) * g * .35;                     // белые полосы
  vec2 px = fract(vUv * uGrid);
  c *= .8 + .32 * smoothstep(.62, .2, length(px - .5));
  gl_FragColor = vec4(min(max(c, 0.) * (1. + uHype * .3), vec3(1.6)), 1.);
  #include <colorspace_fragment>
}`;

// Ореол вокруг неоновых трубок: та же трубка, раздутая по нормали, светится к центру и гаснет к краям
const GLOW_VERT = `uniform float uGrow; varying float vF;
void main(){ vec3 p = position + normal * uGrow; vec4 mv = modelViewMatrix * vec4(p, 1.); vec3 n = normalize(normalMatrix * normal);
  vF = pow(abs(dot(n, normalize(-mv.xyz))), 2.2); gl_Position = projectionMatrix * mv; }`;
const GLOW_FRAG = `uniform vec3 uColor; uniform float uA; varying float vF; void main(){ gl_FragColor = vec4(uColor, uA * vF); }`;

const BEAM_VERT = `varying float vL; varying float vEdge;
void main(){ vL = uv.y; vec4 mv = modelViewMatrix * vec4(position, 1.); vec3 n = normalize(normalMatrix * normal);
  vEdge = pow(abs(dot(n, normalize(-mv.xyz))), 1.6); gl_Position = projectionMatrix * mv; }`;
const BEAM_FRAG = `uniform vec3 uColor; uniform float uAlpha; varying float vL; varying float vEdge;
void main(){ gl_FragColor = vec4(uColor, uAlpha * vEdge * pow(1. - vL, 1.4)); }`;

function radial(size, stops) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [p, col] of stops) gr.addColorStop(p, col);
  g.fillStyle = gr; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// Глянцевый пол сцены: зеркальная картинка складывается со светом поверхности, с лёгкой рябью и затуханием к краям
const MIRROR = {
  name: 'GlossFloor',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, uStrength: { value: .32 } },
  vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec2 vP;
    void main(){ vUv = textureMatrix * vec4(position, 1.); vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uStrength; varying vec4 vUv; varying vec2 vP;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec4 uv = vUv; uv.xy += (h(floor(vP * 40.)) - .5) * .012 * uv.w;
      vec3 c = texture2DProj(tDiffuse, uv).rgb;
      c += texture2DProj(tDiffuse, uv + vec4(.006, .004, 0., 0.) * uv.w).rgb;
      c += texture2DProj(tDiffuse, uv - vec4(.004, .006, 0., 0.) * uv.w).rgb;
      gl_FragColor = vec4(c / 3. * uStrength, 1.);
      #include <colorspace_fragment>
    }`,
};

export async function loadArena() {
  const [gltf, meta] = await Promise.all([
    new GLTFLoader().loadAsync(BASE + 'arena.glb'),
    fetch(BASE + 'arena-lm.json').then(r => r.json()).catch(() => ({})),
  ]);
  const root = gltf.scene, tl = new THREE.TextureLoader();
  const logo = tl.load('assets/logo.webp'); logo.colorSpace = THREE.SRGBColorSpace;
  const leds = [], emits = [], beams = [], glowFrom = [], flares = [];
  const disposables = [logo];
  root.traverse(o => {
    if (!o.isMesh) return;
    const name = (o.parent && /^(AR_|LED_|EMIT_)/.test(o.parent.name) && !/^(AR_|LED_|EMIT_)/.test(o.name)) ? o.parent.name : o.name;
    const old = o.material;
    if (/^LED_(MAIN|L|R)$/.test(name)) {
      const main = name === 'LED_MAIN';
      o.material = new THREE.ShaderMaterial({
        vertexShader: LED_VERT, fragmentShader: LED_FRAG,
        uniforms: { uLogo: { value: logo }, uT: { value: 0 }, uHype: { value: 0 }, uLogoW: { value: main ? .5 : .78 },
          uGrid: { value: main ? new THREE.Vector2(190, 107) : new THREE.Vector2(84, 68) }, uAspect: { value: main ? 11 / 6.2 : 4.2 / 3.4 } },
        toneMapped: false, side: THREE.DoubleSide,
      });
      leds.push(o.material);
    } else if (/^EMIT_/.test(name)) {
      const tex = old.emissiveMap || old.map;
      if (tex) o.material = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: .03, color: new THREE.Color(1.1, 1.1, 1.1), toneMapped: false, side: THREE.DoubleSide });
      else {
        const col = old.emissive ? old.emissive.clone() : new THREE.Color(0x84d9fd);
        if (name !== 'EMIT_LENS') glowFrom.push([o, col.clone()]);
        o.material = new THREE.MeshBasicMaterial({ color: col.multiplyScalar(name === 'EMIT_LENS' ? 4 : 3.2), toneMapped: false });
      }
      emits.push(o.material);
    } else if (/^DECAL_/.test(name)) {
      o.material = new THREE.MeshBasicMaterial({ map: old.map, transparent: true, depthWrite: false, color: 0xf2dada, polygonOffset: true, polygonOffsetFactor: -2 });
      o.renderOrder = 1;
    } else {
      const lm = meta[name.toLowerCase()];
      const mat = new THREE.MeshBasicMaterial({ map: old.map || null, color: TINT[old.name] ?? 0xffffff, side: THREE.DoubleSide });
      if (lm) {
        const t = tl.load(BASE + lm.file); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.channel = 1;
        mat.lightMap = t; mat.lightMapIntensity = lm.scale * Math.PI * DARK; disposables.push(t);
      }
      o.material = mat;
    }
    old.dispose?.();
  });
  for (const [o, col] of glowFrom) {
    const g = new THREE.Mesh(o.geometry, new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: col.multiplyScalar(.9) }, uA: { value: .8 }, uGrow: { value: .09 } } }));
    g.renderOrder = 2; o.add(g);
  }
  // Лучи от голов: пустышки BEAM_xx (локальная +Y после перевода осей = направление луча)
  const beamGeo = new THREE.CylinderGeometry(1.2, .12, 12, 32, 1, true); beamGeo.translate(0, 6, 0);
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion();
  root.updateMatrixWorld(true);
  root.traverse(o => {
    if (!/^BEAM_\d+/.test(o.name)) return;
    const i = beams.length;
    const mat = new THREE.ShaderMaterial({ vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: .1 } } });
    const m = new THREE.Mesh(beamGeo, mat);
    o.getWorldPosition(m.position); o.getWorldQuaternion(q);
    mat.uniforms.uColor.value.set(m.position.x > 1.5 ? 0xff8a3a : m.position.x < -1.5 ? 0x4ea4ff : 0xe8f2ff);
    const dir = up.clone().applyQuaternion(q);
    root.add(m);
    beams.push({ m, mat, dir, phase: i * 1.7, k: m.position.z < 0 ? .15 : .8 });   // передние (между камерой и сценой) слабее
  });
  // Пятна света на полу под каждым лучом
  const spotTex = radial(128, [[0, 'rgba(255,255,255,.9)'], [.55, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]); disposables.push(spotTex);
  const spotGeo = new THREE.CircleGeometry(1, 40); spotGeo.rotateX(-Math.PI / 2);
  for (const b of beams) {
    b.spot = new THREE.Mesh(spotGeo, new THREE.MeshBasicMaterial({ map: spotTex, color: b.mat.uniforms.uColor.value, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: .3 }));
    b.spot.renderOrder = 2; root.add(b.spot);
  }
  // Глянцевый верх сцены-клина (форма — как в Blender: x, y → x, -z)
  const shape = new THREE.Shape([[-3.6, -3.2], [3.6, -3.2], [3.6, 1.4], [0, 3.0], [-3.6, 1.4]].map(([x, y]) => new THREE.Vector2(x, y)));
  const floorGeo = new THREE.ShapeGeometry(shape); floorGeo.rotateX(-Math.PI / 2);
  const reflector = new Reflector(floorGeo, { shader: MIRROR, textureWidth: Math.min(1024, innerWidth * .5) | 0, textureHeight: Math.min(1024, innerHeight * .5) | 0, clipBias: .003 });
  reflector.material.transparent = true; reflector.material.blending = THREE.AdditiveBlending; reflector.material.depthWrite = false;
  reflector.position.y = .0015; reflector.renderOrder = 0; root.add(reflector);
  // Блики в объективе от дальних голов (смотрят в сторону зрителя)
  const flareMain = radial(256, [[0, 'rgba(255,255,255,1)'], [.12, 'rgba(255,255,255,.6)'], [.4, 'rgba(160,200,255,.12)'], [1, 'rgba(160,200,255,0)']]);
  const flareRing = radial(128, [[0, 'rgba(255,255,255,0)'], [.7, 'rgba(255,255,255,0)'], [.82, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]);
  disposables.push(flareMain, flareRing);
  for (const b of beams.filter(b => b.m.position.z > 0).sort((a, c) => Math.abs(a.m.position.x) - Math.abs(c.m.position.x)).slice(0, 2)) {
    const col = b.mat.uniforms.uColor.value;
    const lf = new Lensflare();
    lf.addElement(new LensflareElement(flareMain, 220, 0, col));
    lf.addElement(new LensflareElement(flareRing, 90, .5, col));
    lf.addElement(new LensflareElement(flareRing, 140, .8, col));
    lf.addElement(new LensflareElement(flareMain, 50, 1, col));
    lf.position.copy(b.m.position); root.add(lf); flares.push(lf);
  }
  // Свет от главного экрана: на кейс (прямоугольный источник) и светлое пятно на сцене перед экраном
  RectAreaLightUniformsLib.init();
  const screenLight = new THREE.RectAreaLight(0x9cc4ff, 4, 11, 6.2);
  screenLight.position.set(0, 5.3, 4.2); screenLight.lookAt(0, 1, -2); root.add(screenLight);
  const spillMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uA: { value: .18 }, uColor: { value: new THREE.Color(0x8fb8ff) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'uniform float uA; uniform vec3 uColor; varying vec2 vUv; void main(){ float x = 1. - pow(abs(vUv.x - .5) * 2., 2.); float y = pow(vUv.y, 1.8); gl_FragColor = vec4(uColor, uA * x * y); }',
  });
  const spill = new THREE.Mesh(new THREE.PlaneGeometry(10, 7.4), spillMat);
  spill.rotation.x = -Math.PI / 2; spill.position.set(0, .006, .55); spill.renderOrder = 1; root.add(spill);   // дальний край (у экрана) ярче
  // Подсветка круга с короной: неоновое кольцо по нарисованному кругу + мягкий ореол
  const ringC = new THREE.Vector3(-.018, .012, .031), ringR = 1.9;   // круг на картинке короны измерен по пикселям (центр и радиус)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(ringR, .05, 8, 160), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, .14, .11), toneMapped: false, transparent: true, opacity: .45, depthWrite: false }));
  ring.rotation.x = Math.PI / 2; ring.position.copy(ringC); root.add(ring);
  const haloMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uA: { value: .55 }, uR: { value: ringR } },
    vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
    fragmentShader: 'uniform float uA; uniform float uR; varying vec2 vP; void main(){ float d = abs(length(vP) - uR); float a = exp(-d * 2.6) * .55 + exp(-d * 7.) * .45; float inner = smoothstep(uR, 0., length(vP)) * .14; gl_FragColor = vec4(vec3(1., .16, .12), uA * (a + inner)); }',
  });
  const halo = new THREE.Mesh(new THREE.CircleGeometry(ringR + 1.4, 128), haloMat);
  halo.rotation.x = -Math.PI / 2; halo.position.copy(ringC).setY(.008); halo.renderOrder = 2; root.add(halo);
  // Дым над сценой
  const cloud = cloudTexture(); disposables.push(cloud);
  const smoke = [];
  for (let i = 0; i < 18; i++) {
    const x = (Math.random() - .5) * 22;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloud, color: x > 2 ? 0xc8884e : x < -2 ? 0x5a86c8 : 0x9aa8b8, transparent: true, opacity: .012 + Math.random() * .018, depthWrite: false, blending: THREE.AdditiveBlending }));
    const sc = 6 + Math.random() * 7; s.scale.set(sc, sc * .55, 1);
    s.position.set(x, 2 + Math.random() * 7, 3 + Math.random() * 8);
    s.userData.v = (Math.random() - .5) * .25;
    root.add(s); smoke.push(s);
  }
  let hype = 0, flash = 0;
  const tmp = new THREE.Vector3();
  const hit = new THREE.Vector3();
  return {
    root, PAD_TOP, reflector,
    // качество: 2 — всё, 1 — без зеркального пола и бликов, половина дыма; 0 — ещё и без дыма
    quality(t) {
      reflector.visible = t >= 2;
      flares.forEach(f => { f.visible = t >= 2; });
      smoke.forEach((s, i) => { s.visible = t >= 2 || (t === 1 && i % 2 === 0); });
    },
    hype(k) { hype = k; },
    flash() { flash = 1; },
    update(t, dt) {
      flash = Math.max(0, flash - dt * 1.6);
      // экран «дышит» и вспыхивает вместе с помехами (те же такты, что в шейдере экрана)
      const tick = Math.floor(t * 9), hz = x => { const v = Math.sin(x) * 43758.5453; return v - Math.floor(v); };
      const glitch = hz(tick) > .9 ? .5 + .5 * hz(tick + 3) : 0;
      const scr = 1 + glitch * .8 + hype * .8 + flash;
      screenLight.intensity = 4 * scr; spillMat.uniforms.uA.value = .16 * scr;
      const pulse = .75 + .25 * Math.sin(t * 2.1);
      haloMat.uniforms.uA.value = .5 * pulse + flash * .5 + hype * .3;
      ring.material.color.setRGB(1.2 * (.7 + .3 * pulse), .14, .11);
      for (const m of leds) { m.uniforms.uT.value = t; m.uniforms.uHype.value = Math.max(hype, flash * .8); }
      for (const m of emits) m.color.multiplyScalar(1); // цвет постоянный, вспышка — через экраны и лучи
      const wave = (t % 10) / 1.4 - 1;   // раз в 10 с по лучам слева направо бежит волна света
      for (const b of beams) {
        tmp.copy(b.dir); tmp.x += Math.sin(t * .4 + b.phase) * .42; tmp.z += Math.cos(t * .31 + b.phase) * .26; tmp.normalize();
        b.m.quaternion.setFromUnitVectors(up, tmp);
        const xn = -b.m.position.x / 11, boost = Math.exp(-((xn - wave) ** 2) * 10);
        b.mat.uniforms.uAlpha.value = (.07 + hype * .1 + flash * .08 + boost * .09) * b.k;
        // куда луч упирается: в сцену (y=0) или в пол зала (y=-0.8)
        let k2 = (0 - b.m.position.y) / tmp.y; hit.copy(b.m.position).addScaledVector(tmp, k2);
        if (Math.abs(hit.x) > 3.8 || hit.z < -3.2 || hit.z > 3.4) { k2 = (-.8 - b.m.position.y) / tmp.y; hit.copy(b.m.position).addScaledVector(tmp, k2); }
        b.spot.position.set(hit.x, hit.y + .006, hit.z);
        b.spot.scale.setScalar(.12 + 1.08 * Math.min(1, k2 / 12));
        b.spot.material.opacity = (.22 + boost * .35 + flash * .3) * (k2 < 13 ? 1 : 0);
      }
      for (const s of smoke) { s.position.x += s.userData.v * dt; if (Math.abs(s.position.x) > 11) s.userData.v *= -1; }
    },
    dispose() { disposables.forEach(d => d.dispose()); beamGeo.dispose(); spotGeo.dispose(); reflector.dispose(); spill.geometry.dispose(); ring.geometry.dispose(); halo.geometry.dispose(); },
  };
}
