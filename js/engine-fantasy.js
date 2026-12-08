// Motor del Fantasy: valida equipos y calcula puntos a partir de las estadísticas que junta el robot.
//
// Reglas:
// - Equipo de 11 en 4-4-2: 1 arquero, 4 defensores, 4 volantes y 2 delanteros. Sin presupuesto.
// - Máximo 2 jugadores del mismo club.
// - Fecha: de martes 12:00 (hora argentina) al martes siguiente. Juega el último equipo guardado
//   ANTES de que empiece la fecha (hora del servidor). Lo que se cambie después vale para la próxima.
// - Si un jugador juega dos partidos en la fecha (copa + liga), suman los dos.
// - Puntos: los del Fantasy oficial de la Premier League (fantasy.premierleague.com), salvo
//   bonus y contribuciones defensivas, porque ESPN no publica los datos para calcularlos.
//
// Cada aparición que guarda el robot: [partido, minutos, goles, asistencias, goles recibidos,
//   atajadas, penales atajados, penales errados, amarillas, rojas, goles en contra]

export const FORMATION = ["G", "D", "D", "D", "D", "M", "M", "M", "M", "F", "F"];
export const POS_NAME = { G: "Arquero", D: "Defensor", M: "Volante", F: "Delantero" };
export const POS_SHORT = { G: "ARQ", D: "DEF", M: "VOL", F: "DEL" };
export const MAX_PER_CLUB = 2;

export const PTS = {
  minLt60: 1, // jugó menos de 60 minutos
  min60: 2, // jugó 60 minutos o más
  goal: { G: 10, D: 6, M: 5, F: 4 },
  assist: 3,
  cleanSheet: { G: 4, D: 4, M: 1, F: 0 }, // solo con 60 minutos o más
  per3Saves: 1, // solo arqueros
  penSaved: 5,
  penMissed: -2,
  per2Conceded: { G: -1, D: -1, M: 0, F: 0 },
  yellow: -1,
  red: -3, // incluye la amarilla previa
  ownGoal: -2,
};

const DAY = 86400000;
const WEEK = 7 * DAY;

// ------------------------------------------------------------------ Fechas

/** Inicio (ms) de la fecha que contiene `ms`: martes 15:00 UTC (12:00 hora argentina). */
export function fechaStartMs(ms) {
  const d = new Date(ms);
  const base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 15, 0, 0);
  let start = base - ((new Date(base).getUTCDay() - 2 + 7) % 7) * DAY;
  if (start > ms) start -= WEEK;
  return start;
}

export function fechaIdOf(startMs) {
  return new Date(startMs).toISOString().slice(0, 10);
}

/** Fechas que cuentan para el ranking (las de prueba no). Numeradas desde 1. */
export function countingFechas(F) {
  return (F?.fechas || []).filter((f) => !f.prueba).map((f, i) => ({ ...f, num: i + 1 }));
}

// ------------------------------------------------------------------ Jugadores

/** Club y posición de un jugador en un momento dado (usa el historial de pases). */
export function attrsAt(F, pid, ts = null) {
  const cur = F?.players?.[pid];
  if (!cur) return null;
  const hist = F.prev?.[pid];
  if (hist && ts != null) {
    for (const [team, pos, until] of hist) {
      if (ts < Date.parse(until)) return { pid, name: cur[0], team, pos, active: true };
    }
  }
  return { pid, name: cur[0], team: cur[1], pos: cur[2], active: cur[3] !== 0 };
}

/** "" si el equipo es válido; si no, el motivo. `ids` va en el orden de FORMATION. */
export function validateLineup(F, ids, ts = null) {
  if (!Array.isArray(ids) || ids.length !== FORMATION.length) return "El equipo tiene que tener 11 jugadores";
  if (new Set(ids).size !== ids.length) return "Hay un jugador repetido";
  const clubs = new Map();
  for (let i = 0; i < ids.length; i++) {
    const at = attrsAt(F, String(ids[i]), ts);
    if (!at) return "Jugador desconocido";
    if (at.pos !== FORMATION[i]) return `${at.name} no es ${POS_NAME[FORMATION[i]].toLowerCase()}`;
    clubs.set(at.team, (clubs.get(at.team) || 0) + 1);
    if (clubs.get(at.team) > MAX_PER_CLUB) return `Más de ${MAX_PER_CLUB} jugadores del mismo club`;
  }
  return "";
}

// ------------------------------------------------------------------ Equipos guardados

export function replayFantasy(actions, F) {
  const teams = [];
  for (const act of actions || []) {
    if (act.kind !== "team") continue;
    const ts = Date.parse(act.created_at);
    if (!Number.isFinite(ts)) continue;
    const ids = Array.isArray(act.payload?.p) ? act.payload.p.slice(0, 20).map(String) : [];
    const reason = validateLineup(F, ids, ts);
    teams.push({ id: String(act.id), ts, ids, ok: !reason, reason });
  }
  teams.sort((a, b) => a.ts - b.ts);
  const valid = teams.filter((t) => t.ok);
  return { teams, valid, latest: valid[valid.length - 1] || null };
}

/** Equipo que juega una fecha: el último válido guardado antes de que empiece. */
export function lineupFor(rep, startMs) {
  let out = null;
  for (const t of rep.valid) if (t.ts < startMs) out = t;
  return out;
}

// ------------------------------------------------------------------ Puntos

export function scoreApp(pos, r) {
  const [, min, g, a, gc, sv, ps, pm, yc, rc, og] = r;
  const parts = [];
  const add = (label, n, pts) => { if (pts) parts.push({ label, n, pts }); };
  add(min >= 60 ? "Jugó 60 min o más" : "Jugó menos de 60 min", min, min >= 60 ? PTS.min60 : PTS.minLt60);
  add(g === 1 ? "Gol" : "Goles", g, g * PTS.goal[pos]);
  add(a === 1 ? "Asistencia" : "Asistencias", a, a * PTS.assist);
  if (min >= 60 && gc === 0) add("Valla invicta", 1, PTS.cleanSheet[pos]);
  if (pos === "G") add("Atajadas", sv, Math.floor(sv / 3) * PTS.per3Saves);
  add(ps === 1 ? "Penal atajado" : "Penales atajados", ps, ps * PTS.penSaved);
  add(pm === 1 ? "Penal errado" : "Penales errados", pm, pm * PTS.penMissed);
  add("Goles recibidos", gc, Math.floor(gc / 2) * PTS.per2Conceded[pos]);
  if (rc > 0) add("Roja", rc, PTS.red);
  else if (yc > 0) add("Amarilla", yc, PTS.yellow);
  add(og === 1 ? "Gol en contra" : "Goles en contra", og, og * PTS.ownGoal);
  return { pts: parts.reduce((s, p) => s + p.pts, 0), parts };
}

/** Puntos de un jugador en una fecha (fd = archivo de la fecha), jugando en la posición `pos`. */
export function playerFecha(fd, pid, pos) {
  const apps = (fd?.st?.[pid] || []).map((r) => ({ e: String(r[0]), min: r[1], ...scoreApp(pos, r) }));
  return { apps, pts: apps.reduce((s, x) => s + x.pts, 0) };
}

/** Puntos de un equipo (ids en orden de FORMATION) en una fecha. */
export function teamFecha(F, fd, ids, atMs) {
  const players = ids.map((pid, i) => {
    const at = attrsAt(F, pid, atMs) || { name: "?", team: "" };
    const pos = FORMATION[i];
    return { pid, pos, name: at.name, team: at.team, ...playerFecha(fd, pid, pos) };
  });
  return { players, total: players.reduce((s, p) => s + p.pts, 0) };
}

/** Resumen de temporada de un jugador del juego: puntos por fecha (solo las que cuentan). */
export function seasonOf(F, rep, files) {
  const rows = [];
  for (const f of countingFechas(F)) {
    const fd = files.get(f.id);
    const s = Date.parse(f.s);
    const lu = lineupFor(rep, s);
    const pts = lu && fd ? teamFecha(F, fd, lu.ids, s).total : 0;
    rows.push({ id: f.id, num: f.num, done: f.done, has: !!lu, pts });
  }
  const total = rows.reduce((s, r) => s + r.pts, 0);
  const closed = rows.filter((r) => r.done);
  const last = closed[closed.length - 1] || null;
  return { rows, total, last, played: rows.filter((r) => r.has).length };
}

/** Los mejores jugadores de una fecha (para inspirarse). */
export function topPlayers(F, fd, atMs, limit = 60) {
  const out = [];
  for (const pid of Object.keys(fd?.st || {})) {
    const at = attrsAt(F, pid, atMs);
    if (!at) continue;
    const r = playerFecha(fd, pid, at.pos);
    out.push({ ...at, ...r });
  }
  out.sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
  return out.slice(0, limit);
}
