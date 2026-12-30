'use strict'
const $ = id => document.getElementById(id)
const canvas = $('scope'), ctx = canvas.getContext('2d')
const colors = {alt_ground:'#a3aeb5',alt_low:'#6ce5a9',alt_mid:'#57d5fa',alt_high:'#799dff',alt_cruise:'#de93ff',alt_unknown:'#ffffff'}
const gold='#edc582', rad=Math.PI/180
let yaw=-.28, pitch=.91, radius=100, targets=[], drag, tilesOn=false
let state={rows:[],points:[]}, selected='', follow=false
const preferences=JSON.parse(localStorage.royalDisplay||'{}')
const options=Object.assign({runways:true,predict:true,heat:true,rings:true,labels:true,trail:true,legendBtn:true,toggleList:innerWidth>620,tilt:true},preferences)
const valid=a=>Number.isFinite(a.lat) && Number.isFinite(a.lon) && Math.abs(a.lat)<=90 && Math.abs(a.lon)<=180 && (a.seen_pos??a.seen??Infinity)<60
const altitude=a=>a.alt_baro??a.altitude
const call=a=>a.flight?.trim()||a.hex.toUpperCase()
const plane = new Path2D('M0 -13Q2 -12 2 -4L12 3L12 5L2 2L1.5 8L5 11L5 12L0 11L-5 12L-5 11L-1.5 8L-2 2L-12 5L-12 3L-2 -4Q-2 -12 0 -13')
function line(points,color,width=1){
  ctx.beginPath()
  points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y))
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke()
}
function label(text,x,y,color,size=11){
  ctx.font='bold '+size+'px monospace';ctx.textAlign='center'
  ctx.strokeStyle='#080e14';ctx.lineWidth=3;ctx.strokeText(text,x,y)
  ctx.fillStyle=color;ctx.fillText(text,x,y)
}
function mercator(lat){return Math.asinh(Math.tan(Math.max(-85,Math.min(85,lat))*rad))}
let currentTilt=0
function draw(){
  if(tilesOn){drawGlobe();return}
  if($('view').hidden)return
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio,2)
  if(!w||!h)return
  canvas.width=w*dpr;canvas.height=h*dpr;ctx.scale(dpr,dpr)
  const focus=state.rows.find(a=>a.hex===selected&&valid(a))
  const [lat,lon]=follow&&focus?[focus.lat,focus.lon]:fittedSite()||state.center||[43.6777,-79.6248]
  const k=6371.0088*Math.cos(Math.min(85,Math.abs(lat))*rad),scale=Math.min(w*.435,h*(options.tilt?.54:.405))/radius
  const cx=w/2,cy=h*(options.tilt?.56:.52),dist=Math.max(w,h)*1.55
  currentTilt=options.tilt?pitch:0
  const c=Math.cos(currentTilt),s=Math.sin(currentTilt),a=options.tilt?yaw:0,u=Math.cos(a),v=Math.sin(a)
  function project(x,y,z=0){
    const side=(x*u-y*v)*scale,depth=(x*v+y*u)*scale
    const height=z*.0003048*scale*Math.min(3,radius/40)
    const f=dist/Math.max(dist*.25,dist-depth*s-height*c)
    return [cx+side*f,cy+(depth*c-height*s)*f]
  }
  const xy=(la,lo)=>[k*((lo-lon+540)%360-180)*rad,k*(mercator(lat)-mercator(la))]
  const circle=(r,start=0,end=360)=>Array.from({length:121},(_,i)=>{
    let b=(start+(end-start)*i/120)*rad
    return project(r*Math.sin(b),-r*Math.cos(b))
  })
  if(!tilesOn){
    for(let i=-15;i<=15;i++){
      let x=i*radius/8
      line([project(x,-radius*2),project(x,radius*2)],'#20344077')
      line([project(-radius*2,x),project(radius*2,x)],'#20344077')
    }
    // Schematic reference shoreline for the built-in Toronto area view.
    const shore=[[43.96,-78.1],[43.87,-78.8],[43.81,-79.12],[43.68,-79.27],[43.64,-79.37],[43.63,-79.47],[43.55,-79.58],[43.47,-79.65],[43.32,-79.79],[43.28,-79.78],[43.23,-79.69],[43.18,-79.3],[43.26,-79.07],[43.32,-78.4]]
    if(Math.abs(lat-43.6)<4&&Math.abs(lon+79)<6){
      line(shore.map(p=>project(...xy(...p))),'#32586a',1.5)
      ctx.fillStyle='#13364c80';ctx.fill()
      for(const [name,la,lo] of [['TORONTO',43.65,-79.38],['HAMILTON',43.25,-79.87],['MILTON',43.52,-79.89],['BARRIE',44.39,-79.69],['OSHAWA',43.9,-78.86],['KITCHENER',43.45,-80.49],['LAKE ONTARIO',43.54,-79.04]]){
        if(radius<230)label(name,...project(...xy(la,lo)),'#6c8998',10)
      }
    }
  }
  if(options.heat)drawRadarHeat(xy,project,circle)
  for(let r of [.25,.5,.75,1]){
    line(circle(r*radius),r===1?'#b89659':'#466270a0')
    const [x,y]=project(r*radius,0);label(r*radius+' km',x,y-5,'#acc0ca',10)
  }
  for(let i=0;i<360;i+=5){
    let b=i*rad
    const p=t=>project(radius*t*Math.sin(b),-radius*t*Math.cos(b))
    line([p(i%45?.98:0),p(1)],i%45?'#bc9c64':'#697b8655')
    if(i%90===0)label('NESW'[i/90],...p(1.045),gold,13)
  }
  if(state.center){
    const [x,y]=project(...xy(...state.center))
    if(state.code==='My location')ctx.drawImage(radarSymbol(),x-17,y-17,34,34)
    else{
      line([[x-7,y],[x+7,y]],gold,2);line([[x,y-7],[x,y+7]],gold,2)
      label(state.code,x,y+20,gold,12)
    }
  }
  if(options.runways&&state.field)for(const e of state.field.ends){
    const point=p=>project(...xy(...p))
    if(Math.hypot(...xy(...e.threshold))>radius)continue
    line([point(e.threshold),point(e.far)],'#fff',3)
    ctx.setLineDash([4,6]);line([point(e.approach),point(e.threshold)],gold);ctx.setLineDash([])
    if(radius<50)label(e.name,...point(e.threshold),gold)
  }
  if(options.trail && focus && state.trackId===selected){
    let last
    for(const [t,la,lo,col,z] of state.points){
      const [x,y]=xy(la,lo),p=project(x,y,z)
      if(Math.hypot(x,y)>radius){last=null;continue}
      if(last&&t-last.t<=60&&Math.hypot(x-last.x,y-last.y)<=t-last.t)line([last.p,p],colors[col],2)
      last={x,y,p,t}
    }
  }
  if(options.predict&&focus?.prediction?.points){
    ctx.save();ctx.setLineDash([5,5])
    let prev
    for(const [t,la,lo,z] of focus.prediction.points){
      const [x,y]=xy(la,lo),p=project(x,y,z||0)
      if(Math.hypot(x,y)>radius)break
      if(prev){line([prev,p],gold,1.5);label('+'+t+'s',p[0],p[1],gold,10)}
      prev=p
    }
    ctx.restore()
  }
  targets=[]
  for(const row of filtered().filter(valid)){
    const [x,y]=xy(row.lat,row.lon)
    if(Math.hypot(x,y)>radius)continue
    const z=Number(altitude(row))||0,col=colors[row.color],active=row.hex===selected
    const p=project(x,y,z),base=project(x,y)
    if(options.tilt){
      line([base,p],active?gold:col+'65',active?1.8:1)
      ctx.fillStyle=col;ctx.beginPath();ctx.arc(...base,2,0,7);ctx.fill()
    }
    targets.push({row,p,col,active})
  }
  const occupied=[]
  targets.sort((a,b)=>Number(b.active)-Number(a.active))
  for(const {row,p:[x,y],col,active} of targets){
    ctx.save();ctx.translate(x,y);ctx.fillStyle=col
    const detail=row.details||{}
    if(detail.tier>=2){ctx.strokeStyle=tierColor(detail);ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,17,0,7);ctx.stroke()}
    if(detail.livery)label('◆',16,-12,gold,15)
    if(active){ctx.beginPath();ctx.arc(0,0,19,0,7);ctx.strokeStyle=gold;ctx.lineWidth=2;ctx.stroke()}
    if(row.track!=null){
      const b=row.track*rad+a
      ctx.rotate(Math.atan2(Math.sin(b),Math.cos(b)*c));const {p:shape,size}=shapeOf(row);const factor=size/30*(active?1.15:1);ctx.scale(factor,factor)
      ctx.strokeStyle='#071016';ctx.lineWidth=2;ctx.stroke(shape);ctx.fill(shape)
    }else{ctx.beginPath();ctx.arc(0,0,5,0,7);ctx.fill()}
    ctx.restore()
    if(active||options.labels){
      if(!active&&occupied.some(([a,b])=>Math.abs(a-x)<74&&Math.abs(b-y)<17))continue
      occupied.push([x,y]);label((row.network?'NET ':'')+call(row),x,y-(active?25:16),active?gold:col,12)
    }
  }
  $('range').textContent=radius+' km'
  $('count').textContent=targets.length+' plotted'
}
function zoom(step){radius=Math.max(5,Math.min(1200,Math.round(radius*step)));draw()}
$('plus').onclick=()=>zoom(.8);$('minus').onclick=()=>zoom(1.25)
$('reset').onclick=()=>{resetCamera();heatFit=null;lastCentre='';yaw=-.28;pitch=.91;radius=100;follow=false;render()}
canvas.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?.9:1.11)}
canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,pitch]}
canvas.onpointermove=e=>{
  if(!drag||!options.tilt)return
  yaw=drag[2]+(e.clientX-drag[0])*.007
  pitch=Math.max(.05,Math.min(1.24,drag[3]+(e.clientY-drag[1])*.005));draw()
}
canvas.onpointercancel=()=>drag=null
canvas.onpointerup=e=>{
  if(drag&&Math.hypot(e.clientX-drag[0],e.clientY-drag[1])<5){
    const hit=targets.find(({p})=>Math.hypot(p[0]-e.offsetX,p[1]-e.offsetY)<19)
    selectAircraft(hit?.row.hex||'')
  }
  drag=null
}
window.addEventListener("DOMContentLoaded",()=>new ResizeObserver(draw).observe(canvas))

let cachedRadar
function radarSymbol(){
  if(cachedRadar)return cachedRadar
  const icon=document.createElement('canvas')
  icon.width=icon.height=96
  const g=icon.getContext('2d')
  g.translate(48,48)
  g.fillStyle='#071018';g.strokeStyle=gold;g.lineWidth=4
  g.beginPath();g.arc(0,0,43,0,Math.PI*2);g.fill();g.stroke()
  g.beginPath();g.arc(0,0,25,0,Math.PI*2);g.stroke()
  g.fillStyle='#edc58266';g.beginPath();g.moveTo(0,0);g.arc(0,0,41,-1.6,-.75);g.fill()
  g.beginPath();g.moveTo(0,0);g.lineTo(30,-28);g.stroke()
  g.fillStyle=gold
  for(const [x,y,r] of [[0,0,6],[-15,9,4],[13,-31,5]]){
    g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()
  }
  cachedRadar=icon
  return icon
}
