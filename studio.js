'use strict'
const lab=(action,q)=>api('lab/'+action,q)
const pages={}
function toolsMenu(){
  panel('ROYAL · Testing '+esc(state.version),'<div id="labMenu"></div>')
  for(const [title,open] of Object.entries(pages)){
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
pages['Archive · Replay']=async()=>{
  const d=await lab('storage')
  page('Flight recorder','<h3>'+d.n+' snapshots · '+fmt(d.bytes/1048576)+' MiB</h3><p>'+date(d.start)+' to '+date(d.end)+' UTC · '+esc(d.warning)+'</p>'+
    '<canvas id="replay" width="780" height="370"></canvas><div id="stamp"></div><input type="range" id="seek" step="any" min="'+d.start+'" max="'+d.end+'" value="'+d.end+'">'+btn('play','Play')+
    '<select id="rate">'+[1,5,25,100,500].map(x=>'<option value="'+x+'">'+x+'×</option>').join('')+'</select>'+
    '<h3>Local recording</h3><form id="storage">Antenna <input required id="profile" maxlength="50" value="'+esc(d.profile)+'"> Days <input id="days" type="number" min="1" max="3650" value="'+d.days+'"> MiB <input id="mb" type="number" min="16" max="102400" value="'+d.mb+'">'+btn('apply','Apply')+'</form><p>Lower limits prune old replay frames. Collections are retained.</p>')
  $('storage').onsubmit=async e=>{
    e.preventDefault()
    if((+$('days').value<d.days||+$('mb').value<d.mb)&&!confirm('Permanently trim older replay frames?'))return
    await lab('configure',{profile:$('profile').value,days:$('days').value,mb:$('mb').value})
    pages['Archive · Replay']()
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
pages.Collection=$('collection').onclick=()=>album()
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
  if(!quiet&&a.priority>=Number(localStorage.minPriority||2)&&Date.now()/1000-a.stamp<10)notify(a.message)
}
pages['Notification history']=$('inbox').onclick=async()=>{
  const rows=await lab('alerts')
  $('inbox').classList.remove('on')
  page('In-app alerts','<h3>Banner preferences</h3><label>Priority <select id="priority"><option value="1">Normal</option><option value="2">High</option><option value="3">Critical</option><option value="4">Silent</option></select></label> Quiet hours <input id="startHour" type="number" min="0" max="23"> to <input id="endHour" type="number" min="0" max="23"><p>Local hours. Equal times disable quiet hours. Click a row to select a live aircraft.</p>'+
    table(['UTC','Event','Aircraft','Message'],rows.map(a=>tr(a.address,[date(a.stamp),a.kind,a.address,a.message]))))
  for(const [id,key,fallback] of [['priority','minPriority',2],['startHour','quietStart',0],['endHour','quietEnd',0]]){
    $(id).value=localStorage[key]||fallback
    $(id).onchange=e=>{if(e.target.validity.valid)localStorage[key]=e.target.value}
  }
  $('body').querySelectorAll('[data-id]').forEach(el=>el.onclick=()=>{
    if(state.rows.some(a=>a.hex===el.dataset.id)){$('panel').close();selectAircraft(el.dataset.id)}
  })
}
