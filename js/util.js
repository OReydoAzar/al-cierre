// Utilidades de formato y tiempo. Todas las horas se muestran en hora argentina (UTC-3).

const ART_OFFSET_MS = -3 * 3600 * 1000;
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export const EPS = 1e-6;

export function tsOf(iso) {
  return Math.floor(new Date(iso).getTime() / 1000);
}

/** Partes de fecha en hora argentina. */
export function artParts(ms) {
  const d = new Date(ms + ART_OFFSET_MS);
  return {
    y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(),
    wd: d.getUTCDay(), hh: d.getUTCHours(), mi: d.getUTCMinutes(),
  };
}

export function artDateKey(ms) {
  const p = artParts(ms);
  return `${p.y}-${String(p.m + 1).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** Medianoche argentina (en ms UTC) del día en que cae `ms`. */
export function artMidnight(ms) {
  const p = artParts(ms);
  return Date.UTC(p.y, p.m, p.d, 3, 0, 0);
}

export function fmtTime(ms) {
  const p = artParts(ms);
  return `${String(p.hh).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`;
}

export function fmtDate(ms, { weekday = true, year = false } = {}) {
  const p = artParts(ms);
  let s = `${p.d}/${p.m + 1}`;
  if (year) s += `/${String(p.y).slice(2)}`;
  return weekday ? `${DIAS[p.wd]} ${s}` : s;
}

export function fmtDateTime(ms) {
  return `${fmtDate(ms)} ${fmtTime(ms)}`;
}

export function fmtDayLong(ms) {
  const p = artParts(ms);
  const dias = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
  return `${dias[p.wd]} ${p.d} de ${MESES[p.m]}`;
}

/** "2026-11-30" -> "30 nov 2026" */
export function fmtIsoDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MESES[m - 1]} ${y}`;
}

const nf2 = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 });

export function fmtMoney(x, { decimals = 2, sign = false } = {}) {
  if (x == null || Number.isNaN(x)) return "–";
  const s = decimals === 0 ? nf0.format(Math.abs(x)) : nf2.format(Math.abs(x));
  const pre = x < -EPS ? "-" : sign && x > EPS ? "+" : "";
  return `${pre}US$ ${s}`;
}

export function fmtNum(x, decimals = 2) {
  if (x == null || Number.isNaN(x)) return "–";
  return new Intl.NumberFormat("es-AR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(x);
}

export function fmtPrice(x) {
  if (x == null) return "–";
  const dec = Math.abs(x) >= 1 || x === 0 ? 2 : 4;
  return new Intl.NumberFormat("es-AR", { minimumFractionDigits: dec, maximumFractionDigits: dec }).format(x);
}

export function fmtUnits(x) {
  if (x == null) return "–";
  const dec = x >= 100 ? 2 : x >= 1 ? 4 : 6;
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: dec }).format(x);
}

export function fmtPct(x, { sign = true, decimals = 2 } = {}) {
  if (x == null || Number.isNaN(x) || !Number.isFinite(x)) return "–";
  const s = fmtNum(Math.abs(x) * 100, decimals);
  const pre = x < -EPS ? "-" : sign && x > EPS ? "+" : "";
  return `${pre}${s}%`;
}

export function fmtOdds(x) {
  return x == null ? "–" : fmtNum(x, 2);
}

export function cls(x) {
  return x > EPS ? "up" : x < -EPS ? "down" : "flat";
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Búsqueda binaria: primer índice i con arr[i] > v (arr ordenado ascendente). */
export function firstGreater(arr, v) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] > v) hi = mid; else lo = mid + 1;
  }
  return lo;
}

/** Último índice i con arr[i] <= v, o -1. */
export function lastLE(arr, v) {
  return firstGreater(arr, v) - 1;
}

export function h(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function toast(msg, kind = "info") {
  let box = document.getElementById("toasts");
  if (!box) {
    box = document.createElement("div");
    box.id = "toasts";
    document.body.appendChild(box);
  }
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.classList.add("out"), 3800);
  setTimeout(() => el.remove(), 4400);
}
