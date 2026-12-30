'use strict'
// Load automatically in live mode. Radar remains usable without WebGL.
let viewer,loading=false,lastCentre='',lastFollow='',globeOffered=false
const cesiumRoot='https://cdn.jsdelivr.net/npm/cesium@1.130.0/Build/Cesium/'
function loadCesium(){
  if(window.Cesium)return Promise.resolve()
  window.CESIUM_BASE_URL=cesiumRoot
  const css=document.createElement('link')
  css.rel='stylesheet';css.href=cesiumRoot+'Widgets/widgets.css'
  document.head.append(css)
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src=cesiumRoot+'Cesium.js'
    script.onload=resolve
    script.onerror=()=>reject(Error('Cesium unavailable. Using offline radar.'))
    document.head.append(script)
  })
}
function terrain(C){
  let warned=false
  const cache=new Map()
  // Terrarium RGB values encode metres. Beyond z14 sample a subsection of the parent tile.
  async function heights(x,y,z){
    const n=2**Math.max(0,z-14)
    const key=[Math.min(z,14),Math.floor(x/n),Math.floor(y/n)].join('/')
    if(!cache.has(key)){
      const request=fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+key+'.png')
        .then(r=>{if(!r.ok)throw Error('Terrain tile failed');return r.blob()})
        .then(async blob=>{
          const img=await createImageBitmap(blob,{colorSpaceConversion:'none'})
          const tile=document.createElement('canvas');tile.width=tile.height=256
          const g=tile.getContext('2d');g.drawImage(img,0,0);img.close()
          return g.getImageData(0,0,256,256).data
        })
      if(cache.size>=96)cache.delete(cache.keys().next().value)
      cache.set(key,request)
    }
    const values=new Float32Array(65*65)
    try{
      const bytes=await cache.get(key)
      for(let i=0;i<values.length;i++){
        const px=Math.round(255*(x%n+(i%65)/64)/n)
        const py=Math.round(255*(y%n+Math.floor(i/65)/64)/n)
        const j=4*(py*256+px)
        values[i]=bytes[j]*256+bytes[j+1]+bytes[j+2]/256-32768
      }
    }catch{
      cache.delete(key)
      if(!warned)notify('Terrain data unavailable in some areas. Using flat tiles there.')
      warned=true
    }
    return values
  }
  return new C.CustomHeightmapTerrainProvider({width:65,height:65,callback:heights,
    tilingScheme:new C.WebMercatorTilingScheme(),credit:new C.Credit('Terrain © Mapzen / AWS Open Data')})
}
async function switchGlobe(on,remember=true){
  if(loading)return
  if(!on&&pinDraft){
    if(pinDraft.saving)return
    finishPin()
  }
  globeOffered=true
  loading=true
  try{
    if(on&&!viewer){
      $('basemap').textContent='Loading…'
      await Promise.race([loadCesium(),new Promise((_,reject)=>
        setTimeout(()=>reject(Error('Globe timed out. Using radar.')),15000))])
      const C=Cesium
      $('earth').hidden=false
      const imagery=new C.UrlTemplateImageryProvider({
        url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        maximumLevel:18,credit:new C.Credit('Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community',true)
      })
      let failures=[]
      imagery.errorEvent.addEventListener(()=>{
        const now=Date.now()
        failures=failures.filter(t=>now-t<5000)
        failures.push(now)
        if(failures.length>=8 && tilesOn){
          failures=[]
          notify('Satellite imagery unavailable. Switching to radar.')
          switchGlobe(false,false)
        }
      })
      viewer=new C.Viewer('earth',{baseLayer:new C.ImageryLayer(imagery),terrainProvider:terrain(C),
        baseLayerPicker:false,animation:false,timeline:false,geocoder:false,homeButton:false,sceneModePicker:false,
        navigationHelpButton:false,fullscreenButton:false,infoBox:false,selectionIndicator:false,requestRenderMode:true,
        maximumRenderTimeChange:Infinity})
      installCamera()
      viewer.scene.screenSpaceCameraController.minimumZoomDistance=150
      viewer.screenSpaceEventHandler.setInputAction(e=>{
        if(pinDraft)return placePin(e.position)
        const entity=viewer.scene.pick(e.position)?.id
        selectAircraft(entity?.id?.startsWith('air:')?entity.id.slice(4):'')
      },C.ScreenSpaceEventType.LEFT_CLICK)
    }
    tilesOn=on;lastCentre=''
    if(remember)localStorage.royalGlobe=on?'yes':'no'
  }catch(e){tilesOn=false;notify(e.message)}
  finally{
    loading=false
    $('earth').hidden=!tilesOn;canvas.hidden=tilesOn
    $('basemap').textContent=tilesOn?'Radar':'Satellite'
    if(viewer)viewer.useDefaultRenderLoop=tilesOn
    draw()
  }
}
function drawGlobe(){
  if(!viewer||inTable)return
  viewer.resize()
  if(pinDraft)return
  const C=Cesium,cart=C.Cartesian3.fromDegrees
  const fit=fittedSite()
  const centre=state.center||[43.6777,-79.6248],key=fit?'fit:'+fit.join(','):centre.join(',')
  if(key!==lastCentre){
    viewer.trackedEntity=undefined;lastFollow=''
    if(fit){
      const aspect=viewer.canvas.clientWidth/Math.max(1,viewer.canvas.clientHeight)
      const distance=heatFit.range*2200*Math.max(1,aspect,1/aspect)
      viewer.camera.lookAt(cart(fit[1],fit[0]),new C.HeadingPitchRange(0,-Math.PI/2,distance))
    }else viewer.camera.lookAt(cart(centre[1],centre[0]),new C.HeadingPitchRange(0,-.87,155000))
    viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
    lastCentre=key
  }
  const ids=new Set()
  function put(id,props){
    ids.add(id)
    const prev=viewer.entities.getById(id)
    if(prev){Object.assign(prev,props);return prev}
    return viewer.entities.add({id,...props})
  }
  if(options.heat)drawGlobeHeat(C,ids)
  if(state.center)globeReference(C,centre,ids)
  if(options.runways&&state.field)for(const e of state.field.ends){
    const point=([y,x])=>cart(x,y)
    put('strip'+e.name,{polyline:{positions:[point(e.threshold),point(e.far)],width:4,material:C.Color.WHITE,clampToGround:true}})
    put('approach'+e.name,{position:point(e.threshold),label:{text:e.name,font:'12px monospace',showBackground:true,heightReference:C.HeightReference.CLAMP_TO_GROUND,distanceDisplayCondition:new C.DistanceDisplayCondition(0,60000)},polyline:{positions:[point(e.approach),point(e.threshold)],width:2,material:new C.PolylineDashMaterialProperty({color:C.Color.GOLD}),clampToGround:true}})
  }
  const rows=filtered().filter(valid)
  $('count').textContent=rows.length+' plotted'
  let focus
  for(const row of rows){
    const active=row.hex===selected,col=C.Color.fromCssColorString(colors[row.color])
    const metres=Math.max(0,(Number(altitude(row))||0)*.3048)
    const pos=cart(row.lon,row.lat,metres)
    const {iconRange,...style}=aircraftStyle(C,row,pos,active)
    const entity=put('air:'+row.hex,{...style,
      billboard:{distanceDisplayCondition:iconRange,image:airIcon(row.track==null,row),color:col,width:active?44:shapeOf(row).size,height:active?44:shapeOf(row).size,
        rotation:-(row.track||0)*rad,alignedAxis:C.Cartesian3.UNIT_Z,disableDepthTestDistance:Infinity},
      label:{text:(row.details.livery?'◆ ':row.details.tier>=2?'✦ ':'')+(row.network?'NET ':'')+call(row)+(active?'  '+(altitude(row)??'?')+' ft':''),
        show:active||options.labels||!!row.details.livery,font:'bold 14px monospace',pixelOffset:new C.Cartesian2(0,-26),
        fillColor:active||row.details.livery?C.Color.GOLD:row.details.tier>=2?C.Color.fromCssColorString(tierColor(row.details)):col,showBackground:true,disableDepthTestDistance:Infinity},
      polyline:{positions:[cart(row.lon,row.lat),pos],width:1,material:col.withAlpha(.5),show:metres>0}})
    if(active)focus=entity
    if(active&&options.predict&&row.prediction?.points){
      const positions=row.prediction.points.map(([t,lat,lon,z])=>cart(lon,lat,Math.max(0,(z||0)*.3048)))
      put('forecast',{polyline:{positions,width:2,material:new C.PolylineDashMaterialProperty({color:C.Color.GOLD})}})
    }
  }
  if(options.trail&&focus&&state.trackId===selected){
    let prev
    for(const [t,la,lo,color,z] of state.points){
      const p=cart(lo,la,Math.max(0,z*.3048))
      if(prev&&t-prev.t<=60&&C.Cartesian3.distance(prev.p,p)<=(t-prev.t)*1000){
        put('trail:'+t,{polyline:{positions:[prev.p,p],width:3,material:C.Color.fromCssColorString(colors[color])}})
      }
      prev={t,p}
    }
  }
  const next=follow&&focus?selected:''
  if(next!==lastFollow){viewer.trackedEntity=next?focus:undefined;lastFollow=next}
  for(const entity of [...viewer.entities.values])if(!ids.has(entity.id))viewer.entities.remove(entity)
  viewer.scene.requestRender()
}
const icons=Object.create(null)
function airIcon(dot,row){
  const i=dot?"dot":shapeOf(row).key
  if(!icons[i]){
    const icon=document.createElement('canvas');icon.width=icon.height=64
    const g=icon.getContext('2d');g.translate(32,32);g.scale(2,2);g.fillStyle='white'
    if(dot){g.beginPath();g.arc(0,0,6,0,7);g.fill()}else{g.lineWidth=2;g.stroke(shapeOf(row).p);g.fill(shapeOf(row).p)}
    icons[i]=icon
  }
  return icons[i]
}

// A draft stays in the browser. Only confirmation changes the receiver.
let pinDraft=null
async function startPin(point=state.receiverPoint||state.center,accuracy=state.centreAccuracy){
  if(pinDraft||quitting)return
  if(loading)return notify('Satellite map is still loading. Try again in a moment.')
  $('panel').close()
  const previousTable=inTable
  inTable=false
  render()
  if(!tilesOn)await switchGlobe(true)
  if(!tilesOn||!viewer||quitting){
    inTable=previousTable
    render()
    return notify('Satellite view unavailable. Use Coverage to enter coordinates.')
  }
  const C=Cesium
  const origin=point||[43.6777,-79.6248]
  pinDraft={origin,point:null,saving:false,previousTable,previousFollow:follow}
  follow=false
  viewer.trackedEntity=undefined
  lastFollow=''
  if(typeof resetCamera==='function')resetCamera()
  viewer.entities.removeAll()
  document.body.classList.add('pinning')
  $('pinName').value=''
  $('pinBar').hidden=false
  $('savePin').disabled=true
  $('pinCoords').textContent='Click the satellite image at your antenna. Click again to adjust.'
  viewer.resize()
  const [lat,lon]=origin
  const ground=viewer.scene.globe.getHeight(C.Cartographic.fromDegrees(lon,lat))||0
  const range=Math.min(160000,Math.max(1800,(accuracy||0)*3))
  viewer.camera.lookAt(C.Cartesian3.fromDegrees(lon,lat,ground),new C.HeadingPitchRange(0,-Math.PI/2,range))
  viewer.camera.lookAtTransform(C.Matrix4.IDENTITY)
  viewer.entities.add({id:'start',position:C.Cartesian3.fromDegrees(lon,lat),
    point:{pixelSize:12,color:C.Color.CYAN,outlineColor:C.Color.BLACK,outlineWidth:2,
      heightReference:C.HeightReference.CLAMP_TO_GROUND,disableDepthTestDistance:Infinity}})
  viewer.scene.requestRender()
}
function placePin(pixel){
  if(!pinDraft||pinDraft.saving)return
  const ray=viewer.camera.getPickRay(pixel)
  const hit=ray&&viewer.scene.globe.pick(ray,viewer.scene)
  if(!hit)return notify('Click on visible ground once the terrain has loaded.')
  const C=Cesium
  const pos=C.Cartographic.fromCartesian(hit)
  if(!pos)return
  const lat=C.Math.toDegrees(pos.latitude),lon=C.Math.toDegrees(pos.longitude)
  pinDraft.point=[lat,lon]
  viewer.entities.removeById('draft')
  viewer.entities.add({id:'draft',position:C.Cartesian3.fromDegrees(lon,lat),
    point:{pixelSize:13,color:C.Color.GOLD,outlineColor:C.Color.BLACK,outlineWidth:3,
      heightReference:C.HeightReference.CLAMP_TO_GROUND,disableDepthTestDistance:Infinity},
    label:{text:'Antenna',font:'bold 14px monospace',fillColor:C.Color.GOLD,showBackground:true,
      pixelOffset:new C.Cartesian2(0,-27),heightReference:C.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance:Infinity}})
  $('pinCoords').textContent=lat.toFixed(6)+', '+lon.toFixed(6)+' · Click again to adjust.'
  $('savePin').disabled=false
  viewer.scene.requestRender()
}
function finishPin(saved=false){
  if(!pinDraft||(!saved&&pinDraft.saving))return
  const draft=pinDraft
  pinDraft=null
  viewer.entities.removeById('start')
  viewer.entities.removeById('draft')
  $('pinBar').hidden=true
  document.body.classList.remove('pinning')
  if(!saved){follow=draft.previousFollow;inTable=draft.previousTable}
  lastCentre=''
  render()
}
async function savePin(){
  if(!pinDraft?.point||pinDraft.saving)return
  const draft=pinDraft
  draft.saving=true
  $('savePin').disabled=true
  try{
    const result=await api('pin-location',{point:draft.point,name:$('pinName').value.trim()})
    Object.assign(state,result)
    followHeatReceiver()
    finishPin(true)
    notify('Receiver set. Map and aircraft distances now use your pin.')
  }catch(e){
    draft.saving=false
    $('savePin').disabled=false
    notify('Could not save the pin. '+e.message)
  }
}
$('pin').onclick=()=>startPin()
$('cancelPin').onclick=()=>finishPin()
$('savePin').onclick=savePin

// Same spherical Earth radius as the local distance column.
function ringPoint([lat,lon],km,bearing){
  const phi=lat*rad,b=bearing*rad,d=km/6371.0088
  const sinLat=Math.sin(phi)*Math.cos(d)+Math.cos(phi)*Math.sin(d)*Math.cos(b)
  const next=Math.asin(Math.max(-1,Math.min(1,sinLat)))
  const dl=Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(phi),Math.cos(d)-Math.sin(phi)*Math.sin(next))
  return [next/rad,((lon+dl/rad+540)%360)-180]
}
function globeReference(C,centre,ids){
  const [lat,lon]=centre,cart=C.Cartesian3.fromDegrees
  const key=centre.join(',')+'/'+state.code
  function add(id,build){
    const uid='reference/'+key+'/'+id
    ids.add(uid)
    if(!viewer.entities.getById(uid))viewer.entities.add({id:uid,...build()})
  }
  const ground={heightReference:C.HeightReference.CLAMP_TO_GROUND,disableDepthTestDistance:Infinity}
  add('centre',()=>({
    position:cart(lon,lat),
    ...(state.code==='My location'
      ?{billboard:{image:radarSymbol(),width:38,height:38,...ground}}
      :{label:{text:state.code,font:'bold 16px monospace',fillColor:C.Color.GOLD,showBackground:true,...ground}})
  }))
  if(!options.rings)return
  for(const km of [10,25,50,100,150,200]){
    add(km,()=>{
      const points=[]
      for(let angle=0;angle<=360;angle+=2){
        const [y,x]=ringPoint(centre,km,angle)
        points.push(cart(x,y))
      }
      const [y,x]=ringPoint(centre,km,65)
      return {position:cart(x,y),
        polyline:{positions:points,clampToGround:true,width:1.6,material:C.Color.fromCssColorString('#edc582').withAlpha(.72)},
        label:{text:km+' km',font:'bold 12px monospace',showBackground:true,fillColor:C.Color.WHITE,
          distanceDisplayCondition:new C.DistanceDisplayCondition(0,km*30000),...ground}}
    })
  }
}
