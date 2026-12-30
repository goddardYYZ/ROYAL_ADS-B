'use strict'
// All-time counts of eligible local positions. No interpolation across empty cells.
const heatPalette=['#428ad9','#19cfce','#a0eb70','#ffc048']
let heatData=null,heatFit=null,heatChoice='',heatKey='',heatEpoch=0,heatDue=0
let heatBusy=false,fitWhenReady=false

function heatBands(cells,sectorDegrees,ringKm,origin){
  // Merge touching radial cells only when they have the same display intensity.
  const spans=[]
  for(const cell of [...cells].sort((a,b)=>a.sector-b.sector||a.ring-b.ring)){
    if(cell.samples<1)continue
    const level=Math.min(3,Math.floor(Math.log10(cell.samples)))
    const last=spans[spans.length-1]
    if(last&&last.sector===cell.sector&&last.level===level&&last.end===cell.ring){
      last.end++
    }else spans.push({sector:cell.sector,start:cell.ring,end:cell.ring+1,level})
  }
  for(const band of spans){
    const start=band.sector*sectorDegrees,steps=Math.ceil(sectorDegrees/2)
    const edge=(ring,i)=>ringPoint(origin,ring*ringKm,start+sectorDegrees*i/steps)
    band.vertices=[]
    for(let i=0;i<=steps;i++)band.vertices.push(edge(band.end,i))
    if(band.start){
      for(let i=steps;i>=0;i--)band.vertices.push(edge(band.start,i))
    }else band.vertices.push(origin)
  }
  return spans
}

function followHeatReceiver(){
  heatChoice=''
  heatKey=''
  fitWhenReady=false
  clearHeatFit()
}
function clearHeatFit(){
  if(heatFit){radius=heatFit.previous;lastCentre='';heatFit=null}
}
function fittedSite(){
  return options.heat&&heatFit&&heatData&&!follow?heatData.origin:null
}
function fitReception(){
  if(!heatData)return
  follow=false
  const range=Math.max(20,Math.ceil(heatData.max/10)*10+10)
  heatFit={range,previous:heatFit?.previous??radius}
  radius=range
  lastCentre=''
  render()
}
function showHeatSite(id){
  clearHeatFit()
  heatChoice=id
  heatKey=''
  inTable=false
  options.heat=true
  localStorage.royalDisplay=JSON.stringify(options)
  fitWhenReady=true
  render()
}
function syncHeat(){
  const enabled=options.heat&&!inTable
  $('heatPanel').hidden=!enabled
  const key=enabled?(heatChoice?'archive:'+heatChoice:'active:'+JSON.stringify(state.receiverPoint??null)):''
  if(key!==heatKey){
    heatKey=key
    heatEpoch++
    heatBusy=false
    heatDue=0
    if(!enabled||heatChoice||!state.receiverPoint||!heatData||heatData.source!=='gps'||
       Math.abs(heatData.origin[0]-state.receiverPoint[0])>.001||
       Math.abs(heatData.origin[1]-state.receiverPoint[1])>.002){
      heatData=null
      clearHeatFit()
      $('heatRange').textContent='Local coverage'
      $('heatSummary').textContent='Loading reception history…'
      $('fitHeat').disabled=true
    }
    if(!enabled)fitWhenReady=false
  }
  if(enabled&&!heatBusy&&Date.now()>=heatDue)refreshHeat(heatEpoch)
}
async function refreshHeat(epoch){
  heatBusy=true
  try{
    const r=await api('coverage',{site:Number(heatChoice)||null,followReceiver:true})
    if(epoch!==heatEpoch||quitting)return
    const select=$('heatSite')
    const signature=JSON.stringify(r.sites.map(s=>s.id))+'|'+heatChoice
    if(select.dataset.sites!==signature){
      select.dataset.sites=signature
      select.replaceChildren(new Option('Active receiver',''))
      for(const s of r.sites){
        select.add(new Option('#'+s.id+' · '+s.lat.toFixed(4)+', '+s.lon.toFixed(4),s.id))
      }
      select.value=heatChoice
    }
    const site=r.sites.find(s=>s.id===r.site)
    if(!site||!r.cells.length){
      heatData=null
      clearHeatFit()
      $('heatRange').textContent='Local coverage'
      $('heatSummary').textContent=r.error||(state.receiverPoint?'Waiting for fresh local positions':'Pin a receiver or choose a past site')
    }else{
      if(heatData&&heatData.id!==site.id)clearHeatFit()
      const origin=[site.lat,site.lon]
      const bands=heatBands(r.cells,r.sectorDegrees,r.ringKm,origin)
      const samples=r.cells.reduce((n,c)=>n+c.samples,0)
      const max=site.max_range
      heatData={origin,bands,max,source:site.source,id:site.id,record:[site.max_air_lat,site.max_air_lon]}
      $('heatRange').textContent='Max '+max.toFixed(1)+' km · '+Math.round(site.max_bearing)%360+'°'
      $('heatSummary').textContent=(state.demo?'Demo · ':'')+samples.toLocaleString()+' samples · '+r.cells.length+' cells'
      $('heatSummary').title='All-time local reception · '+r.sectorDegrees+'° × '+r.ringKm+' km · Furthest '+site.max_address+' at '+date(site.max_stamp)+' UTC'
    }
    if(fitWhenReady&&heatData){fitWhenReady=false;fitReception()}
  }catch{
    if(epoch!==heatEpoch)return
    $('heatSummary').textContent='Coverage refresh failed · retrying'
  }finally{
    if(epoch===heatEpoch){
      heatBusy=false
      heatDue=Date.now()+5000
      $('fitHeat').disabled=!heatData
      $('heatKey').hidden=$('heatNote').hidden=!heatData
      if(!quitting)draw()
    }
  }
}
function drawRadarHeat(xy,project,circle){
  if(!heatData)return
  const {bands,origin,record,max}=heatData
  const point=p=>project(...xy(...p))
  ctx.save()
  ctx.beginPath()
  for(const [x,y] of circle(radius))ctx.lineTo(x,y)
  ctx.clip()
  for(const band of bands){
    ctx.fillStyle=heatPalette[band.level]+'72'
    ctx.beginPath()
    for(const p of band.vertices)ctx.lineTo(...point(p))
    ctx.closePath()
    ctx.fill()
  }
  ctx.restore()
  for(const [p,name] of [[origin,'RX'],[record,'MAX '+max.toFixed(1)+' km']]){
    if(Math.hypot(...xy(...p))>radius)continue
    if(p===origin&&state.center?.join()===origin.join())continue
    const [x,y]=point(p)
    ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x,y,4,0,2*Math.PI);ctx.fill()
    label(name,x,y-10,'#fff',11)
  }
}
function drawGlobeHeat(C,ids){
  if(!heatData)return
  const {origin,record,id,max,bands}=heatData
  const position=([lat,lon])=>C.Cartesian3.fromDegrees(lon,lat)
  function add(key,build){
    const uid='coverage/'+id+'/'+key
    ids.add(uid)
    if(!viewer.entities.getById(uid))viewer.entities.add({id:uid,...build()})
  }
  for(const b of bands){
    add([b.sector,b.start,b.end,b.level].join('/'),()=>({polygon:{
      hierarchy:new C.PolygonHierarchy(b.vertices.map(position)),
      material:C.Color.fromCssColorString(heatPalette[b.level]).withAlpha(.45),
      classificationType:C.ClassificationType.TERRAIN
    }}))
  }
  for(const [p,text] of [[origin,'RX'],[record,'MAX '+max.toFixed(1)+' km']]){
    if(p===origin&&state.center?.join()===p.join())continue
    const ground={heightReference:C.HeightReference.CLAMP_TO_GROUND,disableDepthTestDistance:Infinity}
    add(text+'/'+p.join(),()=>({position:position(p),
      point:{pixelSize:9,color:C.Color.WHITE,outlineWidth:2,outlineColor:C.Color.BLACK,...ground},
      label:{text,font:'bold 12px monospace',showBackground:true,pixelOffset:new C.Cartesian2(0,-18),...ground}
    }))
  }
}
$('heatSite').onchange=e=>showHeatSite(e.target.value)
$('fitHeat').onclick=fitReception
