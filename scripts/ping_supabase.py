#!/usr/bin/env python3
"""Hace una consulta mínima a Supabase para que el proyecto gratis no se pause por inactividad.

Lee la URL y la clave pública de js/config.js. Si todavía no están configuradas, no hace nada.
"""
import os
import re
import sys
import urllib.error
import urllib.request

from common import ROOT, UA


def main():
    with open(os.path.join(ROOT, "js", "config.js"), encoding="utf-8") as f:
        src = f.read()
    url = re.search(r'SUPABASE_URL:\s*"([^"]*)"', src)
    key = re.search(r'SUPABASE_ANON_KEY:\s*"([^"]*)"', src)
    if not url or not key or not url.group(1) or not key.group(1):
        print("Supabase no configurado: nada que hacer.")
        return
    req = urllib.request.Request(
        url.group(1).rstrip("/") + "/rest/v1/profiles?select=id&limit=1",
        headers={"apikey": key.group(1), "Authorization": "Bearer " + key.group(1), "User-Agent": UA},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            print("Supabase OK:", r.status)
    except Exception as e:  # noqa: BLE001
        # 42501 = "permiso denegado": es lo esperado sin haber ingresado (ver schema.sql)
        # y confirma que la base respondió.
        if isinstance(e, urllib.error.HTTPError) and b"42501" in e.read():
            print("Supabase OK: la base respondió")
            return
        print("Supabase no respondió:", e, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
