// Motor de inversiones: reconstruye la cartera de un jugador a partir de sus acciones
// (órdenes y cancelaciones con hora del servidor) y de las velas diarias cerradas.
//
// Dos modos (lo decide quien llama, nunca la orden):
// - Libre (instant = true): la orden se ejecuta en el momento, al precio de cierre de la
//   vela que el jugador estaba viendo (payload.day). Esa vela tiene que haber cerrado antes
//   de la orden y estar entre las últimas MAX_STALE cerradas; si no, se rechaza.
// - Competición (instant = false): la orden se ejecuta al PRECIO DE CIERRE de la primera
//   vela cuyo cierre (x) es posterior al momento en que se creó. Mientras tanto queda
//   pendiente y se puede cancelar.
// Órdenes viejas sin payload.day siguen la regla de competición en cualquier modo.
//
// - Comprar: se indica un monto en USD (pendiente: queda reservado hasta la ejecución).
// - Vender: se indica una cantidad de unidades que ya se tienen (pendiente: quedan reservadas).
// - Sin comisiones. Rendimiento por precio (sin dividendos).

import { EPS, firstGreater, lastLE, tsOf } from "./util.js";

/** Cuántas velas para atrás puede ser el precio "que estaba viendo" (demoras del robot, fines de semana). */
export const MAX_STALE = 5;

export function indexPrices(prices) {
  const map = new Map();
  for (const a of prices?.assets || []) map.set(a.id, a);
  return map;
}

function cmpId(a, b) {
  const na = Number(a), nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return String(a).localeCompare(String(b));
}

export function replayStocks(actions, assets, initial, { instant = false } = {}) {
  const orders = [];
  const cancels = new Map();
  for (const act of actions || []) {
    const T = tsOf(act.created_at);
    if (!Number.isFinite(T)) continue;
    if (act.kind === "cancel") {
      const oid = String(act.payload?.order);
      if (!cancels.has(oid) || cancels.get(oid) > T) cancels.set(oid, T);
      continue;
    }
    if (act.kind !== "order") continue;
    const p = act.payload || {};
    const o = {
      id: String(act.id), ts: T, created_at: act.created_at, asset: p.asset, side: p.side,
      usd: Number(p.usd) || 0, units: Number(p.units) || 0, instant: false,
      status: "pendiente", reason: "", execTs: null, execIdx: null, execDay: null, price: null,
      execUnits: null, execUsd: null, pnl: null, cancelTs: null,
    };
    const A = assets.get(o.asset);
    if (!A || (o.side !== "buy" && o.side !== "sell")) {
      o.status = "rechazada";
      o.reason = "Orden inválida";
    } else if (instant && typeof p.day === "string") {
      // Al instante, al cierre de la vela que estaba viendo.
      o.instant = true;
      const i = lastLE(A.d, p.day);
      const lastClosed = lastLE(A.x, T);
      if (i < 0 || A.d[i] !== p.day || A.x[i] > T || i < lastClosed - (MAX_STALE - 1)) {
        o.status = "rechazada";
        o.reason = "Precio desactualizado: recargá la página";
      } else {
        o.execTs = T; o.execIdx = i; o.execDay = A.d[i]; o.price = A.c[i];
      }
    } else {
      const i = firstGreater(A.x, T);
      if (i < A.x.length) {
        o.execTs = A.x[i]; o.execIdx = i; o.execDay = A.d[i]; o.price = A.c[i];
      }
    }
    orders.push(o);
  }

  const ev = [];
  for (const o of orders) {
    if (o.status === "rechazada") continue;
    if (o.instant) { ev.push({ t: o.ts, pri: 2, type: "instant", o }); continue; }
    ev.push({ t: o.ts, pri: 2, type: "place", o });
    const c = cancels.get(o.id);
    if (c != null && c >= o.ts && (o.execTs == null || c < o.execTs)) ev.push({ t: c, pri: 1, type: "cancel", o });
    else if (o.execTs != null) ev.push({ t: o.execTs, pri: 0, type: "exec", o });
  }
  // A igual hora: primero ejecuciones, luego cancelaciones, luego órdenes nuevas.
  ev.sort((a, b) => a.t - b.t || a.pri - b.pri || a.o.ts - b.o.ts || cmpId(a.o.id, b.o.id));

  let cash = initial, reserved = 0, realized = 0;
  const holdings = new Map();
  const H = (id) => {
    if (!holdings.has(id)) holdings.set(id, { units: 0, cost: 0, resUnits: 0 });
    return holdings.get(id);
  };
  const execLog = [];
  const reject = (o, why) => { o.status = "rechazada"; o.reason = why; };
  // Valida contra el efectivo / las unidades libres. Devuelve false si la rechaza.
  const admit = (o) => {
    if (o.side === "buy") {
      if (!(o.usd >= 1)) reject(o, "El monto mínimo es US$ 1");
      else if (o.usd > cash - reserved + EPS) reject(o, "Efectivo insuficiente");
      else return true;
    } else {
      const h = H(o.asset);
      if (!(o.units > 0)) reject(o, "Cantidad inválida");
      else if (o.units > h.units - h.resUnits + 1e-9 * Math.max(1, h.units)) reject(o, "No tenés esas unidades disponibles");
      else return true;
    }
    return false;
  };
  const execute = (o) => {
    const h = H(o.asset);
    if (o.side === "buy") {
      cash -= o.usd;
      const u = o.usd / o.price;
      h.units += u;
      h.cost += o.usd;
      o.execUnits = u;
      o.execUsd = o.usd;
      execLog.push({ day: o.execDay, ts: o.execTs, price: o.price, asset: o.asset, dUnits: u, dCash: -o.usd });
    } else {
      const u = Math.min(o.units, h.units);
      const proceeds = u * o.price;
      const costPart = h.units > 0 ? (h.cost * u) / h.units : 0;
      h.units -= u;
      h.cost -= costPart;
      cash += proceeds;
      realized += proceeds - costPart;
      o.execUnits = u;
      o.execUsd = proceeds;
      o.pnl = proceeds - costPart;
      execLog.push({ day: o.execDay, ts: o.execTs, price: o.price, asset: o.asset, dUnits: -u, dCash: proceeds });
    }
    if (h.units < 1e-12) { h.units = 0; h.cost = 0; }
    o.status = "ejecutada";
  };

  for (const e of ev) {
    const o = e.o;
    if (e.type === "instant") {
      if (admit(o)) execute(o);
      continue;
    }
    if (e.type === "place") {
      if (admit(o)) {
        if (o.side === "buy") reserved += o.usd;
        else { const h = H(o.asset); h.resUnits += Math.min(o.units, h.units - h.resUnits); }
      }
      continue;
    }
    if (o.status !== "pendiente") continue;
    const h = H(o.asset);
    if (o.side === "buy") reserved -= o.usd;
    else h.resUnits = Math.max(0, h.resUnits - o.units);
    if (e.type === "cancel") {
      o.status = "cancelada";
      o.cancelTs = e.t;
      continue;
    }
    execute(o);
  }
  if (Math.abs(reserved) < 1e-7) reserved = 0;

  // Primer día con una operación ejecutada: desde ahí se mide contra el S&P 500.
  let startDay = null;
  for (const L of execLog) if (startDay == null || L.day < startDay) startDay = L.day;

  return { initial, cash, reserved, available: cash - reserved, holdings, orders, realized, execLog, startDay, instant };
}

export function lastCandle(A, ts = Infinity) {
  const i = Number.isFinite(ts) ? lastLE(A.x, ts) : A.x.length - 1;
  return i >= 0 ? { i, price: A.c[i], day: A.d[i], x: A.x[i] } : null;
}

/**
 * Ganancia de un activo en su último cierre publicado (de la vela anterior a la última):
 * las unidades que ya se tenían en el cierre anterior ganan (último − anterior); cada
 * operación posterior a ese cierre aporta unidades × (último − precio de la operación).
 * Así una compra hecha justo al último cierre aporta 0, y lo vendido en el día cuenta
 * hasta el precio de venta.
 */
function lastCloseChange(A, trades) {
  const n = A.c.length;
  const last = A.c[n - 1];
  const prev = n > 1 ? A.c[n - 2] : last;
  const prevX = n > 1 ? A.x[n - 2] : -Infinity;
  let held = 0, g = 0;
  for (const L of trades) {
    if (L.ts <= prevX) held += L.dUnits;
    else g += L.dUnits * (last - L.price);
  }
  if (held < 1e-12) held = 0;
  return held * (last - prev) + g;
}

export function portfolio(state, assets) {
  let value = state.cash, invested = 0, dayChange = 0;
  const positions = [];
  const tradesBy = new Map();
  for (const L of state.execLog) {
    if (!tradesBy.has(L.asset)) tradesBy.set(L.asset, []);
    tradesBy.get(L.asset).push(L);
  }
  for (const [id, trades] of tradesBy) {
    const A = assets.get(id);
    if (A && A.c.length) dayChange += lastCloseChange(A, trades);
  }
  for (const [id, h] of state.holdings) {
    if (h.units <= 0) continue;
    const A = assets.get(id);
    if (!A || !A.c.length) continue;
    const n = A.c.length;
    const price = A.c[n - 1];
    const prev = n > 1 ? A.c[n - 2] : price;
    const mv = h.units * price;
    value += mv;
    invested += mv;
    positions.push({
      id, name: A.name, units: h.units, resUnits: h.resUnits, cost: h.cost, avg: h.cost / h.units,
      price, value: mv, pnl: mv - h.cost, pnlPct: h.cost > 0 ? mv / h.cost - 1 : 0,
      dayPct: prev ? price / prev - 1 : 0,
    });
  }
  positions.sort((a, b) => b.value - a.value);
  return { value, invested, cash: state.cash, dayChange, positions, ret: value / state.initial - 1 };
}

/** Índice de la vela del S&P 500 desde la que se mide al jugador (cierre de su primer día operado o el anterior). */
function benchStart(state, bench) {
  if (state.startDay == null || !bench || !bench.d.length) return -1;
  return Math.max(0, lastLE(bench.d, state.startDay));
}

/** Rendimiento del S&P 500 desde el primer día operado hasta el último cierre (null si no operó). */
export function benchReturn(state, assets, benchId = "SPX") {
  const bench = assets.get(benchId);
  const b0 = benchStart(state, bench);
  return b0 < 0 ? null : bench.c[bench.c.length - 1] / bench.c[b0] - 1;
}

/**
 * Serie diaria de valor de la cartera desde el primer día con una operación ejecutada,
 * junto con el rendimiento del S&P 500 en el mismo período (benchmark).
 */
export function valueSeries(state, assets, benchId = "SPX") {
  const bench = assets.get(benchId);
  const b0 = benchStart(state, bench);
  if (b0 < 0) return [];
  const startDay = state.startDay;
  const daySet = new Set();
  for (const A of assets.values()) for (const d of A.d) if (d >= startDay) daySet.add(d);
  const days = [...daySet].sort();
  const log = [...state.execLog].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const units = new Map();
  const ptr = new Map();
  let cash = state.initial, li = 0;
  const out = [];
  const benchBase = bench.c[b0];
  for (const day of days) {
    while (li < log.length && log[li].day <= day) {
      const L = log[li++];
      cash += L.dCash;
      units.set(L.asset, (units.get(L.asset) || 0) + L.dUnits);
    }
    let v = cash;
    for (const [id, u] of units) {
      if (u <= 1e-12) continue;
      const A = assets.get(id);
      let p = ptr.get(id) ?? -1;
      while (p + 1 < A.d.length && A.d[p + 1] <= day) p++;
      ptr.set(id, p);
      if (p >= 0) v += u * A.c[p];
    }
    let bp = ptr.get("__bench") ?? b0;
    while (bp + 1 < bench.d.length && bench.d[bp + 1] <= day) bp++;
    ptr.set("__bench", bp);
    out.push({ day, value: v, ret: v / state.initial - 1, bench: bench.c[bp] / benchBase - 1 });
  }
  return out;
}

// ---------- Estimación de la próxima ejecución (solo para mostrar en pantalla) ----------

function usEasternOffset(y, m, d) {
  const march1 = new Date(Date.UTC(y, 2, 1)).getUTCDay();
  const dstStart = Date.UTC(y, 2, 1 + ((7 - march1) % 7) + 7);
  const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay();
  const dstEnd = Date.UTC(y, 10, 1 + ((7 - nov1) % 7));
  const t = Date.UTC(y, m, d);
  return t >= dstStart && t < dstEnd ? -4 : -5;
}

/** Devuelve el ms UTC estimado del próximo cierre en que se ejecutaría una orden creada ahora. */
export function estimateExecMs(A, nowMs = Date.now()) {
  if (!A) return null;
  if (A.close === "00:00 UTC") {
    const d = new Date(nowMs);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  }
  const [hh, mm] = (A.close || "16:00 NY").split(" ")[0].split(":").map(Number);
  for (let k = 0; k < 10; k++) {
    const probe = new Date(nowMs + k * 86400000 - 5 * 3600000);
    const y = probe.getUTCFullYear(), m = probe.getUTCMonth(), d = probe.getUTCDate();
    const wd = new Date(Date.UTC(y, m, d)).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const off = usEasternOffset(y, m, d);
    const closeMs = Date.UTC(y, m, d, hh - off, mm);
    if (closeMs > nowMs) return closeMs;
  }
  return null;
}
