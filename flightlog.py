"""Testing-only, compressed per-snapshot replay and database migration."""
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

    def capture(self,rows,stamp,now):
        if self.last is not None and stamp<=self.last:
            return
        db=self.db()
        positions=[]
        for a in rows:
            if a.get('lat') is None or a.get('lon') is None:
                continue
            positions.append({k:a[k] for k in ('hex','flight','lat','lon','alt_baro','altitude','gs','speed',
                'track','baro_rate','rssi','seen_pos','seen','t','r','squawk','type','geom_rate') if k in a})
        blob=zlib.compress(json.dumps(positions,separators=(',',':'),allow_nan=False).encode(),3)
        with db:
            db.execute('INSERT OR IGNORE INTO frames VALUES(?,?,?,?,?,?)',
                (stamp,self.config['profile'],self.r.count,len(positions),blob,len(blob)))
            if now>=self.trim_at:
                self.trim(now)
                self.trim_at=now+60
        self.last=stamp

    def query(self,action,q):
        db=self.db()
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
