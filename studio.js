'use strict'
const lab=(action,q)=>api('lab/'+action,q)
const labPages={}
function toolsMenu(){
  panel('ROYAL · Testing '+esc(state.version),'<div id="labMenu"></div>')
  for(const [title,open] of Object.entries(labPages)){
    const button=document.createElement('button')
    button.textContent=title
    button.onclick=open
    $('labMenu').append(button)
  }
}
$('studio').onclick=toolsMenu
function page(title,html){
  panel(title,btn('labBack','‹ Tools')+html)
  $('labBack').onclick=toolsMenu
}
labPages['Archive · Replay']=async()=>{
  const d=await lab('storage')
  page('Flight recorder','<h3>'+d.n+' snapshots · '+fmt(d.bytes/1048576)+' MiB</h3><p>'+date(d.start)+' to '+date(d.end)+' UTC · '+esc(d.warning)+'</p>'+
    btn('replayWeather','Weather at cursor')+'<p id="atWeather"></p><canvas id="replay" width="780" height="370"></canvas><div id="stamp"></div><input type="range" id="seek" step="any" min="'+d.start+'" max="'+d.end+'" value="'+d.end+'">'+btn('play','Play')+
    '<select id="rate">'+[1,5,25,100,500].map(x=>'<option value="'+x+'">'+x+'×</option>').join('')+'</select>'+
    '<h3>Local recording</h3><form id="storage">Antenna <input required id="profile" maxlength="50" value="'+esc(d.profile)+'"> Days <input id="days" type="number" min="1" max="3650" value="'+d.days+'"> MiB <input id="mb" type="number" min="16" max="102400" value="'+d.mb+'">'+btn('apply','Apply')+'</form><p>Lower limits prune old replay frames. Collections are retained.</p>')
  $('storage').onsubmit=async e=>{
    e.preventDefault()
    if((+$('days').value<d.days||+$('mb').value<d.mb)&&!confirm('Permanently trim older replay frames?'))return
    await lab('configure',{profile:$('profile').value,days:$('days').value,mb:$('mb').value})
    labPages['Archive · Replay']()
  }
  const bar=$('seek'),canvas=$('replay'),g=canvas.getContext('2d')
  let token=0,playing=false
  async function frame(){
    const id=++token,at=+bar.value
    const f=await lab('replay',{at})
    if(token!==id||!canvas.isConnected)return
    g.fillStyle='#07121b';g.fillRect(0,0,780,370)
    const [lat,lon]=state.center||[43.6777,-79.6248]
    g.strokeStyle='#405668'
    for(const r of [50,100,150]){g.beginPath();g.arc(390,185,r,0,7);g.stroke()}
    $('stamp').textContent=date(at)+' UTC · '+(f.profile||'')+' · North up · 50 km rings'
    if(!f.rows||at-f.stamp>5){$('stamp').textContent+=' · Recording gap';return}
    for(const a of f.rows.filter(valid)){
      const x=390+(a.lon-lon)*111*Math.cos(lat*rad),y=185+(lat-a.lat)*111
      g.save();g.translate(x,y);g.rotate((a.track||0)*rad);g.scale(.55,.55);g.fillStyle=gold;g.fill(plane);g.restore()
      g.fillStyle='white';g.fillText(call(a),x+9,y)
    }
  }
  $('replayWeather').onclick=async()=>{
    const at=+bar.value
    const wx=await lab('at-time',{at})
    if(canvas.isConnected)$('atWeather').textContent=wx.code?wx.code+' · '+date(wx.stamp)+' UTC · '+(wx.metar||'No METAR'):'No airport observation recorded in the preceding hour.'
  }
  bar.oninput=frame
  $('play').onclick=()=>{playing=!playing;if(+bar.value>=d.end)bar.value=d.start;$('play').textContent=playing?'Pause':'Play'}
  let lastTick=performance.now()
  async function loop(){
    if(!canvas.isConnected||!$('panel').open)return
    const now=performance.now()
    if(playing){
      bar.value=Math.min(d.end,+bar.value+(now-lastTick)*$('rate').value/1000)
      await frame()
      if(+bar.value>=d.end){playing=false;if(canvas.isConnected)$('play').textContent='Play'}
    }
    lastTick=now
    setTimeout(loop,200)
  }
  if(d.n){frame();loop()}
}
function meter(name,[n,t]){
  return '<div class="meter">'+esc(name)+' · '+n+'/'+t+' · '+fmt(n*100/t)+'%<progress max="'+t+'" value="'+n+'"></progress></div>'
}
async function album(source='local'){
  const r=await lab('collection',{source})
  const ranks=['Observer','Spotter','Tracker','Navigator','Captain','Commander']
  page('Aircraft collection',btn('swap',source==='local'?'View network':'View local')+btn('grouped','Classic groups')+
    '<h3>'+esc(source.toUpperCase())+' · '+r.cards.length+' aircraft</h3>'+
    (source==='local'&&localStorage.progression!=='off'?'<p>'+r.xp+' XP · Level '+r.level+' · '+ranks[Math.min(5,Math.floor(r.level/5))]+'</p><div class="badges">'+r.badges.map(b=>'<span class="'+(b.earned?'earned':'')+'">'+(b.earned?'◆ ':'')+esc(b.name)+' '+b.value+'/'+b.goal+'</span>').join('')+'</div>':'')+
    btn('progress',localStorage.progression==='off'?'Show progression':'Hide progression')+
    '<h3>Reference set completion</h3>'+Object.entries(r.goals).map(([k,v])=>meter(k,v)).join('')+
    '<details><summary>Airline fleet completion</summary>'+(Object.keys(r.airlines).length?Object.entries(r.airlines).map(([k,v])=>meter(k,v)).join(''):'<p>Supply a dated fleets.csv in the testing configuration directory. See README for the format.</p>')+'</details>'+
    '<details><summary>Catalog fleets by registered owner · '+(r.catalog?date(r.catalog):'offline catalog required')+'</summary><p>Owner groups can include lessors. Counts reflect membership in the downloaded snapshot.</p>'+Object.entries(r.fleets).map(([k,v])=>meter(k,v)).join('')+'</details>'+
    '<p>Scores use catalog type counts, local type frequency and encounter counts. Paint matches are historical leads. Confirm against a recent photograph.</p>'+
    '<input id="cardSearch" placeholder="Find a registration or type"><select id="facet">'+Object.keys(r.counts).map(k=>'<option>'+k+'</option>').join('')+'</select><select id="choice"></select><div id="cards"></div>'+btn('more','More'))
  $('progress').onclick=()=>{localStorage.progression=localStorage.progression==='off'?'on':'off';album(source)}
  $('swap').onclick=()=>album(source==='local'?'network':'local')
  $('grouped').onclick=legacyCollection
  let limit=48
  function show(){
    const needle=$('cardSearch').value.toLowerCase(),key=$('facet').value,choice=$('choice').value
    const list=r.cards.filter(a=>(!choice||a[key]===choice)&&JSON.stringify(a).toLowerCase().includes(needle))
    $('cards').innerHTML=list.slice(0,limit).map(a=>'<button data-card="'+a.address+'" style="border-top:3px solid '+tierColor(a)+'"><small>'+esc(a.rarity)+'</small><h3>'+esc(a.registration||a.address)+'</h3>'+esc(a.type_code||'Unknown')+' · '+esc(a.country)+'<small>'+esc(a.livery||a.airline)+'</small></button>').join('')
    $('more').hidden=limit>=list.length
    $('cards').querySelectorAll('button').forEach(b=>b.onclick=()=>{
      const a=list.find(x=>x.address===b.dataset.card)
      if(source==='local')detail(a.address,false,0,()=>album(source))
      else{page('Network · '+a.address,btn('return','Back')+fields(a));$('return').onclick=()=>album(source)}
    })
  }
  $('facet').onchange=()=>{
    const groups=r.counts[$('facet').value]
    $('choice').innerHTML='<option value="">All</option>'+Object.entries(groups).sort().map(([k,n])=>'<option value="'+esc(k)+'">'+esc(k)+' ('+n+')</option>').join('')
    show()
  }
  $('more').onclick=()=>{limit+=48;show()}
  $('choice').onchange=$('cardSearch').oninput=show
  $('facet').onchange()
}
labPages.Collection=$('collection').onclick=()=>album()
let lastAlert=0
function updateInbox(){
  if($('build'))$('build').textContent='T '+state.version
  const a=state.alert
  if(state.logWarning)$('message').textContent='Recorder · '+state.logWarning
  if(!a||a.id<=lastAlert)return
  lastAlert=a.id
  $('inbox').classList.add('on')
  const hour=new Date().getHours(),start=Number(localStorage.quietStart||0),end=Number(localStorage.quietEnd||0)
  const quiet=start<end?hour>=start&&hour<end:hour>=start||hour<end
  if(!String(localStorage.silentKinds||'').split('|').includes(a.kind)&&!quiet&&a.priority>=Number(localStorage.minPriority||2)&&Date.now()/1000-a.stamp<10)notify(a.message)
}
labPages['Notification history']=$('inbox').onclick=async()=>{
  const rows=await lab('alerts')
  $('inbox').classList.remove('on')
  page('In-app alerts','<h3>Banner preferences</h3><label>Priority <select id="priority"><option value="1">Normal</option><option value="2">High</option><option value="3">Critical</option><option value="4">Silent</option></select></label> Quiet hours <input id="startHour" type="number" min="0" max="23"> to <input id="endHour" type="number" min="0" max="23"><p>Local hours. Equal times disable quiet hours. Click a row to select a live aircraft.</p>'+
    table(['UTC','Event','Aircraft','Message'],rows.map(a=>tr(a.address,[date(a.stamp),a.kind,a.address,a.message]))))
  const muted=new Set(String(localStorage.silentKinds||'').split('|'))
  const div=document.createElement('details')
  div.innerHTML='<summary>Mute individual banner types</summary>'
  for(const name of ['Receiver','Rarity','Watchlist','Livery','Squawk','Achievement','Circling','Holding','Descent','Possible go-around','Arrival estimate','Departure estimate']){
    const b=document.createElement('button')
    b.textContent=name
    b.classList.toggle('on',muted.has(name))
    b.onclick=()=>{if(muted.has(name))muted.delete(name);else muted.add(name);b.classList.toggle('on',muted.has(name));localStorage.silentKinds=[...muted].join('|')}
    div.append(b)
  }
  $('body').querySelector('table').before(div)
  for(const [id,key,fallback] of [['priority','minPriority',2],['startHour','quietStart',0],['endHour','quietEnd',0]]){
    $(id).value=localStorage[key]||fallback
    $(id).onchange=e=>{if(e.target.validity.valid)localStorage[key]=e.target.value}
  }
  $('body').querySelectorAll('[data-id]').forEach(el=>el.onclick=()=>{
    if(state.rows.some(a=>a.hex===el.dataset.id)){$('panel').close();selectAircraft(el.dataset.id)}
  })
}
const layers=['0–1k','1–5k','5–10k','10–20k','20–30k','30–40k','40k+']
let volumeAngle=-.5,volumeTilt=.55
async function observatory(query={},mode=0,layer=-1){
  const d=await lab('volumes',query)
  page('Receiver observatory',btn('refreshVolume','Refresh')+btn('antenna','Antenna profile')+
    '<h3>3D reception · drag to orbit</h3><select id="group">'+d.groups.map((g,i)=>'<option value="'+i+'" '+(g.site===d.site&&g.profile===d.profile?'selected':'')+'>Site '+g.site+' · '+esc(g.profile)+'</option>').join('')+'</select>'+
    '<select id="mode">'+['Voxels','Point cloud','Envelope','Wireframe','Cross-section','Altitude layers'].map((m,i)=>'<option value="'+i+'">'+m+'</option>').join('')+'</select>'+
    '<select id="alt"><option value="-1">All heights</option>'+layers.map((m,i)=>'<option value="'+i+'">'+m+' ft</option>').join('')+'</select>'+
    '<canvas width="820" height="460" id="volumeView"></canvas>Opacity <input id="alpha" type="range" min="10" max="95" value="65"> Slice ° <input id="slice" type="range" min="0" max="165" step="15" value="0"><small id="volumeLegend"></small><p>All-time bins use exaggerated, evenly spaced altitude bands. Envelope joins adjacent observed sectors only. Point cloud shows up to 6,000 recent session positions. Old flat coverage has no height data.</p>'+
    table(['Site','Profile','Samples','Max km','Mean dBFS'],d.groups.map(g=>tr('',[g.site+' · '+fmt(g.lat,4)+', '+fmt(g.lon,4),g.profile,g.samples,fmt(g.peak),fmt(g.mean)]))))
  const canvas=$('volumeView'),g=canvas.getContext('2d'),m=$('mode'),h=$('alt')
  m.value=mode;h.value=layer
  function reload(){
    const row=d.groups[+$('group').value]
    observatory(row?{site:row.site,profile:row.profile}:{},m.value,h.value)
  }
  $('group').onchange=$('refreshVolume').onclick=reload
  $('antenna').onclick=labPages['Archive · Replay']
  const palette=['#8996ac','#5bddaf','#55d9ed','#679dff','#a38dfa','#d779ff','#ffc165']
  function paint(){
    const mode=+m.value,angle=volumeAngle,tilt=mode===4?0:volumeTilt
    const range=Math.max(20,...d.cells.map(c=>(c.ring+1)*10))
    const cells=d.cells.filter(c=>+h.value===-1||c.layer===+h.value)
    const slice=+$('slice').value/15
    $('volumeLegend').textContent=layers.map((l,i)=>l+' ft').join(' · ')+' | slice '+slice*15+'°'
    g.globalAlpha=1;g.fillStyle='#060e15';g.fillRect(0,0,820,460)
    g.font='13px monospace'
    function project(deg,km,z){
      const a=deg*rad+(mode===4?Math.PI/2-slice*15*rad:angle)
      const r=km/range*320
      return [410+Math.sin(a)*r,330-Math.cos(a)*r*tilt*.56-z*29, -Math.cos(a)*r]
    }
    function polygon(points,color,fill){
      g.beginPath()
      for(const [x,y] of points)g.lineTo(x,y)
      g.closePath();g.strokeStyle=color;g.fillStyle=color
      if(fill)g.fill()
      g.stroke()
    }
    for(let i=1;i<=4;i++){
      polygon(Array.from({length:72},(_,j)=>project(j*5,i*range/4,0)),'#2c4656',false)
      g.fillStyle='#b7cad5';g.fillText(i*range/4+' km',410+i*80,351)
    }
    if(mode!==4)g.fillText('N',...project(0,range,0).slice(0,2))
    g.fillText('RX',410,345)
    if(!cells.length||mode===1&&!d.cloud.length){g.fillText('No samples in this selection yet',260,200);return}
    const alpha=+$('alpha').value/100
    if(mode===1){
      g.globalAlpha=alpha
      for(const [bearing,dist,z,l] of d.cloud){
        if(+h.value!==-1&&l!==+h.value)continue
        const base=[0,1000,5000,10000,20000,30000,40000,60000]
        const [x,y]=project(bearing,dist,l+Math.max(0,Math.min(1,(z-base[l])/(base[l+1]-base[l]))))
        g.fillStyle=palette[l];g.fillRect(x,y,3,3)
      }
      return
    }
    const peaks=new Map()
    for(const c of cells){
      const k=c.layer*24+c.sector
      peaks.set(k,Math.max(c.peak,peaks.get(k)||0))
    }
    const faces=[]
    function face(points,c){
      faces.push({points,c,depth:points.reduce((v,p)=>v+p[2],0)/points.length})
    }
    for(const c of cells){
      const {layer:l,sector:s,ring:r}=c
      if(mode===4&&s%12!==slice)continue
      if(mode===2||mode===3){
        const next=peaks.get(l*24+(s+1)%24)
        if(c.peak!==peaks.get(l*24+s)||!next)continue
        face([project(s*15+7.5,c.peak,l),project(s*15+22.5,next,l),project(s*15+22.5,next,l+1),project(s*15+7.5,c.peak,l+1)],c)
      }else{
        const quad=z=>[[s,r],[s+1,r],[s+1,r+1],[s,r+1]].map(([a,b])=>project(a*15,b*10,z))
        const bottom=quad(l),top=quad(l+.9)
        face(top,c)
        if(mode!==5)for(let j=0;j<4;j++){const k=(j+1)%4;face([bottom[j],bottom[k],top[k],top[j]],c)}
      }
    }
    for(const f of faces.sort((a,b)=>a.depth-b.depth)){
      g.globalAlpha=alpha*Math.min(1,.4+Math.log10(f.c.n+1)/3)
      polygon(f.points,palette[f.c.layer],mode!==3)
    }
    g.globalAlpha=1
    for(let i=0;i<7;i++){g.fillStyle=palette[i];g.fillText(layers[i],10,318-i*29)}
  }
  for(const el of [m,h,$('alpha'),$('slice')])el.oninput=paint
  canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId)
  canvas.onpointermove=e=>{
    if(canvas.hasPointerCapture(e.pointerId)){volumeAngle+=e.movementX*.01;volumeTilt=Math.min(.7,Math.max(.05,volumeTilt+e.movementY*.005));paint()}
  }
  paint()
}
labPages['Observatory · 3D range']=$('volumeBtn').onclick=()=>observatory()
labPages['Statistics · Live']=async()=>{
  page('Live statistics','<select id="span">'+[[900,'15 min'],[3600,'Hour'],[86400,'Day'],[604800,'Week'],[2592000,'Month'],[7776000,'90 days'],[31536000,'Year']].map(([n,t])=>'<option value="'+n+'">'+t+'</option>').join('')+'</select><div id="numbers"></div><p>Drag charts to reorder. Resize from the bottom right. Time series covers retained local frames.</p><div id="charts"></div>')
  const root=$('charts'),span=$('span')
  span.value=localStorage.span||3600
  const labels=['Local positions · mean per interval','Altitude · ft','Type','Operator','Signal · dBFS','Distance · km','Rarity','Country','Bearing · 45° bins']
  let order=JSON.parse(localStorage.chartOrder||'null')||labels.map((_,i)=>i)
  let drag
  for(const i of order){
    const el=document.createElement('section')
    el.innerHTML='<strong draggable="true">'+labels[i]+'</strong><canvas id="plot'+i+'" width="540" height="280"></canvas>'
    el.ondragstart=()=>drag=i
    el.ondragover=e=>e.preventDefault()
    el.ondrop=e=>{
      e.preventDefault()
      if(drag==null||drag===i)return
      order=order.filter(v=>v!==drag);order.splice(order.indexOf(i),0,drag)
      localStorage.chartOrder=JSON.stringify(order)
      labPages['Statistics · Live']()
    }
    root.append(el)
  }
  let prev
  async function update(){
    if(!root.isConnected||!$('panel').open)return
    const d=await lab('stats',{window:span.value})
    if(!root.isConnected)return
    const rows=state.rows.filter(a=>!a.network),tracked=rows.filter(valid)
    const now=performance.now()
    const cpu=prev?fmt((d.cpu-prev.cpu)*100000/(now-prev.now))+'%':'…'
    prev={cpu:d.cpu,now}
    const stats={'Local':rows.length,'Network':state.rows.length-rows.length,'Positioned':tracked.length,
      'Messages/s':d.msgRate,'New today':d.records.new_today,'Unique':d.records.unique,
      'Max km':fmt(d.records.range?.max_range),'Uptime min':Math.floor(d.uptime/60),'DB MiB':d.database,'Peak RAM MiB':d.peakMB,'Server CPU':cpu,
      'Rare or higher':rows.filter(a=>a.details.tier>=2).length}
    $('numbers').innerHTML=Object.entries(stats).map(([k,v])=>'<div><small>'+k+'</small><b>'+esc(v)+'</b></div>').join('')
    const bucket=(v,n)=>v==null?'Unknown':v==='ground'?'Ground':Math.floor(v/n)*n+'+'
    const keys=[null,a=>bucket(altitude(a),5000),a=>a.details.type_code,a=>a.details.airline,a=>bucket(a.rssi,5),a=>bucket(a.distance,25),a=>a.details.rarity,a=>a.details.country,a=>bucket(a.bearing,45)]
    for(const i of order){
      const g=$('plot'+i).getContext('2d')
      g.clearRect(0,0,540,280);g.font='18px monospace'
      if(!i){
        const peak=Math.max(1,...d.series.map(x=>x[1]))
        g.fillStyle='#68d7c2'
        for(const [t,v] of d.series)g.fillRect(530-(Date.now()/1000-t)*520/span.value,250-v*210/peak,5,210*v/peak)
        g.fillText('Peak mean '+fmt(peak),10,25)
        continue
      }
      const freq=new Map()
      for(const a of rows){const k=keys[i](a)||'Unknown';freq.set(k,1+(freq.get(k)||0))}
      const items=[...freq].sort((a,b)=>b[1]-a[1]).slice(0,9)
      items.forEach(([k,v],j)=>{
        g.fillStyle=gold;g.fillRect(225,10+j*30,250*v/items[0][1],18)
        g.fillStyle='#e2ebf2';g.fillText(String(k).slice(0,19),4,25+j*30);g.fillText(v,480,25+j*30)
      })
    }
    setTimeout(update,3000)
  }
  span.onchange=()=>{localStorage.span=span.value;labPages['Statistics · Live']()}
  update()
}
async function operationsPage(){
  page('Airport operations','<form id="fieldForm"><input id="icao" placeholder="YYZ" maxlength="4" required>'+btn('monitor','Monitor')+btn('toField','Map')+'</form><p id="opStatus">Select an airport to start monitoring local tracks. Initial runway data loads from OurAirports. Estimates are based on geometry and reported altitude. Demo runways are synthetic.</p><div id="opsContent"></div>')
  const root=$('opsContent'),input=$('icao'),status=$('opStatus')
  input.value=state.field?.code||'CYYZ'
  $('toField').type='button'
  $('toField').onclick=()=>state.field?center({code:state.field.code,point:state.field.centre}):notify('Select Monitor first')
  $('fieldForm').onsubmit=async e=>{
    e.preventDefault()
    status.textContent='Loading runways…'
    try{
      state.field=await api('operations',{code:input.value})
      status.textContent=state.field.ends.length?'Monitoring · estimated events only':'No usable runway geometry available'
      await update()
    }catch(err){status.textContent=err.message}
  }
  async function update(){
    if(!root.isConnected||!$('panel').open)return
    const d=await lab('ops'),f=d.field
    if(!f.code||!root.isConnected)return
    root.innerHTML='<h3>'+esc(f.code)+' · '+d.hourly+' events in 60 min</h3><p>24 h mean arrival spacing '+esc(d.spacing)+' s · aligned aircraft '+d.queue.length+'</p>'+
      table(['Runway','True °','Length km','24 h movements','Share'],f.ends.map(e=>tr('',[e.name,fmt(e.heading),e.length,d.counts[e.name]||0,fmt(100*(d.counts[e.name]||0)/(Object.values(d.counts).reduce((a,b)=>a+b,0)||1))+'%'])))+
      '<h3>Estimated queue</h3>'+table(['Flight','Runway','km','Threshold in s','Estimate'],d.queue.map(a=>tr(a.address,[a.call,a.runway,a.km,a.eta,a.event])))+
      '<h3>Recent observations</h3>'+table(['UTC','Aircraft','Runway','Estimate'],d.events.map(a=>tr(a.address,[date(a.stamp),a.address,a.runway,a.event])))
  }
  const timer=setInterval(()=>{if(!root.isConnected||!$('panel').open)clearInterval(timer);else update()},4000)
  update()
}
labPages.Operations=$('ops').onclick=operationsPage
let radarWeather=null
function rainLayer(d){
  if(radarWeather){
    viewer.imageryLayers.remove(radarWeather)
    radarWeather=null
    viewer.scene.requestRender()
    return
  }
  if(!tilesOn||!viewer||!d.rain)return notify('Open Satellite first')
  const provider=new Cesium.UrlTemplateImageryProvider({
    url:'https://tilecache.rainviewer.com'+d.rain+'/256/{z}/{x}/{y}/2/1_1.png',
    maximumLevel:7,credit:new Cesium.Credit('Weather radar · RainViewer · '+date(d.radarTime)+' UTC',true)})
  radarWeather=viewer.imageryLayers.addImageryProvider(provider)
  radarWeather.alpha=.55
  viewer.scene.requestRender()
}
async function conditions(){
  page('Weather · '+(state.field?.code||'CYYZ'),'<p id="wxData">Requesting airport conditions…</p>')
  const target=$('wxData')
  const d=await api('weather')
  if(!target.isConnected)return
  const wind=d.model?.wind_speed_10m,dir=d.model?.wind_direction_10m
  const runways=state.field?.code===d.code?state.field.ends:[]
  const values=Object.fromEntries(Object.entries(d.model||{}).map(([k,v])=>[k,v==null?'—':v+' '+(d.units?.[k]||'')]))
  page('Weather · '+d.code,btn('reloadWx','Refresh')+btn('wxLog','Archive')+
    (d.rain||radarWeather?btn('rain',radarWeather?'Hide radar':'Show precipitation'):'')+
    '<p>Retrieved '+date(d.stamp)+' UTC · '+(state.demo?'Simulated conditions':'AviationWeather.gov · Open-Meteo · RainViewer')+'</p>'+
    (d.errors.length?'<p>Unavailable · '+esc(d.errors.join(', '))+'</p>':'')+
    '<h3>METAR</h3><p>'+esc(d.metar)+'</p><h3>TAF</h3><p>'+esc(d.taf)+'</p>'+
    (d.rain?'<p>Precipitation composite · '+date(d.radarTime)+' UTC · static snapshot</p>':'')+
    '<h3>Model · airport surface</h3>'+fields(values)+fields(d.sun||{})+
    '<h3>Upper winds · kt / degrees</h3>'+fields(d.aloft||{})+
    (wind!=null&&dir!=null&&runways.length?table(['Runway','Headwind kt','Crosswind kt'],runways.map(e=>{
      const delta=(dir-e.heading)*rad
      return tr('',[e.name,fmt(wind*Math.cos(delta)),fmt(Math.abs(wind*Math.sin(delta)))])
    })):'')+'<p>Model wind components are for hobby visualization only. Conditions cache for ten minutes.</p>')
  $('reloadWx').onclick=conditions
  if($('rain'))$('rain').onclick=()=>{if(!radarWeather&&!tilesOn)return alert('Open Satellite first');rainLayer(d);$('panel').close()}
  $('wxLog').onclick=async()=>{
    const rows=await lab('weather-log',{code:d.code})
    page('Weather log · '+d.code,table(['UTC','°C','kt','Cloud %','METAR'],rows.map(r=>tr('',[date(r.stamp),r.model?.temperature_2m,r.model?.wind_speed_10m,r.model?.cloud_cover,r.metar]))))
  }
}
labPages.Weather=$('wx').onclick=conditions
labPages['Graphics & cameras']=$('cameras').onclick=cameraPanel
setInterval(()=>{
  if(viewMode!=='Cinematic'||quitting||pinDraft||!tilesOn||inTable||$('panel').open)return
  const candidates=filtered().filter(a=>valid(a)&&a.details.shape&&Number(altitude(a))>0)
  if(!candidates.length)return
  const i=(candidates.findIndex(a=>a.hex===selected)+1)%candidates.length
  selected=candidates[i].hex;last=null;photoHTML='';profileToken++
  render()
},16000)
