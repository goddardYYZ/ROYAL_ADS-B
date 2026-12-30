"""Airport geometry, estimated queues and near-runway movement observations."""
import csv
import io
import math
import os
import tempfile
import time
from collections import Counter
import airband
import adsb_radar as geo
import motion


def parse(data,icao):
    ends=[]
    for row in csv.DictReader(io.StringIO(data)):
        if row.get('airport_ident')!=icao or row.get('closed')=='1':continue
        for side,other in [('le','he'),('he','le')]:
            try:
                def point(k):
                    return geo.position(row[k+'_latitude_deg'],row[k+'_longitude_deg'])
                threshold=point(side)
                far=point(other)
                length,bearing=geo.relative(threshold,far)
                if length<.2:continue
                ends.append(dict(name=row[side+'_ident'],threshold=threshold,far=far,
                    length=round(length,2),heading=bearing,elevation=geo.number(row.get(side+'_elevation_ft')),
                    approach=geo.destination(threshold,bearing+180,12)))
            except (KeyError,ValueError,TypeError):
                continue
    return ends


def load(code,demo):
    code=airband.normalize_airport_code(code)
    if demo:
        directory=airband.demo_airports()[0]
    elif code in ('YYZ','CYYZ'):
        directory={'CYYZ':dict(ident='CYYZ',code='CYYZ',iata='YYZ',lat=43.6777,lon=-79.6248)}
    else:
        directory=airband.load_directory(include_airports=True)[2]
    a=airband.airport_by_code(directory,code)
    if demo:
        data='airport_ident,le_ident,he_ident,le_latitude_deg,le_longitude_deg,he_latitude_deg,he_longitude_deg,le_elevation_ft,he_elevation_ft\n'
        data+=f"{a['ident']},09,27,{a['lat']},{a['lon']-.02},{a['lat']},{a['lon']+.02},500,500"
    else:
        cache=airband.CACHE.with_name('runways.csv')
        if not cache.exists() or time.time()-cache.stat().st_mtime>2592000:
            try:
                data=airband.download_csv('runways.csv')
                if 'le_latitude_deg' not in data:
                    raise ValueError('Invalid runway data')
                cache.parent.mkdir(parents=True,exist_ok=True)
                with tempfile.NamedTemporaryFile('w',dir=cache.parent,delete=False) as f:f.write(data)
                os.replace(f.name,cache)
            except (OSError,ValueError):
                if not cache.exists():raise
        data=cache.read_text()
    return dict(code=a['code'],centre=(a['lat'],a['lon']),ends=parse(data,a['ident']))


def alignment(ends,a):
    data=motion.vector(a)
    if not data:return
    pos,track,rate=data
    if not .025<rate<.19:return
    matches=[]
    for end in ends:
        angle=abs((track-end['heading']+180)%360-180)
        if angle>16:continue
        dist,b=geo.relative(end['threshold'],pos)
        delta=math.radians(b-end['heading'])
        cross=abs(dist*math.sin(delta))
        along=dist*math.cos(delta)
        agl=geo.number(a.get('alt_baro',a.get('altitude')))
        if agl is None or end['elevation'] is None:continue
        agl-=end['elevation']
        if cross>.45+dist*.04 or dist>22 or agl>max(1500,dist*300) or agl< -400:continue
        matches.append((cross+angle*.05,end['name'],along,agl,dist,rate,end['length']))
    if matches:return min(matches)


class Operations:
    def __init__(self):
        self.field=None
        self.queue=[]
        self.last={}
        self.error=''

    def select(self,field):
        self.field=field
        self.last={}
        self.queue=[]
        self.error=''
        return field

    def observe(self,log,db,rows,stamp):
        if not self.field:return
        code=self.field['code']
        queue=[]
        for a in rows:
            match=alignment(self.field['ends'],a)
            if not match:continue
            _,name,along,agl,dist,rate,length=match
            addr=a['hex']
            vs=geo.number(a.get('baro_rate',a.get('geom_rate')),0)
            prev=self.last.get(addr)
            approach=along<0 and vs< -100
            event=None
            if approach and dist<=6:
                self.last[addr]=(stamp,name,agl)
            recent=prev and prev[1]==name and 0<stamp-prev[0]<90
            if recent and vs>700 and agl>prev[2]+150 and prev[2]<1000:
                event='Possible go-around'
            elif recent and -.4<along<length and agl<180:
                event='Arrival estimate'
            elif not recent and 0<along<length+4 and 80<agl<1500 and vs>400:
                event='Departure estimate'
            if approach or event:
                queue.append(dict(address=addr,call=a.get('flight') or addr,runway=name,
                                  km=round(dist,1),eta=round(-along/rate) if approach else None,event=event or 'Approach'))
            if event:
                if db.execute('SELECT 1 FROM movements WHERE address=? AND airport=? AND event=? AND stamp>?',(addr,code,event,stamp-300)).fetchone():continue
                db.execute('INSERT OR IGNORE INTO movements VALUES(?,?,?,?,?)',(stamp,addr,code,name,event))
                log.event(db,stamp,event,addr,f'{code} {name} · {addr} · {event} · low confidence',1)
        self.queue=sorted(queue,key=lambda a:a['km'])
        self.last={k:v for k,v in self.last.items() if stamp-v[0]<90}

    def report(self,db):
        field=self.field or {}
        rows=[dict(r) for r in db.execute('SELECT * FROM movements WHERE airport=? AND stamp>? ORDER BY stamp DESC',(field.get('code',''),time.time()-86400))]
        counts=Counter(r['runway'] for r in rows if r['event']!='Possible go-around')
        arrivals=[r['stamp'] for r in rows if r['event']=='Arrival estimate']
        return dict(field=field,queue=self.queue,events=rows[:100],counts=counts,error=self.error,
                    hourly=sum(r['stamp']>time.time()-3600 for r in rows),
                    spacing=round((arrivals[0]-arrivals[-1])/(len(arrivals)-1)) if len(arrivals)>1 else None)
