'use strict'
let viewMode='Free',cinemaTime=0
const moves=new Map()
function quality(){
  if(localStorage.graphics)return Number(localStorage.graphics)
  const cores=navigator.hardwareConcurrency||4
  const memory=navigator.deviceMemory||4
  return cores<4||memory<4?0:cores>=12&&memory>=8?3:cores>=8?2:1
}
function setupScene(){
  const level=quality()
  viewer.scene.globe.maximumScreenSpaceError=[5,3,2,1.4][level]
  viewer.scene.globe.enableLighting=localStorage.sun==='yes'
  viewer.scene.fog.enabled=level>0
  viewer.shadows=level>=2
  viewer.resolutionScale=[.75,.9,1,1][level]
  viewer.targetFrameRate=[24,30,45,60][level]
}
function resetCamera(){
  viewMode='Free'
  if(viewer){
    viewer.trackedEntity=undefined
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY)
    viewer.scene.requestRender()
  }
}
function cameraPanel(){
  page('Graphics & cameras','<p>Choose an aircraft on Satellite for tracking modes. Models use representative dimensions and stylized paint. Aircraft movement and bank are visual estimates.</p>'+
    '<select id="preset">'+['Automatic','Low','Medium','High','Ultra'].map((x,i)=>'<option value="'+(i-1)+'">'+x+'</option>').join('')+'</select>'+
    btn('sunlight',localStorage.sun==='yes'?'Disable daylight':'Enable daylight')+'<h3>Viewpoint</h3><div id="views"></div>')
  $('preset').value=localStorage.graphics??'-1'
  $('preset').onchange=e=>{
    if(e.target.value==='-1')delete localStorage.graphics
    else localStorage.graphics=e.target.value
    if(viewer)setupScene()
  }
  $('sunlight').onclick=()=>{localStorage.sun=localStorage.sun==='yes'?'no':'yes';if(viewer)setupScene();cameraPanel()}
  for(const name of ['Free','Follow','Chase','Orbit','Cockpit','Receiver','Airport','Cinematic']){
    const b=document.createElement('button')
    b.textContent=name
    b.onclick=()=>{
      if(!tilesOn)return alert('Open Satellite first.')
      if(!['Free','Cinematic'].includes(name)&&!state.rows.some(a=>a.hex===selected&&valid(a)))return alert('Select a positioned aircraft first.')
      if(name==='Receiver'&&!state.receiverPoint)return alert('Set the receiver first.')
      if(name==='Airport'&&!state.field)return alert('Monitor an airport first.')
      resetCamera();follow=name==='Follow';lastFollow='';viewMode=follow?'Free':name
      inTable=false;$('panel').close();render()
    }
    $('views').append(b)
  }
}
function installCamera(){
  setupScene()
  const C=Cesium
  viewer.scene.preRender.addEventListener(()=>{
    if(!tilesOn||pinDraft||inTable||quitting)return
    const t=performance.now()
    let animate=false
    for(const [id,m] of moves){
      const e=viewer.entities.getById('air:'+id)
      if(!e||t-m.start>3000){moves.delete(id);continue}
      const f=Math.min(1,(t-m.start)/950)
      m.current=C.Cartesian3.lerp(m.from,m.to,f,new C.Cartesian3())
      e.position=m.current
      if(f<1)animate=true
    }
    if(viewMode!=='Free'){
      const m=moves.get(selected)
      if(m){
        const camera=viewer.camera
        const heading=m.track*rad
        if(viewMode==='Cockpit'){
          camera.setView({destination:m.current,orientation:{heading,pitch:-.08,roll:0}})
        }else if(['Receiver','Airport'].includes(viewMode)){
          const p=viewMode==='Receiver'?state.receiverPoint:state.field?.centre
          if(p){
            const h=viewer.scene.globe.getHeight(C.Cartographic.fromDegrees(p[1],p[0]))||0
            const destination=C.Cartesian3.fromDegrees(p[1],p[0],h+12)
            const direction=C.Cartesian3.normalize(C.Cartesian3.subtract(m.current,destination,new C.Cartesian3()),new C.Cartesian3())
            camera.setView({destination,orientation:{direction,up:C.Cartesian3.normalize(destination,new C.Cartesian3())}})
          }
        }else{
          const orbit=viewMode!=='Chase'
          camera.lookAt(m.current,new C.HeadingPitchRange(orbit?t/9500:heading,-.25,orbit?430:260))
          camera.lookAtTransform(C.Matrix4.IDENTITY)
        }
        animate=true
      }
    }
    if(animate)viewer.scene.requestRender()
  })
}
function aircraftStyle(C,a,pos,active){
  const t=performance.now(),d=a.details,old=moves.get(a.hex)
  const track=a.track??0,level=quality()
  const model=level>0&&d.shape&&a.track!=null&&altitude(a)!=='ground'&&Number(altitude(a))>0
  const limit=[0,2500,8000,16000][level]
  const bank=old?Math.min(25,Math.max(-25,((track-old.track+540)%360-180)*4)):0
  const from=old&&t-old.start<2500&&C.Cartesian3.distance(old.current,pos)<1200?old.current:pos
  if(active||model&&C.Cartesian3.distance(viewer.camera.positionWC,pos)<limit*2)
    moves.set(a.hex,{start:t,from,current:from,to:pos,track})
  const hidden=active&&viewMode==='Cockpit'
  return {
    show:!hidden,
    position:from,
    orientation:C.Transforms.headingPitchRollQuaternion(pos,new C.HeadingPitchRoll((track-90)*rad,0,bank*rad)),
    model:model?{uri:'/models/'+d.type_code+(d.livery?'-gold':'')+'.glb',minimumPixelSize:32,maximumScale:8,
      shadows:level>=2?C.ShadowMode.ENABLED:C.ShadowMode.DISABLED,
      distanceDisplayCondition:new C.DistanceDisplayCondition(0,limit)}:undefined,
    iconRange:new C.DistanceDisplayCondition(model?limit:0,Number.MAX_VALUE)
  }
}
