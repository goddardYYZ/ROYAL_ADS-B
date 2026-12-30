const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const source=require('node:fs').readFileSync(__dirname+'/globe.js','utf8')
function setup(){
  const nodes={},markers=new Map(),calls=[]
  const $=id=>nodes[id]??={}
  const ctx=vm.createContext({
    $,state:{center:[44,-79],centreAccuracy:2000},follow:false,inTable:false,
    quitting:false,tilesOn:true,render(){},followHeatReceiver(){},notify(){},
    document:{body:{classList:{add(){},remove(){}}}},
    Cesium:{
      Cartesian3:{fromDegrees:(x,y)=>[x,y]},Cartographic:{fromDegrees(){},fromCartesian:p=>p},
      Color:{},HeightReference:{},Math:{toDegrees:r=>r*180/Math.PI},
      Cartesian2:class{},HeadingPitchRange:class{},Matrix4:{}
    },
    api:async(action,q)=>{calls.push([action,...q.point]);return {center:q.point}},
    fake:{trackedEntity:null,resize(){},
      entities:{add:e=>markers.set(e.id,e),removeAll:()=>markers.clear(),removeById:id=>markers.delete(id)},
      scene:{globe:{getHeight:()=>0,pick:ray=>ray},requestRender(){}},
      camera:{getPickRay:p=>p,lookAt(){},lookAtTransform(){}}}
  })
  $('panel').close=()=>{}
  vm.runInContext(source+'\nviewer=fake',ctx)
  return {ctx,markers,calls,$}
}
test('pick terrain, adjust, then submit only the last point in latitude/longitude order',async()=>{
  const {ctx,markers,calls,$}=setup()
  await ctx.startPin()
  assert.deepEqual(markers.get('start').position,[-79,44])
  ctx.placePin(undefined)
  assert.equal($('savePin').disabled,true)
  ctx.placePin({latitude:0,longitude:0})
  ctx.placePin({latitude:Math.PI/4,longitude:-Math.PI/2})
  assert.deepEqual(markers.get('draft').position,[-90,45])
  assert.equal(calls.length,0)
  await ctx.savePin()
  assert.deepEqual(calls,[['pin-location',45,-90]])
  assert.equal(markers.size,0)
})
test('cancel leaves the original centre and receiver alone',async()=>{
  const {ctx,calls,markers}=setup()
  await ctx.startPin([40,-81],30)
  ctx.placePin({latitude:0,longitude:0})
  ctx.finishPin()
  await ctx.savePin()
  assert.deepEqual(ctx.state.center,[44,-79])
  assert.equal(calls.length,0)
  assert.equal(markers.size,0)
})
test('failed save leaves pin available for retry',async()=>{
  const {ctx,markers,$}=setup()
  ctx.api=async()=>{throw Error('disconnected')}
  await ctx.startPin()
  ctx.placePin({latitude:0,longitude:0})
  await ctx.savePin()
  assert.equal($('savePin').disabled,false)
  assert.ok(markers.has('draft'))
})
