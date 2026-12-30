"""Cached airport weather. Requests use airport coordinates, never the receiver fix."""
import json
import re
import threading
import time
from urllib.request import Request,urlopen
from urllib.parse import urlencode

lock=threading.Lock()
cache={}


def get(url):
    with urlopen(Request(url,headers={'User-Agent':'RoyalADSB-Testing/1.1 (private station)'}),timeout=7) as r:
        raw=r.read(1048576)
    return json.loads(raw) if raw.strip() else []


def report(field,demo):
    code=field['code']
    if not re.fullmatch('[A-Z0-9]{3,5}',code):raise ValueError('Invalid airport')
    now=int(time.time())
    if demo:
        return dict(code=code,stamp=now,model={'temperature_2m':14,'wind_direction_10m':260,'wind_speed_10m':12,
                    'cloud_cover':45,'visibility':20000},metar='Simulated observation',taf='Simulated forecast',errors=[])
    with lock:
        if code in cache and now-cache[code]['stamp']<600:return cache[code]
        lat,lon=field['centre']
        params=dict(latitude=round(lat,4),longitude=round(lon,4),wind_speed_unit='kn',forecast_days=1,
                    current='temperature_2m,relative_humidity_2m,surface_pressure,cloud_cover,visibility,precipitation,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
                    hourly='wind_speed_850hPa,wind_direction_850hPa,wind_speed_500hPa,wind_direction_500hPa,wind_speed_250hPa,wind_direction_250hPa',
                    daily='sunrise,sunset')
        data=dict(code=code,stamp=now,errors=[])
        for kind in ('metar','taf','model','rain'):
            try:
                if kind=='model':
                    model=get('https://api.open-meteo.com/v1/forecast?'+urlencode(params))
                    data[kind]=model['current']
                    data['units']=model['current_units']
                    data['sun']=model['daily']
                    data['aloft']={k:v[time.gmtime(now).tm_hour] for k,v in model['hourly'].items()}
                elif kind=='rain':
                    manifest=get('https://api.rainviewer.com/public/weather-maps.json')
                    frame=manifest['radar']['past'][-1]
                    if not re.fullmatch('/v2/radar/[0-9]+',frame['path']):raise ValueError()
                    data[kind]=frame['path']
                    data['radarTime']=frame['time']
                else:
                    records=get(f'https://aviationweather.gov/api/data/{kind}?ids={code}&format=json')
                    data[kind]=records[0]['rawOb' if kind=='metar' else 'rawTAF']
            except (OSError,ValueError,KeyError,IndexError,TypeError):
                data['errors'].append(kind)
        if len(cache)>=32:cache.pop(next(iter(cache)))
        cache[code]=data
        return data
