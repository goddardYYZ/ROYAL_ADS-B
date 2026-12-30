'use strict'
const esc=v=>String(v??'—').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const fmt=(v,n=1)=>v==null?'—':Number(v).toFixed(n)
const date=t=>{
  if(!t)return '—'
  const value=new Date(t*1000)
  return Number.isFinite(value.getTime())?value.toISOString().slice(0,19).replace('T',' '):'—'
}
const btn=(id,text)=>'<button id="'+id+'">'+esc(text)+'</button>'
const fields=o=>'<dl>'+Object.entries(o).map(([k,v])=>'<dt>'+esc(k.replaceAll('_',' '))+'</dt><dd>'+esc(v==null?'—':typeof v==='number'&&v>1e9?date(v):v)+'</dd>').join('')+'</dl>'
const table=(heads,rows)=>'<table><thead><tr>'+heads.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.join('')+'</tbody></table>'
const tr=(id,cells)=>'<tr data-id="'+esc(id)+'" class="'+(id===selected?'on':'')+'">'+cells.map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>'
let last,photoHTML='',inTable=false,toastTimer,search='',offset=0,profileToken=0
function notify(msg){
  $('toast').textContent=msg;$('toast').hidden=false;clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>$('toast').hidden=true,4000)
}
window.onunhandledrejection=e=>{
  const msg=e.reason?.message||'Request failed'
  if($('panel').open)$('body').prepend(Object.assign(document.createElement('p'),{textContent:msg}))
  else notify(msg)
}
async function api(action,q={}){
  const r=await fetch('/'+action,{method:'POST',headers:{'X-Royal':'1'},body:JSON.stringify(q)})
  const data=await r.json()
  if(data.errorMessage)throw Error(data.errorMessage)
  return data
}
function filtered(){
  const term=$('filter').value.toLowerCase()
  return state.rows.filter(a=>[a.hex,call(a),...Object.values(a.details)].join(' ').toLowerCase().includes(term))
}
function selectAircraft(id){
  const changed=id!==selected
  if(changed){if(typeof resetCamera==='function')resetCamera();follow=false;last=null;photoHTML='';profileToken++}
  selected=id;render()
  if(changed&&id)photo(id,false,true)
  document.querySelector('#entries .on')?.scrollIntoView({block:'nearest'})
}
function render(){
  syncHeat()
  if(typeof updateInbox==='function')updateInbox()
  const rows=filtered()
  $('signal').textContent=(state.demo?'DEMO • ':'1090 MHz • ')+state.status
  $('signal').className=state.demo||state.status!=='Receiving'?'warn':''
  $('totals').textContent=state.rows.filter(a=>!a.network).length+' local  /  '+state.messages?.toLocaleString()+' messages'
  $('message').textContent=state.lookup+(state.catalog?' · '+state.catalog:'')+(state.network?' · NET '+state.network+' '+state.rows.filter(a=>a.network).length:'')
  const airport=$('airport')
  if(state.code==='My location'){
    if(airport.dataset.icon!=='radar'){
      const icon=document.createElement('canvas')
      icon.width=icon.height=24
      icon.getContext('2d').drawImage(radarSymbol(),0,0,24,24)
      airport.replaceChildren(icon)
      airport.dataset.icon='radar'
    }
  }else{
    airport.dataset.icon=''
    airport.textContent='◎ '+(state.code||'Set airport')
  }
  airport.title='Change map centre · '+(state.code||'Set airport')
  airport.setAttribute('aria-label',airport.title)
  $('clock').textContent=new Date().toISOString().slice(11,19)+' UTC'
  for(const id in options)$(id).classList.toggle('on',options[id])
  $('tilt').textContent=options.tilt?'3D':'2D'
  $('legend').hidden=!options.legendBtn
  $('list').hidden=!options.toggleList||inTable
  $('view').hidden=inTable;$('grid').hidden=!inTable
  $('tableView').classList.toggle('on',inTable);$('radar').classList.toggle('on',!inTable)
  $('entries').innerHTML=rows.map(a=>'<button class="entry '+(a.hex===selected?'on':'')+'" data-id="'+esc(a.hex)+'"><span class="row"><strong style="color:'+colors[a.color]+'">'+esc((a.details.livery?'◆ ':a.details.tier>=2?'✦ ':'')+(a.network?'NET ':'')+call(a))+'</strong><span>'+esc(altitude(a))+' ft</span></span><span class="row"><small>'+esc(a.details.airline||a.hex)+' · '+esc(a.details.type_code)+'</small><small>'+fmt(a.distance)+' km</small></span><span class="row"><small>'+esc(a.details.flight_number)+' '+esc(a.details.route||'')+'</small><small>'+fmt(a.seen)+' s</small></span></button>').join('')||'<p style="padding:12px">No matching signals</p>'
  if(inTable){
    const dist=state.center?['km']:[]
    $('grid').innerHTML=table(['Source','ICAO','Callsign','Airline','Type','Route','Alt ft','kt','Lat','Lon',...dist,'First seen UTC','Age s'],rows.map(a=>tr(a.hex,[a.network?"NET":"RX",a.hex,call(a),a.details.airline,a.details.type_code,a.details.route,altitude(a),a.gs??a.speed,fmt(a.lat,4),fmt(a.lon,4),...(dist.length?[fmt(a.distance)]:[]),a.first,fmt(a.seen)])))
  }
  const live=state.rows.find(a=>a.hex===selected)
  last=live||last
  $('inspect').hidden=!last
  if(last){
    const a=last,d=a.details
    $('inspect').innerHTML='<div class="bar"><h2 style="color:'+colors[a.color]+'">'+esc(call(a))+'</h2>'+btn('dismiss','×')+'</div><small>'+esc(live?(a.network?'NET ':'RX ')+a.hex.toUpperCase()+' · '+(d.airline||'Unknown airline'):'CONTACT LOST · LAST SNAPSHOT')+'</small><p>'+esc(d.model||d.type_code)+' · '+esc(d.registration)+'</p>'+btn('follow',follow?'Stop following':'Follow')+(!state.demo?btn('photo',photoHTML?'Retry photo':'Photo'):'')+photoHTML+
    fields({'Altitude ft':altitude(a),'Speed kt':a.gs??a.speed,'Track °':fmt(a.track),'Vertical ft/min':a.baro_rate??a.geom_rate,'Distance km':fmt(a.distance),'Bearing °':fmt(a.bearing),'Latitude':fmt(a.lat,5),'Longitude':fmt(a.lon,5),'Position age s':fmt(a.seen_pos??a.seen),'Signal dBFS':a.rssi,'Squawk':a.squawk,'First seen':a.first,'Age s':fmt(a.seen)})+'<h3>Identity</h3>'+fields(d)+btn('logs','Encounters')+btn('watch',(state.watch||[]).includes(a.hex)?'Unwatch':'Watch')
    if(options.predict&&a.prediction?.points){
      $('inspect').insertAdjacentHTML('beforeend','<h3>Projection · 5 min</h3><p>Current course and speed held constant. Uncertainty grows over time.</p>'+
        (a.prediction.closest!=null?'<p>Nearest map centre · '+a.prediction.closest+' km in '+a.prediction.seconds+' s</p>':'')+
        fields(Object.fromEntries(a.prediction.points.slice(1).map(([s,la,lo,z])=>['+'+s+'s',fmt(la,3)+', '+fmt(lo,3)+' · '+fmt(z,0)+' ft']))))
    }
    $('dismiss').onclick=()=>selectAircraft('')
    $('follow').onclick=()=>{if(!live||!valid(live))return notify('No recent position');resetCamera();follow=!follow;inTable=false;render()}
    $('watch').onclick=async()=>{state.watch=await api('lab/watch',{id:a.hex});render()}
    $('logs').onclick=()=>detail(a.hex)
    if($('photo'))$('photo').onclick=()=>photo(a.hex)
    wirePhoto()
  }
  draw()
}
let quitting=false,locationRequested=false
function startupLocation(){
  if(locationRequested||state.demo||!state.autoLocation)return
  locationRequested=true
  const unavailable=()=>{
    if(!quitting&&state.autoLocation)notify('Location unavailable. Keeping the current map centre. Use my location to retry.')
  }
  try{
    if(!navigator.geolocation)return unavailable()
    navigator.geolocation.getCurrentPosition(async({coords})=>{
      if(quitting||pinDraft||!state.autoLocation)return
      try{
        const {latitude,longitude,accuracy}=coords
        const result=await api('startup-location',{point:[latitude,longitude],accuracy})
        if(result.applied&&!quitting){
          notify('Location ±'+Math.ceil(accuracy)+' m · '+(result.coverage?'Receiver coverage active':'Approximate centre. Choose Pin my location to refine it.'))
        }
      }catch{unavailable()}
    },unavailable,{enableHighAccuracy:true,maximumAge:0,timeout:20000})
  }catch{unavailable()}
}
$('quit').onclick=async()=>{
  if(quitting)return
  quitting=true
  $('quit').disabled=true
  $('quit').textContent='Stopping…'
  try{
    const result=await api('quit')
    if(!result.stopping)throw Error('Quit failed')
  }catch{
    quitting=false
    $('quit').disabled=false
    $('quit').textContent='Quit'
    notify('Could not reach the receiver. Check whether it is still running.')
    poll()
    return
  }
  stopPlayer()
  document.title='ROYAL ADS-B · Stopped'
  document.onkeydown=null
  if(viewer)viewer.useDefaultRenderLoop=false
  panel('ROYAL ADS-B','<p>Shutdown requested. You can close this tab.</p>')
  $('closePanel').hidden=true
  $('panel').oncancel=e=>e.preventDefault()
}
async function poll(){
  if(quitting)return
  try{
    const trackId=selected
    state={...await api('state',{id:trackId}),trackId}
    if(quitting)return
    render()
    startupLocation()
    if(!globeOffered&&!state.demo&&localStorage.royalGlobe!=='no')switchGlobe(true)
  }catch(e){if(quitting)return;$('signal').textContent='Disconnected · '+e.message;state.rows=[];draw()}
  setTimeout(poll,1000)
}
function panel(title,html){
  $('heading').textContent=title;$('body').innerHTML=html
  if(!$('panel').open)$('panel').showModal()
}
$('closePanel').onclick=()=>$('panel').close()
$('legend').innerHTML=Object.values(colors).map((c,i)=>'<div style="color:'+c+'">● '+['Ground','< 10,000 ft','10–19,999 ft','20–29,999 ft','30,000+ ft','Unknown'][i]+'</div>').join('')
for(const id in options)$(id).onclick=()=>{options[id]=!options[id];localStorage.royalDisplay=JSON.stringify(options);render()}
$('basemap').onclick=()=>switchGlobe(!tilesOn)
$('filter').oninput=render
for(const id of ['entries','grid'])$(id).onclick=e=>{const row=e.target.closest('[data-id]');if(row)selectAircraft(row.dataset.id)}
$('tableView').onclick=()=>{inTable=true;render()}
$('radar').onclick=()=>{inTable=false;render()}
function wirePhoto(){
  const img=$('inspect').querySelector('img')
  if(img)img.onclick=()=>panel(call(last),photoHTML)
}
let autoPhotos=localStorage.royalAutoPhotos!=='off'
let photoQueue=Promise.resolve(),nextPhoto=0
const photoCache=new Map()
const waitPhoto=ms=>new Promise(resolve=>setTimeout(resolve,ms))

async function photo(id,archive=false,automatic=false){
  if(state.demo||!id||(automatic&&!autoPhotos))return
  const target=archive?$('archivePhoto'):null
  const token=archive?null:++profileToken
  const active=()=>archive
    ? target && $('panel').open && target===$('archivePhoto')
    : selected===id && token===profileToken
  function display(html){
    if(!active())return
    if(archive)target.innerHTML=html
    else{photoHTML=html;render()}
  }
  if(!/^[0-9a-f]{6}$/i.test(id))return display('<p>No ICAO photo available.</p>')
  const key=id.toLowerCase()+'-'+Boolean(state.online)
  if(automatic&&photoCache.has(key))return display(photoCache.get(key))
  display('<p>Loading aircraft photo…</p>')
  if(automatic)await waitPhoto(550)
  if(!active())return
  photoQueue=photoQueue.then(async()=>{
    if(!active())return
    if(automatic&&photoCache.has(key))return display(photoCache.get(key))
    if(nextPhoto>Date.now())await waitPhoto(nextPhoto-Date.now())
    if(!active())return
    const hexdb=Boolean(state.online)
    nextPhoto=Date.now()+3150
    const {photo:p,status,meta}=await api('profile',{id,hexdb})
    if(!active())return
    let html=p?'<img class="photo" alt="Aircraft '+esc(id)+'" src="'+esc(p.src)+'"><a target="_blank" rel="noreferrer" href="'+esc(p.link)+'">'+esc(p.credit)+' / '+esc(p.source)+'</a>':'<p>'+esc(status)+'</p>'
    if(hexdb)html+='<p>'+esc(meta.status)+'</p>'+fields(meta.details)
    if(p){
      photoCache.set(id.toLowerCase()+'-'+hexdb,html)
      if(photoCache.size>24)photoCache.delete(photoCache.keys().next().value)
    }
    display(html)
  }).catch(e=>display('<p>'+esc(e.message)+'</p>'))
  return photoQueue
}
$('settings').onclick=()=>{
  panel('Receiver', '<p>'+esc(state.status)+' · RTL-SDR / 1090 MHz. History and reception records stay local. Quit stops this service and any decoder it launched.</p>'+btn('restart','Restart decoder')+btn('noCenter','Sort by altitude')+
    (state.demo?'<p>Simulated aircraft. History is in memory. Satellite imagery requires internet.</p>':'<h3>Aircraft data</h3><p>HexDB receives aircraft IDs and callsigns for private hobby lookups. Routes are estimates. A trailing ~ marks an inferred flight number. <a href="https://hexdb.io/terms" target="_blank" rel="noreferrer">HexDB terms</a></p>'+btn('online',state.online?'Disable HexDB':'Enable HexDB')+btn('update','Update offline catalog')+'<h3>Aircraft photos</h3><p>Selected ICAO addresses go to Planespotters. Enabling HexDB also allows fallback photos and details.</p>'+btn('autoPhotos',autoPhotos?'Disable automatic photos':'Enable automatic photos')))
  $('restart').onclick=async()=>{await api('restart');$('panel').close()}
  $('noCenter').onclick=()=>center({code:''})
  if(state.demo)return
  $('online').onclick=async()=>{
    const enabled=!state.online
    await api('online',{enabled})
    state.online=enabled
    $('panel').close()
  }
  $('update').onclick=async e=>{e.target.disabled=true;e.target.textContent='Downloading…';try{e.target.textContent=(await api('update'))+' records installed'}finally{e.target.disabled=false}}
  $('autoPhotos').onclick=()=>{
    autoPhotos=!autoPhotos
    localStorage.royalAutoPhotos=autoPhotos?'on':'off'
    profileToken++;photoHTML='';photoCache.clear()
    $('panel').close();render()
    if(autoPhotos&&selected)photo(selected,false,true)
  }
}
async function savedRadars(){
  const sites=await api('sites')
  const source=state.receiverPoint||state.center
  const coordinates=p=>p.map(n=>n.toFixed(6)).join(', ')
  const save=source?'<p>Save '+(state.receiverPoint?'the active receiver':'the current map centre')+' · '+coordinates(source)+'</p>'+
    '<form id="newSite"><input id="siteName" required maxlength="48" placeholder="Radar name" aria-label="Radar name">'+btn('addSite','Save location')+'</form>':''
  panel('Saved radars','<p>Select a location to set the fixed receiver and centre both maps there. This replaces GPSD tracking.'+
    (state.demo?' Demo locations last only for this session.':'')+'</p><div id="siteRows"></div>'+save+btn('newPin','Pin another location'))
  $('newPin').onclick=()=>startPin()
  if(source)$('newSite').onsubmit=async e=>{
    e.preventDefault()
    await api('save-site',{point:source,name:$('siteName').value})
    await savedRadars()
  }
  for(const site of sites){
    const row=document.createElement('div')
    row.className='row siteRow'
    const use=document.createElement('button'),remove=document.createElement('button')
    use.textContent=site.name
    const coords=document.createElement('small')
    coords.textContent=coordinates([site.lat,site.lon])
    use.append(coords)
    use.onclick=async()=>{
      Object.assign(state,await api('use-site',{id:site.id}))
      followHeatReceiver()
      follow=false;inTable=false;lastCentre=''
      $('panel').close()
      render()
      notify('Receiver set to '+site.name)
    }
    remove.textContent='Remove'
    remove.onclick=async()=>{
      if(!confirm('Remove '+site.name+' from saved radars? Coverage history will be kept.'))return
      await api('delete-site',{id:site.id})
      await savedRadars()
    }
    row.append(use,remove)
    $('siteRows').append(row)
  }
}
$('sitesBtn').onclick=savedRadars

async function center(q){
  clearHeatFit()
  await api('center',q);follow=false;inTable=false;$('panel').close()
  state=await api('state');render()
}
// One browser fix per click. Keep the result in this dialog until confirmed.
function locate(){
  panel('Use my location',
    '<p id="fixStatus" role="status">Waiting for your browser to share a location…</p>'+
    '<div id="fixActions"></div>'+btn('retryFix','Try again'))
  const status=$('fixStatus'), actions=$('fixActions'), retry=$('retryFix')
  const current=()=>$('panel').open && $('fixStatus')===status
  retry.onclick=locate
  retry.hidden=true
  function fail(error){
    if(!current())return
    retry.hidden=false
    status.textContent=({
      1:'Location access is blocked. Allow location for this site in your browser’s site permissions, then try again.',
      2:'Your browser could not estimate your position. Check system location services or enter coordinates in Coverage.',
      3:'The location request timed out. Try again or enter coordinates in Coverage.'
    })[error.code]||'Location is unavailable. Open the app at its local 127.0.0.1 address in a browser with location support.'
  }
  function show({coords}){
    if(!current())return
    const {latitude,longitude,accuracy}=coords
    if(![latitude,longitude,accuracy].every(Number.isFinite)||Math.abs(latitude)>90||Math.abs(longitude)>180||accuracy<0){
      fail({code:2});return
    }
    const point=[latitude,longitude]
    const estimate=accuracy>=1000?(accuracy/1000).toFixed(1)+' km':Math.ceil(accuracy)+' m'
    status.textContent=point.map(n=>n.toFixed(5)).join(', ')+' · Estimated accuracy ±'+estimate
    retry.hidden=false
    actions.innerHTML=(accuracy>100?'<p><strong>Approximate location.</strong> A rough estimate can distort reception records. Check the map before setting the receiver.</p>':'')+
      '<p>Centre the map and measure aircraft distances from here. Online imagery providers can see the area you view.</p>'+
      btn('fixPin','Refine on satellite map')+btn('fixMap','Centre map only')+
      '<p>Only set the receiver if your antenna is here. This saves a fixed site in local coverage history and replaces any active GPSD tracking. Run this again if you move.</p>'+
      btn('fixReceiver','Set receiver only')+btn('fixBoth','Set receiver and centre map')
    async function apply(map,receiver){
      if(!current())return
      for(const button of actions.querySelectorAll('button'))button.disabled=true
      try{
        if(receiver)await api('location',{source:'manual',point})
        if(map)await center({code:'My location',point})
        else if(current())await coverage()
      }finally{
        for(const button of actions.querySelectorAll('button'))button.disabled=false
      }
    }
    $('fixPin').onclick=()=>startPin(point,accuracy)
    $('fixMap').onclick=()=>apply(true,false)
    $('fixReceiver').onclick=()=>apply(false,true)
    $('fixBoth').onclick=()=>apply(true,true)
  }
  try{
    if(!navigator.geolocation)return fail({})
    navigator.geolocation.getCurrentPosition(show,fail,{enableHighAccuracy:true,maximumAge:0,timeout:20000})
  }catch(error){fail(error)}
}
$('locate').onclick=locate

async function geography(path=[]){
  panel('Browse airports','Loading directory…')
  const choices=await api('geo',{path})
  panel('Browse airports',btn('back','Back')+'<input id="find" placeholder="Filter"><p></p><div id="choices"></div>')
  $('back').onclick=()=>path.length?geography(path.slice(0,-1)):$('airport').click()
  const show=()=>$('choices').innerHTML=choices.filter(x=>x.join(' ').toLowerCase().includes($('find').value.toLowerCase())).map(([k,v])=>'<button data-key="'+esc(k)+'">'+esc(v)+'</button>').join('')
  $('choices').onclick=async e=>{const k=e.target.dataset.key;if(k!=null)path.length===3?center(await api('airport',{ident:k})):geography([...path,k])}
  $('find').oninput=show;show()
}
$('airport').onclick=()=>{
  panel('Radar centre','<p>Use an IATA or ICAO code. The first live search downloads the OurAirports directory. Coverage uses a separate receiver location.</p><form id="lookup"><input id="code" required placeholder="YYZ or CYYZ">'+btn('go','Centre map')+'</form>'+btn('browse','Browse by country'))
  $('lookup').onsubmit=async e=>{e.preventDefault();$('go').textContent='Searching…';try{await center(await api('airport',{code:$('code').value}))}finally{$('go').textContent='Centre map'}}
  $('browse').onclick=()=>geography();$('code').focus()
}
function pager(n,start,fn){
  $('prev').disabled=start===0;$('next').disabled=start+50>=n
  $('prev').onclick=()=>fn(Math.max(0,start-50));$('next').onclick=()=>fn(start+50)
}
const pages=(n,i)=>btn('prev','‹')+' '+Math.min(n,i+1)+'–'+Math.min(i+50,n)+' of '+n+' '+btn('next','›')
async function historyPage(start=0){
  offset=start
  const [n,i,rows]=await api('history',{search,offset})
  panel('Local history · UTC','<form id="searchForm"><input id="search" placeholder="ICAO, type, callsign…" value="'+esc(search)+'">'+btn('searchBtn','Search')+'</form>'+pages(n,i)+table(['ICAO','Callsign','Registration','Type','Last seen','Visits'],rows.map(r=>tr(r.address,[r.address,r.callsign,r.registration,r.type_code,date(r.last_seen),r.encounters]))))
  $('searchForm').onsubmit=e=>{e.preventDefault();search=$('search').value;historyPage()}
  pager(n,i,historyPage);wireRows()
}
function wireRows(back=()=>historyPage(offset)){
  $('body').querySelectorAll('[data-id]').forEach(el=>el.onclick=()=>detail(el.dataset.id,false,0,back))
}
async function detail(id,daily=false,start=0,back=()=>historyPage(offset)){
  const [a,n,i,rows]=await api('detail',{id,daily,offset:start})
  if(!a)return notify('No archive record')
  panel('Aircraft '+id+' · UTC',btn('back','Back')+btn('daily',daily?'Encounters':'Daily sightings')+(state.demo?'':btn('profile','Look up profile'))+'<div id="archivePhoto"></div>'+fields(a)+pages(n,i)+table(Object.keys(rows[0]||{}),rows.map(r=>'<tr>'+Object.values(r).map(v=>'<td>'+esc(typeof v==='number'&&v>1e9?date(v):v)+'</td>').join('')+'</tr>')))
  $('back').onclick=back;$('daily').onclick=()=>detail(id,!daily,0,back)
  if($('profile')){
    $('profile').onclick=()=>photo(id,true)
    photo(id,true,true)
  }
  pager(n,i,s=>detail(id,daily,s,back))
}
$('historyView').onclick=()=>historyPage()
async function legacyCollection(){
  const rows=await api('collection')
  let group='type_code',rare=false,term=''
  function groups(){
    const map=new Map()
    for(const r of rows){
      if(![r[group],r.model].join(' ').toLowerCase().includes(term.toLowerCase()))continue
      if(!map.has(r[group]))map.set(r[group],[])
      map.get(r[group]).push(r)
    }
    panel('Collection · '+rows.length+' aircraft',btn('group',group==='type_code'?'By airline':'By type')+btn('rare',rare?'Most common first':'Rarest first')+'<input id="term" placeholder="Search" value="'+esc(term)+'"><div id="groups"></div>')
    $('group').onclick=()=>{group=group==='type_code'?'airline':'type_code';groups()}
    $('rare').onclick=()=>{rare=!rare;groups()}
    $('term').oninput=e=>{term=e.target.value;groups();$('term').focus()}
    for(const [name,items] of [...map].sort((a,b)=>(rare?1:-1)*(a[1].length-b[1].length))){
      const b=document.createElement('button');b.textContent=name+' · '+items.length;$('groups').append(b)
      b.onclick=function list(){
        panel(name,btn('back','All groups')+table(['ICAO','Registration','Model','Airline','Encounters'],items.map(r=>tr(r.address,[r.address,r.registration,r.model,r.airline,r.encounters]))))
        $('back').onclick=groups;wireRows(list)
      }
    }
  }
  groups()
}
$('records').onclick=async()=>{
  const {range,best_day,...stats}=await api('records')
  stats.collection_goal=[100,500,1000,5000,10000].find(n=>n>stats.unique)||'10,000 reached'
  if(range)stats.range_goal_km=[50,100,200,300,500].find(n=>n>range.max_range)||'500 reached'
  if(stats.longest_session){stats.longest_session_seconds=stats.longest_session;delete stats.longest_session}
  for(const key in stats)if(Array.isArray(stats[key]))stats[key]=fmt(stats[key][0])+' · '+date(stats[key][1])
  panel('Reception records · UTC',fields({...stats,busiest:best_day.join(' · ')})+'<h3>Furthest reception</h3>'+(range?fields(range):'<p>Set your receiver position in Coverage to record range.</p>'))
}
async function coverage(site){
  const r=await api('coverage',{site})
  panel('Receiver coverage','<p>'+esc(r.error||r.status)+' Coordinates are stored locally for range measurements.</p>'+btn('locateSite','Use my location')+btn('pinSite','Pin my location')+btn('manual','Set coordinates')+btn('gps','GPSD')+btn('pause','Pause')+btn('refresh','Refresh')+'<p></p><select id="sites">'+r.sites.map(s=>'<option value="'+s.id+'" '+(s.id===r.site?'selected':'')+'>'+esc((s.source==='manual'?'Fixed':s.source)+' · '+s.lat+', '+s.lon+' · '+fmt(s.max_range)+' km')+'</option>').join('')+'</select><canvas width="460" height="460" id="polar" style="display:block;max-width:100%;margin:auto"></canvas><small>15° sectors · 10 km rings · Brighter cells indicate more samples</small>'+fields(r.diagnostics))
  if(r.site){
    const show=document.createElement('button')
    show.textContent='Show in Airspace'
    show.onclick=()=>{ $('panel').close();showHeatSite(r.site===r.active?'':String(r.site)) }
    $('sites').after(show)
  }
  $('pinSite').onclick=()=>startPin()
  $('locateSite').onclick=locate
  $('sites').onchange=e=>coverage(+e.target.value)
  $('refresh').onclick=()=>coverage(r.site)
  for(const source of ['manual','gps','pause'])$(source).onclick=async()=>{
    let point
    if(source==='manual'){
      const raw=prompt('Actual receiver latitude, longitude')
      if(!raw)return
      point=raw.split(',').map(v=>v.trim())
      if(point.length!==2||point.includes(''))return alert('Enter two coordinates')
    }
    await api('location',{source,point});coverage()
  }
  const g=$('polar').getContext('2d'),rings=Math.max(5,...r.cells.map(x=>x.ring+1)),step=200/rings
  g.translate(230,230);g.strokeStyle='#344552';g.fillStyle=gold;g.textAlign='center'
  g.fillText('N · '+rings*10+' km',0,-211)
  for(let i=1;i<=rings;i++){g.beginPath();g.arc(0,0,i*step,0,7);g.stroke()}
  for(const x of r.cells){
    const a=(x.sector*15-90)*rad,b=a+15*rad
    g.beginPath();g.arc(0,0,(x.ring+1)*step,a,b);g.arc(0,0,x.ring*step,b,a,true)
    g.fillStyle='rgba(246,195,108,'+Math.min(1,.23+Math.log10(x.samples)*.24)+')';g.fill()
  }
}
$('coverage').onclick=()=>coverage()
document.onkeydown=e=>{
  if(pinDraft){
    if(e.key==='Escape')finishPin()
    return
  }
  if($('panel').open||['INPUT','SELECT'].includes(e.target.tagName)||e.ctrlKey||e.altKey||e.metaKey)return
  const id={l:'labels',p:'trail',t:'toggleList',v:'legendBtn',h:'historyView',a:'airport',m:inTable?'radar':'tableView',b:'photo',f:'photo','+':'plus','-':'minus'}[e.key.toLowerCase()]
  if(id)$(id)?.click()
  if(e.key==='Escape')selectAircraft('')
  if(['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault()
    const rows=filtered(),i=rows.findIndex(a=>a.hex===selected)
    selectAircraft(rows[Math.max(0,Math.min(rows.length-1,i+(e.key==='ArrowDown'?1:-1)))]?.hex||'')
  }
}
poll()
