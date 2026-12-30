"""Testing-only, compressed per-snapshot replay and database migration."""
from collections import deque
import identity
import motion
import operations
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import time
import zlib
from contextlib import closing

SCHEMA = """
CREATE TABLE IF NOT EXISTS frames (
 stamp REAL PRIMARY KEY, profile TEXT NOT NULL, messages INTEGER, n INTEGER,
 payload BLOB NOT NULL, bytes INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY,value TEXT);
CREATE TABLE IF NOT EXISTS journal (id INTEGER PRIMARY KEY, stamp REAL, kind TEXT,
 address TEXT, message TEXT, priority INTEGER);
CREATE TABLE IF NOT EXISTS discoveries (source TEXT, address TEXT, first REAL,last REAL,
 encounters INTEGER, identity TEXT, PRIMARY KEY(source,address));
CREATE TABLE IF NOT EXISTS volumes (site INTEGER, profile TEXT, sector INTEGER, ring INTEGER,
 layer INTEGER,n INTEGER,signal REAL,ns INTEGER,peak REAL, PRIMARY KEY(site,profile,sector,ring,layer));
CREATE TABLE IF NOT EXISTS weather (airport TEXT,stamp INTEGER,data TEXT,PRIMARY KEY(airport,stamp));
CREATE TABLE IF NOT EXISTS movements (stamp REAL,address TEXT,airport TEXT,runway TEXT,event TEXT,
 PRIMARY KEY(stamp,address,event));
"""
DEFAULTS=dict(days=30,mb=2048,profile='Default')


def snapshot(source,dest):
    """Never overwrite an existing database or read the source in write mode."""
    source,dest=Path(source),Path(dest)
    if dest.exists():
        raise FileExistsError(f'Already exists: {dest}')
    dest.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as folder:
        tmp=Path(folder)/'copy.sqlite3'
        with closing(sqlite3.connect(source.resolve().as_uri()+'?mode=ro',uri=True)) as src:
            src.execute('SELECT address,first_seen FROM aircraft LIMIT 1')
            with closing(sqlite3.connect(tmp)) as out:
                src.backup(out)
                if out.execute('PRAGMA quick_check').fetchone()[0]!='ok':
                    raise ValueError('Invalid database')
        os.link(tmp,dest)


def prepare(path):
    if path.is_file() and path.stat().st_size:
        with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True)) as db:
            version=db.execute('PRAGMA user_version').fetchone()[0]
        if version>2:
            raise ValueError('Database is from a newer testing version')
        if version<2:
            snapshot(path,path.with_name(f'before-v2-{time.time_ns()}.sqlite3'))


class FlightLog:
    def __init__(self,receiver):
        self.r=receiver
        self.last=None
        self.trim_at=0
        self.config=None
        self.connection=None
        self.warning=''
        self.world={}
        self.regional={}
        self.total=0
        self.recount=0
        self.catalog_mtime_ns=None
        self.visits={}
        self.fleets={}
        self.references={}
        self.recent={}
        self.monitor=motion.Monitor()
        self.ops=operations.Operations()
        self.cloud=deque(maxlen=6000)
        self.lastfix={}

    def db(self):
        db=self.r.archive.open()
        if db is not self.connection:
            db.executescript(SCHEMA+'PRAGMA user_version=2;')
            self.config={**DEFAULTS,**{k:json.loads(v) for k,v in db.execute('SELECT name,value FROM settings')}}
            self.connection=db
        return db

    def trim(self,now):
        db=self.db()
        db.execute('DELETE FROM frames WHERE stamp<?',(now-self.config['days']*86400,))
        total=db.execute('SELECT COALESCE(SUM(bytes),0) FROM frames').fetchone()[0]
        limit=self.config['mb']*1048576
        if total>limit:
            for stamp,size in db.execute('SELECT stamp,bytes FROM frames ORDER BY stamp'):
                total-=size
                if total<=limit*.98:
                    break
            db.execute('DELETE FROM frames WHERE stamp<=?',(stamp,))

    def catalog(self):
        import aircraft_info
        path=aircraft_info.DB
        if self.r.demo or not path.exists():
            return
        if self.catalog_mtime_ns==path.stat().st_mtime_ns:
            return
        try:
            with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True)) as db:
                self.world=dict(db.execute('SELECT type_code,count(*) FROM aircraft WHERE type_code!="" GROUP BY type_code'))
                self.fleets=dict(db.execute('SELECT owner,count(*) FROM aircraft WHERE owner!="" GROUP BY owner'))
                self.catalog_mtime_ns=path.stat().st_mtime_ns
        except sqlite3.Error:
            pass

    def details(self,a):
        d=identity.describe(self.r.data.details(a))
        return identity.score(d,self.world,self.regional,self.total,self.visits.get(a['hex'].lower(),0))

    def identify(self,db,rows,stamp):
        if stamp>=self.recount:
            self.catalog()
            self.regional=dict(db.execute("SELECT type_code,count(*) FROM aircraft WHERE type_code!='' GROUP BY type_code"))
            self.total=db.execute('SELECT count(*) FROM aircraft').fetchone()[0]
            self.recount=stamp+60
        self.visits={}
        for a in rows:
            ident=a['hex'].lower()
            hit=db.execute('SELECT encounters FROM aircraft WHERE address=?',(ident,)).fetchone()
            if hit:
                self.visits[ident]=hit[0]

    def capture(self,rows,stamp,now):
        if self.last is not None and stamp<=self.last:
            return
        db=self.db()
        self.identify(db,rows,stamp)
        positions=[]
        for a in rows:
            if a.get('lat') is None or a.get('lon') is None:
                continue
            positions.append({k:a[k] for k in ('hex','flight','lat','lon','alt_baro','altitude','gs','speed',
                'track','baro_rate','rssi','seen_pos','seen','t','r','squawk','type','geom_rate') if k in a})
        blob=zlib.compress(json.dumps(positions,separators=(',',':'),allow_nan=False).encode(),3)
        with db:
            self.ops.observe(self,db,rows,stamp)
            self.volume(db,rows,stamp,now)
            self.collect(db,rows,stamp,'local')
            db.execute('INSERT OR IGNORE INTO frames VALUES(?,?,?,?,?,?)',
                (stamp,self.config['profile'],self.r.count,len(positions),blob,len(blob)))
            if now>=self.trim_at:
                self.trim(now)
                db.execute("DELETE FROM journal WHERE id <= (SELECT MAX(id)-5000 FROM journal)")
                self.trim_at=now+60
        self.last=stamp

    def event(self,db,stamp,kind,addr,message,priority=1,cooldown=300):
        key=(kind,addr)
        if stamp-self.recent.get(key,-1e12)<cooldown:
            return
        self.recent[key]=stamp
        db.execute('INSERT INTO journal(stamp,kind,address,message,priority) VALUES(?,?,?,?,?)',
                   (stamp,kind,addr,message,priority))
        if len(self.recent)>5000:
            self.recent={k:v for k,v in self.recent.items() if stamp-v<3600}

    def alerts(self,db,q):
        rows=db.execute('SELECT * FROM journal ORDER BY id DESC LIMIT 100').fetchall()
        return [dict(r) for r in rows]

    def collect(self,db,rows,stamp,source):
        for a in rows:
            ident=a['hex'].lower()
            if len(ident)!=6 or not all(c in '0123456789abcdef' for c in ident):
                continue
            if a.get('seen') is None or a['seen']>=10:
                continue
            d=self.details(a)
            previous=db.execute('SELECT last,identity FROM discoveries WHERE source=? AND address=?',(source,ident)).fetchone()
            if source=='local':
                label=d.get('callsign') or ident.upper()
                for kind,message,priority in self.monitor.detect(a,stamp):
                    self.event(db,stamp,kind,ident,label+' · '+message,priority)
                if not previous:
                    self.event(db,stamp,'Discovery',ident,'First logged · '+label,0)
                if ident in self.config.get('watch',[]):
                    self.event(db,stamp,'Watchlist',ident,label+' in range',2,1800)
                if str(a.get('squawk')) in ('7500','7600','7700'):
                    self.event(db,stamp,'Squawk',ident,label+' · observed '+str(a['squawk']),3)
                if d.get('livery'):
                    self.event(db,stamp,'Livery',ident,label+' · possible '+d['livery'],2,3600)
                if d['tier']>=2:
                    self.event(db,stamp,'Rarity',ident,label+' · '+d['rarity'],2,3600)
            if previous:
                if previous[0]>=stamp:
                    continue
                d={**json.loads(previous[1]),**{k:v for k,v in d.items() if v not in ('',None)}}
            db.execute("""INSERT INTO discoveries VALUES (?,?,?,?,1,?)
                ON CONFLICT(source,address) DO UPDATE SET last=excluded.last,
                encounters=encounters+(excluded.last-last>=300),identity=excluded.identity""",
                (source,ident,stamp,stamp,json.dumps(d)))

    def collection(self,db,source):
        from collections import Counter
        local=source=='local'
        known={a:(json.loads(data),first,last,n) for a,data,first,last,n in db.execute(
            'SELECT address,identity,first,last,encounters FROM discoveries WHERE source=?',(source,))}
        if local:
            for row in db.execute("SELECT * FROM aircraft WHERE length(address)=6"):
                ident=row['address']
                fallback={k:v for k,v in dict(registration=row['registration'],type_code=row['type_code'],callsign=row['callsign']).items() if v}
                known[ident]=({**fallback,**known.get(ident,({},))[0]},row['first_seen'],row['last_seen'],row['encounters'])
        cards=[]
        counts={k:Counter() for k in ['country','livery','type_code','airline','rarity']}
        owners=Counter()
        for ident,(d,first,last,n) in known.items():
            record=self.r.data.local.lookup(ident.upper())
            if record.get('owner'):
                owners[record['owner']]+=1
            d={**{k:v for k,v in record.items() if v},**{k:v for k,v in d.items() if v}}
            d=identity.score(identity.describe(d),self.world,self.regional,self.total,n)
            for field in counts:
                if d.get(field):
                    counts[field][d[field]]+=1
            cards.append(dict(**d,address=ident,first=first,last=last,visits=n))
        cards.sort(key=lambda a:(-a['tier'],-(a['last'] or 0)))
        goals={}
        for key,targets in [('country',set(identity.PREFIX.values())),('type_code',set(identity.TYPES)),
                            ('livery',{v[1] for v in identity.PAINT.values()})]:
            goals[key]=[len(set(counts[key])&targets),len(targets)]
        fleet={k:[v,self.fleets[k]] for k,v in owners.most_common() if k in self.fleets}
        regs={a.get('registration','').upper() for a in cards if a.get('registration')}
        airlines={name:[len(regs & members),len(members)] for name,members in self.references.items()}
        if self.references:
            targets=set().union(*self.references.values())
            goals['fleet aircraft']=[len(regs & targets),len(targets)]
        stats=self.r.ob.store.records()
        badges=[]
        if local:
            metrics=[('First contact',len(cards),1),('Plane spotter',len(cards),100),
                     ('Dedicated observer',len(cards),1000),('Archivist',len(cards),10000),
                     ('Passport',len(counts['country']),10),('Fresh paint',len(counts['livery']),1),
                     ('Beyond the horizon',(stats['range'] or {}).get('max_range',0),200),
                     ('Long reach',(stats['range'] or {}).get('max_range',0),300),
                     ('Exceptional reception',(stats['range'] or {}).get('max_range',0),400),
                     ('Busy skies',stats.get('peak_aircraft',[0])[0],100),
                     ('Endurance',stats.get('longest_session',[0])[0],86400),
                     ('Fleet commander',sum(v==t for v,t in airlines.values()),1)]
            badges=[dict(name=k,value=round(v,1),goal=t,earned=v>=t) for k,v,t in metrics]
            if len(counts['type_code'])>=10:
                badges.append(dict(name='Secret · Ten shapes',earned=True,value=10,goal=10))
        if local:
            earned=set(self.config.get('earned',[]))
            unlocked=[b['name'] for b in badges if b['earned'] and b['name'] not in earned]
            if unlocked:
                earned.update(unlocked)
                with db:
                    db.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',('earned',json.dumps(sorted(earned))))
                    for name in unlocked:
                        self.event(db,time.time(),'Achievement','',name+' unlocked',1,0)
                self.config['earned']=sorted(earned)
            for b in badges:
                b['earned']=b['name'] in earned
        xp=(10*len(cards)+100*sum(b['earned'] for b in badges)+25*len(counts['country'])) if local else 0
        return dict(cards=cards,counts=counts,goals=goals,fleets=fleet,airlines=airlines,badges=badges,xp=xp,
                    level=1+int((xp/100)**.5),
                    catalog=None if self.catalog_mtime_ns is None else self.catalog_mtime_ns / 1_000_000_000)

    def volume(self,db,rows,stamp,now):
        import adsb_observatory as obs
        from bisect import bisect_right
        ob=self.r.ob
        if not ob.store.site or ob.error:
            return
        site=ob.store.site['id']
        source={a['hex'].lower():a for a in rows}
        samples=obs.coverage_samples(rows,stamp,ob.location,now)
        for item in samples:
            ident=item['address']
            a=source[ident]
            raw=a.get('alt_baro',a.get('altitude'))
            z=0 if raw=='ground' else obs.history.number(raw)
            if z is None or not -2000<=z<=100000:
                continue
            key=(site,ident)
            if self.lastfix.get(key,0)>=item['stamp']:
                continue
            self.lastfix[key]=item['stamp']
            level=bisect_right([1000,5000,10000,20000,30000,40000],z)
            signal=obs.history.number(a.get('rssi'))
            profile=self.config['profile']
            db.execute("""INSERT INTO volumes VALUES (?,?,?,?,?,1,?,?,?)
                ON CONFLICT(site,profile,sector,ring,layer) DO UPDATE SET
                n=n+1,signal=signal+excluded.signal,ns=ns+excluded.ns,peak=MAX(peak,excluded.peak)""",
                (site,profile,item['sector'],item['ring'],level,signal or 0,int(signal is not None),item['distance']))
            self.cloud.append((site,profile,item['bearing'],item['distance'],z,level))
        if len(self.lastfix)>4096:
            self.lastfix={k:v for k,v in self.lastfix.items() if now-v<60}

    def volumes(self,db,q):
        groups=[dict(r) for r in db.execute("""SELECT v.site,v.profile,s.lat,s.lon,SUM(v.n) samples,
          MAX(v.peak) peak, SUM(v.signal)/NULLIF(SUM(v.ns),0) mean FROM volumes v
          JOIN coverage_sites s ON s.id=v.site GROUP BY v.site,v.profile ORDER BY site DESC""")]
        active=self.r.ob.store.active_site(self.r.ob.location,time.time())
        default=next((g for g in groups if g['site']==active and g['profile']==self.config['profile']),groups[0] if groups else {})
        site=q.get('site',default.get('site'))
        profile=q.get('profile',default.get('profile'))
        cells=[dict(r) for r in db.execute('SELECT sector,ring,layer,n,peak,signal/NULLIF(ns,0) mean FROM volumes WHERE site=? AND profile=?',(site,profile))]
        return dict(groups=groups,site=site,profile=profile,cells=cells,
                    cloud=[p[2:] for p in self.cloud if p[:2]==(site,profile)])

    def stats(self,db,q):
        import resource
        now=time.time()
        window=max(60,min(31536000,int(q.get('window',3600))))
        step=max(1,window//90)
        series=db.execute("""SELECT CAST(stamp/? AS INTEGER)*?,AVG(n),SUM(bytes)
            FROM frames WHERE stamp>? GROUP BY 1 ORDER BY 1""",(step,step,now-window)).fetchall()
        first,last,count=db.execute("SELECT MIN(stamp),MAX(stamp),MAX(messages)-MIN(messages) FROM frames WHERE stamp>?",(now-10,)).fetchone()
        pages=db.execute('PRAGMA page_count').fetchone()[0]
        size=db.execute('PRAGMA page_size').fetchone()[0]
        return dict(series=[list(r) for r in series],uptime=int(now-self.r.start),
                    msgRate=round(count/(last-first),1) if first and last>first and count is not None else None,
                    database=round(pages*size/1048576,2),cpu=time.process_time(),
                    peakMB=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1),
                    records=self.r.ob.store.records())

    def query(self,action,q):
        if action=='save-weather':
            db=self.db()
            with db:
                db.execute('INSERT OR REPLACE INTO weather VALUES(?,?,?)',(q['code'],q['stamp'],json.dumps(q)))
                db.execute('DELETE FROM weather WHERE stamp<?',(time.time()-90*86400,))
            return q
        if action=='at-time':
            row=db.execute('SELECT data FROM weather WHERE stamp<=? AND stamp>? ORDER BY stamp DESC LIMIT 1',(q['at'],q['at']-3600)).fetchone()
            return json.loads(row[0]) if row else {}
        if action=='weather-log':
            return [json.loads(r[0]) for r in self.db().execute('SELECT data FROM weather WHERE airport=? ORDER BY stamp DESC LIMIT 100',(q['code'],))]
        if action=='ops':return self.ops.report(self.db())
        if action=='select':return self.ops.select(q)
        if action=="stats":return self.stats(self.db(),q)
        if action=="volumes":return self.volumes(self.db(),q)
        db=self.db()
        if action=='alerts':
            return self.alerts(db,q)
        if action=='watch':
            address=q['id'].lower()
            watch=set(self.config.get('watch',[]))
            watch.symmetric_difference_update({address})
            self.config['watch']=sorted(watch)
            with db:
                db.execute('INSERT OR REPLACE INTO settings VALUES(?,?)',('watch',json.dumps(sorted(watch))))
            return sorted(watch)
        if action=='collection':
            return self.collection(db,q['source'])
        if action=='configure':
            days,mb,profile=int(q['days']),int(q['mb']),q['profile'].strip()
            if not 1<=days<=3650 or not 16<=mb<=102400 or not 1<=len(profile)<=50:
                raise ValueError('Check limits and antenna name')
            self.config.update(days=days,mb=mb,profile=profile)
            with db:
                db.executemany('INSERT OR REPLACE INTO settings VALUES(?,?)',[(k,json.dumps(v)) for k,v in self.config.items()])
                self.trim(time.time())
            action='storage'
        if action=='storage':
            start,end,n,size=db.execute('SELECT MIN(stamp),MAX(stamp),COUNT(*),SUM(bytes) FROM frames').fetchone()
            return dict(start=start,end=end,n=n,bytes=size or 0,warning=self.warning,**self.config)
        if action=='replay':
            row=db.execute('SELECT stamp,payload,profile FROM frames WHERE stamp<=? ORDER BY stamp DESC LIMIT 1',(float(q['at']),)).fetchone()
            return dict(stamp=row[0],rows=json.loads(zlib.decompress(row[1])),profile=row[2]) if row else {}
        raise ValueError('Unknown testing action')
