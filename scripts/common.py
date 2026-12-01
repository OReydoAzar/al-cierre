"""Utilidades compartidas por los scripts del robot diario (solo librería estándar)."""
import datetime as dt
import gzip
import json
import os
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)


def utcnow():
    return dt.datetime.now(dt.timezone.utc)


def iso(d):
    return d.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def http_get_json(url, attempts=3, timeout=30):
    """GET con reintentos. Descomprime gzip aunque no se haya pedido."""
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
            if raw[:2] == b"\x1f\x8b":
                raw = gzip.decompress(raw)
            return json.loads(raw.decode("utf-8"))
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as e:
            last = e
            time.sleep(2 * (i + 1))
    raise RuntimeError(f"No se pudo descargar {url}: {last}")


def load_json(name, default):
    path = os.path.join(DATA_DIR, name)
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def save_json(name, obj):
    """Escritura atómica: si se corta la luz a mitad, el archivo viejo queda intacto."""
    os.makedirs(DATA_DIR, exist_ok=True)
    path = os.path.join(DATA_DIR, name)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def us_eastern_offset(day):
    """Desfasaje UTC de Nueva York para una fecha (horario de verano EE.UU.)."""
    y = day.year
    march1 = dt.date(y, 3, 1)
    dst_start = march1 + dt.timedelta(days=(6 - march1.weekday()) % 7 + 7)  # 2do domingo de marzo
    nov1 = dt.date(y, 11, 1)
    dst_end = nov1 + dt.timedelta(days=(6 - nov1.weekday()) % 7)  # 1er domingo de noviembre
    return -4 if dst_start <= day < dst_end else -5


def us_early_close(day):
    """Días en que Wall Street cierra a las 13:00 NY (viernes post Acción de Gracias, 24/12, 3/7)."""
    nov1 = dt.date(day.year, 11, 1)
    thanksgiving = nov1 + dt.timedelta(days=(3 - nov1.weekday()) % 7 + 21)  # 4to jueves
    if day == thanksgiving + dt.timedelta(days=1):
        return True
    if (day.month, day.day) in ((12, 24), (7, 3)) and day.weekday() <= 3:
        return True
    return False


def eastern_to_utc_ts(day, hh, mm):
    off = us_eastern_offset(day)
    local = dt.datetime(day.year, day.month, day.day, hh, mm, tzinfo=dt.timezone.utc)
    return int((local - dt.timedelta(hours=off)).timestamp())


def utc_ts_to_eastern_date(ts):
    utc = dt.datetime.fromtimestamp(ts, dt.timezone.utc)
    off = us_eastern_offset(utc.date())
    return (utc + dt.timedelta(hours=off)).date()
