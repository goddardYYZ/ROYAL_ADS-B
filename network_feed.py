"""Optional secondary aircraft.json source. Never passed to the local archive."""
import json
import math
import time
from urllib.request import Request, urlopen
from urllib.parse import urlsplit

import adsb_radar as radar
import aircraft_history as history


def download(url):
    if urlsplit(url).scheme not in ('https','http'):
        raise ValueError('Expected an HTTP(S) aircraft.json URL')
    with urlopen(Request(url,headers={'Accept':'application/json'}),timeout=4) as response:
        raw=response.read(8388609)
    if len(raw)>8388608:
        raise ValueError('Feed too large')
    data=json.loads(raw)
    stamp=history.number(data.get('now'))
    if stamp is None or not -5<=time.time()-stamp<=60:
        raise ValueError('Missing or stale network timestamp')
    if not isinstance(data.get('aircraft'),list):
        raise ValueError('Expected aircraft.json')
    return stamp,radar.recent_aircraft(data['aircraft'])


class Secondary:
    def __init__(self,url):
        self.url=url
        self.pending=None
        self.next=0
        self.status='Connecting' if url else ''
        self.stamp=0
        self.rows=[]
        self.trail=radar.TrailHistory()

    def poll(self,executor,now):
        if not self.url:
            return
        if self.pending and self.pending.done():
            try:
                self.stamp,self.rows=self.pending.result()
                self.trail.update(self.rows,now,max(0,now-self.stamp))
                self.status='Connected'
            except Exception as exc:
                self.rows=[]
                self.status='Unavailable ('+type(exc).__name__+')'
            self.pending=None
        if self.pending is None and now>=self.next:
            self.pending=executor.submit(download,self.url)
            self.next=now+5

    def merge(self,local,now):
        if not self.url or now-self.stamp>=60:
            return list(local)
        ids={a['hex'].lower() for a in local}
        result=list(local)
        for raw in self.rows:
            ident=raw['hex'].lower()
            if ident in ids or not history.ADDRESS.fullmatch(ident):
                continue
            row={'hex':ident,'network':True}
            for key in ('flight','r','t','desc','ownOp','squawk'):
                if isinstance(raw.get(key),str):
                    row[key]=raw[key][:100]
            for key in ('lat','lon','track','gs','speed','baro_rate','alt_baro','altitude','seen','seen_pos'):
                num=history.number(raw.get(key))
                if num is not None and math.isfinite(num):
                    row[key]=num+(max(0,now-self.stamp) if key.startswith('seen') else 0)
            if raw.get('alt_baro')=='ground':
                row['alt_baro']='ground'
            if row.get('seen',60)<60:
                row['signal_age']=row['seen']
                result.append(row)
                ids.add(ident)
        return result
