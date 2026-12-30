const vm=require('node:vm'),fs=require('node:fs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
test('demo integrates actual loopback routes, map scripts, widgets and GLB model delivery',{timeout:20000},async t=>{
  const server=spawn('python3',['royal.py','--demo','--no-browser','--port','0'],{cwd:__dirname})
  t.after(()=>{if(server.exitCode===null)server.kill()})
  const origin=String((await once(server.stdout,'data'))[0]).trim()
  const html=await (await fetch(origin)).text()
  const nodes=new Map(),errors=[]
  const noop=()=>{}
  class Shape {ellipse(){}rect(){}lineTo(){}moveTo(){}closePath(){}}
  const brush=new Proxy({},{get:(obj,key)=>obj[key]||noop})
  function el(id){
    if(!nodes.has(id))nodes.set(id,{value:'',dataset:{},classList:{add:noop,remove:noop,toggle:noop},style:{},
      querySelectorAll:()=>[],querySelector:()=>({before:noop}),add:noop,append:noop,prepend:noop,
      setAttribute:noop,isConnected:true,getContext:()=>brush,clientWidth:900,clientHeight:660,
      replaceChildren:noop,insertAdjacentHTML:noop,showModal(){this.open=true},close(){this.open=false}})
    return nodes.get(id)
  }
  const ctx=vm.createContext({document:{getElementById:el,createElement:x=>el(Symbol(x)),querySelector:()=>null},
    window:{addEventListener:noop},innerWidth:1400,devicePixelRatio:1,Path2D:Shape,Option:class{},
    localStorage:{},navigator:{},setInterval:noop,setTimeout:noop,clearTimeout:noop,performance,URL,
    fetch:async(path,opt)=>fetch(origin+path,{...opt,headers:{...opt.headers,Origin:origin}})})
  for(const [,path] of html.matchAll(/<script src="(.*?)"/g)){
    const res=await fetch(origin+path)
    assert.equal(res.status,200)
    vm.runInContext(await res.text(),ctx,{filename:path})
  }
  await ctx.poll()
  assert.match(el('signal').textContent,/Simulation/)
  ctx.selectAircraft('c00000')
  await ctx.poll()
  assert.match(el('inspect').innerHTML,/Trans-Canada/)
  el('facet').value='country'
  await el('collection').onclick()
  const data=await vm.runInContext("lab('collection',{source:'local'})",ctx)
  const original=ctx.fetch
  ctx.fetch=async()=>new Response(JSON.stringify({...data,catalog:1735689600}))
  await el('collection').onclick()
  assert.match(el('body').innerHTML,/registered owner · 2025-01-01 00:00:00/)
  ctx.fetch=async()=>new Response(JSON.stringify({...data,catalog:1735689600000000000}))
  await el('collection').onclick()
  ctx.fetch=original
  assert.match(el('body').innerHTML,/registered owner · —/)
  assert.match(el('body').innerHTML,/18 aircraft/)
  await ctx.observatory()
  await ctx.conditions()
  await ctx.api('operations',{code:'YYZ'})
  await ctx.operationsPage()
  ctx.cameraPanel()
  await vm.runInContext("labPages['Statistics · Live']()",ctx)
  await vm.runInContext("labPages['Archive · Replay']()",ctx)
  await el('inbox').onclick()
  const model=await fetch(origin+'/models/BCS3-gold.glb')
  assert.equal(model.status,200)
  assert.equal(Buffer.from(await model.arrayBuffer()).toString('ascii',0,4),'glTF')
  await ctx.api('quit')
  const [code]=await once(server,'exit')
  assert.equal(code,0)
})
