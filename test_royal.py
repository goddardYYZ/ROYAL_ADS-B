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

    def test_network_merged_but_not_archived(self):
        self.r.remote.url='https://example.invalid/aircraft.json'
        self.r.remote.next=time.time()+60
        self.r.remote.stamp=time.time()
        self.r.remote.rows=[dict(hex='C00000',seen=1,flight='DUPLICATE'),
                            dict(hex='fe0123',seen=0,flight='ONLYNET',lat=44,lon=-79)]
        rows=self.snapshot()['rows']
        self.assertEqual(len(rows),21)
        self.assertEqual([a['hex'] for a in rows if a.get('network')],['fe0123'])
        self.assertEqual(self.r.archive.page('ONLYNET')[0],0)
        self.assertEqual(self.r.ob.store.records()['peak_aircraft'][0],20)
        self.r.remote.stamp-=90
        self.assertEqual(len(self.r.query('state',{})['rows']),20)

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
                self.assertEqual(len(post('state')['rows']),18)
                self.assertEqual(post('airport',code='YYZ')['code'],'YYZ')
                self.assertTrue(post('geo',path=[]))
                for name in ('history','collection','coverage','records','detail'):
                    self.assertNotIn('errorMessage',post(name,search='',offset=0,id='c00000',daily=False))
                self.assertIn('errorMessage',post('profile',id='c00000'))
                with self.assertRaises(HTTPError):
                    urlopen(origin+'/state',b'{}')
                for path in ('/','/app.js','/map.js','/globe.js','/style.css'):
                    with urlopen(origin+path) as response:
                        self.assertTrue(response.read())
                self.assertFalse(royal.history.db_path().exists())
            finally:
                server.shutdown()


if __name__=='__main__':
    unittest.main()
