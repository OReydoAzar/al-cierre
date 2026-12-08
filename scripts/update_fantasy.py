#!/usr/bin/env python3
"""Fantasy: planteles (jugadores con club y posición) y estadísticas de cada partido terminado.

Se corre DESPUÉS de update_football.py (usa data/football.json para saber qué partidos terminaron).

Salidas:
- data/fantasy-players.json: jugadores ({id: [nombre, club, posición(, 0 si ya no está en el plantel)]}).
  Se reescribe solo si cambió algo, para no inflar el repositorio.
- data/fantasy.json: fechas y el historial de cambios de club/posición
  (sirve para validar un equipo con los datos que había cuando se guardó).
- data/fantasy/<AAAA-MM-DD>.json: estadísticas de cada jugador en cada partido de esa fecha.
  Se CONGELAN la primera vez que se leen (3 horas después del inicio del partido).

Los puntos NO se calculan acá: los calcula js/engine-fantasy.js a partir de estas estadísticas.
"""
import datetime as dt
import json
import os
import sys

from common import DATA_DIR, http_get_json, iso, load_json, save_json, utcnow

BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer"
DOMESTIC = ["eng.1", "esp.1", "ger.1", "ita.1", "fra.1", "arg.1"]
CUPS = ["uefa.champions", "conmebol.libertadores"]
COMPS = set(DOMESTIC + CUPS)
POSITIONS = {"G", "D", "M", "F"}

# Fecha = de martes 12:00 (hora argentina, 15:00 UTC) al martes siguiente.
# La primera fecha es de prueba (no cuenta para el ranking); la que cuenta arranca el 15/12/2026.
DATA_START = dt.datetime(2026, 12, 8, 15, 0, tzinfo=dt.timezone.utc)
START = dt.datetime(2026, 12, 15, 15, 0, tzinfo=dt.timezone.utc)
WEEK = dt.timedelta(days=7)
STATS_DELAY = dt.timedelta(hours=3)     # leer estadísticas recién 3 h después del inicio
GIVE_UP = dt.timedelta(days=3)          # partido sin estadísticas a los 3 días: se cierra sin datos
ROSTER_EVERY = dt.timedelta(hours=20)   # planteles: una vez por día
TEAM_WINDOW = dt.timedelta(days=45)     # equipos con partidos en ±45 días

# Para pruebas: FANTASY_DATA_START=2026-12-01 procesa desde otra fecha
if os.environ.get("FANTASY_DATA_START"):
    DATA_START = dt.datetime.fromisoformat(os.environ["FANTASY_DATA_START"]).replace(hour=15, tzinfo=dt.timezone.utc)


def parse_iso(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))


def fecha_windows(now):
    out = []
    s = DATA_START
    while s <= now:
        out.append((s, s + WEEK))
        s += WEEK
    return out


# ------------------------------------------------------------------ Planteles

def active_teams(events, now):
    """Equipo -> competición para pedir su plantel (prefiere la liga local)."""
    seen = {}
    for e in events:
        if e.get("lg") not in COMPS or not e.get("k"):
            continue
        if abs(parse_iso(e["k"]) - now) > TEAM_WINDOW:
            continue
        for t in (e.get("h"), e.get("a")):
            if not t:
                continue
            cur = seen.get(t)
            if cur is None or (cur in CUPS and e["lg"] in DOMESTIC):
                seen[t] = e["lg"]
    return seen


def update_rosters(fz, events, now):
    teams = active_teams(events, now)
    players = fz.setdefault("players", {})
    prev = fz.setdefault("prev", {})
    now_s = iso(now)
    ok_teams = set()
    seen = set()
    for tid, lg in sorted(teams.items()):
        try:
            data = http_get_json(f"{BASE}/{lg}/teams/{tid}/roster", attempts=2, timeout=20)
        except RuntimeError as e:
            print(f"ERROR plantel {lg}/{tid}: {e}", file=sys.stderr)
            continue
        athletes = data.get("athletes") or []
        if not athletes:
            continue
        ok_teams.add(tid)
        for a in athletes:
            pid = str(a.get("id") or "")
            pos = (a.get("position") or {}).get("abbreviation")
            name = a.get("displayName") or a.get("fullName")
            if not pid or pos not in POSITIONS or not name:
                continue
            seen.add(pid)
            cur = players.get(pid)
            if cur is None:
                players[pid] = [name, tid, pos]
                continue
            if cur[1] != tid or cur[2] != pos:
                # Cambió de club o de posición: se guarda cómo era hasta ahora
                prev.setdefault(pid, []).append([cur[1], cur[2], now_s])
            players[pid] = [name, tid, pos]
    # Jugadores que ya no figuran en el plantel de su club: inactivos (no se pueden elegir).
    for pid, cur in players.items():
        if pid not in seen and cur[1] in ok_teams and len(cur) == 3:
            cur.append(0)
    print(f"Planteles: {len(ok_teams)}/{len(teams)} equipos, {len(players)} jugadores.")
    return len(ok_teams) > 0


# ------------------------------------------------------------------ Estadísticas de un partido

def to_num(x):
    try:
        return int(round(float(x)))
    except (TypeError, ValueError):
        return 0


def parse_summary(d, extra_time):
    """Devuelve {pid: [min, g, a, gc, sv, ps, pm, yc, rc, og]} o None si no hay datos."""
    rosters = d.get("rosters") or []
    if len(rosters) < 2:
        return None
    end = 120 if extra_time else 90
    pl = {}
    for r in rosters:
        tid = str((r.get("team") or {}).get("id"))
        for p in r.get("roster") or []:
            st = {s.get("name"): s.get("value") for s in p.get("stats") or []}
            if not to_num(st.get("appearances")):
                continue
            pid = str((p.get("athlete") or {}).get("id") or "")
            if not pid:
                continue
            pl[pid] = {
                "t": tid, "starter": bool(p.get("starter")), "subOut": bool(p.get("subbedOut")),
                "gk": (p.get("position") or {}).get("abbreviation") == "G",
                "on": 0 if p.get("starter") else None, "off": None, "st": st, "ps": 0, "pm": 0,
            }
    if not pl:
        return None

    def minute(k):
        v = (k.get("clock") or {}).get("value")
        try:
            return float(v) / 60.0
        except (TypeError, ValueError):
            return None

    def who(k, i):
        parts = k.get("participants") or []
        if len(parts) <= i:
            return None
        return str(((parts[i] or {}).get("athlete") or {}).get("id") or "")

    key = d.get("keyEvents") or []
    pens = []
    for k in key:
        if ((k.get("period") or {}).get("number") or 0) >= 5:
            continue  # definición por penales: no cuenta
        txt = (k.get("type") or {}).get("text") or ""
        m = minute(k)
        if m is None:
            continue
        if txt == "Substitution":
            pin, pout = who(k, 0), who(k, 1)
            if pin in pl and pl[pin]["on"] is None:
                pl[pin]["on"] = m
            if pout in pl and pl[pout]["off"] is None:
                pl[pout]["off"] = m
        elif "Red Card" in txt:
            p = who(k, 0)
            if p in pl and pl[p]["off"] is None:
                pl[p]["off"] = m
        elif txt in ("Penalty - Saved", "Penalty - Missed"):
            pens.append((txt, who(k, 0), m))

    out = {}
    for pid, p in pl.items():
        on = p["on"] if p["on"] is not None else (0 if p["starter"] else end - 15)
        off = p["off"]
        if off is None:
            off = 60 if (p["starter"] and p["subOut"]) else end
        p["mins"] = max(1, min(int(off), end) - min(int(on), end))
        p["iv"] = (on, off)

    for txt, taker, m in pens:
        if taker not in pl:
            continue
        pl[taker]["pm"] += 1
        if txt == "Penalty - Saved":
            # El arquero rival que estaba en la cancha en ese minuto
            for p in pl.values():
                if p["gk"] and p["t"] != pl[taker]["t"] and p["iv"][0] <= m <= p["iv"][1]:
                    p["ps"] += 1
                    break

    for pid, p in pl.items():
        st = p["st"]
        out[pid] = [
            p["mins"], to_num(st.get("totalGoals")), to_num(st.get("goalAssists")),
            to_num(st.get("goalsConceded")), to_num(st.get("saves")), p["ps"], p["pm"],
            to_num(st.get("yellowCards")), to_num(st.get("redCards")), to_num(st.get("ownGoals")),
        ]
    return out


# ------------------------------------------------------------------ Fechas

def fecha_path(fid):
    return os.path.join("fantasy", f"{fid}.json")


def update_fechas(fz, events, now):
    fechas = []
    changed_any = False
    for s, e in fecha_windows(now):
        fid = s.strftime("%Y-%m-%d")
        exists = os.path.exists(os.path.join(DATA_DIR, fecha_path(fid)))
        f = load_json(fecha_path(fid), {"id": fid, "ev": {}, "st": {}})
        evs = [x for x in events if x.get("lg") in COMPS and x.get("k") and s <= parse_iso(x["k"]) < e]
        changed = False
        pending = 0
        for ev in evs:
            eid = ev["id"]
            if eid in f["ev"]:
                continue
            ko = parse_iso(ev["k"])
            res = ev.get("res")
            if res and res.get("r") == "V":
                f["ev"][eid] = "V"  # suspendido: no suma
                changed = True
                continue
            if not res or now < ko + STATS_DELAY:
                pending += 1
                continue
            try:
                d = http_get_json(f"{BASE}/{ev['lg']}/summary?event={eid}", attempts=2, timeout=20)
                stats = parse_summary(d, bool(res.get("x")))
            except RuntimeError as err:
                print(f"ERROR estadísticas {eid}: {err}", file=sys.stderr)
                stats = None
            if stats is None:
                if now > ko + GIVE_UP:
                    f["ev"][eid] = "ND"  # ESPN nunca publicó estadísticas
                    changed = True
                else:
                    pending += 1
                continue
            for pid, row in stats.items():
                f["st"].setdefault(pid, []).append([eid] + row)
            f["ev"][eid] = iso(now)
            changed = True
        done = now >= e and (pending == 0 or now > e + GIVE_UP)
        if changed or not exists:
            save_json(fecha_path(fid), f)
            changed_any = True
        counted = sum(1 for v in f["ev"].values() if v not in ("V", "ND"))
        fechas.append({"id": fid, "s": iso(s), "e": iso(e), "n": counted, "pend": pending,
                       "done": done, **({"prueba": True} if s < START else {})})
        print(f"Fecha {fid}: {counted} partidos con estadísticas, {pending} pendientes{' (cerrada)' if done else ''}.")
    fz["fechas"] = fechas
    return changed_any


def main():
    now = utcnow()
    fb = load_json("football.json", None)
    if not fb:
        print("Falta data/football.json", file=sys.stderr)
        sys.exit(1)
    events = fb.get("events", [])
    fz = load_json("fantasy.json", {"prev": {}})
    fz.pop("players", None)
    fz["players"] = load_json("fantasy-players.json", {}).get("players", {})
    before = json.dumps(fz["players"], sort_keys=True)
    os.makedirs(os.path.join(DATA_DIR, "fantasy"), exist_ok=True)

    last = fz.get("rosters_at")
    if not last or now - parse_iso(last) >= ROSTER_EVERY or not fz.get("players"):
        if update_rosters(fz, events, now):
            fz["rosters_at"] = iso(now)

    update_fechas(fz, events, now)
    players = fz.pop("players")
    if json.dumps(players, sort_keys=True) != before:
        save_json("fantasy-players.json", {"players": players})
    fz["updated"] = iso(now)
    fz["start"] = iso(START)
    fz["count"] = len(players)
    save_json("fantasy.json", fz)


if __name__ == "__main__":
    main()
