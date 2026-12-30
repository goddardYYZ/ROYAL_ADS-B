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
