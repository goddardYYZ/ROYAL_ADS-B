// Run with node --test test_location.cjs. No real position or browser needed.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const app=require('node:fs').readFileSync(__dirname+'/app.js','utf8')
function setup(){
  const calls=[],nodes={panel:{open:true}},requests=[]
  const $=id=>nodes[id]??={querySelectorAll:()=>[]}
  function panel(){nodes.fixStatus={};nodes.fixActions={querySelectorAll:()=>[]}}
  const navigator={geolocation:{getCurrentPosition:(...args)=>requests.push(args)}}
  vm.runInNewContext(app.slice(app.indexOf('function locate()'),app.indexOf('async function geography')),{
    $,navigator,panel,btn:()=>'',api:(action,q)=>calls.push([action,q.source,...q.point]),
    center:q=>calls.push(['center',q.code,...q.point]),coverage:()=>calls.push(['coverage'])
  })
  assert.equal(requests.length,0)
  $('locate').onclick()
  return {calls,$,requests}
}
const fix={coords:{latitude:43.68,longitude:-79.62,accuracy:1300}}
const map=['center','My location',43.68,-79.62],site=['location','manual',43.68,-79.62]
for(const [id,expected] of [['fixMap',[map]],['fixReceiver',[site,['coverage']]],['fixBoth',[site,map]]]){
  test(id,async()=>{
    const {calls,$,requests}=setup()
    assert.equal(requests[0][2].maximumAge,0)
    requests[0][0](fix)
    assert.match($('fixStatus').textContent,/1.3 km/)
    assert.deepEqual(calls,[])
    await $(id).onclick()
    assert.deepEqual(calls,expected)
  })
}
test('denied, unavailable and timeout allow retries without saving',()=>{
  const {calls,$,requests}=setup()
  for(const code of [1,2,3]){
    requests[code-1][1]({code})
    assert.equal($('retryFix').hidden,false)
    $('retryFix').onclick()
  }
  requests[3][0]({coords:{...fix.coords,latitude:99}})
  assert.match($('fixStatus').textContent,/could not estimate/)
  assert.deepEqual(calls,[])
})
test('late results cannot replace a new dialog',()=>{
  const {calls,$,requests}=setup()
  $('locate').onclick()
  requests[0][0](fix)
  assert.equal($('fixStatus').textContent,undefined)
  $('panel').open=false
  requests[1][0](fix)
  assert.equal($('fixStatus').textContent,undefined)
  assert.deepEqual(calls,[])
})
