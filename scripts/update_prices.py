#!/usr/bin/env python3
"""Descarga velas diarias de Yahoo Finance y actualiza data/prices.json.

Solo se guardan velas YA CERRADAS. Cada vela lleva su "hora de cierre" (x, unix UTC),
que es la que usa el juego para ejecutar órdenes: una orden creada antes de x se ejecuta
al precio de cierre de esa vela.
"""
import datetime as dt
import sys
import urllib.parse

from common import (eastern_to_utc_ts, http_get_json, iso, load_json, save_json,
                    us_early_close, utc_ts_to_eastern_date, utcnow)

# close: (hora, minuto) de Nueva York en que se considera cerrado el día, o "utc0" para cripto.
ASSETS = [
    dict(id="SPX", sym="^GSPC", name="S&P 500", cat="Índices", close=(16, 0)),
    dict(id="NDX", sym="^NDX", name="Nasdaq 100", cat="Índices", close=(16, 0)),
    dict(id="NVDA", sym="NVDA", name="NVIDIA", cat="Tecnológicas", close=(16, 0)),
    dict(id="AAPL", sym="AAPL", name="Apple", cat="Tecnológicas", close=(16, 0)),
    dict(id="MSFT", sym="MSFT", name="Microsoft", cat="Tecnológicas", close=(16, 0)),
    dict(id="GOOGL", sym="GOOGL", name="Alphabet (Google)", cat="Tecnológicas", close=(16, 0)),
    dict(id="AMZN", sym="AMZN", name="Amazon", cat="Tecnológicas", close=(16, 0)),
    dict(id="TSLA", sym="TSLA", name="Tesla", cat="Tecnológicas", close=(16, 0)),
    dict(id="MELI", sym="MELI", name="MercadoLibre", cat="Latinoamérica", close=(16, 0)),
    # Futuros: se toma la hora de liquidación (settlement) de CME como corte, que es más temprana
    # que el fin de la rueda electrónica; así nadie opera con el precio de cierre ya conocido.
    dict(id="GOLD", sym="GC=F", name="Oro", cat="Materias primas", close=(13, 30)),
    dict(id="OIL", sym="CL=F", name="Petróleo WTI", cat="Materias primas", close=(14, 30)),
    dict(id="BTC", sym="BTC-USD", name="Bitcoin", cat="Cripto", close="utc0"),
    dict(id="ETH", sym="ETH-USD", name="Ethereum", cat="Cripto", close="utc0"),
]

FIELDS = ("d", "o", "h", "l", "c", "v", "x")


def r4(x):
    return None if x is None else round(float(x), 4)


def is_final(a, day_iso, close_ts, now_ts):
    """True si el precio de ese día ya es definitivo y se puede publicar.

    En futuros (oro, petróleo) el corte para las órdenes es la liquidación, pero Yahoo sigue
    moviendo la vela del día hasta que termina la rueda electrónica: se espera a las 18:00 NY.
    """
    if a["sym"].endswith("=F"):
        return now_ts >= eastern_to_utc_ts(dt.date.fromisoformat(day_iso), 18, 0)
    return now_ts >= close_ts


def fetch_asset(a, now_ts):
    sym = urllib.parse.quote(a["sym"], safe="")
    data = None
    for host in ("query1", "query2"):
        try:
            data = http_get_json(f"https://{host}.finance.yahoo.com/v8/finance/chart/{sym}?range=2y&interval=1d")
            break
        except RuntimeError as e:
            print(f"  aviso: {e}", file=sys.stderr)
    if not data or not data.get("chart", {}).get("result"):
        raise RuntimeError(f"sin datos para {a['sym']}")
    res = data["chart"]["result"][0]
    ts_list = res.get("timestamp") or []
    q = res["indicators"]["quote"][0]
    rows = {}
    for i, ts in enumerate(ts_list):
        o, h, l, c = q["open"][i], q["high"][i], q["low"][i], q["close"][i]
        if None in (o, h, l, c):
            continue
        if a["close"] == "utc0":
            day = dt.datetime.fromtimestamp(ts, dt.timezone.utc).date()
            close_ts = int(dt.datetime(day.year, day.month, day.day, tzinfo=dt.timezone.utc).timestamp()) + 86400
        else:
            day = utc_ts_to_eastern_date(ts)
            hh, mm = a["close"]
            if us_early_close(day) and (hh, mm) > (13, 0):
                hh, mm = 13, 0
            close_ts = eastern_to_utc_ts(day, hh, mm)
        if not is_final(a, day.isoformat(), close_ts, now_ts):  # vela en curso
            continue
        v = q.get("volume", [None] * len(ts_list))[i]
        rows[day.isoformat()] = [day.isoformat(), r4(o), r4(h), r4(l), r4(c), int(v or 0), close_ts]
    if not rows:
        raise RuntimeError(f"0 velas cerradas para {a['sym']}")
    return rows


def main():
    now = utcnow()
    now_ts = int(now.timestamp())
    old = load_json("prices.json", {"assets": []})
    old_by_id = {a["id"]: a for a in old.get("assets", [])}
    out_assets, ok, failed = [], 0, []
    for a in ASSETS:
        prev = old_by_id.get(a["id"])
        merged = {}
        if prev:
            for i in range(len(prev["d"])):
                merged[prev["d"][i]] = [prev[f][i] for f in FIELDS]
        try:
            merged.update(fetch_asset(a, now_ts))
            ok += 1
        except RuntimeError as e:
            failed.append(a["id"])
            print(f"ERROR {a['id']}: {e}", file=sys.stderr)
        days = sorted(d for d in merged if is_final(a, d, merged[d][-1], now_ts))
        rec = {"id": a["id"], "sym": a["sym"], "name": a["name"], "cat": a["cat"],
               "close": "00:00 UTC" if a["close"] == "utc0" else "%02d:%02d NY" % a["close"]}
        for j, f in enumerate(FIELDS):
            rec[f] = [merged[d][j] for d in days]
        out_assets.append(rec)
        print(f"{a['id']:6} {len(days):4} velas  último cierre {days[-1] if days else '-'}")
    if ok == 0:
        print("No se pudo actualizar ningún activo; se conserva el archivo anterior.", file=sys.stderr)
        sys.exit(1)
    save_json("prices.json", {"updated": iso(now), "failed": failed, "assets": out_assets})


if __name__ == "__main__":
    main()
