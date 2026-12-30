"""Original low-poly aircraft meshes, metres. Local +Z nose, +Y up."""
from functools import lru_cache
import math
import json
import struct
from identity import TYPES


@lru_cache(maxsize=96)
def build(code,paint=False):
    length,span,shape=TYPES[code]
    parts=[[] for _ in range(5)]

    def tube(x,y,z,r,l,material=0):
        prev=None
        for pos,scale in [(-.5,.05),(-.35,.72),(-.22,1),(.32,1),(.44,.8),(.5,.06)]:
            ring=[(x+r*scale*math.cos(i*math.pi/6),y+r*scale*math.sin(i*math.pi/6),z+l*pos) for i in range(12)]
            if prev:
                for i in range(12):
                    parts[material].extend([prev[i-1],prev[i],ring[i],prev[i-1],ring[i],ring[i-1]])
            prev=ring

    def panel(a,b,c,d,material):
        parts[material].extend([a,b,c,c,d,a])

    body=min(.09*span,.062*length)
    tube(0,0,0,body,length)
    tube(0,.68*body,.389*length,.48*body,.105*length,2)
    panel((0,0,-.47*length),(0,.19*length,-.49*length),(0,.19*length,-.44*length),(0,0,-.23*length),1)
    for side in (-1,1):
        tip=side*span*.5
        sweep=.02 if shape in ('prop','light') else .15
        if shape=='rotor':
            panel((0,body,0),(tip,1.3*body,.2),(tip,1.3*body,-.2),(0,body,-.3),2)
            panel((0,body,0),(.2,1.3*body,tip),(-.2,1.3*body,tip),(-.3,body,0),2)
        else:
            y=body*.65 if shape in ('light','prop') else -body*.4
            panel((0,y,.15*length),(tip,y+body*.6,-sweep*length),(tip,y+body*.6,-(sweep+.046)*length),(0,y,-.11*length),0)
            tube(tip,y+body*.6,-(sweep+.02)*length,.055*body,.04*length,3 if side==1 else 4)
            if shape!='light':
                for ratio in ([.38,.7] if shape=='quad' else [.23] if shape=='rear' else [.4]):
                    tube(ratio*tip,body*.3 if shape=='rear' else y-.7*body,
                         (-.29 if shape=='rear' else .075)*length,.59*body,.155*length,1)
        panel((0,0,-.33*length),(.39*tip,body*.3,-.41*length),(.39*tip,body*.3,-.47*length),(0,0,-.44*length),1)
    if shape=='triple':tube(0,body*1.55,-.38*length,body*.6,length*.16,2)
    palette=[[.88,.9,.94],[.92,.54,.07] if paint else [.08,.19,.34],[.02,.045,.075],[1,0,0],[0,1,.35]]
    data=bytearray()
    views=[];accessors=[];primitives=[]
    for idx,vertices in enumerate(parts):
        if not vertices:continue
        offset=len(data)
        for pt in vertices:data.extend(struct.pack('<fff',*pt))
        n=len(views)
        views.append(dict(buffer=0,byteOffset=offset,byteLength=len(data)-offset,target=34962))
        accessors.append(dict(bufferView=n,componentType=5126,count=len(vertices),type='VEC3',
            min=list(map(min,zip(*vertices))),max=list(map(max,zip(*vertices)))))
        primitives.append(dict(attributes=dict(POSITION=n),material=idx))
    doc=dict(asset=dict(version='2.0'),scene=0,scenes=[dict(nodes=[0])],nodes=[dict(mesh=0)],
             meshes=[dict(primitives=primitives)],buffers=[dict(byteLength=len(data))],
             bufferViews=views,accessors=accessors,materials=[dict(doubleSided=True,
             pbrMetallicRoughness=dict(baseColorFactor=rgb+[1],roughnessFactor=.7,metallicFactor=0),
             emissiveFactor=rgb if i>2 else [x*.2 for x in rgb]) for i,rgb in enumerate(palette)])
    raw=json.dumps(doc,separators=(',',':')).encode()
    raw+=b' '*(-len(raw)%4)
    return struct.pack('<4sIII4s',b'glTF',2,28+len(raw)+len(data),len(raw),b'JSON')+raw+struct.pack('<I4s',len(data),b'BIN\0')+data
