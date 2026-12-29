const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const src=require('node:fs').readFileSync(__dirname+'/app.js','utf8')
function fixture(settings={},state={}){
  const calls=[],nodes={panel:{open:true},archivePhoto:{}}
  const context=vm.createContext({
    state,localStorage:settings,selected:'',photoHTML:'',profileToken:0,
    render(){},esc:String,fields:()=>'',document:{querySelector:()=>null},
    $:id=>nodes[id],setTimeout:fn=>fn(),
    api:async (route,args)=>{
      calls.push(args)
      return {photo:{src:'image-'+args.id,credit:'Test',source:'Test'},meta:{}}
    }
  })
  vm.runInContext(src.slice(src.indexOf('function selectAircraft'),src.indexOf('function render()'))+
    src.slice(src.indexOf('let autoPhotos'),src.indexOf("$('settings').onclick")),context)
  return {calls,nodes,context}
}
const settle=()=>new Promise(resolve=>setImmediate(resolve))
test('automatic photos use Planespotters by default and reuse the session cache',async()=>{
  const {calls,context:c}=fixture()
  c.selectAircraft('abcdef')
  await settle()
  assert.match(c.photoHTML,/image-abcdef/)
  assert.equal(calls[0].hexdb,false)
  c.selectAircraft('')
  c.selectAircraft('abcdef')
  await settle()
  assert.equal(calls.length,1)
})
test('rapid selection only fetches the final aircraft',async()=>{
  const {calls,context:c}=fixture()
  c.selectAircraft('aaaaaa')
  c.selectAircraft('bbbbbb')
  await settle()
  assert.deepEqual(calls.map(a=>a.id),['bbbbbb'])
})
test('demo, opt-out and non-ICAO addresses skip automatic requests',async()=>{
  for(const f of [fixture({}, {demo:true}),fixture({royalAutoPhotos:'off'}),fixture()]){
    f.context.selectAircraft(f.context.state.demo||f.context.localStorage.royalAutoPhotos?'abcdef':'~abc123')
    await settle()
    assert.equal(f.calls.length,0)
  }
})
test('archive photos respect enabled HexDB fallback',async()=>{
  const {calls,nodes,context:c}=fixture({}, {online:true})
  await c.photo('abcdef',true,true)
  assert.equal(calls[0].hexdb,true)
  assert.match(nodes.archivePhoto.innerHTML,/image-abcdef/)
})
