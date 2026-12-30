"""Short constant-velocity projections and conservative observational heuristics."""
from collections import deque
import math
import adsb_radar as radar

def vector(a):
    speed=radar.number(a.get('gs',a.get('speed')))
    track=radar.number(a.get('track'))
    age=radar.number(a.get('seen_pos',a.get('seen')),999)
    if speed is None or track is None or not 5<=speed<=1500 or not 0<=track<=360 or not 0<=age<=10:
        return None
    try:
        pos=radar.position(a.get('lat'),a.get('lon'))
    except (TypeError,ValueError):
        return None
    return pos,track,speed*1.852/3600

def project(a,centre):
    data=vector(a)
    if not data:return {}
    pos,track,rate=data
    z=radar.number(a.get('alt_baro',a.get('altitude')))
    climb=radar.number(a.get('baro_rate',a.get('geom_rate')),0)
    points=[]
    for t in (0,30,60,300):
        alt=z+climb*t/60 if z is not None else None
        points.append([t,*radar.destination(pos,track,t*rate),alt])
    result={'points':points}
    if centre:
        d,b=radar.relative(pos,centre)
        t=min(300,max(0,d*math.cos(math.radians(b-track))/rate))
        near=radar.destination(pos,track,t*rate)
        result.update(seconds=round(t),closest=round(radar.relative(centre,near)[0],2))
    return result

class Monitor:
    def __init__(self):
        self.history={}
        self.last_clean=0

    def detect(self,a,stamp):
        data=vector(a)
        if not data:return []
        if stamp-self.last_clean>60:
            self.history={k:h for k,h in self.history.items() if h and stamp-h[-1][0]<300}
            self.last_clean=stamp
        pos,track,rate=data
        ident=a['hex']
        log=self.history.setdefault(ident,deque(maxlen=160))
        events=[]
        if log and stamp-log[-1][0]<4:return []
        if log and stamp-log[-1][0]>25:log.clear()
        vs=radar.number(a.get('baro_rate',a.get('geom_rate')))
        log.append((stamp,track,vs,pos))
        if len(log)>=3 and all(p[2] is not None and p[2]<=-4000 for p in list(log)[-3:]):
            events.append(('Descent','Sustained descent ≥4,000 ft/min · measured',2))
        if len(log)>=10:
            turns=sum((b[1]-a[1]+180)%360-180 for a,b in zip(log,list(log)[1:]))
            if abs(turns)>620:
                events.append(('Holding','Repeated turns · possible hold · low confidence',1))
            elif abs(turns)>310:
                events.append(('Circling','Near-complete turn · medium confidence',1))
        return events
