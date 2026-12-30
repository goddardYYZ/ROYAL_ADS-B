'use strict'
const shapes=new Map()
function shapeOf(row){
  const d=row.details||{}
  const key=d.shape?d.type_code:'generic'
  if(shapes.has(key))return shapes.get(key)
  const kind=d.shape||'twin',L=d.length_m||38,W=d.span_m||35
  const width=13*W/Math.max(W,L),length=13*L/Math.max(W,L)
  const size=Math.max(20,Math.min(40,18+Math.sqrt(L)*2.4))
  const p=new Path2D()
  function poly(points){
    points.forEach(([x,y],i)=>p[i?'lineTo':'moveTo'](width*x,length*y))
    p.closePath()
  }
  p.ellipse(0,0,kind==='rotor'?3:1.6,length,0,0,Math.PI*2)
  if(kind==='rotor'){
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2
      poly([[0,0],[Math.cos(a),Math.sin(a)],[Math.cos(a+.14),Math.sin(a+.14)]])
    }
    p.rect(-4,length-2,8,1.5)
  }else for(const s of [-1,1]){
    const straight=['light','prop'].includes(kind),sweep=straight?.02:.42
    poly([[0,-.33],[s,sweep-.19],[s,sweep-.05],[0,.14]])
    poly([[0,.53],[s*.4,.8],[s*.4,.96],[0,.82]])
    if(kind!=='light')for(const u of kind==='quad'?[.36,.7]:[kind==='rear'?.23:.4]){
      const y=kind==='rear'?.35:sweep*u-.41
      p.rect(width*u*s-1,length*y,2,4.2)
      if(kind==='prop')p.rect(width*u*s-2.6,length*y,5.2,.9)
    }
  }
  if(kind==='triple')p.rect(-1.5,length*.5,3,6)
  const result={p,size,key}
  if(shapes.size<512)shapes.set(key,result)
  return result
}

function tierColor(d){
  return ['#a3abb6','#69de91','#58baff','#c495fc','#ffd666','#ff586f','#ff98f3'][d.tier]||'#fff'
}
