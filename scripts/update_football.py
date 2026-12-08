#!/usr/bin/env python3
"""Actualiza partidos, cuotas de apertura, resultados y tablas desde la API pública de ESPN.

Reglas que garantizan un juego justo:
- Las cuotas se CONGELAN la primera vez que se ven (se toma la cuota "open" de DraftKings).
- El resultado se CONGELA la primera vez que el partido figura terminado.
- 1X2 se liquida a los 90 minutos: si hubo alargue o penales, cuenta como empate.
  En ese caso Más/Menos goles se anula (se devuelve lo apostado).
- Partido suspendido, postergado o cancelado: todas las apuestas se anulan.
"""
import datetime as dt
import sys

from common import http_get_json, iso, load_json, save_json, utcnow

LEAGUES = [
    dict(id="eng.1", name="Premier League", country="Inglaterra"),
    dict(id="esp.1", name="LaLiga", country="España"),
    dict(id="ger.1", name="Bundesliga", country="Alemania"),
    dict(id="ita.1", name="Serie A", country="Italia"),
    dict(id="fra.1", name="Ligue 1", country="Francia"),
    dict(id="arg.1", name="Liga Profesional", country="Argentina"),
    dict(id="uefa.champions", name="Champions League", country="Europa"),
    dict(id="conmebol.libertadores", name="Copa Libertadores", country="Sudamérica"),
]

BASE = "https://site.api.espn.com/apis"
VOID_STATUSES = {"STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_CANCELLED", "STATUS_ABANDONED",
                 "STATUS_SUSPENDED", "STATUS_FORFEIT"}
KEEP_DAYS_WITHOUT_ODDS = 150


def american_to_decimal(s):
    if s is None:
        return None
    s = str(s).strip().upper()
    if s in ("EVEN", "EV"):
        return 2.0
    try:
        v = float(s.replace("+", ""))
    except ValueError:
        return None
    if v >= 100:
        d = 1 + v / 100
    elif v <= -100:
        d = 1 + 100 / abs(v)
    else:
        return None
    return round(d, 2)


def pick(side):
    """Cuota de apertura si existe; si no, la primera disponible (que congelamos)."""
    if not side:
        return None
    for k in ("open", "close"):
        val = (side.get(k) or {}).get("odds")
        dec = american_to_decimal(val)
        if dec:
            return dec
    return None


def parse_line(side):
    for k in ("open", "close"):
        line = (side.get(k) or {}).get("line")
        if line:
            try:
                return float(str(line).lstrip("ou"))
            except ValueError:
                pass
    return None


def parse_odds(comp):
    odds_list = comp.get("odds") or []
    o = next((x for x in odds_list if x and x.get("moneyline")), None)
    if not o:
        return None
    ml = o["moneyline"]
    h, d, a = pick(ml.get("home")), pick(ml.get("draw")), pick(ml.get("away"))
    if not (h and d and a):
        return None
    out = {"h": h, "d": d, "a": a}
    tot = o.get("total") or {}
    if tot.get("over") and tot.get("under"):
        line = parse_line(tot["over"])
        ov, un = pick(tot["over"]), pick(tot["under"])
        # Solo líneas .5 (sin empate posible en la apuesta)
        if line is not None and ov and un and (line * 2) % 2 == 1:
            out.update({"line": line, "o": ov, "u": un})
    out["src"] = (o.get("provider") or {}).get("name", "")
    return out


def team_info(t):
    return {
        "n": t.get("displayName") or t.get("name"),
        "s": t.get("shortDisplayName") or t.get("displayName"),
        "ab": t.get("abbreviation", ""),
        "logo": t.get("logo") or ((t.get("logos") or [{}])[0].get("href", "")),
    }


def to_int(x):
    try:
        return int(x)
    except (TypeError, ValueError):
        return None


def month_keys(now):
    # Dos meses hacia atrás (resultados y forma), el actual y el próximo (partidos con cuota)
    first = now.date().replace(day=1)
    prev = (first - dt.timedelta(days=1)).replace(day=1)
    prev2 = (prev - dt.timedelta(days=1)).replace(day=1)
    nxt = (first + dt.timedelta(days=32)).replace(day=1)
    return [d.strftime("%Y%m") for d in (prev2, prev, first, nxt)]


def fetch_scoreboards(league_id, months):
    events = []
    for m in months:
        data = http_get_json(f"{BASE}/site/v2/sports/soccer/{league_id}/scoreboard?dates={m}&limit=500")
        events.extend(data.get("events") or [])
    return events


def update_events(store, teams, league_id, raw_events, now):
    now_s = iso(now)
    seen = 0
    for ev in raw_events:
        try:
            comp = ev["competitions"][0]
            home = next(c for c in comp["competitors"] if c["homeAway"] == "home")
            away = next(c for c in comp["competitors"] if c["homeAway"] == "away")
        except (KeyError, IndexError, StopIteration):
            continue
        eid = str(ev["id"])
        st = ev.get("status", {}).get("type", {})
        for c in (home, away):
            tid = str(c["team"]["id"])
            info = team_info(c["team"])
            if tid not in teams or (info["logo"] and not teams[tid].get("logo")):
                teams[tid] = info
        rec = store.get(eid)
        if rec is None:
            rec = {"id": eid, "lg": league_id, "odds": None, "res": None}
            store[eid] = rec
        seen += 1
        if rec.get("res"):
            continue  # liquidado: congelado
        # Horario provisorio (ESPN todavía no lo confirmó): se apuesta solo hasta el día anterior
        if comp.get("timeValid") is False:
            rec["tv"] = 0
        else:
            rec.pop("tv", None)
        rec.update({
            "k": ev.get("date"),
            "h": str(home["team"]["id"]),
            "a": str(away["team"]["id"]),
            "st": st.get("name", ""),
            "sd": st.get("shortDetail", ""),
            "hs": to_int(home.get("score")),
            "as": to_int(away.get("score")),
        })
        if rec.get("odds") is None and st.get("state") == "pre":
            odds = parse_odds(comp)
            if odds:
                odds["at"] = now_s
                rec["odds"] = odds
        # Liquidación
        name = st.get("name", "")
        if name in VOID_STATUSES:
            rec["res"] = {"r": "V", "g": None, "at": now_s}
        elif st.get("state") == "post" and st.get("completed") and rec["hs"] is not None and rec["as"] is not None:
            extra = ("AET" in name) or ("PEN" in name) or ("_ET" in name)
            hs, as_ = rec["hs"], rec["as"]
            if extra:
                r, g = "D", None
            else:
                r = "H" if hs > as_ else ("A" if as_ > hs else "D")
                g = hs + as_
            rec["res"] = {"r": r, "g": g, "x": 1 if extra else 0, "at": now_s}
    return seen


# Notas completas (copas): se comparan sin mayúsculas
NOTE_FULL_ES = {
    "qualifies for round of 16": "Clasifica a octavos",
    "knockout phase playoffs - seeded": "Playoff de eliminación (cabeza de serie)",
    "knockout phase playoffs - unseeded": "Playoff de eliminación",
    "qualifies for sudamericana ko playoffs": "Pasa a la Sudamericana (playoff)",
    "eliminated": "Eliminado",
}

NOTE_ES = [
    ("Champions League", "Champions League"),
    ("Europa League", "Europa League"),
    ("Conference League", "Conference League"),
    ("Relegation Playoff", "Promoción por el descenso"),
    ("Relegation", "Descenso"),
    ("Qualifiers", "(clasificación)"),
    ("Qualifying", "(clasificación)"),
    ("Playoffs", "Playoffs"),
    ("Promotion", "Ascenso"),
]


def note_es(desc):
    if not desc:
        return ""
    full = NOTE_FULL_ES.get(desc.strip().lower())
    if full:
        return full
    out = desc
    for en, es in NOTE_ES:
        out = out.replace(en, es)
    return out


STAT_KEYS = {"rank": "pos", "gamesPlayed": "pj", "wins": "g", "ties": "e", "losses": "p",
             "pointsFor": "gf", "pointsAgainst": "gc", "pointDifferential": "dg", "points": "pts"}


def fetch_standings(league_id, teams, query=""):
    data = http_get_json(f"{BASE}/v2/sports/soccer/{league_id}/standings{query}")
    groups = []
    children = data.get("children") or []
    season = ""
    for ch in children:
        stg = ch.get("standings") or {}
        season = stg.get("seasonDisplayName") or season
        rows = []
        for e in stg.get("entries") or []:
            t = e.get("team") or {}
            tid = str(t.get("id"))
            info = team_info(t)
            if tid not in teams or (info["logo"] and not teams[tid].get("logo")):
                teams[tid] = info
            row = {"t": tid}
            for s in e.get("stats") or []:
                k = STAT_KEYS.get(s.get("name"))
                if k:
                    row[k] = to_int(s.get("value")) if s.get("value") is not None else None
            note = e.get("note") or {}
            if note:
                row["nc"] = note.get("color", "")
                row["nd"] = note_es(note.get("description", ""))
            rows.append(row)
        rows.sort(key=lambda r: (r.get("pos") or 999))
        # "2025 CONMEBOL Libertadores - Group A" -> "Grupo A" (en Argentina se dice "Zona")
        name = (ch.get("name") or "").split(" - ")[-1]
        name = name.replace("Group ", "Zona " if league_id == "arg.1" else "Grupo ")
        groups.append({"name": name if len(children) > 1 else "", "rows": rows})
    return {"season": season, "groups": groups}


def fetch_previous(league_id, current, teams):
    """Tabla final de la temporada anterior. Argentina juega dos torneos por año (Apertura y Clausura)."""
    year = int(current["season"][:4]) - 1
    if league_id != "arg.1":
        return fetch_standings(league_id, teams, f"?season={year}")
    groups = []
    for kind, name in ((1, "Apertura"), (6, "Clausura")):
        table = fetch_standings(league_id, teams, f"?season={year}&seasontype={kind}")
        for g in table["groups"]:
            g["name"] = f"{name} · {g['name']}" if g["name"] else name
            groups.append(g)
    return {"season": f"{year} Liga Profesional", "groups": groups}


def main():
    now = utcnow()
    months = month_keys(now)
    fb = load_json("football.json", {"events": [], "teams": {}})
    store = {e["id"]: e for e in fb.get("events", [])}
    teams = fb.get("teams", {})
    old_st = load_json("standings.json", {"leagues": {}})
    standings = dict(old_st.get("leagues", {}))
    previous = dict(old_st.get("previous", {}))
    errors = []
    for lg in LEAGUES:
        try:
            raw = fetch_scoreboards(lg["id"], months)
            n = update_events(store, teams, lg["id"], raw, now)
            print(f"{lg['id']}: {n} partidos procesados")
        except RuntimeError as e:
            errors.append(lg["id"])
            print(f"ERROR partidos {lg['id']}: {e}", file=sys.stderr)
        try:
            standings[lg["id"]] = fetch_standings(lg["id"], teams)
        except RuntimeError as e:
            print(f"ERROR tabla {lg['id']}: {e}", file=sys.stderr)
        try:
            current = standings.get(lg["id"])
            if current and current["season"][:4].isdigit():
                table = fetch_previous(lg["id"], current, teams)
                if table["groups"]:
                    previous[lg["id"]] = table
        except RuntimeError as e:
            print(f"ERROR tabla anterior {lg['id']}: {e}", file=sys.stderr)

    # Limpieza: partidos viejos sin cuotas (nadie pudo apostar) se descartan.
    cutoff = now - dt.timedelta(days=KEEP_DAYS_WITHOUT_ODDS)
    events = []
    for e in store.values():
        k = e.get("k")
        if not k:
            continue
        kd = dt.datetime.fromisoformat(k.replace("Z", "+00:00"))
        if e.get("odds") is None and kd < cutoff:
            continue
        events.append(e)
    events.sort(key=lambda e: (e["k"], e["id"]))

    if len(errors) == len(LEAGUES):
        print("No se pudo actualizar ninguna liga; se conserva el archivo anterior.", file=sys.stderr)
        sys.exit(1)

    save_json("football.json", {"updated": iso(now), "failed": errors, "leagues": LEAGUES,
                                "teams": teams, "events": events})
    save_json("standings.json", {"updated": iso(now), "leagues": standings, "previous": previous})
    con_cuota = sum(1 for e in events if e.get("odds"))
    print(f"Total: {len(events)} partidos guardados, {con_cuota} con cuota congelada.")


if __name__ == "__main__":
    main()
