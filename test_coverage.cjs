const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const source=name=>fs.readFileSync(__dirname+'/'+name+'.js','utf8')
const cells=[{sector:0,ring:0,samples:1},{sector:0,ring:1,samples:2},
  {sector:0,ring:3,samples:3},{sector:0,ring:4,samples:100},{sector:1,ring:1,samples:1100}]
const site={id:1,lat:43,lon:-79,max_range:43.4,max_bearing:5,max_air_lat:43.39,max_air_lon:-78.95}
function fixture(){
  const nodes={},fills=[]
  const ctx=new Proxy({fill(){fills.push(this.fillStyle)}},{get:(t,k)=>t[k]||(()=>{})})
  const $=id=>nodes[id]??={value:'',style:{},dataset:{},classList:{toggle(){}},clientWidth:900,clientHeight:650,
    setAttribute(){},add(){},replaceChildren(){},getContext:()=>ctx}
  const state={rows:[],demo:true,status:'Simulation',center:[43,-79],code:'YYZ',receiverPoint:[43,-79]}
  const data={site:1,sites:[site],cells,ringKm:10,sectorDegrees:15}
  const context=vm.createContext({
    document:{getElementById:$},window:{addEventListener(){}},devicePixelRatio:1,
    localStorage:{},innerWidth:1200,Option:class{},Path2D:class{},setTimeout(){},
    fetch:async path=>({json:()=>path==='/coverage'?data:state})
  })
  for(const file of ['map','globe','player','coverage','app'])vm.runInContext(source(file),context)
  return {context,$,fills}
}
test('bands preserve gaps, intensity boundaries and sector boundaries',()=>{
  const {context}=fixture()
  const bands=context.heatBands(cells,15,10,[43,-79])
  assert.equal(bands.length,4)
  assert.equal(bands[0].end,2)
  assert.equal(bands[1].start,3)
  assert.equal(bands[2].level,2)
  assert.equal(bands[3].level,3)
  assert.ok(bands[0].vertices[0][0]>43)
  assert.equal(bands[0].vertices[0][1],-79)
})
test('Airspace renders local counts and shading, fits and toggles the layer',async()=>{
  const {context:c,$,fills}=fixture()
  await new Promise(resolve=>setImmediate(resolve))
  assert.match($('heatSummary').textContent,/1,206 samples/)
  assert.match($('heatRange').textContent,/43.4 km/)
  assert.ok(fills.includes('#428ad972'))
  $('fitHeat').onclick()
  assert.equal(vm.runInContext('radius',c),60)
  $('heat').onclick()
  assert.equal($('heatPanel').hidden,true)
  assert.equal(vm.runInContext('radius',c),100)
})
test('globe preserves terrain cells on refresh and marks the real maximum',async()=>{
  const {context:c}=fixture()
  await new Promise(resolve=>setImmediate(resolve))
  const items=new Map()
  c.fakeViewer={entities:{getById:k=>items.get(k),add:v=>items.set(v.id,v)}}
  vm.runInContext('viewer=fakeViewer',c)
  const C={Cartesian3:{fromDegrees:(x,y)=>[x,y]},ClassificationType:{TERRAIN:'terrain'},
    Color:{fromCssColorString:()=>({withAlpha:()=>1})},HeightReference:{},Cartesian2:class{},
    PolygonHierarchy:class{constructor(vertices){this.vertices=vertices}}}
  for(let i=0;i<2;i++)c.drawGlobeHeat(C,new Set())
  assert.equal([...items.values()].filter(x=>x.polygon).length,4)
  assert.deepEqual([...items.values()].find(x=>x.label).position,[site.max_air_lon,site.max_air_lat])
})
