// Motor de apuestas: reconstruye el saldo de un jugador a partir de sus apuestas
// (con hora del servidor) y de los partidos con cuotas y resultados congelados.
//
// Reglas:
// - La cuota es SIEMPRE la de apertura congelada por el robot (no la manda el jugador).
// - Se puede apostar hasta que empieza el partido. Si el horario todavía es provisorio
//   (ESPN no lo confirmó, ev.tv === 0), solo hasta las 23:59 (hora argentina) del día anterior.
//   Todo se revalida con el horario vigente: si un partido se adelanta, las apuestas hechas
//   después del nuevo horario quedan rechazadas y se devuelve la plata.
// - Mercados: 1X2 (a los 90 minutos) y Más/Menos goles.
// - Combinada: se multiplican las cuotas; si una selección pierde, pierde todo.
//   Selección anulada = cuota 1. Todas anuladas = se devuelve lo apostado.

import { EPS, artMidnight } from "./util.js";

export const SEL_LABEL = { H: "1", D: "X", A: "2", O: "Más", U: "Menos" };

export function indexEvents(football) {
  const map = new Map();
  for (const e of football?.events || []) map.set(String(e.id), e);
  return map;
}

export function kickoffMs(ev) {
  return Date.parse(ev.k);
}

/** true si ESPN todavía no confirmó el horario del partido. */
export function timeTbd(ev) {
  return ev?.tv === 0;
}

/** Momento (ms) hasta el cual se puede apostar: el inicio del partido
 * (o la medianoche argentina de ese día si el horario es provisorio). */
export function cutoffMs(ev) {
  const ko = kickoffMs(ev);
  return timeTbd(ev) ? artMidnight(ko) : ko;
}

export function isOpen(ev, nowMs = Date.now()) {
  return !!ev && !!ev.odds && !ev.res && nowMs < cutoffMs(ev);
}

export function legOdds(ev, m, s) {
  const o = ev?.odds;
  if (!o) return null;
  if (m === "1x2") return { H: o.h, D: o.d, A: o.a }[s] ?? null;
  if (m === "ou" && o.line != null) return s === "O" ? o.o : s === "U" ? o.u : null;
  return null;
}

/** null = pendiente; "W" ganada; "L" perdida; "V" anulada. */
export function legOutcome(ev, m, s) {
  if (!ev?.res) return null;
  if (ev.res.r === "V") return "V";
  if (m === "1x2") return ev.res.r === s ? "W" : "L";
  if (m === "ou") {
    if (ev.res.g == null || ev.odds?.line == null) return "V";
    const over = ev.res.g > ev.odds.line;
    return (s === "O") === over ? "W" : "L";
  }
  return "V";
}

const r2 = (x) => Math.round(x * 100) / 100;

export function replayBets(actions, events, initial, maxLegs = 8) {
  const bets = [];
  for (const act of actions || []) {
    if (act.kind !== "bet") continue;
    const T = Date.parse(act.created_at);
    if (!Number.isFinite(T)) continue;
    const p = act.payload || {};
    const rawLegs = Array.isArray(p.legs) ? p.legs : [];
    const b = {
      id: String(act.id), ts: T, created_at: act.created_at, stake: r2(Number(p.stake) || 0),
      legs: rawLegs.slice(0, 20).map((l) => ({ e: String(l?.e), m: l?.m, s: l?.s, odds: null, out: null })),
      status: "pendiente", reason: "", odds: 1, payout: 0, settleTs: null,
    };
    bets.push(b);
    const fail = (why) => { b.status = "rechazada"; b.reason = why; };
    if (!b.legs.length || b.legs.length > maxLegs) { fail("Cantidad de selecciones inválida"); continue; }
    if (!(b.stake >= 1)) { fail("Monto inválido"); continue; }
    if (new Set(b.legs.map((l) => l.e)).size !== b.legs.length) { fail("Dos selecciones del mismo partido"); continue; }
    let bad = "";
    for (const l of b.legs) {
      const ev = events.get(l.e);
      if (!ev || !ev.odds) { bad = "Partido sin cuota"; break; }
      if (T >= cutoffMs(ev)) { bad = "Apuesta fuera de horario"; break; }
      l.odds = legOdds(ev, l.m, l.s);
      if (!l.odds) { bad = "Mercado inválido"; break; }
    }
    if (bad) { fail(bad); continue; }
    b.odds = b.legs.reduce((acc, l) => acc * l.odds, 1);

    // Liquidación
    let lostAt = null, allSettled = true, lastAt = 0, eff = 1, allVoid = true;
    for (const l of b.legs) {
      const ev = events.get(l.e);
      l.out = legOutcome(ev, l.m, l.s);
      if (l.out == null) { allSettled = false; continue; }
      const at = Date.parse(ev.res.at);
      if (l.out === "L") lostAt = lostAt == null ? at : Math.min(lostAt, at);
      if (l.out === "W") { eff *= l.odds; allVoid = false; }
      lastAt = Math.max(lastAt, at);
    }
    if (lostAt != null) {
      b.settle = { at: lostAt, status: "perdida", payout: 0 };
    } else if (allSettled) {
      b.settle = allVoid
        ? { at: lastAt, status: "anulada", payout: b.stake }
        : { at: lastAt, status: "ganada", payout: r2(b.stake * eff) };
    }
  }

  const ev = [];
  for (const b of bets) {
    if (b.status === "rechazada") continue;
    ev.push({ t: b.ts, pri: 1, type: "place", b });
    if (b.settle) ev.push({ t: Math.max(b.settle.at, b.ts), pri: 0, type: "settle", b });
  }
  ev.sort((a, x) => a.t - x.t || a.pri - x.pri || a.b.ts - x.b.ts);

  let balance = initial;
  const series = [];
  let staked = 0, returned = 0, won = 0, lost = 0, voided = 0, bestWin = null;
  for (const e of ev) {
    const b = e.b;
    if (e.type === "place") {
      if (b.stake > balance + EPS) { b.status = "rechazada"; b.reason = "Saldo insuficiente"; continue; }
      balance -= b.stake;
      continue;
    }
    if (b.status !== "pendiente") continue;
    b.status = b.settle.status;
    b.payout = b.settle.payout;
    b.settleTs = e.t;
    balance += b.payout;
    if (b.status === "anulada") voided++;
    else {
      staked += b.stake;
      returned += b.payout;
      if (b.status === "ganada") {
        won++;
        if (!bestWin || b.payout - b.stake > bestWin.profit) bestWin = { profit: b.payout - b.stake, odds: b.odds, id: b.id };
      } else lost++;
    }
    series.push({ t: e.t, profit: returned - staked });
  }
  balance = r2(balance);
  const pending = bets.filter((b) => b.status === "pendiente");
  const inPlay = r2(pending.reduce((s, b) => s + b.stake, 0));
  const profit = r2(returned - staked);
  return {
    initial, balance, inPlay, equity: r2(balance + inPlay), bets, series,
    staked: r2(staked), returned: r2(returned), profit, roi: staked > 0 ? profit / staked : null,
    won, lost, voided, hitRate: won + lost > 0 ? won / (won + lost) : null, bestWin,
    count: bets.filter((b) => b.status !== "rechazada").length,
  };
}

/** Forma (últimos 5) de cada equipo, a partir de los resultados guardados. */
export function teamForm(football, n = 5) {
  const evs = (football?.events || []).filter((e) => e.res && e.res.r !== "V").sort((a, b) => (a.k < b.k ? 1 : -1));
  const form = new Map();
  for (const e of evs) {
    const push = (t, ch) => {
      const arr = form.get(t) || [];
      if (arr.length < n) { arr.push(ch); form.set(t, arr); }
    };
    // La forma usa el resultado real (incluye alargue); el 1X2 del juego usa 90'.
    const hs = e.hs, as = e.as;
    if (hs == null || as == null) continue;
    push(e.h, hs > as ? "G" : hs < as ? "P" : "E");
    push(e.a, as > hs ? "G" : as < hs ? "P" : "E");
  }
  return form;
}
