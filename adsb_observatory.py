"""Local ADS-B collection, receiver coverage and monitoring records.

Coverage requires explicit receiver coordinates, never a radar airport.
The archive stores bounded polar bins, not raw flight paths.
"""
import datetime as dt
import json
import math
import queue
import re
import socket
import sqlite3
import threading
import time
from collections import Counter
from contextlib import closing
from dataclasses import dataclass

import adsb_radar as radar
import aircraft_history as history
from aircraft_info import AIRLINES, clean

SECTOR_DEG=15
RING_KM=10
MAX_RANGE_KM=1000
GPS_MAX_AGE=10
POSITION_MAX_AGE=5
SITE_RADIUS_KM=.1
SCHEMA="""
CREATE TABLE IF NOT EXISTS coverage_sites (
 id INTEGER PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('manual','gps')),
 lat REAL NOT NULL, lon REAL NOT NULL, created REAL NOT NULL,
 last_seen REAL, max_range REAL, max_address TEXT, max_stamp REAL, max_bearing REAL,
 max_rx_lat REAL, max_rx_lon REAL, max_air_lat REAL, max_air_lon REAL
);
CREATE TABLE IF NOT EXISTS coverage_cells (
 site INTEGER NOT NULL REFERENCES coverage_sites(id) ON DELETE CASCADE,
 sector INTEGER NOT NULL, ring INTEGER NOT NULL,
 samples INTEGER NOT NULL, first_seen REAL NOT NULL, last_seen REAL NOT NULL,
 PRIMARY KEY(site,sector,ring)
);
CREATE INDEX IF NOT EXISTS observatory_sighting_day ON sighting_dates(day);
CREATE INDEX IF NOT EXISTS observatory_first_seen ON aircraft(first_seen);
CREATE TABLE IF NOT EXISTS observatory_records (
 name TEXT PRIMARY KEY, value REAL NOT NULL, stamp REAL NOT NULL
);
"""


@dataclass(frozen=True)
class ReceiverLocation:
    source: str
    lat: float
    lon: float
    since: float
    fix_time: float = None

    def usable(self,now):
        try:
            radar.position(self.lat,self.lon)
            if history.number(self.since) is None or self.since>now: return False
            if self.source=='manual': return True
            return (self.source=='gps' and history.number(self.fix_time) is not None
                    and -1<=now-self.fix_time<=GPS_MAX_AGE)
        except (TypeError,ValueError,OverflowError): return False


def gps_receiver_fix(timeout=5):
    """GPSD only, with a recent timestamped 2D/3D fix. No Wi-Fi fallback."""
    deadline=time.monotonic()+timeout
    with socket.create_connection(('127.0.0.1',2947),timeout=min(3,timeout)) as sock:
        sock.sendall(b'?WATCH={"enable":true,"json":true};\n')
        pending=b''
        while time.monotonic()<deadline:
            sock.settimeout(max(.01,deadline-time.monotonic()))
            chunk=sock.recv(8192)
            if not chunk: break
            pending+=chunk
            while b'\n' in pending:
                line,pending=pending.split(b'\n',1)
                try:
                    r=json.loads(line)
                    if r.get('class')!='TPV' or r.get('mode',0)<2: continue
                    lat,lon=radar.position(r['lat'],r['lon'])
                    t=dt.datetime.fromisoformat(r['time'].replace('Z','+00:00'))
                    if t.tzinfo is None: continue
                    stamp=t.timestamp()
                    if -1<=time.time()-stamp<=GPS_MAX_AGE: return lat,lon,stamp
                except (ValueError,TypeError,KeyError,AttributeError,OverflowError,OSError): continue
            if len(pending)>65536: pending=b''
    raise RuntimeError('No recent GPSD fix. Connect GPS or enter receiver coordinates.')


def coverage_samples(rows,stamp,location,now,diagnostics=None):
    """Only valid, fresh reported aircraft positions with an eligible receiver fix."""
    if not isinstance(location,ReceiverLocation) or not location.usable(now): return []
    if history.number(stamp) is None or not -1<=now-stamp<=POSITION_MAX_AGE: return []
    d=diagnostics if diagnostics is not None else {}
    result={}
    for a in rows:
        if not isinstance(a,dict): continue
        ident=history.text_field(a.get('hex'),12).lower()
        if not history.ADDRESS.fullmatch(ident): continue
        try: lat,lon=radar.position(a.get('lat'),a.get('lon'))
        except (ValueError,TypeError,OverflowError):
            d['unpositioned']=d.get('unpositioned',0)+1
            continue
        d['positioned']=d.get('positioned',0)+1
        # Derived positions (MLAT/TIS-B) are not direct coverage evidence.
        typ=str(a.get('type','')).lower()
        derived=typ.startswith(('mlat','tisb')) or any(isinstance(a.get(k),(tuple,list)) and any(v in a[k] for v in ('lat','lon')) for k in ('mlat','tisb'))
        if derived:
            d['derived']=d.get('derived',0)+1; continue
        pos_age=history.number(a.get('seen_pos')); age=history.number(a.get('seen'))
        if pos_age is None or age is None:
            d['missing_age']=d.get('missing_age',0)+1; continue
        if not (0<=pos_age<=POSITION_MAX_AGE and 0<=age<=10):
            d['stale']=d.get('stale',0)+1; continue
        heard=stamp-pos_age
        if heard<location.since or now-heard>POSITION_MAX_AGE:
            d['stale']=d.get('stale',0)+1; continue
        if location.source=='gps' and abs(heard-location.fix_time)>POSITION_MAX_AGE:
            d['stale']=d.get('stale',0)+1; continue
        distance,bearing=radar.relative((location.lat,location.lon),(lat,lon))
        if not 0<=distance<=MAX_RANGE_KM:
            d['outlier']=d.get('outlier',0)+1; continue
        old=result.get(ident)
        if old is None or heard>old['stamp']:
            result[ident]=dict(address=ident,lat=lat,lon=lon,stamp=heard,distance=distance,bearing=bearing,
                               sector=int(bearing//SECTOR_DEG),ring=min(MAX_RANGE_KM//RING_KM-1,int(distance//RING_KM)))
    return list(result.values())


class ObservatoryStore:
    def __init__(self,archive):
        self.archive=archive; self.conn=None
        self.site=None; self.last_positions={}
        self.last_snapshot=None; self.session_start=None

    def db(self):
        db=self.archive.open()
        if self.conn is not db:
            db.executescript(SCHEMA)
            self.conn=db
            self.site=None; self.last_positions={}
        return db

    def reset_session(self):
        self.last_snapshot=None; self.session_start=None
        self.site=None; self.last_positions={}

    def reset_location(self):
        self.site=None; self.last_positions={}

    def _match_site(self,db,location):
        limit=SITE_RADIUS_KM if location.source=='gps' else .002
        if self.site and self.site['source']==location.source:
            if radar.relative((self.site['lat'],self.site['lon']),(location.lat,location.lon))[0]<=limit:
                return self.site
        matches=[]
        for row in db.execute('SELECT id,source,lat,lon FROM coverage_sites WHERE source=?',(location.source,)):
            distance=radar.relative((row['lat'],row['lon']),(location.lat,location.lon))[0]
            if distance<=limit: matches.append((distance,row['id'],dict(row)))
        return min(matches,key=lambda r:(r[0],r[1]))[2] if matches else None

    def active_site(self,location,now):
        """Resolve an existing recording site without creating a new one."""
        if not location or not location.usable(now):
            return None
        match=self._match_site(self.db(),location)
        return match['id'] if match else None

    def _site(self,db,location,stamp):
        match=self._match_site(db,location)
        if match is self.site and match is not None:
            return match
        self.site=match
        if not match:
            cur=db.execute('INSERT INTO coverage_sites(source,lat,lon,created) VALUES(?,?,?,?)',
                           (location.source,location.lat,location.lon,stamp))
            self.site=dict(id=cur.lastrowid,source=location.source,lat=location.lat,lon=location.lon)
        self.last_positions={}
        return self.site

    def _record(self,db,name,value,stamp):
        db.execute("""INSERT INTO observatory_records(name,value,stamp) VALUES(?,?,?)
            ON CONFLICT(name) DO UPDATE SET value=excluded.value,stamp=excluded.stamp
            WHERE excluded.value>observatory_records.value""",(name,value,stamp))

    def capture(self,rows,stamp,location,now):
        """Count fresh aircraft without coordinates; spatial stats require location."""
        if history.number(stamp) is None or not -1<=now-stamp<=POSITION_MAX_AGE: return
        if stamp==self.last_snapshot: return
        if self.last_snapshot is None or not 0<stamp-self.last_snapshot<=10: self.session_start=stamp
        if self.session_start is None: self.session_start=stamp
        tracked=set()
        for raw in rows:
            if not isinstance(raw,dict): continue
            age=history.number(raw.get('seen')); ident=history.text_field(raw.get('hex'),12).lower()
            if history.ADDRESS.fullmatch(ident) and age is not None and 0<=age<10 and now-stamp+age<10: tracked.add(ident)
        diagnostics={'stamp':stamp,'tracked':len(tracked)}
        samples=coverage_samples(rows,stamp,location,now,diagnostics)
        diagnostics['eligible']=len(samples)
        db=self.db()
        try:
            with db:
                self._record(db,'peak_aircraft',len(tracked),stamp)
                self._record(db,'longest_session',max(0,stamp-self.session_start),stamp)
                if samples:
                    site=self._site(db,location,stamp); site_id=site['id']; fresh={}
                    for s in samples:
                        prev=self.last_positions.get(s['address'])
                        fresh[s['address']]=(s['stamp'],s['lat'],s['lon'])
                        if prev and s['stamp']<=prev[0]+.25 and (s['lat'],s['lon'])==prev[1:]: continue
                        db.execute("""INSERT INTO coverage_cells(site,sector,ring,samples,first_seen,last_seen)
                            VALUES(?,?,?,1,?,?) ON CONFLICT(site,sector,ring) DO UPDATE SET
                            samples=samples+1,first_seen=MIN(first_seen,excluded.first_seen),
                            last_seen=MAX(last_seen,excluded.last_seen)""",(site_id,s['sector'],s['ring'],s['stamp'],s['stamp']))
                        db.execute("""UPDATE coverage_sites SET last_seen=MAX(COALESCE(last_seen,?),?),
                            max_range=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_range END,
                            max_address=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_address END,
                            max_stamp=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_stamp END,
                            max_bearing=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_bearing END,
                            max_rx_lat=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_rx_lat END,
                            max_rx_lon=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_rx_lon END,
                            max_air_lat=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_air_lat END,
                            max_air_lon=CASE WHEN max_range IS NULL OR ?>max_range THEN ? ELSE max_air_lon END
                            WHERE id=?""",(s['stamp'],s['stamp'],s['distance'],s['distance'],
                            s['distance'],s['address'],s['distance'],s['stamp'],s['distance'],s['bearing'],
                            s['distance'],location.lat,s['distance'],location.lon,
                            s['distance'],s['lat'],s['distance'],s['lon'],site_id))
                    # Only retain currently reported positions; no unbounded in-memory history.
                    self.last_positions=fresh
        except BaseException:
            self.reset_location()
            raise
        self.last_snapshot=stamp
        return diagnostics

    def sites(self):
        return [dict(r) for r in self.db().execute('SELECT * FROM coverage_sites ORDER BY id DESC')]

    def cells(self,site):
        return [dict(r) for r in self.db().execute('SELECT * FROM coverage_cells WHERE site=?',(site,))]

    def records(self,now=None):
        db=self.db()
        now=time.time() if now is None else now
        midnight=dt.datetime.fromtimestamp(now,dt.timezone.utc).replace(hour=0,minute=0,second=0,microsecond=0)
        today=midnight.date().isoformat(); start=midnight.timestamp()
        result={r['name']:(r['value'],r['stamp']) for r in db.execute('SELECT * FROM observatory_records')}
        result['unique']=db.execute('SELECT COUNT(*) FROM aircraft').fetchone()[0]
        result['today']=db.execute('SELECT COUNT(*) FROM sighting_dates WHERE day=?',(today,)).fetchone()[0]
        result['new_today']=db.execute('SELECT COUNT(*) FROM aircraft WHERE first_seen>=? AND first_seen<?',(start,start+86400)).fetchone()[0]
        row=db.execute('SELECT day,COUNT(*) AS n FROM sighting_dates GROUP BY day ORDER BY n DESC,day DESC LIMIT 1').fetchone()
        result['best_day']=(row['day'],row['n']) if row else ('-',0)
        row=db.execute('SELECT * FROM coverage_sites WHERE max_range IS NOT NULL ORDER BY max_range DESC LIMIT 1').fetchone()
        result['range']=dict(row) if row else None
        return result

    def collection(self,catalog_path=None):
        """Enrich archive locally in bounded SQL batches; never query the network."""
        rows=[dict(r) for r in self.db().execute('SELECT address,callsign,registration,type_code,first_seen,last_seen,encounters FROM aircraft')]
        catalog={}; airlines=dict(AIRLINES)
        if catalog_path is not None:
            try:
                if catalog_path.is_file():
                    with closing(sqlite3.connect(catalog_path.resolve().as_uri()+'?mode=ro',uri=True)) as c:
                        keys=[r['address'].upper() for r in rows if not r['address'].startswith('~')]
                        for start in range(0,len(keys),900):
                            part=keys[start:start+900]
                            for addr,reg,typ,model in c.execute('SELECT hex,registration,type_code,model FROM aircraft WHERE hex IN ('+','.join('?' for _ in part)+')',part):
                                catalog[addr]=(reg,typ,model)
                        for icao,name,iata in c.execute('SELECT icao,name,iata FROM airlines'):
                            airlines[icao]=(name,iata)
            except (OSError,sqlite3.Error): pass
        for r in rows:
            reg,typ,model=catalog.get(r['address'].upper(),('','',''))
            r['registration']=clean(r['registration'] or reg,16) or '-'
            r['type_code']=clean(r['type_code'] or typ,12) or 'Unknown'
            r['model']=clean(model,70)
            r['airline']=clean(airlines.get(r['callsign'][:3],('',''))[0],70) or 'Unknown'
        return rows


class ObservatoryPage:
    def __init__(self,app,archive):
        self.a=app; self.store=ObservatoryStore(archive)
        self.location=None; self.source=None; self.gps_queue=queue.Queue()
        self.gps_token=0; self.gps_pending=False; self.gps_next=0
        self.site_id=None; self.follow_site=True; self.sites=[]; self.cells=[]
        self.tab='1'; self.rows=[]; self.group='type_code'; self.detail=None
        self.query=''; self.selected=0; self.rare=False; self.stats={}
        self._items_key=None; self._items=[]; self.collection_totals=(0,0)
        self.status='Set coordinates or use GPSD to start coverage recording.'
        self.error=''; self.retry=0; self.last_refresh=0; self.diagnostics={}

    def clear_location(self,message='Coverage paused; set GPS or manual coordinates.'):
        self.gps_token+=1; self.gps_pending=False; self.source=None; self.location=None
        self.store.reset_location(); self.diagnostics={}; self.status=message

    def stop(self):
        if self.source is not None: self.clear_location('Left ADS-B; reselect receiver coordinates.')
        self.store.reset_session()

    def decoder_idle(self):
        # A stopped decoder pauses recording, not receiver-location setup.
        self.store.reset_session(); self.diagnostics={}

    def restart(self):
        self.store.reset_session(); self.diagnostics={}

    def manual(self,lat,lon,now=None):
        lat,lon=radar.position(lat,lon)
        now=time.time() if now is None else now
        self.clear_location()
        self.source='manual'; self.location=ReceiverLocation('manual',lat,lon,now)
        self.follow_site=True; self.status='Fixed receiver coordinates set for this listening session.'

    def start_gps(self):
        self.clear_location()
        self.source='gps'; self.gps_next=0; self.follow_site=True
        self.status='Waiting for a recent GPSD fix.'
        self.poll_gps()

    def poll_gps(self):
        if self.source!='gps': return
        while True:
            try: token,fix,error=self.gps_queue.get_nowait()
            except queue.Empty: break
            if token!=self.gps_token: continue
            self.gps_pending=False
            if error:
                self.location=None; self.store.reset_location()
                self.status='GPS unavailable: '+error
            else:
                lat,lon,stamp=fix; now=time.time()
                nearby=(self.location is not None and self.location.usable(now) and
                        radar.relative((self.location.lat,self.location.lon),(lat,lon))[0]<=SITE_RADIUS_KM)
                since=self.location.since if nearby else now
                self.location=ReceiverLocation('gps',lat,lon,since,stamp)
                self.status='GPS verified; refreshing fixes automatically.'
        if self.gps_pending or time.monotonic()<self.gps_next: return
        self.gps_pending=True; self.gps_next=time.monotonic()+3; token=self.gps_token
        def worker():
            try:
                fix=(43.68,-79.63,time.time()) if self.a.demo else gps_receiver_fix()
                self.gps_queue.put((token,fix,None))
            except ConnectionRefusedError:
                self.gps_queue.put((token,None,'GPSD not running; connect a GPS receiver or use L.'))
            except TimeoutError:
                self.gps_queue.put((token,None,'GPSD timed out waiting for a recent fix.'))
            except (OSError,RuntimeError,ValueError) as exc:
                self.gps_queue.put((token,None,str(exc)))
        threading.Thread(target=worker,daemon=True).start()

    def capture(self,rows,stamp,now):
        self.poll_gps()
        if time.monotonic()<self.retry: return
        try:
            diagnostics=self.store.capture(rows,stamp,self.location,now)
            if diagnostics is not None: self.diagnostics=diagnostics
            self.error=''
        except (OSError,sqlite3.Error,ValueError,OverflowError) as exc:
            self.error='Observatory write failed: '+str(exc); self.retry=time.monotonic()+5

