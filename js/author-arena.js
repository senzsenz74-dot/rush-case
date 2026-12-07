// Арена мейджора для мастерской: модель из Blender (blender/scripts/author_arena.py) со светом,
// запечённым в карты освещения (вторая UV), живые LED-экраны, лучи голов и дым.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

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

export async function loadArena() {
  const [gltf, meta] = await Promise.all([
    new GLTFLoader().loadAsync(BASE + 'arena.glb'),
    fetch(BASE + 'arena-lm.json').then(r => r.json()).catch(() => ({})),
  ]);
  const root = gltf.scene, tl = new THREE.TextureLoader();
  const logo = tl.load('assets/logo.webp'); logo.colorSpace = THREE.SRGBColorSpace;
  const leds = [], emits = [], beams = [], glowFrom = [];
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
      o.material = new THREE.MeshBasicMaterial({ map: old.map, transparent: true, depthWrite: false, color: 0xb0a6a6, polygonOffset: true, polygonOffsetFactor: -2 });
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
  return {
    root, PAD_TOP,
    hype(k) { hype = k; },
    flash() { flash = 1; },
    update(t, dt) {
      flash = Math.max(0, flash - dt * 1.6);
      for (const m of leds) { m.uniforms.uT.value = t; m.uniforms.uHype.value = Math.max(hype, flash * .8); }
      for (const m of emits) m.color.multiplyScalar(1); // цвет постоянный, вспышка — через экраны и лучи
      for (const b of beams) {
        tmp.copy(b.dir); tmp.x += Math.sin(t * .45 + b.phase) * .28; tmp.z += Math.cos(t * .37 + b.phase) * .18; tmp.normalize();
        b.m.quaternion.setFromUnitVectors(up, tmp);
        b.mat.uniforms.uAlpha.value = (.07 + hype * .1 + flash * .08) * b.k;
      }
      for (const s of smoke) { s.position.x += s.userData.v * dt; if (Math.abs(s.position.x) > 11) s.userData.v *= -1; }
    },
    dispose() { disposables.forEach(d => d.dispose()); beamGeo.dispose(); },
  };
}
