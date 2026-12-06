import * as THREE from './vendor/three.module.js';

const FALLBACK_POSITIONS = [
  {x:.2,y:.24},{x:.79,y:.27},{x:.23,y:.76},{x:.78,y:.74}
];

/** A tactile, self-contained scene. Data and all readable UI stay in the DOM. */
export function createScene(container, {onSelect, onReady} = {}) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const compact = matchMedia('(max-width: 760px)').matches;
  const materials = new Set();
  const geometries = new Set();
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({alpha:true,antialias:!compact,powerPreference:'low-power'});
  } catch (error) {
    console.warn('知见地图：WebGL 场景不可用，已保留可访问的观点界面。',error);
    container.classList.add('is-fallback');
    onReady?.({fallback:true});
    return {select(){},setFilter(){},setTopic(){},reset(){},impulse(){},pause(){},dispose(){},getPositions:()=>FALLBACK_POSITIONS.map(p=>({...p}))};
  }

  const canvas=renderer.domElement;
  canvas.className='gravity-canvas';
  canvas.setAttribute('aria-hidden','true');
  Object.assign(canvas.style,{position:'absolute',inset:'0',width:'100%',height:'100%',display:'block',touchAction:'pan-y'});
  container.prepend(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio,compact?1.4:1.8));
  renderer.setClearColor(0x111711,0);
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.12;
  renderer.shadowMap.enabled=!compact;
  renderer.shadowMap.type=THREE.PCFShadowMap;

  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(33,1,.1,60);
  camera.position.set(0,1.3,11.7);
  camera.lookAt(0,0,0);
  const rig=new THREE.Group();
  rig.rotation.set(-.04,-.1,-.055);
  scene.add(rig);

  const material=(options)=>{const m=new THREE.MeshPhysicalMaterial(options);materials.add(m);return m;};
  const geometry=(g)=>{geometries.add(g);return g;};
  const mesh=(g,m,parent=rig)=>{const o=new THREE.Mesh(geometry(g),m);o.castShadow=true;o.receiveShadow=true;parent.add(o);return o;};
  const lime=material({color:0xd4e598,roughness:.38,metalness:.03,clearcoat:.65,clearcoatRoughness:.36,transmission:compact?0:.12,thickness:1.7,ior:1.35});
  const olive=material({color:0x64734a,roughness:.29,metalness:.6,clearcoat:.55});
  const coral=material({color:0xed825e,roughness:.27,metalness:.08,clearcoat:.8});
  const paper=material({color:0xf5f0d5,roughness:.72,metalness:0,clearcoat:.04});
  const dark=material({color:0x24372b,roughness:.24,metalness:.62,clearcoat:.6});
  const soft=material({color:0xb8c9a0,roughness:.43,metalness:.15});

  const hemi=new THREE.HemisphereLight(0xeaf5d4,0x18261a,2.2);scene.add(hemi);
  const key=new THREE.DirectionalLight(0xfaf5de,4.4);key.position.set(-4,6,6);key.castShadow=!compact;
  key.shadow.mapSize.set(2048,2048);key.shadow.bias=-.0002;key.shadow.normalBias=.035;
  key.shadow.camera.left=-5;key.shadow.camera.right=5;key.shadow.camera.top=5;key.shadow.camera.bottom=-5;key.shadow.camera.near=.5;key.shadow.camera.far=18;key.shadow.camera.updateProjectionMatrix();scene.add(key);
  const rim=new THREE.DirectionalLight(0xa6c887,2.1);rim.position.set(5,2,-3);scene.add(rim);
  const warm=new THREE.PointLight(0xf1ac8a,5,14,2);warm.position.set(4,-1,4);scene.add(warm);

  const core=mesh(new THREE.SphereGeometry(1.48,compact?40:72,compact?28:48),lime);
  core.position.set(0,.12,0);
  core.rotation.z=.2;
  const inner=mesh(new THREE.IcosahedronGeometry(.88,1),dark,core);inner.rotation.set(.4,.3,.2);inner.visible=!compact;inner.castShadow=false;
  // The solid orbit passes both in front of and behind the core.
  const orbit=mesh(new THREE.TorusGeometry(2.51,.032,8,compact?90:160),olive);
  orbit.rotation.set(1.03,.31,-.52);
  const orbitTwo=mesh(new THREE.TorusGeometry(2.92,.012,6,compact?90:160),soft);
  orbitTwo.rotation.set(.61,-.46,.63);
  const accentArc=mesh(new THREE.TorusGeometry(2.51,.062,10,64,.75),coral,orbit);
  accentArc.rotation.z=1.7;
  const coreBand=mesh(new THREE.TorusGeometry(1.5,.012,6,96),dark,core);
  coreBand.rotation.set(.7,.3,-.4);

  // Four distinctive, graspable objects stand for four independent viewpoints.
  const homes=[new THREE.Vector3(-2.35,1.55,.55),new THREE.Vector3(2.3,1.22,.45),new THREE.Vector3(-2.18,-1.48,.6),new THREE.Vector3(2.16,-1.48,.38)];
  const satellites=homes.map((home,index)=>{
    const group=new THREE.Group();group.position.copy(home);group.userData.index=index;rig.add(group);
    const state={group,home:home.clone(),target:home.clone(),velocity:new THREE.Vector3(),angle:index*.5,scale:1,filtered:false};
    if(index===0){
      for(let j=0;j<3;j++){
        const card=mesh(new THREE.BoxGeometry(.62,.78,.045),paper,group);
        card.position.set(j*.045,j*.035,j*.075);card.rotation.z=-.13+j*.075;
      }
      for(let j=0;j<3;j++){
        const rule=mesh(new THREE.BoxGeometry(j===2?.24:.39,.012,.008),olive,group);rule.position.set(.085,-.03+j*.13,.195);
      }
      group.rotation.set(.1,-.4,-.22);
    }else if(index===1){
      mesh(new THREE.SphereGeometry(.41,compact?24:40,compact?16:28),coral,group);
      const ring=mesh(new THREE.TorusGeometry(.51,.027,8,48),paper,group);ring.rotation.set(.8,.2,-.4);
    }else if(index===2){
      mesh(new THREE.OctahedronGeometry(.48,0),dark,group);
      const ring=mesh(new THREE.TorusGeometry(.5,.026,8,48),lime,group);ring.rotation.set(.4,.6,.3);
      group.rotation.set(.25,.35,.25);
    }else{
      const loop=mesh(new THREE.TorusGeometry(.32,.11,compact?12:20,compact?32:56),paper,group);
      loop.rotation.set(.4,-.4,-.3);
      const bar=mesh(new THREE.CylinderGeometry(.055,.055,.83,12),coral,group);bar.rotation.z=.55;
    }
    group.traverse(o=>{o.userData.index=index;});
    return state;
  });
  // Hairline orbits describe relationships, so a thick jagged shadow would
  // overstate them. Only solid bodies cast contact shadows onto the instrument.
  rig.traverse(o=>{if(o.isMesh&&o.geometry.type==='TorusGeometry')o.castShadow=false;});

  const tetherMaterial=new THREE.LineBasicMaterial({color:0x718265,transparent:true,opacity:.42});materials.add(tetherMaterial);
  const tethers=satellites.map(()=>{
    const g=geometry(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3()]));
    const line=new THREE.Line(g,tetherMaterial);rig.add(line);return line;
  });
  const shadow=mesh(new THREE.CircleGeometry(3.8,64),new THREE.ShadowMaterial({opacity:.21}),scene);materials.add(shadow.material);
  shadow.rotation.x=-Math.PI/2;shadow.position.set(0,-2.28,0);shadow.castShadow=false;

  const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),plane=new THREE.Plane(),planeHit=new THREE.Vector3();
  const tmp=new THREE.Vector3(),world=new THREE.Vector3(),cameraNormal=new THREE.Vector3();
  const rotation={x:-.04,y:-.1,vx:0,vy:0};
  let disposed=false,paused=false,frame=0,then=0,elapsed=0,selected=-1,hovered=-1,gesture=null,filter=null,burst=0;
  let width=1,height=1,lastVisible=!document.hidden,contextLost=false;

  function resize(){
    if(disposed)return;
    width=Math.max(1,container.clientWidth);height=Math.max(1,container.clientHeight);
    camera.aspect=width/height;
    // Keep all four objects inside the stage in narrow portrait containers.
    camera.position.z=camera.aspect<1?11.7/camera.aspect:11.7;
    camera.updateProjectionMatrix();renderer.setPixelRatio(Math.min(devicePixelRatio,matchMedia('(max-width: 760px)').matches?1.4:1.8));renderer.setSize(width,height,false);
    paint();
  }
  function locate(event){const r=canvas.getBoundingClientRect();pointer.set(((event.clientX-r.left)/r.width)*2-1,-((event.clientY-r.top)/r.height)*2+1);raycaster.setFromCamera(pointer,camera);}
  function pick(event){locate(event);const hit=raycaster.intersectObjects(satellites.map(s=>s.group),true).find(h=>h.object.userData.index!==undefined);return hit?hit.object.userData.index:-1;}
  function onDown(event){
    if(event.button!==0||disposed||gesture||event.isPrimary===false)return;
    const index=pick(event),now=performance.now();
    gesture={id:event.pointerId,index,startX:event.clientX,startY:event.clientY,x:event.clientX,y:event.clientY,time:now,started:now,moved:false};
    if(index>=0){camera.getWorldDirection(cameraNormal);satellites[index].group.getWorldPosition(world);plane.setFromNormalAndCoplanarPoint(cameraNormal,world);satellites[index].velocity.set(0,0,0);}
    canvas.setPointerCapture(event.pointerId);canvas.style.cursor='grabbing';wake();
  }
  function onMove(event){
    if(!gesture){if(event.pointerType==='touch')return;hovered=pick(event);canvas.style.cursor='grab';wake();return;}
    if(gesture.id!==event.pointerId)return;
    const dx=event.clientX-gesture.x,dy=event.clientY-gesture.y,now=performance.now();
    const travelX=event.clientX-gesture.startX,travelY=event.clientY-gesture.startY;
    // A vertical touch gesture belongs to the page. Horizontal gestures rotate
    // the instrument; pointercancel also releases a native scrolling gesture.
    if(event.pointerType==='touch'&&Math.abs(travelY)>10&&Math.abs(travelY)>Math.abs(travelX)*1.2){onCancel(event);return;}
    gesture.moved ||= Math.hypot(event.clientX-gesture.startX,event.clientY-gesture.startY)>6;
    const dt=Math.max(.008,Math.min(.04,(now-gesture.time)/1000));
    if(gesture.index>=0){
      const s=satellites[gesture.index];locate(event);
      if(raycaster.ray.intersectPlane(plane,planeHit)){
        rig.worldToLocal(planeHit);planeHit.x=THREE.MathUtils.clamp(planeHit.x,-3.2,3.2);planeHit.y=THREE.MathUtils.clamp(planeHit.y,-2.2,2.2);
        tmp.copy(planeHit).sub(s.group.position).divideScalar(dt);s.velocity.lerp(tmp,.5);s.group.position.copy(planeHit);
      }
    }else{
      rotation.y+=dx*.004;rotation.x+=dy*.003;rotation.vy=dx*.0008/dt;rotation.vx=dy*.0005/dt;
      rotation.x=THREE.MathUtils.clamp(rotation.x,-.42,.42);
    }
    gesture.x=event.clientX;gesture.y=event.clientY;gesture.time=now;wake();
  }
  function onUp(event){
    if(!gesture||gesture.id!==event.pointerId)return;
    const g=gesture;gesture=null;
    if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
    canvas.style.cursor='grab';
    const isClick=!g.moved&&performance.now()-g.started<550;
    if(g.index>=0){
      const s=satellites[g.index];s.target.copy(s.home);
      if(reduced.matches){s.velocity.set(0,0,0);s.group.position.copy(s.home);}
      if(isClick){select(g.index);onSelect?.(g.index);}
    }else if(isClick)impulse();
    if(reduced.matches){rotation.x=-.04;rotation.y=-.1;rotation.vx=0;rotation.vy=0;}
    wake();
  }
  function onCancel(event){
    if(!gesture||gesture.id!==event.pointerId)return;
    const index=gesture.index;gesture=null;
    if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
    if(index>=0){const s=satellites[index];s.target.copy(s.home);s.velocity.set(0,0,0);if(reduced.matches)s.group.position.copy(s.home);}
    if(reduced.matches){rotation.x=-.04;rotation.y=-.1;rotation.vx=0;rotation.vy=0;}
    canvas.style.cursor='grab';wake();
  }
  function onLeave(){if(!gesture){hovered=-1;wake();}}
  function update(dt){
    const quiet=reduced.matches||paused;
    if(!quiet)elapsed+=dt;
    if(!gesture){
      rotation.x+=rotation.vx*dt;rotation.y+=rotation.vy*dt;
      rotation.vx*=Math.exp(-6*dt);rotation.vy*=Math.exp(-6*dt);
      rotation.x+=( -.04-rotation.x)*Math.min(1,dt*(quiet?6:1.6));
      rotation.y+=( -.1-rotation.y)*Math.min(1,dt*(quiet?6:.8));
    }
    rig.rotation.x=rotation.x+(quiet?0:Math.sin(elapsed*.28)*.025);
    rig.rotation.y=rotation.y+(quiet?0:Math.cos(elapsed*.24)*.025);
    burst*=Math.exp(-5*dt);
    core.scale.setScalar(1+burst*.026);
    if(!quiet){core.rotation.y=elapsed*.025;orbitTwo.rotation.z=.63+Math.sin(elapsed*.13)*.025;}
    satellites.forEach((s,i)=>{
      const held=gesture?.index===i;
      if(!held){
        const bob=quiet?0:Math.sin(elapsed*.7+i*1.7)*.065;
        s.target.copy(s.home);s.target.y+=bob;
        tmp.copy(s.target).sub(s.group.position).multiplyScalar(44);s.velocity.addScaledVector(tmp,dt);s.velocity.multiplyScalar(Math.exp(-8.5*dt));
        s.velocity.clampLength(0,11);s.group.position.addScaledVector(s.velocity,dt);
      }
      const desired=(selected===i?1.16:hovered===i?1.09:1)*(s.filtered?.78:1);
      if(quiet)s.scale=desired;else s.scale+=(desired-s.scale)*Math.min(1,dt*12);s.group.scale.setScalar(s.scale);
      if(!quiet&&!held)s.group.rotation.y+=(Math.sin(elapsed*.45+i)*.07-s.group.rotation.y)*dt*.5;
      const attr=tethers[i].geometry.attributes.position;
      attr.setXYZ(0,s.group.position.x,s.group.position.y,s.group.position.z);
      const end=s.group.position.clone().normalize().multiplyScalar(1.51);attr.setXYZ(1,end.x,end.y+.12,end.z);
      attr.needsUpdate=true;tethers[i].geometry.computeBoundingSphere();
      tethers[i].visible=!s.filtered;
    });
  }
  function paint(){if(disposed||contextLost)return;scene.updateMatrixWorld();renderer.render(scene,camera);}
  function tick(now){
    frame=0;if(disposed||document.hidden||contextLost)return;
    const dt=then?Math.min(.033,(now-then)/1000):.016;then=now;
    update(dt);paint();
    const settling=!!gesture||satellites.some(s=>s.velocity.lengthSq()>.0001||s.group.position.distanceToSquared(s.target)>.0001)||Math.abs(rotation.vx)+Math.abs(rotation.vy)>.002||Math.abs(rotation.x+.04)+Math.abs(rotation.y+.1)>.0005||burst>.005;
    if((!reduced.matches&&!paused)||settling)frame=requestAnimationFrame(tick);
  }
  function wake(){if(disposed||document.hidden||contextLost)return;if(!frame){then=0;frame=requestAnimationFrame(tick);}}
  function select(index){selected=Number.isInteger(index)&&index>=0&&index<4?index:-1;wake();}
  function setFilter(indices){filter=Array.isArray(indices)?new Set(indices):null;satellites.forEach((s,i)=>s.filtered=filter?!filter.has(i):false);wake();}
  function setTopic(id){
    const code=String(id||'').split('').reduce((s,c)=>s+c.charCodeAt(0),0);
    coreBand.rotation.z=-.4+(code%4)*.21;
    orbit.rotation.z=-.52+(code%3)*.17;
    reset();if(!reduced.matches&&!paused)impulse();
  }
  function reset(){rotation.x=-.04;rotation.y=-.1;rotation.vx=0;rotation.vy=0;satellites.forEach(s=>{s.target.copy(s.home);s.velocity.set(0,0,0);if(reduced.matches)s.group.position.copy(s.home);});wake();}
  function impulse(){if(reduced.matches){paint();return;}burst=1;satellites.forEach((s,i)=>{tmp.copy(s.home).normalize().multiplyScalar(3.1);s.velocity.add(tmp);s.velocity.z+=(i%2?1:-1)*1.2;});rotation.vy=.3;wake();}
  // pause stops idle motion, never the renderer's response to direct actions.
  function pause(value){paused=!!value;cancelAnimationFrame(frame);frame=0;wake();}
  function getPositions(){if(disposed||contextLost)return FALLBACK_POSITIONS.map(p=>({...p}));scene.updateMatrixWorld();return satellites.map(s=>{s.group.getWorldPosition(world);world.project(camera);return{x:(world.x+1)/2,y:(1-world.y)/2};});}
  function visibility(){const visible=!document.hidden;if(visible&&!lastVisible)wake();lastVisible=visible;}
  function loseContext(event){event.preventDefault();contextLost=true;cancelAnimationFrame(frame);frame=0;container.classList.add('is-fallback');console.warn('知见地图：WebGL 上下文丢失，已切换到可访问的观点界面。');}
  function restoreContext(){contextLost=false;container.classList.remove('is-fallback');resize();wake();}
  function dispose(){
    if(disposed)return;disposed=true;cancelAnimationFrame(frame);observer.disconnect();
    canvas.removeEventListener('pointerdown',onDown);canvas.removeEventListener('pointermove',onMove);canvas.removeEventListener('pointerup',onUp);canvas.removeEventListener('pointercancel',onCancel);
    canvas.removeEventListener('pointerleave',onLeave);
    canvas.removeEventListener('webglcontextlost',loseContext);canvas.removeEventListener('webglcontextrestored',restoreContext);
    document.removeEventListener('visibilitychange',visibility);reduced.removeEventListener('change',wake);
    if(gesture&&canvas.hasPointerCapture(gesture.id))canvas.releasePointerCapture(gesture.id);gesture=null;
    geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());key.shadow.map?.dispose();key.shadow.mapPass?.dispose();renderer.dispose();canvas.remove();
  }
  canvas.addEventListener('pointerdown',onDown);canvas.addEventListener('pointermove',onMove);canvas.addEventListener('pointerup',onUp);canvas.addEventListener('pointercancel',onCancel);
  canvas.addEventListener('pointerleave',onLeave);
  canvas.addEventListener('webglcontextlost',loseContext);canvas.addEventListener('webglcontextrestored',restoreContext);
  document.addEventListener('visibilitychange',visibility);reduced.addEventListener('change',wake);
  const observer=new ResizeObserver(resize);observer.observe(container);
  update(.016);resize();wake();onReady?.({fallback:false});
  return {select,setFilter,setTopic,reset,impulse,pause,dispose,getPositions};
}
