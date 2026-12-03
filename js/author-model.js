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
  const caseDisplay=new THREE.Group();
  world.add(caseDisplay);
  const group = new THREE.Group();
  if(root!==scene)root.quaternion.identity();
  group.add(root);
  caseDisplay.add(group);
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
    obj.castShadow=true;
    meshes.push(obj);
    for(const material of [].concat(obj.material)) {
      if (/Leather|_Btm|_Top/i.test(material.name)) paint.add(material);
    }
  });
  const renderer = new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFSoftShadowMap;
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
  key.castShadow=true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-3,right:3,top:3,bottom:-3,near:.1,far:12});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias=.012;
  const workshop=new THREE.Group();
  workshop.add(key);
  world.add(workshop);
  const bench=workbench(draw);
  workshop.add(bench);
  let backdrop;
  new THREE.TextureLoader().load('assets/cs2case/drop-factory.webp',texture=>{
    if(disposed){texture.dispose();return;}
    texture.colorSpace=THREE.SRGBColorSpace;
    backdrop=texture;
    world.background=texture;
    draw();
  });
  const camera = new THREE.PerspectiveCamera(36,1,.01,50);
  let angle=Math.PI+.32, elevation=.33, drag=null, disposed=false;
  const ray = new THREE.Raycaster();
  const startView=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(
    new THREE.Vector3(Math.sin(angle)*Math.cos(elevation),Math.sin(elevation),Math.cos(angle)*Math.cos(elevation)),
    new THREE.Vector3(),camera.up
  )).invert();
  const tableNormal=new THREE.Vector3();
  let dropHeight=0, frame=0;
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
    const distance=Math.max(...corners.map(p=>p.dot(direction)+1.20*Math.max(
      Math.abs(p.dot(right))/(camera.aspect*tangent), Math.abs(p.dot(up))/tangent
    )));
    camera.position.copy(direction).multiplyScalar(distance);
    camera.lookAt(0,0,0);
    // Orbit the case in the inspection view while the bench stays level.
    workshop.quaternion.copy(camera.quaternion).multiply(startView);
    tableNormal.set(0,1,0).applyQuaternion(workshop.quaternion);
    bench.position.y=Math.min(...corners.map(p=>p.dot(tableNormal)));
    caseDisplay.position.copy(tableNormal).multiplyScalar(dropHeight);
    if(backdrop){
      const aspect=backdrop.image.width/backdrop.image.height;
      backdrop.repeat.set(Math.min(1,camera.aspect/aspect),Math.min(1,aspect/camera.aspect));
      backdrop.offset.set((1-backdrop.repeat.x)/2,(1-backdrop.repeat.y)/2);
    }
    renderer.render(world,camera);
  }
  function finishLanding(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    if(dropHeight){dropHeight=0;draw();}
  }
  function land(){
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const start=performance.now();
    function tick(now){
      const t=(now-start)/1000;
      if(disposed)return;
      if(t>=.82){finishLanding();return;}
      if(t<.48)dropHeight=1.85*(1-(t/.48)**2);
      else {
        const bounce=(t-.48)/.34;
        dropHeight=.14*4*bounce*(1-bounce);
      }
      draw();
      frame=requestAnimationFrame(tick);
    }
    tick(start);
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
      caseDisplay.add(decal);
    }
    decal.geometry.dispose();
    const side=.58*THREE.MathUtils.clamp(Number(s.scale)||1,.25,3);
    const volume=new THREE.Vector3(side,side,.30);
    const pieces=meshes.map(mesh=>new DecalGeometry(mesh,hit.point,orient.rotation,volume));
    const visible=pieces.filter(g=>g.attributes.position.count);
    decal.geometry=visible.length?mergeGeometries(visible):new THREE.BufferGeometry();
    pieces.forEach(geometry=>geometry.dispose());
  }
  function refresh() {
    finishLanding();
    paint.forEach(m=>m.color.set(design.color));
    for(const [s,decal] of decals) if(!design.stickers.includes(s)) {
      caseDisplay.remove(decal); decal.geometry.dispose(); decal.material.dispose(); textures.get(s).dispose();
      decals.delete(s); textures.delete(s);
    }
    design.stickers.forEach(place);
    draw();
  }
  function moveSticker(event,s) {
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((event.clientX-rect.left)/rect.width*2-1,1-(event.clientY-rect.top)/rect.height*2),camera);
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
    finishLanding();
    drag=[e.clientX,e.clientY]; canvas.setPointerCapture(e.pointerId);
    if(selected()) moveSticker(e,selected());
  };
  canvas.onpointermove=e=>{
    if(!drag) return;
    if(selected()) moveSticker(e,selected());
    else {angle-=(e.clientX-drag[0])*.012; elevation=THREE.MathUtils.clamp(elevation+(e.clientY-drag[1])*.012,-1.45,1.45); draw();}
    drag=[e.clientX,e.clientY];
  };
  canvas.onpointerup=canvas.onpointercancel=()=>{drag=null;};
  const observer=new ResizeObserver(draw);
  observer.observe(canvas);
  function dispose() {
    disposed=true;cancelAnimationFrame(frame);backdrop?.dispose();key.shadow.dispose(); observer.disconnect(); removal.disconnect();
    world.traverse(o=>{if(o.isMesh){o.geometry.dispose(); [].concat(o.material).forEach(m=>{for(const t of Object.values(m)) if(t?.isTexture)t.dispose(); m.dispose();});}});
    environment.dispose();renderer.dispose();
  }
  const removal=new MutationObserver(()=>{if(!canvas.isConnected)dispose();});
  removal.observe(document.body,{subtree:true,childList:true});
  if(!canvas.isConnected){dispose();return;}
  refresh();
  land();
  return {refresh,resizeSticker(s){finishLanding();place(s);draw();},preview(){
    finishLanding();
    draw();
    const out=document.createElement('canvas');
    out.width=320; out.height=Math.round(320*canvas.height/canvas.width);
    const ctx=out.getContext('2d'); ctx.fillStyle='#242931'; ctx.fillRect(0,0,out.width,out.height);
    ctx.drawImage(canvas,0,0,out.width,out.height); return out.toDataURL('image/jpeg',.78);
  }};
}

function workbench(redraw){
  const bench=new THREE.Group();
  const steel=new THREE.MeshStandardMaterial({color:0x505c63,metalness:.65,roughness:.65});
  const loader=new THREE.TextureLoader();
  function woodTexture(file){
    const map=loader.load('assets/rr/dwood_'+file+'.webp',redraw);
    map.wrapS=map.wrapT=THREE.RepeatWrapping;
    map.repeat.set(2,1);
    return map;
  }
  const grain=woodTexture('diff');
  grain.colorSpace=THREE.SRGBColorSpace;
  const wood=new THREE.MeshStandardMaterial({map:grain,normalMap:woodTexture('nor'),roughnessMap:woodTexture('arm'),roughness:.9});
  const trim=new THREE.MeshStandardMaterial({color:0x27323a,metalness:.5,roughness:.68});
  function block(width,height,depth,x,y,z,material){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(width,height,depth),material);
    mesh.position.set(x,y,z);
    mesh.receiveShadow=true;
    bench.add(mesh);
  }
  // The top face of the wooden slab is the landing surface, y = 0.
  block(5.2,.13,2.68,0,-.065,0,wood);
  block(5.23,.035,2.71,0,-.1475,0,steel);
  block(5.1,.12,2.55,0,-.225,0,trim);
  for(const x of [-2.4,2.4])for(const z of [-1.22,1.22])
    block(.11,1.6,.11,x,-1.07,z,steel);
  return bench;
}
