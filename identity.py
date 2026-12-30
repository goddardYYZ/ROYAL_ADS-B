"""Approximate representative dimensions (metres), not tail-specific measurements."""
import re

TYPES={}
for line in """A319 33.8 34.1 twin
A320 37.6 34.1 twin
A20N 37.6 35.8 twin
A321 A21N 44.5 35.8 twin
BCS3 38.7 35.1 twin
BCS1 35 35.1 twin
A332 58.8 60.3 twin
A333 63.7 60.3 twin
A359 66.8 64.8 twin
A35K 73.8 64.8 twin
A388 72.7 79.8 quad
B737 33.6 35.8 twin
B738 B38M 39.5 35.8 twin
B739 B39M 42.1 35.8 twin
B752 47.3 38.1 twin
B763 54.9 47.6 twin
B77W 73.9 64.8 twin
B772 63.7 60.9 twin
B788 56.7 60.1 twin
B789 62.8 60.1 twin
B78X 68.3 60.1 twin
B744 70.7 64.4 quad
B748 76.3 68.4 quad
MD11 61.2 51.7 triple
DH8D 32.8 28.4 prop
AT76 27.2 27.1 prop
E75L 31.7 28.7 twin
E190 36.2 28.7 twin
E295 41.5 35.1 twin
CRJ9 36.2 24.9 rear
CRJ7 32.5 23.2 rear
GLEX 30.3 28.7 rear
GLF6 30.4 30.4 rear
C172 8.3 11 light
C152 7.3 10.2 light
PA28 7.3 10.8 light
B407 12.7 10.7 rotor
EC45 13 11 rotor""".splitlines():
    *types,length,span,shape=line.split()
    for typ in types:
        TYPES[typ]=(float(length),float(span),shape)

PREFIX=dict(item.split(':') for item in
    'C:Canada N:USA G:UK D:Germany F:France I:Italy PH:Netherlands EI:Ireland OE:Austria HB:Switzerland OO:Belgium CS:Portugal EC:Spain TC:Türkiye SE:Sweden LN:Norway OY:Denmark OH:Finland SP:Poland OK:Czechia HA:Hungary YR:Romania JA:Japan HL:South-Korea VT:India VH:Australia ZK:New-Zealand A6:UAE A7:Qatar HZ:Saudi-Arabia 9V:Singapore XA:Mexico XB:Mexico PR:Brazil PT:Brazil PP:Brazil ZS:South-Africa TF:Iceland LX:Luxembourg'.split())


def describe(details):
    reg=str(details.get('registration') or '').strip().upper()
    match=re.fullmatch(r'(N|JA|HL)\d[A-Z0-9]+',reg)
    key=match[1] if match else reg.partition('-')[0] if '-' in reg else ''
    if key in PREFIX:
        details['country']=PREFIX[key]
    code=str(details.get('type_code','')).upper()
    if code in TYPES:
        length,span,shape=TYPES[code]
        details.update(length_m=length,span_m=span,shape=shape)
    return details
