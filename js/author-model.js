import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';

const faces = { front:[0,0,-1], back:[0,0,1], left:[-1,0,0], right:[1,0,0], top:[0,1,0], bottom:[0,-1,0] };

export async function mountCase(canvas, design, selected) {
  const {scene} = await new GLTFLoader().loadAsync('assets/cs2case/case.glb');
  const root = scene.getObjectByName('CASE_ROOT') || scene;
  // This badge is a separate mesh in the shared opening model.
  const emblem=root.getObjectByName('LOGO_BLAST');
  if(emblem)emblem.visible=false;
  const world = new THREE.Scene();
  const group = new THREE.Group();
  if(root!==scene)root.quaternion.identity();
  group.add(root);
  world.add(group);
  const bounds = new THREE.Box3().setFromObject(root,true);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 2.3 / Math.max(size.x,size.y,size.z);
  group.scale.setScalar(scale);
  group.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-scale);
  world.updateMatrixWorld(true);
  bounds.setFromObject(group,true);
  bounds.getSize(size);
  const meshes = [], paint = new Set(), decals = new Map(), textures = new Map();
  root.traverseVisible(obj => {
    if (!obj.isMesh) return;
    meshes.push(obj);
    for(const material of [].concat(obj.material)) {
      if (/Leather|_Btm|_Top/i.test(material.name)) paint.add(material);
    }
  });
  const renderer = new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true});
  const room=new RoomEnvironment();
  const pmrem=new THREE.PMREMGenerator(renderer);
  const environment=pmrem.fromScene(room,.04);
  world.environment=environment.texture;
  room.dispose(); pmrem.dispose();
  for(const material of paint){
    material.map?.dispose(); material.map=null;
    material.metalness=.32; material.roughness=.55;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  world.add(new THREE.HemisphereLight(0xffffff,0x939eae,1.9));
  const key = new THREE.DirectionalLight(0xfff0df,3.8);
  key.position.set(3.2,4.2,-2.5);
  world.add(key);
  const camera = new THREE.PerspectiveCamera(36,1,.01,50);
  let angle=Math.PI+.32, elevation=.33, drag=null, disposed=false;
  const ray = new THREE.Raycaster();
  let spinFrame=0, yawSpeed=0, pitchSpeed=0;
  let draggingPhoto=null, lastMove=0;
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  // Fit every corner in camera space so wide and tall canvases frame the same case.
  const corners = [];
  for (const mesh of meshes) {
    if (!mesh.matrixWorld.determinant()) continue;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const {min,max} = geometry.boundingBox;
    for (const x of [min.x,max.x])
      for (const y of [min.y,max.y])
        for (const z of [min.z,max.z]) corners.push(new THREE.Vector3(x,y,z).applyMatrix4(mesh.matrixWorld));
  }
  const direction = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  function draw() {
    if(disposed) return;
    const w=canvas.clientWidth||300, h=canvas.clientHeight||230;
    if(renderer.domElement.width!==Math.floor(w*renderer.getPixelRatio()) || renderer.domElement.height!==Math.floor(h*renderer.getPixelRatio())) renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    direction.set(Math.sin(angle)*Math.cos(elevation),Math.sin(elevation),Math.cos(angle)*Math.cos(elevation));
    right.crossVectors(camera.up,direction).normalize();
    up.crossVectors(direction,right);
    const tangent=Math.tan(THREE.MathUtils.degToRad(camera.fov/2));
    const distance=Math.max(...corners.map(p=>p.dot(direction)+1.12*Math.max(
      Math.abs(p.dot(right))/(camera.aspect*tangent), Math.abs(p.dot(up))/tangent
    )));
    camera.position.copy(direction).multiplyScalar(distance);
    camera.lookAt(0,0,0);
    renderer.render(world,camera);
  }
  function stopSpin(){
    cancelAnimationFrame(spinFrame);
    spinFrame=0;
    yawSpeed=0;
    pitchSpeed=0;
  }
  function spin(now){
    const elapsed=Math.min(48,now-lastMove);
    lastMove=now;
    const decay=Math.exp(-elapsed/120);
    angle+=yawSpeed*120*(1-decay);
    elevation=THREE.MathUtils.clamp(elevation+pitchSpeed*120*(1-decay),-1.45,1.45);
    yawSpeed*=decay;
    pitchSpeed*=decay;
    draw();
    if(Math.max(Math.abs(yawSpeed),Math.abs(pitchSpeed))>.00004)spinFrame=requestAnimationFrame(spin);
    else stopSpin();
  }
  function place(s) {
    const normal = new THREE.Vector3(...faces[s.face]);
    const axis=normal.x?'x':normal.y?'y':'z';
    const uAxis=axis==='x'?'z':'x', vAxis=axis==='y'?'z':'y';
    const point=normal.clone().multiplyScalar(5);
    point[uAxis]=(s.u-.5)*size[uAxis];
    point[vAxis]=(s.v-.5)*size[vAxis];
    ray.set(point,normal.clone().negate());
    const hit=ray.intersectObjects(meshes,false)[0];
    if(!hit) return;
    const orient=new THREE.Object3D();
    orient.lookAt(normal);
    let decal=decals.get(s);
    if(!decal) {
      const map=new THREE.TextureLoader().load(s.image,draw);
      map.colorSpace=THREE.SRGBColorSpace;
      textures.set(s,map);
      decal=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({map,polygonOffset:true,polygonOffsetFactor:-4,depthWrite:false,transparent:true}));
      decals.set(s,decal);
      world.add(decal);
    }
    decal.geometry.dispose();
    const side=.58*THREE.MathUtils.clamp(Number(s.scale)||1,.25,3);
    const volume=new THREE.Vector3(side,side,.30);
    const pieces=meshes.map(mesh=>new DecalGeometry(mesh,hit.point,orient.rotation,volume));
    const visible=pieces.filter(g=>g.attributes.position.count);
    decal.geometry=visible.length?mergeGeometries(visible):new THREE.BufferGeometry();
    pieces.forEach(geometry=>geometry.dispose());
  }
  function setColor(){
    paint.forEach(m=>m.color.set(design.color));
    draw();
  }
  function refresh() {
    for(const [s,decal] of decals) if(!design.stickers.includes(s)) {
      world.remove(decal); decal.geometry.dispose(); decal.material.dispose(); textures.get(s).dispose();
      decals.delete(s); textures.delete(s);
    }
    design.stickers.forEach(place);
    setColor();
  }
  function pointRay(event) {
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
  }
  function moveSticker(event,s) {
    pointRay(event);
    const hit=ray.intersectObjects(meshes,false)[0];
    if(!hit) return;
    const n=hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld));
    const axis=['x','y','z'].sort((a,b)=>Math.abs(n[b])-Math.abs(n[a]))[0];
    const u=axis==='x'?'z':'x', v=axis==='y'?'z':'y';
    s.face=axis==='x'?(n.x>0?'right':'left'):axis==='y'?(n.y>0?'top':'bottom'):(n.z<0?'front':'back');
    s.u=THREE.MathUtils.clamp(hit.point[u]/size[u]+.5,0,1);
    s.v=THREE.MathUtils.clamp(hit.point[v]/size[v]+.5,0,1);
    place(s); draw();
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0)return;
    stopSpin();
    drag=[e.clientX,e.clientY];
    lastMove=performance.now();
    canvas.setPointerCapture(e.pointerId);
    const photo=selected(), decal=decals.get(photo);
    if(decal){
      pointRay(e);
      const photoHit=ray.intersectObject(decal)[0], bodyHit=ray.intersectObjects(meshes,false)[0];
      if(photoHit && (!bodyHit || photoHit.distance<=bodyHit.distance+.015))draggingPhoto=photo;
    }
  };
  canvas.onpointermove=e=>{
    if(!drag||!e.isPrimary)return;
    if(draggingPhoto)moveSticker(e,draggingPhoto);
    else{
      const now=performance.now(),dt=Math.max(1,now-lastMove);
      const dx=(drag[0]-e.clientX)*.008,dy=(e.clientY-drag[1])*.006;
      angle+=dx;
      elevation=THREE.MathUtils.clamp(elevation+dy,-1.45,1.45);
      yawSpeed=THREE.MathUtils.clamp(dx/dt,-.02,.02);
      pitchSpeed=THREE.MathUtils.clamp(dy/dt,-.02,.02);
      lastMove=now;
      draw();
    }
    drag=[e.clientX,e.clientY];
  };
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(!drag||!e.isPrimary)return;
    const now=performance.now();
    if(e.type==='pointerup'&&!draggingPhoto&&!reducedMotion.matches&&now-lastMove<80){
      lastMove=now;
      spinFrame=requestAnimationFrame(spin);
    }
    drag=null;
    draggingPhoto=null;
  };
  const observer=new ResizeObserver(draw);
  observer.observe(canvas);
  function dispose() {
    disposed=true;stopSpin(); observer.disconnect(); removal.disconnect();
    world.traverse(o=>{if(o.isMesh){o.geometry.dispose(); [].concat(o.material).forEach(m=>{for(const t of Object.values(m)) if(t?.isTexture)t.dispose(); m.dispose();});}});
    environment.dispose();renderer.dispose();
  }
  const removal=new MutationObserver(()=>{if(!canvas.isConnected)dispose();});
  removal.observe(document.body,{subtree:true,childList:true});
  if(!canvas.isConnected){dispose();return;}
  refresh();
  return {refresh,setColor,resizeSticker(s){place(s);draw();},preview(){
    draw();
    const out=document.createElement('canvas');
    out.width=320; out.height=Math.round(320*canvas.height/canvas.width);
    const ctx=out.getContext('2d'); ctx.fillStyle='#242931'; ctx.fillRect(0,0,out.width,out.height);
    const video=canvas.parentElement.querySelector('.au-factory');
    if(video?.readyState>=2){
      const cover=Math.max(out.width/video.videoWidth,out.height/video.videoHeight);
      const w=video.videoWidth*cover,h=video.videoHeight*cover;
      ctx.drawImage(video,(out.width-w)/2,(out.height-h)/2,w,h);
    }
    ctx.drawImage(canvas,0,0,out.width,out.height); return out.toDataURL('image/jpeg',.78);
  }};
}
