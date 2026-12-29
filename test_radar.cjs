const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const read=name=>require('node:fs').readFileSync(__dirname+'/'+name+'.js','utf8')
test('ring points use the app spherical distance model, including across the dateline',()=>{
  const source=read('globe')
  const rad=Math.PI/180
  const c=vm.createContext({rad})
  vm.runInContext(source.slice(source.indexOf('function ringPoint'),source.indexOf('function globeReference')),c)
  for(const [a,b] of [[43.68,-79.62],[-15,179.99],[78,23]]){
    for(const km of [10,25,50,100,150,200]){
      for(let angle=0;angle<=360;angle+=2){
        const [x,y]=c.ringPoint([a,b],km,angle)
        const h=Math.sin((x-a)*rad/2)**2+Math.cos(x*rad)*Math.cos(a*rad)*Math.sin((y-b)*rad/2)**2
        assert.ok(Math.abs(2*6371.0088*Math.asin(Math.sqrt(h))-km)<1e-6)
        assert.ok(y>=-180&&y<=180)
      }
    }
  }
})
function fixture(){
  const nodes={}
  const $=id=>nodes[id]??={classList:{remove(){}},replaceChildren(){}}
  const c=vm.createContext({URL,$,localStorage:{}})
  vm.runInContext(read('player'),c)
  return {c,$}
}
test('accept common video URL forms and reject misleading hostnames',()=>{
  const {c}=fixture()
  const id='example0123'
  for(const root of ['youtu.be/','www.youtube.com/watch?v=','youtube.com/live/','m.youtube.com/shorts/'])
    assert.equal(c.youtubeId('https://'+root+id),id)
  for(const url of ['https://youtube.com.invalid/watch?v='+id,'https://youtu.be/a','javascript:alert(1)'])
    assert.throws(()=>c.youtubeId(url))
})
test('volume, mute, restore and shutdown use the visible player',()=>{
  const {c,$}=fixture()
  const calls=[]
  c.fake={mute:()=>calls.push('mute'),unMute:()=>calls.push('on'),setVolume:v=>calls.push(v),destroy:()=>calls.push('destroy')}
  vm.runInContext('ytPlayer=fake;ytReady=true',c)
  c.setLevel(100)
  $('mute').onclick()
  $('mute').onclick()
  c.setLevel(0)
  c.stopPlayer()
  assert.deepEqual(calls,[100,'on',0,'mute',100,'on',0,'mute','destroy'])
  assert.equal($('playerDock').hidden,true)
})
