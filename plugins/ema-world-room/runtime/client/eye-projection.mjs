// Only A sees the room. B and C reproject its surviving samples, never the
// scene behind them. B adds the resident's own skin in an isolated pass.
// All maps here are frame-local; no history, network, or player camera.
const W = 448, H = 288, N = W * H;
const ids = [null, "visitor", "desk", "sofa", "bed", "shelf", "table", "window",
  "cup0", "cup1", "book0", "book1", "phone0", "phone1", "self"];
const SELF = ids.indexOf("self"), ROOM = ids.length;
const props = new Map([
  ["HD0.tea.mug0", 8], ["HD0.tea.mug1", 9],
  ["personal.book.0", 10], ["personal.book.1", 11],
  ["HD0.hand.phone", 12], ["bedside-phone", 13],
  ["HD0.sofa", 3], ["daily.quilt", 4], ["HD0.drapery", 7],
]);

// The room exporter batches geometry by material. Only classify the actual
// world-space samples of those batches, never a volume or projected centre.
function station(x, y, z) {
  if (y < .07 || y > 2.38) return 0;
  if ((x > 5.57 && x < 5.81 && z >= 0 && z < 4.39) ||
      (x > .02 && x < 5.56 && z >= -.02 && z < .133)) return 7;
  if (x > .012 && x < .38 && z >= 3 && z < 3.78 && y < 1.9) return 5;
  if (x > 2.15 && x < 3.06 && z > 1.03 && z < 2.97 && y < .82) return 3;
  if (x > 3.95 && x < 5.57 && z > 2.29 && z < 4.36 && y < .98) return 4;
  if (x > 1.18 && x < 1.72 && z > 1.54 && z < 2.46 && y < .61) return 6;
  if (x > 3.28 && x < 4.95 && z > .135 && z < .8 && y < .76) return 2;
  return 0;
}

function read(r, target) {
  const a = new Uint8Array(N * 4);
  r.readRenderTargetPixels(target, 0, 0, W, H, a);
  if (r.getContext().isContextLost() || !a.some(Boolean)) throw Error("unavailable");
  return a;
}

// A second, same-camera draw only labels fragments whose hardware depth
// matches A, including its masks, skinning and cutouts. Store camera-space
// depth at 1/4096 m; no coordinates or depth buffer leave this function.
function evidence({ T, env, camera, buffer, pair, set }, target, materials, anchors) {
  const { r, scene } = env;
  function material(id) {
    if (!materials[id]) {
      const m = new T.MeshBasicMaterial({ side:T.DoubleSide, fog:false, toneMapped:false });
      m.onBeforeCompile = shader => {
        shader.uniforms.visibleDepth = { value:buffer.depthTexture };
        shader.uniforms.logical = { value:id };
        shader.fragmentShader = `
          uniform highp sampler2D visibleDepth;
          uniform float logical;
          void main() {
            float z = texelFetch(visibleDepth, ivec2(gl_FragCoord.xy), 0).r;
            if (z >= 1.0 || abs(z - gl_FragCoord.z) > 0.00000012) discard;
            float d = min(65535., floor(4096. / gl_FragCoord.w + 0.5));
            gl_FragColor = vec4(logical, floor(d / 256.), mod(d, 256.), 255.) / 255.;
          }`;
      };
      materials[id] = m;
    }
    return materials[id];
  }
  function label(o, id = 0) {
    if (!o.visible) return;
    if (o === pair[0].base) id = 1;
    else if (o === env.hd0.all) id = ROOM;
    else if (props.has(o.name)) {
      id = props.get(o.name);
      anchors[id] = o;
    }
    if (o.material) {
      if (!o.isMesh || ![].concat(o.material).some(m => m.visible && m.depthWrite))
        set(o, "visible", false);
      else set(o, "material", material(id));
    }
    for (const child of o.children) label(child, id);
  }
  label(scene);
  r.setRenderTarget(target);
  r.render(scene, camera);
  return read(r, target);
}

function shoulder(T, a) {
  const narrow = a.fov < 50;
  const cam = new T.PerspectiveCamera(narrow ? 34 : 47, W / H, .014, 8);
  cam.position.set(narrow ? .40 : .326, .13, narrow ? .40 : .48).applyMatrix4(a.matrixWorld);
  cam.up.set(0, 1, 0).applyQuaternion(a.quaternion);
  cam.lookAt(new T.Vector3(narrow ? .035 : .04, -.032, narrow ? -.40 : -.82).applyMatrix4(a.matrixWorld));
  cam.updateMatrixWorld(true);
  return cam;
}

function selfOnly({ env, set, pair }, target, cam) {
  const { scene, r } = env;
  // Self was invisible for the two room passes. Remove every other draw
  // (including all carried props) before restoring that protected root.
  scene.traverseVisible(o => { if (o.material) set(o, "visible", false); });
  set(pair[1].base, "visible", true);
  r.setRenderTarget(target);
  r.render(scene, cam);
  return read(r, target);
}

function panel() {
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d"), pixels = ctx.createImageData(W,H);
  const z = new Float32Array(N).fill(Infinity), mask = new Uint8Array(N);
  const bg=[23,31,46,255];
  for (let i=0; i<N; i++) pixels.data.set(bg, 4*i);
  function plot(i, color, offset, tag) {
    const k = 4*i;
    pixels.data[k] = color[offset];
    pixels.data[k+1] = color[offset+1];
    pixels.data[k+2] = color[offset+2];
    mask[i] = tag;
  }
  function paint(x, y, depth, color, offset, tag, span=1) {
    const u = Math.floor(x), v = Math.floor(y);
    if (u < 0 || u >= W-1 || v < 0 || v >= H-1) return;
    const k = u + v*W;
    for (let row=k; row<=Math.min(k+span*W,N-2); row+=W) for (let i=row; i<=row+1; i++) {
      if (depth >= z[i]) continue;
      z[i] = depth;
      plot(i, color, offset, tag);
    }
  }
  return { canvas, ctx, mask, pixels, plot, paint };
}

// Scale the local plan to the surfaces in sight. At a desk, a fixed
// apartment-wide scale would compress the keyboard to a handful of pixels.
function planScale(visible) {
  const depths=[];
  for (let i=0; i<visible.length; i+=64) {
    const d=(visible[i+1]*256+visible[i+2])/4096;
    if (d>0 && d<3.8) depths.push(d);
  }
  depths.sort((a,b)=>a-b);
  const range=depths[Math.floor(depths.length*.89)] ?? 2.35;
  return Math.min(285, Math.max(74, 221/range));
}

function reproject(T, a, b, rgb, visible, own) {
  const A=panel(), B=panel(), C=panel();
  const world = new T.Vector3(), ray = new T.Vector3();
  const heading = a.getWorldDirection(new T.Vector3());
  heading.y=0; heading.normalize();
  const right = new T.Vector3(-heading.z, 0, heading.x);
  const flat = new T.Vector3();
  const mx = a.projectionMatrix.elements[0], my = a.projectionMatrix.elements[5];
  const bx = b.projectionMatrix.elements[0], by = b.projectionMatrix.elements[5];
  const scale = planScale(visible);
  let last = new Float32Array(W), row = new Float32Array(W);
  for (let y=0; y<H; y++) for (let x=0; x<W; x++) {
    const i=y*W+x, k=4*((H-1-y)*W+x);
    if (!x) { const temp=last; last=row; row=temp; }
    row[x]=NaN;
    let tag=visible[k];
    const depth=(visible[k+1]*256+visible[k+2])/4096;
    if (depth>0) {
      world.set(((x+.5)*2/W-1)*depth/mx, (1-(y+.5)*2/H)*depth/my, -depth)
        .applyMatrix4(a.matrixWorld);
      if (tag===ROOM) tag=station(world.x,world.y,-world.z);
      ray.copy(world).applyMatrix4(b.matrixWorldInverse);
      if (ray.z<-.01)
        B.paint((1-bx*ray.x/ray.z)*W/2, (1+by*ray.y/ray.z)*H/2, -ray.z, rgb,k,tag);
      // Orthographic plan looking straight down. Only the local window of
      // A's physical depth samples survives. Unknown space remains blank.
      flat.copy(world).sub(a.position);
      const forward=flat.dot(heading);
      if (forward>0 && forward<3.6) {
        // A desk viewed nearly edge-on can span several plan pixels per
        // observed row. Join neighbouring samples of the same surface only.
        const v=H-32-(forward+.16*flat.y)*scale;
        const gap=Math.round(v-last[x]);
        const span=gap>1 && gap<=7 && A.mask[i-W]===tag ? gap : 1;
        C.paint(W/2+flat.dot(right)*scale, v-span+1,
          -world.y+.16*forward,rgb,k,tag,span);
        row[x]=v;
      }
    }
    A.plot(i,rgb,k,tag);
  }
  for (let y=0; y<H; y++) for (let x=0; x<W; x++) {
    const k=4*((H-1-y)*W+x);
    if (own[k+3]>=128) B.plot(y*W+x,own,k,SELF);
  }
  for (const p of [A,B,C]) p.ctx.putImageData(p.pixels,0,0);
  // Proprioceptive heading, not a guessed floor plan.
  const g=C.ctx;
  g.strokeStyle="rgba(170,191,222,.28)";
  g.setLineDash([2,6]);
  for (let x=W/2, y=H-32, i=-8;i<=8;i++) {
    const delta=i*scale*.25;
    g.beginPath(); g.moveTo(x+delta,0);g.lineTo(x+delta,y);
    g.moveTo(0,y+delta);g.lineTo(W,y+delta);g.stroke();
  }
  for (let n=1;n<=6;n++) {
    g.beginPath(); g.arc(W/2,H-32,.5*scale*n,Math.PI,2*Math.PI); g.stroke();
  }
  g.fillStyle="#f3cb8b";
  g.beginPath(); g.moveTo(W/2,H-48); g.lineTo(W/2+12,H-22);
  g.lineTo(W/2,H-27); g.lineTo(W/2-12,H-22); g.closePath(); g.fill();
  return [A,B,C];
}

function boxes(p, view, allow) {
  const bounds = new Map();
  for (let i=0; i<N; i++) {
    const tag=p.mask[i];
    if (!ids[tag] || (tag!==SELF && allow && !allow.has(tag))) continue;
    const x=i%W,y=(i/W)|0;
    if (!bounds.has(tag)) bounds.set(tag,{ l:x,t:y,r:x+1,b:y+1,n:0 });
    const b=bounds.get(tag);
    b.l=Math.min(b.l,x); b.r=Math.max(b.r,x+1);
    b.t=Math.min(b.t,y); b.b=Math.max(b.b,y+1); b.n++;
  }
  for (const [tag,b] of bounds)
    if (b.n < (tag>=8?14:60) || b.r-b.l<3 || b.b-b.t<3) bounds.delete(tag);
  if (view==="C") bounds.set(SELF,{ l:W/2-12,t:H-48,r:W/2+12,b:H-22 });
  return bounds;
}

function closeUp(a, focus, front) {
  const tag=ids.indexOf(focus), box=front.get(tag);
  if (!box || tag===SELF) return null;
  const factor=Math.max(1.72, Math.min(3.8, W/((box.r-box.l)*1.16), H/((box.b-box.t)*1.16)));
  const w=W/factor, h=H/factor;
  const cx=(box.l+box.r)/2, cy=box.t+(box.b-box.t)*(tag===1 ? .36 : .5);
  // Cropping a frame or a heavily occluded object about its empty centre
  // would lose the requested subject. Snap to its nearest surviving pixel.
  let best=Infinity, px, py;
  for (let i=0; i<N; i++) if (a.mask[i]===tag) {
    const x=i%W,y=(i/W)|0, d=(x-cx)**2+(y-cy)**2;
    if (d<best) {best=d;px=x;py=y;}
  }
  const x=Math.max(0,Math.min(W-w,px-w/2));
  const y=Math.max(0,Math.min(H-h,py-h/2));
  const d=panel();
  d.ctx.drawImage(a.canvas,x,y,w,h,0,0,W,H);
  for (let v=0;v<H;v++) for (let u=0;u<W;u++)
    d.mask[v*W+u]=a.mask[Math.floor(y+(v+.5)*h/H)*W+Math.floor(x+(u+.5)*w/W)];
  return d;
}

function holding({ T, s, rig }, anchors, tag, seen) {
  let slot, side;
  if (tag===12 && s.itemTrip?.hand==="phone" && s.itemTrip?.claim?.phase==="use") slot=0;
  if (tag===13) { slot=1; side="left"; }
  if (tag===8 || tag===9) {
    const i=tag-8, t=s.tea;
    if (t?.phase==="carry") slot=t.maker;
    if (t?.phase==="sip" && t.drink?.includes(t.cups?.[i]?.owner)) slot=t.cups[i].owner;
    side=i ? "right" : "left";
  }
  if (tag===10 || tag===11) {
    const j=tag-10, a=s.activities?.actors?.[j];
    if (a?.book && !a.bookRest && !s.activities.flow && !s.house?.affection && !s.activities.shared)
      slot=j;
  }
  if (slot!==0 && slot!==1 || !seen.has(slot?SELF:1) || !anchors[tag]) return;
  const at=anchors[tag].getWorldPosition(new T.Vector3());
  const bones=rig.actors[slot].B;
  const dist=key=>bones[key].getWorldPosition(new T.Vector3()).distanceTo(at);
  const l=dist("HandL"),r=dist("HandR");
  if ((side==="left"?l:side==="right"?r:Math.max(l,r)) > (tag===10 || tag===11 ? .17 : .10)) return;
  return {heldBy:slot?"self":"visitor",...(side?{hand:side}:{})};
}

function compose(input, anchors, panels) {
  const [a,b,c]=panels, front=boxes(a,"A");
  const d=closeUp(a,input.ticket.focus,front), marks=[];
  const result=document.createElement("canvas");
  result.width=W*2; result.height=H*2;
  const ctx=result.getContext("2d");
  ctx.fillStyle="#171f2e"; ctx.fillRect(0,0,W*2,H*2);
  for (const [index,p] of [a,b,c,d].entries()) {
    if (!p) continue;
    const view="ABCD"[index], seen=index?boxes(p,view,front):front;
    if (view==="D" && !seen.has(ids.indexOf(input.ticket.focus))) continue;
    ctx.drawImage(p.canvas,(index%2)*W,(index>>1)*H);
    for (const [tag,{l,t,r,b}] of seen) {
      const box=[l/W,t/H,r/W,b/H].map(v=>Math.round(v*1000));
      marks.push({view,id:ids[tag],box,...holding(input,anchors,tag,seen)});
    }
  }
  for (const quality of [.87,.75,.62,.48,.34]) {
    const image=result.toDataURL("image/jpeg",quality);
    if (image.startsWith("data:image/jpeg;base64,") && image.length<=180000) return {image,marks};
  }
  throw Error("unavailable");
}

export function mosaic(input) {
  const { T, env, camera, buffer, set }=input, {r,scene}=env;
  const rgb=read(r,buffer), b=shoulder(T,camera);
  const tags=new T.WebGLRenderTarget(W,H), own=new T.WebGLRenderTarget(W,H,{colorSpace:T.SRGBColorSpace});
  const clear=r.getClearColor(new T.Color()), alpha=r.getClearAlpha();
  const materials=[],anchors=[];
  try {
    set(scene,"background",null);
    r.setClearColor(0,0);
    const visible=evidence(input,tags,materials,anchors);
    const skin=selfOnly(input,own,b);
    return compose(input,anchors,reproject(T,camera,b,rgb,visible,skin));
  } finally {
    r.setClearColor(clear,alpha);
    for (const m of materials) m?.dispose();
    tags.dispose(); own.dispose();
  }
}
