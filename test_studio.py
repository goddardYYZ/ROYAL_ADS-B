import unittest, tempfile, sqlite3, time
from pathlib import Path
from types import SimpleNamespace
from contextlib import closing
import royal, flightlog, aircraft_history as hist


class Studio(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root=Path(folder.name)
        self.r=royal.Receiver(SimpleNamespace(demo=True),folder.name)
        self.addCleanup(self.r.archive.close)
        self.r.tick()
        self.lab=self.r.log.query

    def test_replay(self):
        info=self.lab('storage',{})
        self.assertEqual(info['n'],1)
        self.assertEqual(len(self.lab('replay',dict(at=info['end']))['rows']),18)
        self.r.log.capture([],info['end'],time.time())
        self.assertEqual(self.lab('storage',{})['n'],1)

    def test_import(self):
        src=self.root/'stable'
        old=hist.HistoryDB(path=src)
        old.record(royal.simulation(1),time.time())
        old.close()
        dest=self.root/'testing'
        flightlog.snapshot(src,dest)
        with self.assertRaises(FileExistsError):
            flightlog.snapshot(src,dest)
        flightlog.prepare(dest)
        self.assertEqual(len(list(self.root.glob('before-v2*'))),1)
        with closing(sqlite3.connect(src)) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0],1)

    def test_shapes(self):
        d=royal.identity.describe(dict(type_code='B748',registration='C-TEST'))
        self.assertEqual((d['shape'],d['country']),('quad','Canada'))
        self.assertNotIn('span_m',royal.identity.describe({}))

    def test_paint(self):
        row=self.r.query('state',{})['rows'][0]
        self.assertIn('retro',row['details']['livery'])
        d=royal.identity.score({'registration':'C-GNBN','type_code':'B738'},{},{},0,1)
        self.assertNotIn('livery',d)
        self.assertIsNone(d['global_score'])

    def test_album(self):
        local=self.lab('collection',dict(source='local'))
        self.assertEqual(len(local['cards']),18)
        self.assertEqual(local['goals']['livery'][0],1)
        self.assertGreater(local['xp'],0)
        self.assertFalse(self.lab('collection',dict(source='network'))['cards'])

    def test_collection_catalog_time(self):
        import aircraft_info
        from unittest.mock import patch
        path=self.root/'catalog.sqlite'
        with closing(sqlite3.connect(path)) as db:
            db.execute('CREATE TABLE aircraft(type_code TEXT,owner TEXT)')
        with patch.object(aircraft_info,'DB',path), patch.object(self.r,'demo',False):
            self.r.log.catalog()
        for source in ('local','network'):
            result=self.lab('collection',dict(source=source))
            self.assertAlmostEqual(result['catalog'],path.stat().st_mtime,places=5)

    def test_inbox(self):
        rows=self.lab('alerts',{})
        self.assertTrue(any(a['kind']=='Livery' for a in rows))
        self.r.tick()
        self.assertEqual(len(self.lab('alerts',{})),len(rows))
        self.assertEqual(self.lab('watch',dict(id='abc123')),['abc123'])

    def test_volume(self):
        d=self.lab('volumes',{})
        self.assertEqual(sum(c['n'] for c in d['cells']),18)
        self.assertEqual(len(d['cloud']),18)
        self.assertTrue(all(c['mean']<0 for c in d['cells']))

    def test_dashboard(self):
        stats=self.lab('stats',dict(window=900))
        self.assertEqual(stats['series'][0][1],18)
        self.assertEqual(stats['records']['unique'],18)

    def test_prediction(self):
        a=dict(hex='c00001',lat=0,lon=0,gs=360,track=90,seen=1,alt_baro=20000,baro_rate=-4100)
        p=royal.motion.project(a,(0,.25))
        self.assertAlmostEqual(p['seconds'],150,delta=1)
        self.assertEqual(p['points'][2][-1],15900)
        self.assertFalse(royal.motion.project(dict(a,seen=40),None))
        m=royal.motion.Monitor()
        for t in range(0,15,5):events=m.detect(a,t)
        self.assertEqual(events[0][0],'Descent')

    def test_ops(self):
        from operations import load,alignment
        field=load('YYZ',True)
        self.lab('select',field)
        lat,lon=field['centre']
        a=dict(lat=lat,lon=lon-.04,gs=140,track=90,alt_baro=900,seen=1)
        self.assertEqual(alignment(field['ends'],a)[1],'09')
        self.assertFalse(alignment(field['ends'],dict(a,track=180)))

    def test_weather(self):
        d=royal.weather.report({'code':'CYYZ'},True)
        self.lab('save-weather',d)
        self.assertEqual(self.lab('weather-log',dict(code='CYYZ'))[0]['model']['wind_speed_10m'],12)

    def test_models(self):
        import struct
        for code in royal.identity.TYPES:
            raw=royal.models.build(code)
            magic,version,size=struct.unpack('<4sII',raw[:12])
            self.assertEqual((magic,version,size),(b'glTF',2,len(raw)))

    def test_launcher_isolation(self):
        import subprocess,os
        env=dict(os.environ,HOME=str(self.root),XDG_DATA_HOME=str(self.root/'data'),
                 XDG_CACHE_HOME=str(self.root/'cache'),XDG_CONFIG_HOME=str(self.root/'config'))
        stable=self.root/'data'/'royal-ads-b'/'adsb-history.sqlite3'
        h=hist.HistoryDB(path=stable)
        h.record(royal.simulation(0),time.time())
        h.close()
        old=stable.read_bytes()
        subprocess.run(['bash','install.sh'],env=env,check=True,capture_output=True)
        launcher=self.root/'.local/bin/royal-ads-b-testing'
        self.assertTrue(launcher.exists())
        self.assertFalse(launcher.with_name('royal-ads-b').exists())
        subprocess.run([launcher,'--import-stable'],env=env,check=True,capture_output=True)
        self.assertEqual(stable.read_bytes(),old)
        self.assertNotEqual(subprocess.run([launcher,'--import-stable'],env=env,capture_output=True).returncode,0)
        self.assertTrue((self.root/'data/royal-ads-b-testing/adsb-history.sqlite3').exists())

    def test_fleets(self):
        (self.root/'fleets.csv').write_text('airline,snapshot,registration\nTest,2026-01-01,C-GNBN\nTest,2026-01-01,C-TEST\n')
        self.r.log.references=royal.identity.load_references(self.root)
        r=self.lab('collection',dict(source='local'))
        self.assertEqual(r['airlines']['Test · 2026-01-01'],[1,2])

    def test_trim(self):
        db=self.r.log.db()
        with db:
            db.execute('INSERT INTO frames VALUES(?,?,?,?,?,?)',(1,'old',1,1,b'x',1))
        self.lab('configure',dict(profile='Roof',days=1,mb=16))
        self.assertEqual(self.lab('storage',{})['n'],1)
        self.assertEqual(self.lab('storage',{})['profile'],'Roof')
        self.assertEqual(len(self.lab('collection',dict(source='local'))['cards']),18)
