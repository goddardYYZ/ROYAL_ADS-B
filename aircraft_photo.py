"""On-demand aircraft thumbnail lookup.

No photo files are saved. Only the selected aircraft is queried.
"""
import io
import json
import warnings
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen, build_opener, HTTPRedirectHandler

import aircraft_info
from release_info import VERSION

PLANES="https://api.planespotters.net/pub/photos/hex/"
MAX_IMAGE=4*1024*1024
MAX_PIXELS=12000000


def available():
    try:
        from PIL import Image
        return True
    except ImportError:
        return False


def safe_url(url,domains):
    if not isinstance(url,str) or len(url)>2048 or any(ord(c)<33 or ord(c)>126 for c in url):
        return False
    try:
        u=urlsplit(url)
        return (u.scheme=="https" and u.port in (None,443) and not u.username and not u.password
                and any(u.hostname==d or (u.hostname or "").endswith("."+d) for d in domains))
    except ValueError:
        return False


class SafeRedirect(HTTPRedirectHandler):
    def __init__(self,domains):
        self.domains=domains

    def redirect_request(self,req,fp,code,msg,headers,newurl):
        # No cross-host redirects when using API credentials.
        if not safe_url(newurl,self.domains) or (req.has_header("X-api-key") and urlsplit(req.full_url).hostname!=urlsplit(newurl).hostname):
            raise ValueError("Unexpected photo redirect")
        return super().redirect_request(req,fp,code,msg,headers,newurl)


def read(url,domains,limit,fetch=None,key=None):
    if not safe_url(url,domains): raise ValueError("Unexpected photo URL")
    headers={"User-Agent":"Royal-SDR/"+VERSION}
    if key: headers["X-API-Key"]=key
    req=Request(url,headers=headers)
    opener=fetch or build_opener(SafeRedirect(domains)).open
    with opener(req,timeout=10) as response:
        data=response.read(limit+1)
    if len(data)>limit: raise ValueError("Photo response exceeds size limit")
    return data


def decoded_image(data):
    from PIL import Image
    with warnings.catch_warnings():
        warnings.simplefilter("error",Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(data)) as img:
            if img.format not in ("JPEG","PNG","WEBP") or img.width*img.height>MAX_PIXELS:
                raise ValueError("Unsupported or oversized photo")
            img.load()
            result=img.convert("RGB")
            result.thumbnail((1200,800))
            return result


def planespotters(ident,fetch=None):
    ident=aircraft_info.hex_id(ident)
    if not ident: return None
    raw=read(PLANES+ident,("planespotters.net",),262144,fetch)
    obj=json.loads(raw)
    if not isinstance(obj,dict) or not isinstance(obj.get("photos"),list): raise ValueError("Invalid Planespotters response")
    for item in obj["photos"][:10]:
        if not isinstance(item,dict): continue
        thumbs=[item.get('thumbnail_large'),item.get('thumbnail')]
        url=next((t.get('src') for t in thumbs if isinstance(t,dict) and safe_url(t.get('src'),('plnspttrs.net','planespotters.net'))),None)
        link=item.get('link')
        credit=aircraft_info.clean(item.get("photographer"))
        if not credit or not safe_url(link,("planespotters.net",)) or not safe_url(url,("plnspttrs.net","planespotters.net")):
            continue
        data=read(url,("plnspttrs.net","planespotters.net"),MAX_IMAGE,fetch)
        return dict(image=decoded_image(data),source="Planespotters.net",credit=credit,link=link)
    return None


def hexdb_record(ident,fetch=None,key=None):
    ident=aircraft_info.hex_id(ident)
    if not ident: return None
    raw=read(aircraft_info.API+"/aircraft/"+ident,("hexdb.io",),131072,fetch,key)
    obj=json.loads(raw)
    if not isinstance(obj,dict) or aircraft_info.hex_id(obj.get("hex"))!=ident:
        raise ValueError("Mismatched HexDB aircraft")
    return obj


def hexdb_image(obj,fetch=None):
    images=obj.get("images")
    if not isinstance(images,dict): return None
    url=images.get("thumbnail")
    if not safe_url(url,("hexdb.io",)): return None
    # Never forward an API key to a photo URL or external photographer site.
    data=read(url,("hexdb.io",),MAX_IMAGE,fetch)
    link=images.get("link")
    if not safe_url(link,("hexdb.io","planespotters.net","jetphotos.com","airliners.net","airport-data.com")):
        link=url
    return dict(image=decoded_image(data),source="HexDB",credit=aircraft_info.clean(images.get("photographer")) or "Photographer not supplied",link=link)


def hexdb(ident,fetch=None,key=None):
    obj=hexdb_record(ident,fetch,key)
    return hexdb_image(obj,fetch) if obj else None


def lookup(ident,allow_hex=False,key=None,fetch=None,skip_planes=False,skip_hex=False):
    """Return (photo, status, HTTP backoff hints). Do not perform bulk lookups."""
    errors=[]; backoff={}
    for name,provider,enabled in (("Planespotters",lambda:planespotters(ident,fetch),not skip_planes),
                                  ("HexDB",lambda:hexdb(ident,fetch,key),allow_hex and not skip_hex)):
        if not enabled: continue
        try:
            photo=provider()
            if photo: return photo,"Photo from "+photo["source"],backoff
            errors.append(name+": no photo")
        except Exception as exc:
            code=getattr(exc,"code",None)
            if code in (403,429): backoff[name]=86400 if code==403 else 60
            errors.append(name+(": no photo" if code==404 else ": HTTP "+str(code) if code else ": "+type(exc).__name__))
    if not allow_hex: errors.append("N enables HexDB fallback")
    if skip_planes or (allow_hex and skip_hex): errors.append("Provider cooldown")
    return None," | ".join(errors) or "No photo available",backoff


def lookup_profile(ident,allow_hex=False,key=None,fetch=None,skip_planes=False,skip_hex=False,with_photo=True):
    """One explicitly selected aircraft: Planespotters pixels, optional HexDB
    identity details and fallback pixels from a single HexDB metadata request.
    Metadata remains available without Pillow or when a thumbnail fails.
    """
    ident=aircraft_info.hex_id(ident)
    if not ident: return None,"No valid ICAO address",{},dict(status="Local metadata only",details={})
    photo=None;backoff={};details={};status=[];metadata_status="Local metadata only"
    if with_photo and not skip_planes:
        try:
            photo=planespotters(ident,fetch)
            if not photo: status.append("Planespotters: no photo")
        except Exception as exc:
            code=getattr(exc,"code",None)
            if code in (403,429): backoff["Planespotters"]=86400 if code==403 else 60
            status.append("Planespotters: "+("no photo" if code==404 else "HTTP "+str(code) if code else type(exc).__name__))
    elif not with_photo: status.append("Install python3-pil for photos")
    else: status.append("Planespotters cooldown")
    if allow_hex and not skip_hex:
        try:
            obj=hexdb_record(ident,fetch,key)
            details=aircraft_info.aircraft_record(obj,ident)
            metadata_status="HexDB details found" if any(details.get(k) for k in ("registration","type_code","model","manufacturer","owner","operator_code")) else "HexDB: no additional aircraft details"
            if with_photo and photo is None:
                try:
                    photo=hexdb_image(obj,fetch)
                    if not photo: status.append("HexDB: no photo")
                except Exception as exc:
                    code=getattr(exc,"code",None)
                    if code in (403,429): backoff["HexDB"]=86400 if code==403 else 60
                    status.append("HexDB photo: "+("HTTP "+str(code) if code else type(exc).__name__))
        except Exception as exc:
            code=getattr(exc,"code",None)
            if code in (403,429): backoff["HexDB"]=86400 if code==403 else 60
            metadata_status="HexDB: "+("no match" if code==404 else "HTTP "+str(code) if code else type(exc).__name__)
    elif allow_hex: metadata_status="HexDB cooldown; R retries"
    return photo,("Photo from "+photo["source"] if photo else " | ".join(status) or "No photo available"),backoff,dict(status=metadata_status,details=details)


