"""ROYAL ADS-B receiver and loopback-only display service."""
import argparse
import flightlog
import weather
import motion
import models
import re
import identity
from release_info import namespace, VERSION
import base64
from concurrent.futures import Future, ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
import webbrowser

import adsb_observatory as obs
import adsb_radar as radar
import airband
from network_feed import Secondary
import aircraft_history as history
import aircraft_info as info
import aircraft_photo as photos

ROOT = Path(__file__).resolve().parent
YYZ = (43.6777, -79.6248)
serial = ThreadPoolExecutor(1)
stopping = threading.Event()
catalog_lock = threading.Lock()


class LookupWorker:
    """Each feed permits one pending read. A slow remote server cannot block Quit."""
    def submit(self, fn, *args, **kwargs):
        future = Future()

        def run():
            try:
                future.set_result(fn(*args, **kwargs))
            except Exception as exc:
                future.set_exception(exc)

        threading.Thread(target=run,daemon=True).start()
        return future


network = LookupWorker()
secondary_worker = LookupWorker()
photo_lock = threading.Lock()
cooldowns = {}


def simulation(t):
    rows = []
    for i, prefix in enumerate(['ACA','WJA','JZA','DAL','FFT','UAL','PDT','ACA','AAL','POE','BAW','FDX','SWA','ACA','KLM','JZA','WJA','UAL']):
        radius = 7 + (i * 17 % 72)
        angle = (i*137 + t*9/radius) % 360
        lat, lon = radar.destination(YYZ, angle, radius)
        rows.append(dict(hex=f'c0{i:04x}', flight=prefix+str(102+i*39),
                         lat=lat, lon=lon, r='C-GNBN' if i==0 else '', track=(angle+90)%360, gs=305,
                         alt_baro=int(radius*470+800*math.sin(t/80+i)),
                         t=['BCS3','B738','E75L','B789','B748','DH8D','C172','B407','CRJ9'][i%9], seen=0.2, seen_pos=0.2,
                         rssi=-12-i/2, messages=int(t*4)+i))
    return rows


class Receiver:
    def __init__(self, args, directory):
        self.args = args
        self.demo = args.demo
        self.remote = Secondary(None if self.demo else getattr(args,'network',None))
        self.archive = history.HistoryDB(self.demo)
        self.log = flightlog.FlightLog(self)
        self.log.references=getattr(args,'references',{})
        self.ob = obs.ObservatoryPage(self, self.archive)
        self.data = info.Enrichment(info.LocalDatabase(Path(directory)/'empty') if self.demo else None)
        self.trail = radar.TrailHistory()
        self.center = YYZ
        self.centre_accuracy = None
        self.code = 'YYZ'
        self.rows = []
        self.count = 0
        self.status = 'Starting'
        self.online = not self.demo
        self.auto_location = not self.demo
        self.catalog_status = ''
        if self.online:
            self.data.status = 'HexDB enabled'
        self.pending = None
        self.process = None
        self.directory = Path(directory)
        self.file = None
        self.start = time.time()
        if self.demo:
            self.ob.manual(*YYZ,now=self.start-1)
        self.restart()

    def stop(self):
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.process = None

    def restart(self):
        self.stop()
        self.trail.clear()
        self.ob.store.reset_session()
        self.rows = []
        self.count = 0
        if self.demo:
            return
        if self.args.feed:
            self.file = Path(self.args.feed)
            return
        for service in ('readsb','dump1090-fa','dump1090-mutability','dump1090'):
            file = Path('/run')/service/'aircraft.json'
            if file.is_file() and time.time()-file.stat().st_mtime < 10:
                self.file = file
                return
        self.file = self.directory/'aircraft.json'
        self.file.unlink(missing_ok=True)
        for name in ('dump1090-mutability','readsb','dump1090-fa','dump1090'):
            if shutil.which(name):
                flags = ['--device-type','rtlsdr','--device'] if name=='readsb' else ['--device-index']
                self.process = subprocess.Popen([name,*flags,str(self.args.device),'--ppm',str(self.args.ppm),
                                                 '--quiet','--write-json',str(self.directory)])
                break

    def tick(self):
        try:
            now = time.time()
            self.remote.poll(secondary_worker,now)
            if self.remote.url and self.remote.stamp!=getattr(self,'network_seen',0):
                with self.log.db() as db:
                    self.log.collect(db,self.remote.merge([],now),self.remote.stamp,'network')
                self.network_seen=self.remote.stamp
            if self.demo:
                stamp = now
                rows = simulation(now-self.start)
                self.count = sum(r['messages'] for r in rows)
            else:
                if self.process and self.process.poll() is not None:
                    raise ValueError('Decoder stopped. Check dongle access and restart.')
                if not self.file.exists():
                    raise ValueError('Waiting for aircraft.json. Check decoder and RTL-SDR.')
                with self.file.open() as f:
                    data = json.load(f)
                    stamp = history.snapshot_timestamp(data, os.fstat(f.fileno()).st_mtime, now)
                if stamp is None:
                    raise ValueError('Stale receiver feed')
                rows = data['aircraft']
                self.count = data.get('messages',0)
            self.archive.record(rows, stamp)
            self.ob.capture(rows, stamp, now)
            lag = max(0,now-stamp)
            self.trail.update(rows, now, lag)
            self.rows = radar.recent_aircraft(rows)
            for row in self.rows:
                for key in ('seen','signal_age','seen_pos'):
                    if radar.number(row.get(key)) is not None:
                        row[key] = float(row[key])+lag
            self.rows = radar.recent_aircraft(self.rows)
            self.status = 'Simulation' if self.demo else 'Receiving'
            self.enrich()
            try:
                self.log.capture(radar.recent_aircraft(rows),stamp,now)
                self.log.warning=''
            except Exception as exc:
                self.log.warning=str(exc)
        except Exception as exc:
            was_live=self.status=='Receiving'
            self.status = str(exc)
            self.rows = []
            self.log.ops.queue=[]
            if was_live:
                try:
                    with self.log.db() as db:
                        self.log.event(db,now,'Receiver','','Local receiver disconnected',3,60)
                except Exception as error:
                    self.log.warning=str(error)

    def enrich(self):
        if self.pending and self.pending.done():
            if not self.online:
                self.pending = None
                return
            try:
                self.data.store(*self.request, self.pending.result())
                self.data.status = 'HexDB active'
            except Exception as exc:
                self.data.status = 'HexDB paused · '+type(exc).__name__
                self.data.next_request = time.monotonic()+60
            self.pending = None
        if self.online and not self.pending:
            self.request = self.data.candidate(self.rows)
            if self.request:
                self.data.next_request = time.monotonic()+1.6
                self.pending = network.submit(info.api_lookup,*self.request,key=os.getenv('HEXDB_API_KEY'))

    def save_site(self, name, point):
        if not isinstance(name,str) or not 1<=len(name.strip())<=48 or not name.isprintable():
            raise ValueError('Enter a radar name with 1 to 48 characters.')
        db = self.archive.open()
        with db:
            result = db.execute('INSERT OR IGNORE INTO radar_sites(name,lat,lon) VALUES (?,?,?)',
                                (name.strip(),*point))
            if not result.rowcount:
                raise ValueError('That radar name is already in use. Choose another name.')

    def set_site(self, point):
        self.ob.manual(*point)
        self.auto_location = False
        self.center, self.code = point, 'My location'
        self.centre_accuracy = None
        return dict(center=point,code=self.code,receiverPoint=point,
                    centreAccuracy=None,autoLocation=False)

    def query(self, action, q):
        store = self.ob.store
        if action.startswith('lab/'):
            return self.log.query(action[4:],q)
        if action == 'restart':
            self.restart()
        elif action == 'online':
            self.online = bool(q['enabled']) and not self.demo
            self.data.status = 'HexDB enabled' if self.online else 'Online lookups off'
        elif action == 'startup-location':
            if not self.auto_location:
                return dict(applied=False)
            point = radar.position(*q['point'])
            accuracy = history.number(q.get('accuracy'))
            if accuracy is None or accuracy < 0:
                raise ValueError('Invalid accuracy')
            self.auto_location = False
            self.center, self.code = point, 'My location'
            self.centre_accuracy = accuracy
            if accuracy <= 100:
                self.ob.manual(*point)
            return dict(applied=True, coverage=accuracy <= 100)
        elif action == 'pin-location':
            point = radar.position(*q['point'])
            if q.get('name'):
                self.save_site(q['name'],point)
            return self.set_site(point)
        elif action == 'sites':
            db = self.archive.open()
            return [dict(row) for row in db.execute('SELECT * FROM radar_sites ORDER BY name COLLATE NOCASE')]
        elif action == 'save-site':
            self.save_site(q['name'],radar.position(*q['point']))
        elif action == 'use-site':
            row = self.archive.open().execute('SELECT lat,lon FROM radar_sites WHERE id=?',(q['id'],)).fetchone()
            if not row:
                raise ValueError('Saved radar location no longer exists.')
            return self.set_site(radar.position(*row))
        elif action == 'delete-site':
            db = self.archive.open()
            with db:
                db.execute('DELETE FROM radar_sites WHERE id=?',(q['id'],))
        elif action == 'center':
            self.centre_accuracy = None
            self.auto_location = False
            self.code = q['code']
            self.center = radar.position(*q['point']) if self.code else None
        elif action == 'location':
            self.auto_location = False
            if q['source']=='gps':
                self.ob.start_gps()
            elif q['source']=='manual':
                self.ob.manual(*q['point'])
            else:
                self.ob.clear_location()
        elif action == 'history':
            return self.archive.page(q['search'],q['offset'],50)
        elif action == 'detail':
            return self.archive.detail(q['id'],q['offset'],50,q['daily'])
        elif action == 'collection':
            return store.collection(None if self.demo else info.DB)
        elif action == 'records':
            return store.records()
        elif action == 'coverage':
            sites = store.sites()
            active = store.active_site(self.ob.location,time.time())
            site = q.get('site') or active
            if not site and not q.get('followReceiver') and sites:
                site = sites[0]['id']
            return dict(sites=sites,site=site,active=active,cells=store.cells(site),status=self.ob.status,
                        sectorDegrees=obs.SECTOR_DEG,ringKm=obs.RING_KM,
                        error=self.ob.error,diagnostics=self.ob.diagnostics)
        elif action == 'catalog':
            self.data.local.close()
            self.data.local = info.LocalDatabase()
        elif action == 'state':
            rows = radar.priority_aircraft(self.remote.merge(self.rows,time.time()),self.center)
            trail = self.remote.trail if any(a.get('network') and a['hex']==q.get('id') for a in rows) else self.trail
            first = self.archive.first_seen_dates([a['hex'] for a in rows])
            for a in rows:
                a['prediction']=motion.project(a,self.center) if a['hex']==q.get('id') else {}
                a.update(details=self.log.details(a),color=radar.altitude_color(a),
                         first=history.utc_date(first.get(a['hex'].lower())),
                         distance=radar.airport_distance(a,self.center) if self.center else None)
                if a['distance'] is not None:
                    a['bearing'] = radar.relative(self.center,(a['lat'],a['lon']))[1]
                else:
                    a.pop('bearing',None)
            fix = self.ob.location
            receiver_point = (fix.lat,fix.lon) if fix and fix.usable(time.time()) else None
            latest=self.log.db().execute('SELECT * FROM journal WHERE priority>0 ORDER BY id DESC LIMIT 1').fetchone()
            return dict(field=self.log.ops.field,alert=dict(latest) if latest else None,watch=self.log.config.get('watch',[]),version=VERSION,logWarning=self.log.warning,receiverPoint=receiver_point,centreAccuracy=self.centre_accuracy,
                        rows=rows,status=self.status,demo=self.demo,center=self.center,code=self.code,
                        messages=self.count,network=self.remote.status,points=trail.points(q.get('id','')),online=self.online,
                        autoLocation=self.auto_location,catalog=self.catalog_status,
                        lookup=self.data.status,key=bool(os.getenv('HEXDB_API_KEY')))
        return {}


def profile(q):
    with photo_lock:
        now = time.monotonic()
        if now < cooldowns.get('next',0):
            raise ValueError('Please wait three seconds between photos')
        cooldowns['next'] = now+3
        photo,status,limits,meta = photos.lookup_profile(q['id'],q.get('hexdb',False),
            os.getenv('HEXDB_API_KEY'), skip_planes=now<cooldowns.get('Planespotters',0),
            skip_hex=now<cooldowns.get('HexDB',0),with_photo=photos.available())
        cooldowns.update({k:time.monotonic()+v for k,v in limits.items()})
        if photo:
            buffer = io.BytesIO()
            photo.pop('image').save(buffer,'JPEG')
            photo['src'] = 'data:image/jpeg;base64,'+base64.b64encode(buffer.getvalue()).decode()
        return dict(photo=photo,status=status,meta=meta)


def update_catalog():
    if not catalog_lock.acquire(blocking=False):
        raise ValueError('Catalog download already running')
    try:
        receiver.catalog_status = 'Downloading catalog'
        n = info.build_database()
        if not stopping.is_set():
            serial.submit(receiver.query,'catalog',{}).result()
        receiver.catalog_status = ''
        return n
    except Exception:
        receiver.catalog_status = 'Catalog unavailable · retry in Receiver'
        raise
    finally:
        catalog_lock.release()


def api(action,q):
    if action=='weather':
        field=receiver.log.ops.field or dict(code='CYYZ',centre=YYZ)
        data=weather.report(field,receiver.demo)
        return serial.submit(receiver.log.query,'save-weather',data).result()
    if action=='operations':
        field=flightlog.operations.load(q['code'],receiver.demo)
        return serial.submit(receiver.log.query,'select',field).result()
    if action in ('airport','geo'):
        airports,labels = airband.demo_airports() if receiver.demo else airband.load_directory(include_airports=True,include_geography=True)[2:]
        if action=='geo':
            return airband.geography_options(airports,labels,q['path'])
        a = airports[q['ident']] if 'ident' in q else airband.airport_by_code(airports,q['code'])
        return dict(code=a['iata'] or a['ident'],point=[a['lat'],a['lon']])
    if action in ('profile','update'):
        if receiver.demo:
            raise ValueError('Network disabled in demo')
        if action=='profile':
            return profile(q)
        return update_catalog()
    return serial.submit(receiver.query,action,q).result()


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self,content,mime):
        self.send_response(200)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Frame-Options','DENY')
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self):
        match=re.fullmatch(r'/models/([A-Z0-9]{2,5})(-gold)?[.]glb',self.path)
        if match and self.headers.get('Host')==host and match[1] in identity.TYPES:
            data=models.build(match[1],bool(match[2]))
            self.send_response(200)
            self.send_header('Content-Type','model/gltf-binary')
            self.send_header('Content-Length',str(len(data)))
            self.send_header('Cache-Control','private, max-age=3600')
            self.end_headers()
            self.wfile.write(data)
            return
        if self.headers.get('Host')!=host or self.path not in ('/','/map.js','/globe.js','/app.js','/player.js','/coverage.js','/shapes.js','/camera.js','/studio.js','/style.css'):
            return self.send_error(404)
        path = ROOT/('index.html' if self.path=='/' else self.path[1:])
        self.reply(path.read_bytes(),{'.html':'text/html','.js':'text/javascript','.css':'text/css'}[path.suffix])

    def do_POST(self):
        if self.headers.get('Host')!=host or self.headers.get('Origin')!='http://'+host or self.headers.get('X-Royal')!='1':
            return self.send_error(403)
        try:
            size = int(self.headers['Content-Length'])
            if not 0<size<8192:
                raise ValueError('Invalid request')
            payload = json.loads(self.rfile.read(size))
            if self.path == '/quit':
                try:
                    self.reply(b'{"stopping":true}','application/json')
                finally:
                    stopping.set()
                return
            result = api(self.path[1:],payload)
            body = json.dumps(result,allow_nan=False)
        except Exception as exc:
            body = json.dumps(dict(errorMessage=str(exc)))
        self.reply(body.encode(),'application/json')


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--demo',action='store_true')
    parser.add_argument('--feed',help='Existing aircraft.json path')
    config = Path(os.getenv('XDG_CONFIG_HOME',Path.home()/'.config'))/namespace()/'network-url'
    source = os.getenv('ROYAL_TEST_NETWORK_FEED')
    if source is None and config.is_file():
        source = config.read_text().strip()
    parser.add_argument('--network',default=source,help='Optional HTTP(S) aircraft.json URL')
    parser.add_argument('--device',default='0')
    parser.add_argument('--ppm',type=int,default=0)
    parser.add_argument('--port',type=int,default=8766)
    parser.add_argument('--no-browser',action='store_true')
    parser.add_argument('--import-stable',action='store_true',help='Copy stable history into an empty testing installation and exit')
    args = parser.parse_args()
    if args.import_stable:
        dest=history.db_path()
        source_db=dest.parent.parent/'royal-ads-b'/dest.name
        flightlog.snapshot(source_db,dest)
        print('Imported into',dest)
        raise SystemExit
    if not args.demo:
        flightlog.prepare(history.db_path())
        args.references=identity.load_references(config.parent)
    with tempfile.TemporaryDirectory() as directory, ThreadingHTTPServer(('127.0.0.1',args.port),Handler) as server:
        host = '127.0.0.1:'+str(server.server_port)
        receiver = Receiver(args,directory)
        if not receiver.demo and not info.DB.is_file():
            network.submit(update_catalog)
        threading.Thread(target=server.serve_forever,daemon=True).start()
        print('http://'+host,flush=True)
        if not args.no_browser:
            webbrowser.open('http://'+host)
        try:
            while not stopping.is_set():
                serial.submit(receiver.tick).result()
                stopping.wait(1)
        except KeyboardInterrupt:
            pass
        finally:
            stopping.set()
            server.shutdown()
            serial.submit(receiver.stop).result()
            serial.submit(receiver.data.local.close).result()
            serial.submit(receiver.archive.close).result()
            serial.shutdown()
