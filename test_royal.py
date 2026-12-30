import json
import os
from pathlib import Path
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.request import urlopen, Request
from urllib.error import HTTPError

import royal


class Tests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.feed = self.folder/'aircraft.json'
        self.args = SimpleNamespace(demo=False,feed=self.feed)
        env = patch.dict(os.environ,XDG_DATA_HOME=directory.name)
        env.start()
        self.addCleanup(env.stop)
        mock = patch.object(royal.info,'api_lookup',return_value={})
        mock.start()
        self.addCleanup(mock.stop)
        self.r = royal.Receiver(self.args,self.folder)
        self.addCleanup(self.r.archive.close)

    def snapshot(self,age=0):
        rows = royal.simulation(3)
        rows += [dict(hex='aabbcc',seen=1),dict(hex='123456',seen=2,seen_pos=65,lat=43,lon=-79),
                 dict(hex='654321',seen=64)]
        self.feed.write_text(json.dumps(dict(now=time.time()-age,aircraft=rows,messages=123)))
        self.r.tick()
        return self.r.query('state',{'id':'c00000'})

    def test_feed(self):
        s = self.snapshot()
        self.assertEqual(s['status'],'Receiving')
        self.assertEqual(len(s['rows']),20)
        self.assertEqual(s['rows'][0]['hex'],'c00000')
        self.assertTrue(s['points'])
        self.assertTrue(all(a['distance'] is None for a in s['rows'][-2:]))
        self.assertEqual(len(self.snapshot(120)['rows']),0)

    def test_history(self):
        self.snapshot()
        self.r.archive.close()
        self.assertEqual(self.r.archive.page('ACA102')[0],1)
        self.assertEqual(self.r.archive.detail('c00000',daily=True)[1],1)
        self.assertEqual(self.r.archive.detail('c00000')[1],1)
        self.assertGreater(len(self.r.query('collection',{})),18)

    def test_coverage(self):
        self.snapshot()
        self.assertFalse(self.r.query('coverage',{})['sites'])
        self.r.ob.manual(*royal.YYZ,now=time.time()-2)
        self.snapshot()
        self.assertTrue(self.r.query('coverage',{})['cells'])
        self.assertGreater(self.r.query('records',{})['range']['max_range'],5)

    def test_airspace_coverage_matches_receiver_and_can_browse_history(self):
        def layer(**kwargs):
            return self.r.query('coverage',dict(followReceiver=True,**kwargs))
        self.r.ob.manual(*royal.YYZ,now=time.time()-2)
        self.snapshot()
        first=layer()
        self.assertEqual(sum(c['samples'] for c in first['cells']),18)
        self.r.ob.manual(43.5,-80,now=time.time()-2)
        self.assertFalse(layer()['cells'])
        self.snapshot()
        second=layer()
        self.assertNotEqual(first['site'],second['site'])
        self.assertEqual(layer(site=first['site'])['active'],second['site'])
        self.r.query('location',{'source':'pause'})
        self.assertIsNone(layer()['site'])
        self.r.ob.manual(*royal.YYZ)
        self.assertEqual(layer()['site'],first['site'])
        self.r.query('center',dict(code='JFK',point=[40.64,-73.78]))
        self.assertEqual(layer()['cells'],first['cells'])

    def test_network_merged_but_not_archived(self):
        self.r.ob.manual(*royal.YYZ,now=time.time()-2)
        self.r.remote.url='https://example.invalid/aircraft.json'
        self.r.remote.next=time.time()+60
        self.r.remote.stamp=time.time()
        self.r.remote.rows=[dict(hex='C00000',seen=1,flight='DUPLICATE'),
                            dict(hex='fe0123',seen=0,flight='ONLYNET',lat=44,lon=-79)]
        rows=self.snapshot()['rows']
        self.assertEqual(len(rows),21)
        cells=self.r.query('coverage',dict(followReceiver=True))['cells']
        self.assertEqual(sum(c['samples'] for c in cells),18)
        self.assertEqual([a['hex'] for a in rows if a.get('network')],['fe0123'])
        self.assertEqual(self.r.archive.page('ONLYNET')[0],0)
        self.assertEqual(self.r.ob.store.records()['peak_aircraft'][0],20)
        self.r.remote.stamp-=90
        self.assertEqual(len(self.r.query('state',{})['rows']),20)

    def test_defaults_and_accurate_fix(self):
        self.assertTrue(self.r.online)
        fix=dict(point=[43.7,-79.5],accuracy=25)
        self.assertTrue(self.r.query('startup-location',fix)['coverage'])
        self.assertEqual(self.r.center,tuple(fix['point']))
        self.assertEqual(self.r.ob.location.lat,43.7)
        self.r.query('online',{'enabled':False})
        self.assertFalse(self.r.online)

    def test_coarse_fix_and_late_fix(self):
        fix=dict(point=[44,-79],accuracy=1200)
        self.assertFalse(self.r.query('startup-location',fix)['coverage'])
        self.assertIsNone(self.r.ob.location)
        self.assertEqual(self.r.center,(44,-79))
        self.r.query('center',dict(code='YYZ',point=royal.YYZ))
        self.assertFalse(self.r.query('startup-location',fix)['applied'])
        self.assertEqual(self.r.center,royal.YYZ)

    def test_quit_ends_real_service_and_managed_decoder(self):
        import subprocess
        import sys
        import select
        cache=self.folder/'royal-ads-b-testing'/'aircraft'
        cache.mkdir(parents=True)
        (cache/'aircraft.sqlite3').touch()
        decoder=self.folder/'dump1090-mutability'
        pid=self.folder/'pid'
        decoder.write_text('#!/bin/sh\necho $$ > "$HOME/pid"\nexec /bin/sleep 30\n')
        decoder.chmod(0o755)
        env=dict(os.environ,HOME=str(self.folder),PATH=str(self.folder),
                 XDG_CACHE_HOME=str(self.folder),ROYAL_TEST_NETWORK_FEED='')
        proc=subprocess.Popen([sys.executable,str(royal.ROOT/'royal.py'),'--no-browser','--port','0'],
                              stdout=subprocess.PIPE,text=True,env=env)
        try:
            self.assertTrue(select.select([proc.stdout],[],[],5)[0])
            origin=proc.stdout.readline().strip()
            with self.assertRaises(HTTPError) as error:
                urlopen(origin+'/quit',b'{}',timeout=3)
            self.assertEqual(error.exception.code,403)
            req=Request(origin+'/quit',b'{}',{'X-Royal':'1','Origin':origin})
            with urlopen(req,timeout=3) as response:
                self.assertTrue(json.load(response)['stopping'])
            self.assertEqual(proc.wait(timeout=5),0)
            if pid.exists():
                with self.assertRaises(ProcessLookupError):
                    os.kill(int(pid.read_text()),0)
            else:
                self.skipTest('An external decoder is already running')
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            proc.stdout.close()

    def test_pin_refines_rough_location(self):
        self.r.query('startup-location',dict(point=[44,-79],accuracy=3000))
        self.assertIsNone(self.r.ob.location)
        point=[43.672345,-79.614567]
        self.r.query('pin-location',dict(point=point))
        state=self.r.query('state',{})
        self.assertEqual(tuple(point),state['receiverPoint'])
        self.assertEqual(state['receiverPoint'],state['center'])
        self.assertIsNone(state['centreAccuracy'])
        self.assertFalse(state['autoLocation'])
        with self.assertRaises(ValueError):
            self.r.query('pin-location',dict(point=[91,0]))
        self.assertEqual(self.r.center,tuple(point))
        self.assertEqual(self.r.ob.location.lat,point[0])

    def test_saved_radars(self):
        point=[43.677,-79.622]
        self.r.query('pin-location',dict(name='Home',point=point))
        self.r.archive.close()
        sites=self.r.query('sites',{})
        self.assertEqual(sites[0]['name'],'Home')
        with self.assertRaises(ValueError):
            self.r.query('pin-location',dict(name='home',point=[1,2]))
        self.assertEqual(self.r.center,tuple(point))
        self.r.query('save-site',dict(name='Field',point=[45,13]))
        self.r.query('pin-location',dict(point=[10,20]))
        self.r.query('use-site',sites[0])
        self.assertEqual(self.r.center,tuple(point))
        self.assertEqual(self.r.ob.location.lon,point[1])
        self.r.query('delete-site',sites[0])
        self.assertEqual([s['name'] for s in self.r.query('sites',{})],['Field'])
        self.assertEqual(self.r.center,tuple(point))
        with self.assertRaises(ValueError):
            self.r.query('use-site',sites[0])

    def test_demo_http(self):
        self.args.demo=True
        royal.receiver=royal.Receiver(self.args,self.folder)
        royal.serial.submit(royal.receiver.tick).result()
        self.addCleanup(lambda: royal.serial.submit(royal.receiver.archive.close).result())
        with royal.ThreadingHTTPServer(('127.0.0.1',0),royal.Handler) as server:
            royal.host='127.0.0.1:'+str(server.server_port)
            origin='http://'+royal.host
            threading.Thread(target=server.serve_forever,daemon=True).start()
            try:
                def post(endpoint,**data):
                    req=Request(origin+'/'+endpoint,json.dumps(data).encode(),{'Origin':origin,'X-Royal':'1'})
                    with urlopen(req) as f:
                        return json.load(f)
                self.assertFalse(post('state')['online'])
                self.assertFalse(post('state')['autoLocation'])
                self.assertEqual(len(post('state')['rows']),18)
                self.assertEqual(sum(c['samples'] for c in post('coverage',followReceiver=True)['cells']),18)
                self.assertEqual(post('airport',code='YYZ')['code'],'YYZ')
                self.assertTrue(post('geo',path=[]))
                for name in ('history','collection','coverage','records','detail'):
                    self.assertNotIn('errorMessage',post(name,search='',offset=0,id='c00000',daily=False))
                self.assertIn('errorMessage',post('profile',id='c00000'))
                with self.assertRaises(HTTPError):
                    urlopen(origin+'/state',b'{}')
                for path in ('/','/app.js','/map.js','/globe.js','/player.js','/coverage.js','/shapes.js','/camera.js','/studio.js','/style.css'):
                    with urlopen(origin+path) as response:
                        self.assertTrue(response.read())
                self.assertFalse(royal.history.db_path().exists())
            finally:
                server.shutdown()


if __name__=='__main__':
    unittest.main()
