"""Local, persistent ADS-B sightings. No network access or external dependencies."""
import datetime as dt
import math
import os
from pathlib import Path
import re
import sqlite3
import time

from release_info import namespace

ENCOUNTER_GAP = 300.0
SNAPSHOT_MAX_AGE = 60.0
ADDRESS = re.compile(r'~?[0-9a-f]{6}\Z', re.ASCII)


def number(value):
    if isinstance(value,bool): return None
    try:
        n=float(value)
        return n if math.isfinite(n) else None
    except (ValueError,TypeError,OverflowError): return None


def snapshot_timestamp(data,modified,now=None):
    """Use the decoder's epoch timestamp, or file mtime if unavailable.

    Reject stale files *and* stale embedded timestamps. An unreasonable
    future timestamp is not a valid source of reception time.
    """
    now=time.time() if now is None else now
    modified=number(modified)
    stamp=number(data.get('now')) if isinstance(data,dict) else None
    if modified is None or modified<=0 or not -5<=now-modified<=SNAPSHOT_MAX_AGE:
        return None
    if stamp is None: stamp=modified
    if stamp<=0 or not -5<=now-stamp<=SNAPSHOT_MAX_AGE: return None
    return min(stamp,now)


def seen_at(row,stamp):
    age=number(row.get('seen',row.get('signal_age')))
    if age is None or age<0 or age>stamp: return None
    return stamp-age


def utc(value,full=False):
    if value is None: return '-'
    try:
        return dt.datetime.fromtimestamp(float(value),dt.timezone.utc).strftime(
            '%Y-%m-%d %H:%M:%S' if full else '%H:%M:%S')
    except (ValueError,TypeError,OverflowError,OSError): return '-'


def utc_date(value):
    """Render a reception date with fixed English month abbreviations."""
    if value is None: return '-'
    try:
        day=dt.datetime.fromtimestamp(float(value),dt.timezone.utc)
        month=('JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC')[day.month-1]
        return f'{day.day:02d}/{month}/{day.year:04d}'
    except (ValueError,TypeError,OverflowError,OSError): return '-'


def text_field(value,max_length=32):
    if not isinstance(value,str): return ''
    return ''.join(c for c in value.strip() if 32<=ord(c)<127)[:max_length]


def observation(row,stamp):
    if not isinstance(row,dict): return None
    addr=text_field(row.get('hex'),12).lower()
    if not ADDRESS.fullmatch(addr): return None
    last=seen_at(row,stamp)
    call=text_field(row.get('flight'),16).upper()
    reg=text_field(row.get('r'),16)
    typ=text_field(row.get('t'),12)
    alt=row.get('alt_baro',row.get('altitude'))
    alt='ground' if isinstance(alt,str) and alt.lower()=='ground' else (
        str(round(number(alt))) if number(alt) is not None else '')
    speed=number(row.get('gs',row.get('speed')))
    lat,lon=number(row.get('lat')),number(row.get('lon'))
    pos_age=number(row.get('seen_pos'))
    if lat is None or lon is None or not (-90<=lat<=90 and -180<=lon<=180):
        lat=lon=None
    pos_seen=stamp-pos_age if lat is not None and pos_age is not None and 0<=pos_age<=stamp else None
    return dict(address=addr,seen=last,event=last if last is not None else stamp,
                observed=stamp,callsign=call,registration=reg,type_code=typ,
                altitude=alt,speed=speed,lat=lat,lon=lon,pos_seen=pos_seen)


def db_path():
    return Path(os.environ.get('XDG_DATA_HOME',Path.home()/'.local/share'))/namespace()/'adsb-history.sqlite3'


SCHEMA = """
CREATE TABLE IF NOT EXISTS radar_sites (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 name TEXT NOT NULL UNIQUE COLLATE NOCASE,
 lat REAL NOT NULL, lon REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS aircraft (
 address TEXT PRIMARY KEY,
 first_seen REAL, last_seen REAL,
 first_observed REAL NOT NULL, last_observed REAL NOT NULL,
 last_event REAL NOT NULL, encounters INTEGER NOT NULL,
 callsign TEXT NOT NULL DEFAULT '', registration TEXT NOT NULL DEFAULT '',
 type_code TEXT NOT NULL DEFAULT '', altitude TEXT NOT NULL DEFAULT '',
 speed REAL, lat REAL, lon REAL, pos_seen REAL
);
CREATE INDEX IF NOT EXISTS aircraft_recency ON aircraft(last_event DESC,address);
CREATE TABLE IF NOT EXISTS encounters (
 id INTEGER PRIMARY KEY,
 address TEXT NOT NULL REFERENCES aircraft(address) ON DELETE CASCADE,
 first_event REAL NOT NULL, last_event REAL NOT NULL,
 first_seen REAL, last_seen REAL,
 first_observed REAL NOT NULL,last_observed REAL NOT NULL,
 callsign TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS encounter_recency ON encounters(address,last_event DESC,id DESC);
CREATE TABLE IF NOT EXISTS sighting_dates (
 address TEXT NOT NULL REFERENCES aircraft(address) ON DELETE CASCADE,
 day TEXT NOT NULL,
 first_seen REAL NOT NULL, last_seen REAL NOT NULL,
 PRIMARY KEY(address,day)
);
"""


def earliest(a,b):
    return b if a is None else a if b is None else min(a,b)


def latest(a,b):
    return b if a is None else a if b is None else max(a,b)


class HistoryDB:
    """One aircraft summary, one record per encounter, one per UTC date.

    Encounters are separated by gaps of at least five minutes.

    Sampling repeated decoder snapshots cannot advance the measured last seen
    timestamp or create duplicate encounters. Missing ages remain NULL.
    """
    def __init__(self,demo=False,path=None):
        self.demo=demo
        self.path=Path(path) if path is not None else db_path()
        self.conn=None
        self.last_snapshot=None

    def open(self):
        if self.conn is not None: return self.conn
        if not self.demo: self.path.parent.mkdir(parents=True,exist_ok=True)
        db=sqlite3.connect(':memory:' if self.demo else str(self.path),timeout=.15)
        try:
            db.row_factory=sqlite3.Row
            db.execute('PRAGMA foreign_keys=ON')
            db.executescript(SCHEMA)
            self._migrate_dates(db)
            self.conn=db
            return db
        except BaseException:
            db.close()
            raise

    def _migrate_dates(self,db):
        """Seed the new date log from all known legacy reception endpoints."""
        if db.execute('PRAGMA user_version').fetchone()[0]>=1: return
        with db:
            db.execute("""INSERT OR IGNORE INTO sighting_dates(address,day,first_seen,last_seen)
                SELECT address,day,MIN(stamp),MAX(stamp) FROM (
                    SELECT address,stamp,strftime('%Y-%m-%d',CAST(stamp AS INTEGER),'unixepoch') AS day
                    FROM (
                        SELECT address,first_seen AS stamp FROM aircraft
                        UNION ALL SELECT address,last_seen FROM aircraft
                        UNION ALL SELECT address,first_seen FROM encounters
                        UNION ALL SELECT address,last_seen FROM encounters
                    ) WHERE stamp IS NOT NULL
                ) WHERE day IS NOT NULL GROUP BY address,day""")
            db.execute('PRAGMA user_version=1')

    def close(self):
        if self.conn is not None:
            self.conn.close(); self.conn=None
        self.last_snapshot=None

    def record(self,rows,stamp):
        if stamp is None or stamp==self.last_snapshot: return 0
        obs={}; heard_rows=[]; first_heard={}
        for raw in rows:
            o=observation(raw,stamp)
            if o is None: continue
            if o['seen'] is not None:
                heard_rows.append(o)
                first_heard[o['address']]=earliest(first_heard.get(o['address']),o['seen'])
            old=obs.get(o['address'])
            if old is None or (o['seen'] is not None and old['seen'] is None) or (
                    (o['seen'] is None)==(old['seen'] is None) and o['event']>old['event']):
                obs[o['address']]=o
        if not obs:
            self.last_snapshot=stamp
            return 0
        db=self.open()
        with db:
            for o in obs.values():
                self._record_one(db,o,first_heard.get(o['address']))
            # Preserve every measured UTC date, even for delayed/cache rows.
            for o in heard_rows:
                self._record_date(db,o['address'],o['seen'])
        self.last_snapshot=stamp
        return len(obs)

    def _record_date(self,db,address,stamp):
        try: day=dt.datetime.fromtimestamp(int(stamp),dt.timezone.utc).date().isoformat()
        except (ValueError,TypeError,OverflowError,OSError): return
        db.execute("""INSERT INTO sighting_dates(address,day,first_seen,last_seen) VALUES(?,?,?,?)
            ON CONFLICT(address,day) DO UPDATE SET
            first_seen=MIN(sighting_dates.first_seen,excluded.first_seen),
            last_seen=MAX(sighting_dates.last_seen,excluded.last_seen)""",(address,day,stamp,stamp))

    def first_seen_dates(self,addresses):
        """Batch lookup from the persisted aircraft summary, not the live age."""
        keys=sorted({text_field(addr,12).lower() for addr in addresses})
        keys=[addr for addr in keys if ADDRESS.fullmatch(addr)]
        if not keys: return {}
        db=self.open()
        result={}
        for start in range(0,len(keys),900):
            batch=keys[start:start+900]
            placeholders=','.join('?' for _ in batch)
            result.update((r['address'],r['first_seen']) for r in db.execute(
                'SELECT address,first_seen FROM aircraft WHERE address IN ('+placeholders+')',batch))
        return result

    def _record_one(self,db,o,first_heard):
        address=o['address']; event=o['event']; heard=o['seen']; observed=o['observed']
        prev=db.execute('SELECT * FROM aircraft WHERE address=?',(address,)).fetchone()
        if prev is None:
            db.execute("""INSERT INTO aircraft(address,first_seen,last_seen,first_observed,last_observed,last_event,
                encounters,callsign,registration,type_code,altitude,speed,lat,lon,pos_seen)
                VALUES(?,?,?,?,?,?,1,?,?,?,?,?,?,?,?)""",
                (address,first_heard,heard,observed,observed,event,o['callsign'],o['registration'],o['type_code'],
                 o['altitude'],o['speed'],o['lat'],o['lon'],o['pos_seen']))
            self._new_encounter(db,o)
            return
        # A delayed/repeated cache row must not rewind a newer observation.
        if event<prev['last_event']-1:
            # A valid message age can arrive after an unknown-age snapshot.
            # Preserve the measured extrema without rewinding encounter state.
            if heard is not None:
                db.execute('UPDATE aircraft SET first_seen=?,last_seen=? WHERE address=?',
                           (earliest(prev['first_seen'],first_heard),latest(prev['last_seen'],heard),address))
            return
        new_encounter=event-prev['last_event']>=ENCOUNTER_GAP
        lat,lon,pos_seen=prev['lat'],prev['lon'],prev['pos_seen']
        if o['lat'] is not None and (pos_seen is None or
                o['pos_seen'] is not None and o['pos_seen']>=pos_seen):
            lat,lon,pos_seen=o['lat'],o['lon'],o['pos_seen']
        db.execute("""UPDATE aircraft SET first_seen=?,last_seen=?,first_observed=?,last_observed=?,
            last_event=?,encounters=?,callsign=?,registration=?,type_code=?,altitude=?,speed=?,lat=?,lon=?,pos_seen=?
            WHERE address=?""",
            (earliest(prev['first_seen'],first_heard),latest(prev['last_seen'],heard),
             min(prev['first_observed'],observed),max(prev['last_observed'],observed),
             max(prev['last_event'],event),prev['encounters']+int(new_encounter),
             o['callsign'] or prev['callsign'],o['registration'] or prev['registration'],
             o['type_code'] or prev['type_code'],o['altitude'] or prev['altitude'],
             o['speed'] if o['speed'] is not None else prev['speed'],lat,lon,pos_seen,address))
        if new_encounter:
            self._new_encounter(db,o)
        else:
            e=db.execute('SELECT * FROM encounters WHERE address=? ORDER BY last_event DESC,id DESC LIMIT 1',
                         (address,)).fetchone()
            if e is None:
                self._new_encounter(db,o)
            else:
                db.execute("""UPDATE encounters SET first_event=?,last_event=?,first_seen=?,last_seen=?,
                    first_observed=?,last_observed=?,callsign=? WHERE id=?""",
                    (min(e['first_event'],event),max(e['last_event'],event),
                     earliest(e['first_seen'],heard),latest(e['last_seen'],heard),
                     min(e['first_observed'],observed),max(e['last_observed'],observed),
                     o['callsign'] or e['callsign'],e['id']))

    def _new_encounter(self,db,o):
        db.execute("""INSERT INTO encounters(address,first_event,last_event,first_seen,last_seen,
            first_observed,last_observed,callsign) VALUES(?,?,?,?,?,?,?,?)""",
            (o['address'],o['event'],o['event'],o['seen'],o['seen'],o['observed'],o['observed'],o['callsign']))

    def page(self,query='',offset=0,limit=20):
        db=self.open()
        query=query.strip().replace('\\','\\\\').replace('%','\\%').replace('_','\\_')
        pattern='%'+query+'%'
        where=" WHERE (address LIKE ? ESCAPE '\\' OR callsign LIKE ? ESCAPE '\\' OR registration LIKE ? ESCAPE '\\' OR type_code LIKE ? ESCAPE '\\')" if query else ''
        params=(pattern,)*4 if query else ()
        total=db.execute('SELECT COUNT(*) FROM aircraft'+where,params).fetchone()[0]
        offset=min(max(0,offset),max(0,total-1))
        rows=db.execute('SELECT * FROM aircraft'+where+' ORDER BY last_event DESC,address LIMIT ? OFFSET ?',
                        params+(limit,offset)).fetchall()
        return total,offset,[dict(r) for r in rows]

    def detail(self,address,offset=0,limit=20,daily=False):
        db=self.open()
        row=db.execute('SELECT * FROM aircraft WHERE address=?',(address,)).fetchone()
        table,order=('sighting_dates','day DESC') if daily else ('encounters','last_event DESC,id DESC')
        count=db.execute('SELECT COUNT(*) FROM '+table+' WHERE address=?',(address,)).fetchone()[0]
        offset=min(max(0,offset),max(0,count-1))
        rows=db.execute('SELECT * FROM '+table+' WHERE address=? ORDER BY '+order+' LIMIT ? OFFSET ?',
                        (address,limit,offset)).fetchall()
        return (dict(row) if row else None),count,offset,[dict(r) for r in rows]


