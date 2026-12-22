// Pantalla de Apuestas: partidos con cuotas de apertura, cupón (simples o combinada),
// mis apuestas, tablas de posiciones y resultados.

import { CONFIG } from "./config.js";
import { isOpen as isOpenAt, kickoffMs, legOdds, teamForm, timeTbd } from "./engine-bets.js";
import { lineChart } from "./charts.js";
import { errorEs } from "./store.js";
import { EPS, artDateKey, cls, esc, fmtDate, fmtDateTime, fmtDayLong, fmtMoney, fmtNum, fmtOdds, fmtPct, fmtTime, toast } from "./util.js";
import { closeBtn, empty, setSheet, svg } from "./ui.js";

export const LEAGUE_ORDER = ["arg.1", "conmebol.libertadores", "uefa.champions", "eng.1", "esp.1", "ita.1", "ger.1", "fra.1"];
export const LEAGUE_SHORT = {
  "arg.1": "Argentina", "conmebol.libertadores": "Libertadores", "uefa.champions": "Champions League",
  "eng.1": "Premier League", "esp.1": "LaLiga", "ita.1": "Serie A", "ger.1": "Bundesliga", "fra.1": "Ligue 1",
};
const LEAGUE_TINY = {
  "arg.1": "Argentina", "conmebol.libertadores": "Libertadores", "uefa.champions": "Champions",
  "eng.1": "Premier", "esp.1": "LaLiga", "ita.1": "Serie A", "ger.1": "Bundesliga", "fra.1": "Ligue 1",
};
// Copas: la Libertadores arranca en febrero; hasta que ESPN publica el calendario no hay partidos.
const CUPS = new Set(["uefa.champions", "conmebol.libertadores"]);
const SUBS = [["partidos", "Partidos"], ["mis", "Mis apuestas"], ["tablas", "Tablas"], ["resultados", "Resultados"]];

let sub = "partidos";
let league = "all";
let showAll = false;
let slip = []; // [{e, m, s}]
let mode = "simple";
let stake = "";
let misFilter = "pend";
let tablaLg = "arg.1";
let tablaPrev = false;
let resaltar = null; // equipos a sombrear en la tabla (se borra al salir de Tablas)
let resLg = "all";
let charts = [];
let sheetOpen = false; // cupón abierto como hoja (celular)
let escWired = false;

// En pantalla se cierra 1 minuto antes del inicio: la hora que vale es la del servidor
// y así una apuesta de último segundo no queda rechazada por la demora de la red.
const UI_MARGIN_MS = 60000;
const isOpen = (ev, now = Date.now()) => isOpenAt(ev, now + UI_MARGIN_MS);
const koTxt = (ev) => (timeTbd(ev) ? "A conf." : fmtTime(kickoffMs(ev)));
const KO_TBD_TITLE = "Horario a confirmar: se puede apostar hasta las 23:59 del día anterior";

export function leave() {
  sheetOpen = false;
  document.getElementById("view").classList.remove("has-dock");
}

export function destroy() {
  charts.forEach((c) => c.destroy());
  charts = [];
}

function parseNum(s) {
  let t = String(s ?? "").trim().replace(/\s|US\$|\$/g, "");
  if (!t) return NaN;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  return Number(t);
}

export function logoUrl(url, size = 40) {
  if (!url) return "";
  const m = url.match(/^https:\/\/a\.espncdn\.com(\/i\/teamlogos\/[^?]+)/);
  return m ? `https://a.espncdn.com/combiner/i?img=${m[1]}&h=${size}&w=${size}` : url;
}

function team(S, id) {
  return S.data.football.teams[id] || { n: "?", s: "?", ab: "", logo: "" };
}

function posOf(S, lg, id) {
  const gs = S.data.standings?.leagues?.[lg]?.groups || [];
  for (const g of gs) {
    const r = g.rows.find((x) => x.t === id);
    if (r) return { pos: r.pos, zone: g.name };
  }
  return null;
}

function teamHtml(S, id, { score = null, form = null, lose = false, lg = null } = {}) {
  const t = team(S, id);
  const p = lg ? posOf(S, lg, id) : null;
  const posTag = p ? `<span class="tpos" title="Posición en la tabla${p.zone ? ` (${esc(p.zone)})` : ""}">${p.pos}º</span>` : "";
  const img = t.logo ? `<img src="${esc(logoUrl(t.logo))}" alt="" loading="lazy">` : `<span class="noimg"></span>`;
  return `<div class="team">${img}${posTag}<span class="tn" ${lose ? 'style="color:var(--muted);font-weight:500"' : ""}>${esc(t.n)}</span>${form ? formHtml(form) : ""}${
    score != null ? `<span class="sc">${score}</span>` : ""}</div>`;
}

function formHtml(arr, reverse = true) {
  if (!arr || !arr.length) return "";
  const a = reverse ? [...arr].reverse() : arr;
  return `<span class="form" title="Últimos partidos (el más reciente a la derecha)">${a.map((c) => `<i class="${c}">${c}</i>`).join("")}</span>`;
}

const lineTxt = (x) => fmtNum(x, 1);

export function pickText(S, ev, m, s) {
  if (m === "1x2") {
    if (s === "D") return "Empate";
    return `Gana ${team(S, s === "H" ? ev.h : ev.a).s?.trim() || "?"}`;
  }
  const ln = ev.odds?.line != null ? lineTxt(ev.odds.line) : "?";
  return s === "O" ? `Más de ${ln} goles` : `Menos de ${ln} goles`;
}

function matchTitle(S, ev) {
  return `${team(S, ev.h).s?.trim()} vs ${team(S, ev.a).s?.trim()}`;
}

// ------------------------------------------------------------------ Tarjetas

function cardsHtml(S) {
  const b = S.bets;
  const pend = b.bets.filter((x) => x.status === "pendiente").length;
  return `<div class="cards">
    <div class="stat hl"><div class="label">Saldo disponible</div><div class="value">${fmtMoney(b.balance)}</div>
      <div class="sub">Capital inicial ${fmtMoney(b.initial, { decimals: 0 })}</div></div>
    <div class="stat"><div class="label">En juego</div><div class="value">${fmtMoney(b.inPlay)}</div>
      <div class="sub">${pend} apuesta${pend === 1 ? "" : "s"} pendiente${pend === 1 ? "" : "s"}</div></div>
    <div class="stat"><div class="label">Ganancia neta</div><div class="value ${cls(b.profit)}">${fmtMoney(b.profit, { sign: true })}</div>
      <div class="sub">Total con lo que está en juego: ${fmtMoney(b.equity)}</div></div>
    <div class="stat"><div class="label">ROI</div><div class="value ${b.roi == null ? "flat" : cls(b.roi)}">${fmtPct(b.roi)}</div>
      <div class="sub">${b.staked > 0 ? `sobre ${fmtMoney(b.staked)} apostados y resueltos` : "Se calcula con apuestas resueltas"}</div></div>
    <div class="stat"><div class="label">Aciertos</div><div class="value">${b.hitRate == null ? "–" : fmtPct(b.hitRate, { sign: false, decimals: 0 })}</div>
      <div class="sub">${b.won} ganada${b.won === 1 ? "" : "s"} · ${b.lost} perdida${b.lost === 1 ? "" : "s"}${b.voided ? ` · ${b.voided} anulada${b.voided === 1 ? "" : "s"}` : ""}</div></div>
  </div>`;
}

function leagueChips(S, current, attr, counts) {
  const all = `<button class="chip-btn ${current === "all" ? "active" : ""}" data-${attr}="all">Todas${counts ? ` <span class="faint">${counts.all || 0}</span>` : ""}</button>`;
  return `<div class="chips">${attr === "tlg" ? "" : all}${LEAGUE_ORDER.map((id) =>
    `<button class="chip-btn ${current === id ? "active" : ""}" data-${attr}="${id}">${esc(LEAGUE_SHORT[id])}${counts ? ` <span class="faint">${counts[id] || 0}</span>` : ""}</button>`).join("")}</div>`;
}

// ------------------------------------------------------------------ Partidos

function oddsBtn(ev, m, s, lbl, open, wide = false) {
  const o = legOdds(ev, m, s);
  if (!o) return "";
  const selected = slip.some((x) => x.e === ev.id && x.m === m && x.s === s);
  return `<button class="odds-btn ${wide ? "wide" : ""} ${selected ? "sel" : ""}" data-e="${esc(ev.id)}" data-m="${m}" data-s="${s}"
    ${open ? "" : "disabled"} title="Para EV 0 tendría que cumplirse el ${(100 / o).toFixed(1)}% de las veces"><span class="ol">${esc(lbl)}</span><span class="ov">${fmtOdds(o)}</span><span class="op">${Math.round(100 / o)}%</span></button>`;
}

function matchHtml(S, ev, form, mine, now, showLeague) {
  const ko = kickoffMs(ev);
  const open = isOpen(ev, now);
  const started = ko <= now || (ev.st && ev.st !== "STATUS_SCHEDULED");
  let right;
  if (ev.odds) {
    const ln = ev.odds.line != null ? lineTxt(ev.odds.line) : null;
    right = `<div class="m-right"><div class="m-odds"><div class="grp">${oddsBtn(ev, "1x2", "H", "1", open)}${oddsBtn(ev, "1x2", "D", "X", open)}${oddsBtn(ev, "1x2", "A", "2", open)}</div>
      ${ln ? `<span class="sep"></span><div class="grp">${oddsBtn(ev, "ou", "O", `Más ${ln}`, open, true)}${oddsBtn(ev, "ou", "U", `Menos ${ln}`, open, true)}</div>` : ""}</div>
      ${open ? "" : `<div class="m-closed" style="margin-top:6px">${started ? `En juego${ev.hs != null ? ` · ${ev.hs}-${ev.as}` : ""} ${esc(ev.sd || "")}`
        : timeTbd(ev) ? "Horario a confirmar: las apuestas cerraron a las 23:59 de ayer" : "Apuestas cerradas: está por empezar"}</div>`}</div>`;
  } else {
    right = `<div class="m-closed">${started ? `En juego${ev.hs != null ? ` · ${ev.hs}-${ev.as}` : ""}` : "Las cuotas aparecen unos días antes del partido"}</div>`;
  }
  return `<div class="match">
    <div class="m-time"><div class="t"${timeTbd(ev) ? ` title="${KO_TBD_TITLE}"` : ""}>${koTxt(ev)}</div><a class="lg lg-link" href="#/apuestas/tablas" data-vlg="${esc(ev.lg)}" data-vh="${esc(ev.h)}" data-va="${esc(ev.a)}" title="Ver la tabla de la liga con estos equipos resaltados">${esc(LEAGUE_TINY[ev.lg] || ev.lg)}</a>
      ${mine.has(ev.id) ? `<div class="mine"><span class="chip wait" title="Tenés una apuesta en este partido">Apostaste</span></div>` : ""}</div>
    <div class="m-teams">${teamHtml(S, ev.h, { form: form.get(ev.h), lg: ev.lg })}${teamHtml(S, ev.a, { form: form.get(ev.a), lg: ev.lg })}</div>
    ${right}
  </div>`;
}

function partidosHtml(ctx) {
  const { S } = ctx;
  const now = Date.now();
  const form = teamForm(S.data.football);
  const mine = new Set(S.bets.bets.filter((b) => b.status === "pendiente").flatMap((b) => b.legs.map((l) => l.e)));
  const horizon = now + 16 * 86400000;
  const upcoming = [...S.events.values()].filter((e) => !e.res && kickoffMs(e) > now - 3 * 3600000 && kickoffMs(e) < horizon);
  const counts = { all: 0 };
  for (const e of upcoming) if (isOpen(e, now)) { counts.all++; counts[e.lg] = (counts[e.lg] || 0) + 1; }
  const list = upcoming
    .filter((e) => (league === "all" || e.lg === league) && (showAll || isOpen(e, now)))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : LEAGUE_ORDER.indexOf(a.lg) - LEAGUE_ORDER.indexOf(b.lg)));
  let body = "";
  let day = null;
  for (const e of list) {
    const ko = kickoffMs(e);
    const dk = artDateKey(ko);
    if (dk !== day) { day = dk; body += `<div class="day-h">${esc(fmtDayLong(ko))}</div>`; }
    body += matchHtml(S, e, form, mine, now, league === "all");
  }
  if (!list.length) {
    const cupMsg = league === "conmebol.libertadores"
      ? "La Libertadores se juega de febrero a noviembre: los partidos aparecen cuando se publica el calendario."
      : league === "uefa.champions" ? "La Champions se juega entre semana (martes, miércoles y a veces jueves)." : "";
    body = empty("boleta", `No hay partidos ${showAll ? "en los próximos días" : "abiertos para apostar"}`,
      cupMsg || (showAll ? "" : "Las cuotas de apertura aparecen unos días antes de cada partido. Probá con «Todos» para ver el calendario."));
  }
  return `<div class="filters">${leagueChips(S, league, "lg", counts)}<span class="sp"></span>
      <div class="seg" id="show-seg"><button data-all="0" class="${!showAll ? "active" : ""}">Abiertos</button><button data-all="1" class="${showAll ? "active" : ""}">Todos</button></div></div>
    <div class="grid-bets">
      <div class="panel panel-b flush">${body}</div>
      <div class="panel slip boleta sheet" id="slip">${slipHtml(ctx)}</div>
    </div>
    <div class="sheet-back" id="slip-back"></div>
    ${dockHtml(ctx)}`;
}

/** Barra flotante del celular: aparece cuando hay algo en el cupón. */
function dockHtml(ctx) {
  const n = slip.length;
  if (!n) return "";
  const odds = slip.map((x) => legOdds(ctx.S.events.get(x.e), x.m, x.s));
  const txt = n === 1 ? pickText(ctx.S, ctx.S.events.get(slip[0].e), slip[0].m, slip[0].s) : `${n} selecciones`;
  const sub2 = n === 1 ? `cuota ${fmtOdds(odds[0])}` : `combinada: cuota ${fmtOdds(odds.reduce((a, b) => a * b, 1))}`;
  return `<div class="dock"><div class="txt"><b>${esc(txt)}</b><span>${esc(sub2)}</span></div>
    <button class="btn primary" id="slip-open">${svg("boleta")}Ver cupón</button></div>`;
}

function slipHtml(ctx) {
  const { S } = ctx;
  const now = Date.now();
  slip = slip.filter((x) => isOpen(S.events.get(x.e), now));
  if (!slip.length) {
    return `<div class="panel-h"><h3>Cupón</h3>${closeBtn("Cerrar el cupón")}</div>
      <div class="stubs" aria-hidden="true"><i></i><i></i></div>
      <div class="empty"><b>Tu cupón está vacío</b>Tocá una cuota para agregarla. Con varias, elegís si van como apuestas simples o como una combinada.</div>`;
  }
  const n = slip.length;
  const m = n === 1 ? "simple" : mode;
  const v = parseNum(stake);
  const odds = slip.map((x) => legOdds(S.events.get(x.e), x.m, x.s));
  const totalOdds = odds.reduce((a, b) => a * b, 1);
  const okStake = v >= CONFIG.BET_MIN;
  const total = m === "simple" ? (okStake ? v * n : 0) : okStake ? v : 0;
  const ret = !okStake ? 0 : m === "simple" ? odds.reduce((s, o) => s + v * o, 0) : v * totalOdds;
  const items = slip.map((x, i) => {
    const ev = S.events.get(x.e);
    return `<div class="slip-item"><div style="min-width:0"><div class="pk">${esc(pickText(S, ev, x.m, x.s))}</div>
      <div class="mt">${esc(matchTitle(S, ev))} · ${esc(timeTbd(ev) ? `${fmtDate(kickoffMs(ev))} (horario a confirmar)` : fmtDateTime(kickoffMs(ev)))}</div></div>
      <span class="od">${fmtOdds(odds[i])}</span><button class="x-btn" data-rm="${i}" aria-label="Quitar">${svg("cerrar")}</button></div>`;
  }).join("");
  const can = ctx.canPlay();
  return `<div class="panel-h"><h3>Cupón</h3><span class="chip">${n}</span><span class="sp"></span><button class="btn sm ghost" id="slip-clear">Vaciar</button>${closeBtn("Cerrar el cupón")}</div>
    ${items}
    <div class="panel-b">
      ${n > 1 ? `<div class="seg" id="mode-seg" style="margin-bottom:12px"><button data-mode="simple" class="${m === "simple" ? "active" : ""}">${n} simples</button>
        <button data-mode="combinada" class="${m === "combinada" ? "active" : ""}">Combinada · cuota ${fmtOdds(totalOdds)}</button></div>` : ""}
      <div class="field"><label for="stake">${m === "simple" && n > 1 ? "Monto por apuesta" : "Monto"}</label>
        <div class="input-wrap"><span class="pre">US$</span><input id="stake" type="text" inputmode="decimal" placeholder="0" value="${esc(stake)}" autocomplete="off"></div></div>
      <div class="quick" id="stake-quick"><button data-v="10">10</button><button data-v="25">25</button><button data-v="50">50</button><button data-v="100">100</button></div>
      <div class="tk-info">
        <div class="row"><span>Saldo disponible</span><span>${fmtMoney(S.bets.balance)}</span></div>
        <div class="row"><span>Total a apostar</span><span id="slip-total">${fmtMoney(total)}</span></div>
        <div class="row"><span>${m === "combinada" ? "Cobrás si acertás todo" : "Cobro máximo posible"}</span><span id="slip-ret" class="up">${fmtMoney(ret)}</span></div>
      </div>
      ${can ? `<button class="btn primary block" id="slip-go">Apostar</button>` : `<button class="btn primary block" data-act="login">Ingresá para apostar</button>`}
      <div class="tk-note">Cuotas de apertura congeladas. Se puede apostar hasta que empieza cada partido (si el horario está a confirmar, hasta las 23:59 del día anterior).</div>
    </div>`;
}

function wireSlip(root, ctx) {
  const { S } = ctx;
  const box = root.querySelector("#slip");
  if (!box) return;
  const redraw = () => { box.innerHTML = slipHtml(ctx); wireSlip(root, ctx); };
  box.querySelector("[data-sheet-close]")?.addEventListener("click", () => openSlip(root, false));
  box.querySelector("#slip-clear")?.addEventListener("click", () => { slip = []; sheetOpen = false; ctx.rerender(); });
  box.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
    slip.splice(Number(b.dataset.rm), 1);
    if (!slip.length) sheetOpen = false;
    ctx.rerender();
  }));
  box.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => { mode = b.dataset.mode; redraw(); }));
  box.querySelector('[data-act="login"]')?.addEventListener("click", () => ctx.openAuth("login"));
  const input = box.querySelector("#stake");
  input?.addEventListener("input", () => {
    stake = input.value;
    // Actualiza totales sin perder el foco
    const tmp = document.createElement("div");
    tmp.innerHTML = slipHtml(ctx);
    box.querySelector("#slip-total").textContent = tmp.querySelector("#slip-total").textContent;
    box.querySelector("#slip-ret").textContent = tmp.querySelector("#slip-ret").textContent;
  });
  input?.addEventListener("keydown", (e) => { if (e.key === "Enter") box.querySelector("#slip-go")?.click(); });
  box.querySelectorAll("#stake-quick button").forEach((b) => b.addEventListener("click", () => { stake = b.dataset.v; redraw(); }));
  box.querySelector("#slip-go")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const v = Math.round(parseNum(stake) * 100) / 100;
    const n = slip.length;
    const m = n === 1 ? "simple" : mode;
    if (!(v >= CONFIG.BET_MIN)) return toast(`El monto mínimo es US$ ${CONFIG.BET_MIN}.`, "err");
    const total = m === "simple" ? v * n : v;
    if (total > S.bets.balance + EPS) return toast(`Te alcanza para ${fmtMoney(S.bets.balance)}.`, "err");
    if (m === "combinada" && n > CONFIG.MAX_LEGS) return toast(`Una combinada puede tener hasta ${CONFIG.MAX_LEGS} selecciones.`, "err");
    const now = Date.now();
    const closed = slip.find((x) => !isOpen(S.events.get(x.e), now));
    if (closed) return toast("Uno de los partidos ya cerró las apuestas.", "err");
    btn.disabled = true;
    try {
      if (m === "simple") {
        for (const x of [...slip]) await ctx.act("bets", "bet", { legs: [x], stake: v });
      } else {
        await ctx.act("bets", "bet", { legs: slip.map((x) => ({ ...x })), stake: v });
      }
      toast(m === "simple" && n > 1 ? `${n} apuestas registradas. ¡Suerte!` : "Apuesta registrada. ¡Suerte!", "ok");
      slip = [];
      stake = "";
      sheetOpen = false;
      ctx.rerender();
    } catch (err) {
      toast(errorEs(err), "err");
      btn.disabled = false;
    }
  });
}

function openSlip(root, open) {
  sheetOpen = open;
  setSheet(root.querySelector("#slip"), root.querySelector("#slip-back"), open);
  if (open) root.querySelector("#slip [data-sheet-close]")?.focus();
  else root.querySelector("#slip-open")?.focus();
}

// ------------------------------------------------------------------ Mis apuestas

function legIcon(out) {
  if (out === "W") return `<span class="ic up">✓</span>`;
  if (out === "L") return `<span class="ic down">✗</span>`;
  if (out === "V") return `<span class="ic faint">–</span>`;
  return `<span class="ic faint">○</span>`;
}

const STATUS_CHIP = {
  pendiente: `<span class="chip wait">Pendiente</span>`,
  ganada: `<span class="chip ok">Ganada</span>`,
  perdida: `<span class="chip bad">Perdida</span>`,
  anulada: `<span class="chip">Anulada</span>`,
  rechazada: `<span class="chip bad">Rechazada</span>`,
};

function betCard(S, b) {
  const legs = b.legs.map((l) => {
    const ev = S.events.get(l.e);
    if (!ev) return `<div class="bet-leg">${legIcon(null)}<div class="lt">Partido no disponible</div><span></span></div>`;
    const score = ev.res && ev.res.r !== "V" ? ` · <b>${ev.hs}-${ev.as}</b>${ev.res.x ? " (alargue)" : ""}` : ev.res?.r === "V" ? " · suspendido" : "";
    return `<div class="bet-leg">${legIcon(l.out)}<div class="lt">${esc(pickText(S, ev, l.m, l.s))} <span>· ${esc(matchTitle(S, ev))}${score}</span></div>
      <b class="num">${fmtOdds(l.odds)}</b></div>`;
  }).join("");
  const combo = b.legs.length > 1;
  const pay = b.status === "pendiente"
    ? `Cobro posible <b>${fmtMoney(b.stake * b.odds)}</b>`
    : b.status === "rechazada" ? `<span class="down">${esc(b.reason)}</span>` : `Cobro <b class="${b.status === "ganada" ? "up" : ""}">${fmtMoney(b.payout)}</b>`;
  return `<div class="bet-card">
    <div class="bet-top">${STATUS_CHIP[b.status] || ""}<span class="ty">${combo ? `Combinada (${b.legs.length})` : "Simple"}</span>
      <span class="faint" style="font-size:12px">${esc(fmtDateTime(b.ts))}</span><span class="sp"></span>
      <span class="nowrap"><span class="muted" style="font-size:12px">cuota</span> <b class="num odd">${fmtOdds(b.odds)}</b></span></div>
    ${legs}
    <div class="bet-bottom"><span>Apostado <b>${fmtMoney(b.stake)}</b></span><span>${pay}</span>
      ${b.status === "ganada" ? `<span>Ganancia <b class="up">${fmtMoney(b.payout - b.stake, { sign: true })}</b></span>` : ""}</div>
  </div>`;
}

function misHtml(ctx) {
  const { S } = ctx;
  const all = [...S.bets.bets].sort((a, b) => b.ts - a.ts);
  const pend = all.filter((b) => b.status === "pendiente");
  const done = all.filter((b) => b.status !== "pendiente");
  const list = misFilter === "pend" ? pend : misFilter === "liq" ? done : all;
  const best = S.bets.bestWin;
  return `<div class="filters"><div class="seg" id="mis-seg">
      <button data-f="pend" class="${misFilter === "pend" ? "active" : ""}">Pendientes (${pend.length})</button>
      <button data-f="liq" class="${misFilter === "liq" ? "active" : ""}">Resueltas (${done.length})</button>
      <button data-f="all" class="${misFilter === "all" ? "active" : ""}">Todas</button></div>
      <span class="sp"></span>${best ? `<span class="muted">Mejor acierto: <b class="up">${fmtMoney(best.profit, { sign: true })}</b> con cuota ${fmtOdds(best.odds)}</span>` : ""}</div>
    <div class="grid-2" style="margin-top:0">
      ${list.length ? `<div class="bet-list">${list.map((b) => betCard(S, b)).join("")}</div>` : `<div class="panel">${empty("boleta", misFilter === "pend" ? "No tenés apuestas pendientes" : "Nada por acá todavía",
        "Andá a «Partidos» y tocá una cuota.", `<a class="btn primary" href="#/apuestas/partidos">Ver partidos</a>`)}</div>`}
      <div class="panel"><div class="panel-h"><h3>Ganancia acumulada</h3></div>
        ${S.bets.series.length ? `<div class="chart-box small" id="pl"></div>` : empty("curva", "Todavía sin evolución", "Cuando se resuelva tu primera apuesta vas a ver acá tu evolución.")}</div>
    </div>`;
}

// ------------------------------------------------------------------ Tablas

function tablasHtml(ctx) {
  const { S } = ctx;
  const data = (tablaPrev ? S.data.standings.previous : S.data.standings.leagues)?.[tablaLg];
  const form = tablaPrev ? null : teamForm(S.data.football); // la forma es solo de la temporada en curso
  let body;
  if (!data || !data.groups?.length) {
    body = `<div class="panel">${empty("lista", "No hay tabla disponible para esta liga", "Probá con otra liga o con la temporada anterior.")}</div>`;
  } else {
    body = data.groups.map((g) => {
      const zones = new Map();
      const rows = g.rows.map((r) => {
        if (r.nd) zones.set(r.nd, r.nc);
        const t = team(S, r.t);
        const hl = !tablaPrev && resaltar && resaltar.lg === tablaLg && (r.t === resaltar.h || r.t === resaltar.a);
        return `<tr${hl ? ' class="hl"' : ""}><td class="pos">${r.nc ? `<i style="background:${esc(r.nc)}"></i>` : ""}${r.pos ?? ""}</td>
          <td><div class="team">${t.logo ? `<img src="${esc(logoUrl(t.logo))}" alt="" loading="lazy">` : `<span class="noimg"></span>`}<span class="tn">${esc(t.n)}</span></div></td>
          <td class="num"><b>${r.pts ?? ""}</b></td>
          <td class="num">${r.pj ?? ""}</td><td class="num">${r.g ?? ""}</td><td class="num">${r.e ?? ""}</td><td class="num">${r.p ?? ""}</td>
          <td class="num">${r.gf ?? ""}</td><td class="num">${r.gc ?? ""}</td><td class="num ${cls(r.dg || 0)}">${r.dg > 0 ? "+" : ""}${r.dg ?? ""}</td>${form ? `<td>${formHtml(form.get(r.t))}</td>` : ""}</tr>`;
      }).join("");
      return `<div class="panel standings" style="margin-bottom:16px">
        <div class="panel-h"><h3>${esc(g.name || LEAGUE_SHORT[tablaLg])}</h3><span class="sp"></span><span class="faint" style="font-size:12px">${esc(data.season || "")}</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Equipo</th><th class="num">Pts</th><th class="num">PJ</th><th class="num">G</th><th class="num">E</th><th class="num">P</th>
          <th class="num">GF</th><th class="num">GC</th><th class="num">DG</th>${form ? "<th>Forma</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>
        ${zones.size ? `<div class="zones">${[...zones].map(([d, c]) => `<span><i style="background:${esc(c)}"></i>${esc(d)}</span>`).join("")}</div>` : ""}
      </div>`;
    }).join("");
    if (data.groups.length > 1) body = `<div class="grid-2 even" style="margin-top:0">${body}</div>`;
  }
  const note = !tablaPrev
    ? "La forma se calcula con los partidos que el juego tiene guardados (incluye alargue y penales)."
    : tablaLg === "arg.1" ? "Fase de zonas. El campeón de cada torneo se definió después, en los playoffs."
    : CUPS.has(tablaLg) ? "Fase de grupos / liga de la edición anterior. Después se jugaron las eliminatorias."
    : "Tabla final de la temporada anterior.";
  return `<div class="filters">${leagueChips(S, tablaLg, "tlg")}<span class="sp"></span>
      <div class="seg" id="season-seg"><button data-prev="0" class="${!tablaPrev ? "active" : ""}">Temporada actual</button><button data-prev="1" class="${tablaPrev ? "active" : ""}">Anterior</button></div></div>${body}
    <div class="faint" style="font-size:12px">${note}</div>`;
}

// ------------------------------------------------------------------ Resultados

function resultadosHtml(ctx) {
  const { S } = ctx;
  const now = Date.now();
  const from = now - 12 * 86400000;
  const list = [...S.events.values()]
    .filter((e) => e.res && kickoffMs(e) >= from && (resLg === "all" || e.lg === resLg))
    .sort((a, b) => (a.k > b.k ? -1 : 1));
  let body = "", day = null;
  for (const e of list) {
    const ko = kickoffMs(e);
    const dk = artDateKey(ko);
    if (dk !== day) { day = dk; body += `<div class="day-h">${esc(fmtDayLong(ko))}</div>`; }
    let right;
    if (e.res.r === "V") right = `<div class="m-closed">Suspendido / postergado · apuestas anuladas</div>`;
    else if (e.odds) {
      const o = e.odds;
      const w = (s) => (e.res.r === s ? "won" : "");
      const ouWin = e.res.g == null ? null : e.res.g > o.line ? "O" : "U";
      right = `<div class="m-right"><div class="m-odds"><div class="grp">
        <span class="odds-btn ${w("H")}"><span class="ol">1</span><span class="ov">${fmtOdds(o.h)}</span></span>
        <span class="odds-btn ${w("D")}"><span class="ol">X</span><span class="ov">${fmtOdds(o.d)}</span></span>
        <span class="odds-btn ${w("A")}"><span class="ol">2</span><span class="ov">${fmtOdds(o.a)}</span></span></div>
        ${o.line != null ? `<span class="sep"></span><div class="grp">
        <span class="odds-btn wide ${ouWin === "O" ? "won" : ""}"><span class="ol">Más ${lineTxt(o.line)}</span><span class="ov">${fmtOdds(o.o)}</span></span>
        <span class="odds-btn wide ${ouWin === "U" ? "won" : ""}"><span class="ol">Menos ${lineTxt(o.line)}</span><span class="ov">${fmtOdds(o.u)}</span></span></div>` : ""}</div>
        ${e.res.x ? `<div class="m-closed" style="margin-top:6px">Fue a alargue/penales: el 1X2 cuenta como empate</div>` : ""}</div>`;
    } else right = `<div class="m-closed">${e.res.x ? "Definido en alargue/penales" : ""}</div>`;
    body += `<div class="match res"><div class="m-time"><div class="t">${fmtTime(ko)}</div>${resLg === "all" ? `<div class="lg">${esc(LEAGUE_TINY[e.lg])}</div>` : ""}</div>
      <div class="m-teams">${teamHtml(S, e.h, { score: e.hs, lose: e.hs < e.as })}${teamHtml(S, e.a, { score: e.as, lose: e.as < e.hs })}</div>${right}</div>`;
  }
  if (!list.length) body = empty("lista", "No hay resultados recientes", "Elegí otra liga, o volvé después del próximo partido.");
  return `<div class="filters">${leagueChips(S, resLg, "rlg")}</div><div class="panel">${body}</div>`;
}

// ------------------------------------------------------------------ Render

export function render(root, ctx, args) {
  destroy();
  const { S } = ctx;
  if (args[0] && SUBS.some(([k]) => k === args[0])) sub = args[0];
  if (sub !== "tablas") resaltar = null;
  const pend = S.bets.bets.filter((b) => b.status === "pendiente").length;
  const content = sub === "mis" ? misHtml(ctx) : sub === "tablas" ? tablasHtml(ctx) : sub === "resultados" ? resultadosHtml(ctx) : partidosHtml(ctx);
  const upd = Date.parse(S.data.football.updated);
  root.innerHTML = `
    <div class="page-h"><h1>Apuestas</h1><span class="sp"></span>
      <span class="data-age">Partidos y resultados al ${esc(fmtDateTime(upd))} · 6 ligas + Champions y Libertadores</span></div>
    ${cardsHtml(S)}
    <nav class="subtabs">${SUBS.map(([k, l]) => `<a href="#/apuestas/${k}" class="${sub === k ? "active" : ""}">${l}${k === "mis" && pend ? `<span class="count">${pend}</span>` : ""}</a>`).join("")}</nav>
    <div id="bets-content">${content}</div>`;

  // Link de la liga -> tabla con los dos equipos resaltados
  root.querySelectorAll("a[data-vlg]").forEach((a) => a.addEventListener("click", () => {
    tablaLg = a.dataset.vlg; tablaPrev = false;
    resaltar = { lg: a.dataset.vlg, h: a.dataset.vh, a: a.dataset.va };
  }));

  // Filtros de liga
  root.querySelectorAll("[data-lg]").forEach((b) => b.addEventListener("click", () => { league = b.dataset.lg; ctx.rerender(); }));
  root.querySelectorAll("[data-tlg]").forEach((b) => b.addEventListener("click", () => { tablaLg = b.dataset.tlg; ctx.rerender(); }));
  root.querySelectorAll("#season-seg [data-prev]").forEach((b) => b.addEventListener("click", () => { tablaPrev = b.dataset.prev === "1"; ctx.rerender(); }));
  root.querySelectorAll("[data-rlg]").forEach((b) => b.addEventListener("click", () => { resLg = b.dataset.rlg; ctx.rerender(); }));
  root.querySelectorAll("#show-seg [data-all]").forEach((b) => b.addEventListener("click", () => { showAll = b.dataset.all === "1"; ctx.rerender(); }));
  root.querySelectorAll("#mis-seg [data-f]").forEach((b) => b.addEventListener("click", () => { misFilter = b.dataset.f; ctx.rerender(); }));

  // Cuotas -> cupón
  root.querySelectorAll("button.odds-btn[data-e]").forEach((b) => b.addEventListener("click", () => {
    const sel = { e: b.dataset.e, m: b.dataset.m, s: b.dataset.s };
    const same = slip.findIndex((x) => x.e === sel.e && x.m === sel.m && x.s === sel.s);
    if (same >= 0) slip.splice(same, 1);
    else {
      const sameEvent = slip.findIndex((x) => x.e === sel.e);
      if (sameEvent >= 0) slip.splice(sameEvent, 1, sel);
      else if (slip.length >= CONFIG.MAX_LEGS) return toast(`Máximo ${CONFIG.MAX_LEGS} selecciones en el cupón.`, "err");
      else slip.push(sel);
    }
    ctx.rerender();
  }));
  wireSlip(root, ctx);

  // El cupón como hoja (celular)
  root.classList.toggle("has-dock", sub === "partidos" && slip.length > 0);
  if (sub !== "partidos" || !slip.length) sheetOpen = false;
  setSheet(root.querySelector("#slip"), root.querySelector("#slip-back"), sheetOpen);
  root.querySelector("#slip-open")?.addEventListener("click", () => openSlip(root, true));
  root.querySelector("#slip-back")?.addEventListener("click", () => openSlip(root, false));
  if (!escWired) {
    escWired = true;
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetOpen) openSlip(document.getElementById("view"), false); });
  }

  // La fila de ligas se desliza: que la elegida quede a la vista
  root.querySelectorAll(".filters .chips").forEach((c) => {
    const on = c.querySelector(".active");
    if (on && c.scrollWidth > c.clientWidth) c.scrollLeft = Math.max(0, on.offsetLeft - 12);
  });

  if (sub === "mis" && S.bets.series.length) {
    let lastT = 0;
    const data = S.bets.series.map((p) => {
      let t = Math.floor(p.t / 1000);
      if (t <= lastT) t = lastT + 1;
      lastT = t;
      return { time: t, value: p.profit };
    });
    try {
      charts.push(lineChart(root.querySelector("#pl"), [{ name: "Ganancia", color: "#f5b83d", data }], { percent: false }));
    } catch (e) { console.error(e); }
  }
}
