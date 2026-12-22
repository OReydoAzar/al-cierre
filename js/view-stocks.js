// Pantalla de Inversiones: lista de activos, velas diarias, ticket de órdenes,
// cartera, rendimiento contra el S&P 500 e historial.

import { estimateExecMs, portfolio, valueSeries } from "./engine-stocks.js";
import { candleChart, donut, lineChart, sparkline } from "./charts.js";
import { errorEs } from "./store.js";
import {
  EPS, cls, esc, fmtDate, fmtDateTime, fmtIsoDay, fmtMoney, fmtPct, fmtPrice, fmtTime, fmtUnits, lastLE, toast,
} from "./util.js";
import { empty } from "./ui.js";

const ICON = {
  SPX: ["S&P", "#2563eb"], NDX: ["NDQ", "#4f46e5"], NVDA: ["NVDA", "#4d7c0f"], AAPL: ["AAPL", "#6b7280"],
  MSFT: ["MSFT", "#0369a1"], GOOGL: ["GOOG", "#b91c1c"], AMZN: ["AMZN", "#b45309"], TSLA: ["TSLA", "#9f1239"],
  MELI: ["MELI", "#a16207"], GOLD: ["Au", "#a16207"], OIL: ["WTI", "#334155"], BTC: ["₿", "#c2410c"], ETH: ["Ξ", "#4338ca"],
};
const PIE = ["#f5b83d", "#5aa9ff", "#22c55e", "#c084fc", "#f472b6", "#2dd4bf", "#fb923c", "#a3e635", "#f87171", "#818cf8", "#facc15", "#38bdf8", "#e879f9"];
const RANGES = [["1M", 31], ["3M", 92], ["6M", 183], ["1A", 366], ["2A", 0]];

let sel = "NVDA";
let range = 183;
let showSMA = true;
let side = "buy";
let charts = [];
let onScroll = null; // muestra la barra de comprar/vender cuando el ticket no está a la vista

export function leave() {
  document.getElementById("view").classList.remove("has-dock");
}

export function destroy() {
  charts.forEach((c) => c.destroy());
  charts = [];
  if (onScroll) removeEventListener("scroll", onScroll);
  onScroll = null;
}

export function icon(id) {
  const [txt, bg] = ICON[id] || [id.slice(0, 3), "#334155"];
  const fs = txt.length >= 4 ? 9 : txt.length === 3 ? 10 : 14;
  return `<span class="asset-ico" style="background:${bg};font-size:${fs}px">${esc(txt)}</span>`;
}

function parseNum(s) {
  let t = String(s ?? "").trim().replace(/\s|US\$|\$/g, "");
  if (!t) return NaN;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if ((t.match(/\./g) || []).length > 1) t = t.replace(/\./g, "");
  return Number(t);
}

function closeOnOrBefore(A, day) {
  const i = lastLE(A.d, day);
  return i >= 0 ? A.c[i] : null;
}

function shiftDay(day, days) {
  return new Date(Date.parse(day + "T00:00:00Z") - days * 86400000).toISOString().slice(0, 10);
}

function assetStats(A) {
  const n = A.c.length;
  const last = A.c[n - 1], prev = n > 1 ? A.c[n - 2] : last;
  const lastDay = A.d[n - 1];
  const from = shiftDay(lastDay, 365);
  let hi = -Infinity, lo = Infinity;
  for (let i = n - 1; i >= 0 && A.d[i] >= from; i--) {
    hi = Math.max(hi, A.h[i]);
    lo = Math.min(lo, A.l[i]);
  }
  const m1 = closeOnOrBefore(A, shiftDay(lastDay, 30));
  const y1 = closeOnOrBefore(A, from);
  return { last, prev, chg: last - prev, chgPct: prev ? last / prev - 1 : 0, lastDay, hi, lo,
    m1: m1 ? last / m1 - 1 : null, y1: y1 ? last / y1 - 1 : null };
}

function statusChip(o, S) {
  if (o.status === "ejecutada") {
    const t = o.instant ? `Al instante, al precio de cierre del ${fmtIsoDay(o.execDay)}` : `Ejecutada al cierre del ${fmtIsoDay(o.execDay)}`;
    return `<span class="chip ok" title="${esc(t)}">Ejecutada</span>`;
  }
  if (o.status === "cancelada") return `<span class="chip">Cancelada</span>`;
  if (o.status === "rechazada") return `<span class="chip bad" title="${esc(o.reason)}">Rechazada</span>`;
  const A = S.assets.get(o.asset);
  const ms = estimateExecMs(A, o.ts * 1000);
  return `<span class="chip wait" title="Se ejecuta al precio de cierre">Pendiente${ms ? " · " + esc(fmtDate(ms)) : ""}</span>`;
}

// ------------------------------------------------------------------ HTML parcial

function cardsHtml(S, pf, series) {
  const st = S.stocks;
  const last = series[series.length - 1];
  const diff = last ? pf.ret - last.bench : null;
  const base = pf.value - pf.dayChange;
  return `<div class="cards">
    <div class="stat hl"><div class="label">Valor de la cartera</div><div class="value">${fmtMoney(pf.value)}</div>
      <div class="sub">Capital inicial ${fmtMoney(st.initial, { decimals: 0 })}</div></div>
    <div class="stat"><div class="label">Rendimiento total</div><div class="value ${cls(pf.ret)}">${fmtPct(pf.ret)}</div>
      <div class="sub">${fmtMoney(pf.value - st.initial, { sign: true })}</div></div>
    <div class="stat"><div class="label">Contra el S&amp;P 500</div>
      <div class="value ${diff == null ? "flat" : cls(diff)}">${diff == null ? "–" : fmtPct(diff) + " <small style='font-size:12px'>pts</small>"}</div>
      <div class="sub">${last ? `S&amp;P 500 en tu período: ${fmtPct(last.bench)}` : "Se mide desde tu primera orden"}</div></div>
    <div class="stat"><div class="label">Efectivo disponible</div><div class="value">${fmtMoney(st.available)}</div>
      <div class="sub">${st.reserved > EPS ? `${fmtMoney(st.reserved)} reservado en órdenes` : "Listo para invertir"}</div></div>
    <div class="stat"><div class="label">Último cierre</div><div class="value ${cls(pf.dayChange)}">${fmtMoney(pf.dayChange, { sign: true })}</div>
      <div class="sub">${base > EPS && (pf.invested > EPS || Math.abs(pf.dayChange) > EPS) ? fmtPct(pf.dayChange / base) + " en el día" : "Sin posiciones abiertas"}</div></div>
  </div>`;
}

function watchHtml(S) {
  const held = S.stocks.holdings;
  let html = "", cat = null;
  for (const A of S.assets.values()) {
    if (!A.c.length) continue;
    if (A.cat !== cat) { cat = A.cat; html += `<div class="wl-group">${esc(cat)}</div>`; }
    const s = assetStats(A);
    const has = (held.get(A.id)?.units || 0) > 0;
    html += `<div class="wl-item ${A.id === sel ? "active" : ""}" data-asset="${A.id}" title="${esc(A.name)}" role="button" tabindex="0">
      ${icon(A.id)}
      <div style="min-width:0"><div class="wl-name">${esc(A.name)}${has ? '<span class="wl-held" title="Lo tenés en cartera"></span>' : ""}</div><div class="wl-sym">${esc(A.sym)}</div></div>
      ${sparkline(A.c.slice(-30), { w: 46 })}
      <div class="wl-right"><div class="wl-price">${fmtPrice(s.last)}</div><div class="wl-chg ${cls(s.chg)}">${fmtPct(s.chgPct)}</div></div>
    </div>`;
  }
  return html;
}

function assetHtml(S, A) {
  const s = assetStats(A);
  const pos = S.stocks.holdings.get(A.id);
  const pct52 = s.hi > s.lo ? ((s.last - s.lo) / (s.hi - s.lo)) * 100 : 50;
  const posBox = pos && pos.units > 0
    ? `<div><div class="k">Tu posición</div><div class="v">${fmtMoney(pos.units * s.last)}</div>
        <div class="${cls(pos.units * s.last - pos.cost)}" style="font-size:12px">${fmtPct(pos.units * s.last / pos.cost - 1)} (${fmtMoney(pos.units * s.last - pos.cost, { sign: true })})</div></div>`
    : `<div><div class="k">Variación 1 año</div><div class="v ${cls(s.y1)}">${fmtPct(s.y1)}</div></div>`;
  return `
    <div class="asset-head">
      <div class="asset-cell">${icon(A.id)}<div class="ah-title"><h2>${esc(A.name)}</h2>
        <div class="muted">${esc(A.sym)} · ${esc(A.cat)} · cierre ${esc(A.close.replace("NY", "Nueva York"))}</div></div></div>
      <div class="ah-price"><div class="p">${fmtPrice(s.last)}</div>
        <div class="c ${cls(s.chg)}">${s.chg >= 0 ? "+" : ""}${fmtPrice(s.chg)} (${fmtPct(s.chgPct)})</div>
        <div class="d">Cierre del ${esc(fmtIsoDay(s.lastDay))}</div></div>
    </div>
    <div class="chart-tools">
      <div class="seg" id="range-seg">${RANGES.map(([l, d]) => `<button data-days="${d}" class="${d === range ? "active" : ""}">${l}</button>`).join("")}</div>
      <div class="seg" id="sma-seg"><button data-sma="1" class="${showSMA ? "active" : ""}">Medias 20/50</button><button data-sma="0" class="${!showSMA ? "active" : ""}">Sin medias</button></div>
      <span class="sp"></span>
      <span class="faint" style="font-size:12px">${showSMA ? '<span class="legend-dot" style="background:#5aa9ff"></span>MM20 <span class="legend-dot" style="background:#c084fc;margin-left:8px"></span>MM50 · ' : ""}▲ compra ▼ venta tuya</span>
    </div>
    <div class="chart-box" id="candles"></div>
    <div class="asset-stats">
      <div><div class="k">Rango 52 semanas</div><div class="v" style="font-size:12px">${fmtPrice(s.lo)} – ${fmtPrice(s.hi)}</div>
        <div class="range-bar"><i style="left:${Math.max(0, Math.min(100, pct52)).toFixed(1)}%"></i></div></div>
      <div><div class="k">Variación 1 mes</div><div class="v ${cls(s.m1)}">${fmtPct(s.m1)}</div></div>
      <div><div class="k">Distancia al máximo</div><div class="v ${cls(s.last / s.hi - 1)}">${fmtPct(s.last / s.hi - 1)}</div></div>
      ${posBox}
    </div>`;
}

function ticketHtml(ctx, A) {
  const { S } = ctx;
  const st = S.stocks;
  const hold = st.holdings.get(A.id) || { units: 0, resUnits: 0 };
  const free = Math.max(0, hold.units - hold.resUnits);
  const last = A.c[A.c.length - 1];
  const lastDay = A.d[A.d.length - 1];
  const instant = ctx.instantStocks();
  const execMs = estimateExecMs(A);
  const can = ctx.canPlay();
  const pend = st.orders.filter((o) => o.status === "pendiente").sort((a, b) => b.ts - a.ts);
  const when = instant
    ? `Se ${side === "buy" ? "compra" : "vende"} <b>en el momento</b>, al último precio publicado (cierre del ${esc(fmtIsoDay(lastDay))}).`
    : execMs
      ? `Se ejecuta al <b>precio de cierre del ${esc(fmtDate(execMs))}</b> (≈ ${fmtTime(execMs)} hora argentina). Hasta ese momento la podés cancelar.`
      : "Se ejecuta al próximo cierre.";
  const priceLabel = instant ? "Precio" : "Último cierre";
  const body = side === "buy"
    ? `<div class="field"><label for="tk-amt">Monto a invertir</label>
        <div class="input-wrap"><span class="pre">US$</span><input id="tk-amt" type="text" inputmode="decimal" placeholder="0,00" autocomplete="off"></div></div>
       <div class="quick" data-quick="buy"><button data-p="0.1">10%</button><button data-p="0.25">25%</button><button data-p="0.5">50%</button><button data-p="1">Todo</button></div>
       <div class="tk-info">
         <div class="row"><span>Efectivo disponible</span><span>${fmtMoney(st.available)}</span></div>
         <div class="row"><span>${priceLabel}</span><span>${fmtPrice(last)}</span></div>
         <div class="row"><span>${instant ? "Unidades" : "Unidades aprox."}</span><span id="tk-est">–</span></div>
       </div>`
    : `<div class="field"><label for="tk-amt">Unidades a vender</label>
        <input id="tk-amt" type="text" inputmode="decimal" placeholder="0" autocomplete="off" ${free <= 0 ? "disabled" : ""}></div>
       <div class="quick" data-quick="sell"><button data-p="0.25">25%</button><button data-p="0.5">50%</button><button data-p="0.75">75%</button><button data-p="1">Todo</button></div>
       <div class="tk-info">
         <div class="row"><span>Tenés disponibles</span><span>${fmtUnits(free)} u.</span></div>
         <div class="row"><span>${priceLabel}</span><span>${fmtPrice(last)}</span></div>
         <div class="row"><span>${instant ? "Recibís" : "Monto aprox."}</span><span id="tk-est">–</span></div>
       </div>`;
  const action = !can
    ? `<button class="btn primary block" data-act="login">Ingresá para operar</button>`
    : side === "buy"
      ? `<button class="btn buy block" id="tk-send">Comprar ${esc(A.name)}</button>`
      : `<button class="btn sell block" id="tk-send" ${free <= 0 ? "disabled" : ""}>${free <= 0 ? `No tenés ${esc(A.name)}` : `Vender ${esc(A.name)}`}</button>`;
  const pendHtml = pend.length
    ? `<div class="pending-list"><h4>Órdenes pendientes (${pend.length})</h4>${pend.map((o) => {
        const oA = S.assets.get(o.asset);
        const ms = estimateExecMs(oA, o.ts * 1000);
        const late = ms && ms <= Date.now();
        return `<div class="pend">${icon(o.asset)}
          <div><div><b class="${o.side === "buy" ? "up" : "down"}">${o.side === "buy" ? "Compra" : "Venta"}</b> ${esc(oA?.name || o.asset)}</div>
          <div class="faint" style="font-size:12px">${o.side === "buy" ? fmtMoney(o.usd) : fmtUnits(o.units) + " u."} · ${late ? "cerró el mercado, esperando el precio" : "cierre del " + esc(fmtDate(ms))}</div></div>
          <span class="sp"></span>${late ? "" : `<button class="btn sm ghost" data-cancel="${esc(o.id)}">Cancelar</button>`}</div>`;
      }).join("")}</div>`
    : "";
  return `
    <div class="tk-tabs"><button class="buy ${side === "buy" ? "active" : ""}" data-side="buy">Comprar</button>
      <button class="sell ${side === "sell" ? "active" : ""}" data-side="sell">Vender</button></div>
    <div class="panel-b">${body}${action}<div class="tk-note">${when}</div>${pendHtml}</div>`;
}

function portfolioHtml(S, pf) {
  if (!pf.positions.length) {
    return empty("cartera", "Todavía no tenés inversiones", `Elegí un activo de la lista, poné un monto y comprá.
      ${S.stocks.instant ? "La compra se hace en el momento, al último precio publicado." : "La orden se ejecuta al cierre del mercado."}`,
      `<button class="btn primary" data-trade="buy">Hacer mi primera compra</button>`);
  }
  const rows = pf.positions.map((p) => `<tr class="clickable" data-asset="${p.id}">
      <td><div class="asset-cell">${icon(p.id)}<div><div class="nm">${esc(p.name)}</div><div class="sy">${fmtUnits(p.units)} u.</div>
        <span class="row-sub">prom. ${fmtPrice(p.avg)} · hoy <span class="${cls(p.dayPct)}">${fmtPct(p.dayPct)}</span></span></div></div></td>
      <td class="num">${fmtPrice(p.avg)}</td><td class="num">${fmtPrice(p.price)}</td>
      <td class="num ${cls(p.dayPct)}">${fmtPct(p.dayPct)}</td>
      <td class="num"><b>${fmtMoney(p.value)}</b></td>
      <td class="num ${cls(p.pnl)}">${fmtMoney(p.pnl, { sign: true })}<div style="font-size:11px">${fmtPct(p.pnlPct)}</div></td>
      <td class="num">${fmtPct(p.value / pf.value, { sign: false, decimals: 1 })}</td></tr>`).join("");
  const parts = pf.positions.map((p, i) => ({ label: p.name, value: p.value, color: PIE[i % PIE.length] }));
  if (pf.cash > EPS) parts.push({ label: "Efectivo", value: pf.cash, color: "#3a4864" });
  return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Activo</th><th class="num">Precio prom.</th><th class="num">Último</th><th class="num">Día</th><th class="num">Valor</th><th class="num">Ganancia</th><th class="num">Peso</th></tr></thead>
      <tbody>${rows}<tr><td><div class="asset-cell"><span class="asset-ico" style="background:#3a4864">US$</span><div class="nm">Efectivo</div></div></td>
        <td></td><td></td><td></td><td class="num"><b>${fmtMoney(pf.cash)}</b></td><td></td><td class="num">${fmtPct(pf.cash / pf.value, { sign: false, decimals: 1 })}</td></tr></tbody>
    </table></div>
    <div class="donut-wrap">${donut(parts)}<div class="donut-legend">${parts.map((p) =>
      `<div><i style="background:${p.color}"></i><span>${esc(p.label)}</span><span>${fmtPct(p.value / pf.value, { sign: false, decimals: 1 })}</span></div>`).join("")}</div></div>`;
}

function historyHtml(S) {
  const list = [...S.stocks.orders].sort((a, b) => b.ts - a.ts).slice(0, 150);
  if (!list.length) return empty("lista", "Sin órdenes todavía", "Acá vas a ver todas tus órdenes.");
  return `<div class="tbl-wrap"><table class="tbl">
    <thead><tr><th>Creada</th><th>Operación</th><th>Activo</th><th class="num">Monto / unidades</th><th class="num">Precio de cierre</th><th class="num">Resultado</th><th>Estado</th></tr></thead>
    <tbody>${list.map((o) => {
      const A = S.assets.get(o.asset);
      const amt = o.side === "buy"
        ? `${fmtMoney(o.usd)}${o.execUnits ? `<div class="faint" style="font-size:11px">${fmtUnits(o.execUnits)} u.</div>` : ""}`
        : `${fmtUnits(o.units)} u.${o.execUsd ? `<div class="faint" style="font-size:11px">${fmtMoney(o.execUsd)}</div>` : ""}`;
      return `<tr><td>${esc(fmtDateTime(o.ts * 1000))}</td>
        <td><b class="${o.side === "buy" ? "up" : "down"}">${o.side === "buy" ? "Compra" : "Venta"}</b></td>
        <td>${esc(A?.name || o.asset)}</td><td class="num">${amt}</td>
        <td class="num">${o.status === "ejecutada" ? fmtPrice(o.price) + `<div class="faint" style="font-size:11px">${esc(fmtIsoDay(o.execDay))}</div>` : "–"}</td>
        <td class="num ${o.pnl != null ? cls(o.pnl) : ""}">${o.pnl != null ? fmtMoney(o.pnl, { sign: true }) : ""}</td>
        <td>${statusChip(o, S)}${o.status === "rechazada" ? `<div class="faint" style="font-size:11px">${esc(o.reason)}</div>` : ""}</td></tr>`;
    }).join("")}</tbody></table></div>`;
}

// ------------------------------------------------------------------ Render

export function render(root, ctx, args) {
  destroy();
  const { S } = ctx;
  if (args[0] && S.assets.has(args[0].toUpperCase())) sel = args[0].toUpperCase();
  if (!S.assets.has(sel) || !S.assets.get(sel).c.length) sel = [...S.assets.values()].find((a) => a.c.length)?.id;
  const A = S.assets.get(sel);
  if (!A) { root.innerHTML = empty("velas", "Sin cotizaciones todavía", "El robot diario aún no descargó precios. Volvé a entrar en un rato."); return; }
  const pf = portfolio(S.stocks, S.assets);
  const series = valueSeries(S.stocks, S.assets);
  const spx = S.assets.get("SPX");
  const lastDay = spx?.d[spx.d.length - 1] || A.d[A.d.length - 1];
  const local = S.store.mode === "local";

  root.innerHTML = `
    <div class="page-h"><h1>Inversiones</h1><span class="sp"></span>
      <span class="data-age">Precios al cierre del ${esc(fmtIsoDay(lastDay))} · capital ficticio</span></div>
    ${cardsHtml(S, pf, series)}
    <div class="grid-stocks">
      <div class="panel watch" id="watch">${watchHtml(S)}</div>
      <div class="panel" id="asset">${assetHtml(S, A)}</div>
      <div class="panel ticket" id="ticket">${ticketHtml(ctx, A)}</div>
    </div>
    <div class="grid-2">
      <div class="panel"><div class="panel-h"><h3>Mi cartera</h3></div><div class="panel-b flush holdings">${portfolioHtml(S, pf)}</div></div>
      <div class="panel"><div class="panel-h"><h3>Rendimiento contra el S&amp;P 500</h3><span class="sp"></span>
        <span class="faint" style="font-size:12px"><span class="legend-dot" style="background:#f5b83d"></span>Vos <span class="legend-dot" style="background:#5aa9ff;margin-left:8px"></span>S&amp;P 500</span></div>
        ${series.length >= 2 ? `<div class="chart-box small" id="perf"></div>` : empty("curva", "Sin historia todavía", "Cuando se ejecute tu primera orden vas a ver acá si le estás ganando al índice.")}</div>
    </div>
    <div class="panel" style="margin-top:16px"><div class="panel-h"><h3>Historial de órdenes</h3><span class="sp"></span>
      ${local && S.stocks.orders.length ? `<button class="btn sm ghost" id="reset">Reiniciar cartera (modo local)</button>` : ""}</div>
      <div class="panel-b flush">${historyHtml(S)}</div></div>
    <div class="dock off" id="trade-dock">
      <div class="txt"><b>${esc(A.name)}</b><span>${fmtPrice(A.c[A.c.length - 1])}</span></div>
      <button class="btn sell" data-trade="sell">Vender</button><button class="btn buy" data-trade="buy">Comprar</button>
    </div>`;
  root.classList.add("has-dock");

  // Gráfico de velas
  const markers = S.stocks.orders
    .filter((o) => o.status === "ejecutada" && o.asset === A.id)
    .sort((a, b) => (a.execDay < b.execDay ? -1 : 1))
    .map((o) => o.side === "buy"
      ? { time: o.execDay, position: "belowBar", color: "#22c55e", shape: "arrowUp", text: "C" }
      : { time: o.execDay, position: "aboveBar", color: "#f05252", shape: "arrowDown", text: "V" });
  try {
    const cc = candleChart(root.querySelector("#candles"), A, { markers, showSMA });
    charts.push(cc);
    requestAnimationFrame(() => cc.setRange(range));
    root.querySelector("#range-seg").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      range = Number(b.dataset.days);
      root.querySelectorAll("#range-seg button").forEach((x) => x.classList.toggle("active", x === b));
      cc.setRange(range);
    });
    root.querySelector("#sma-seg").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      showSMA = b.dataset.sma === "1";
      ctx.rerender();
    });
    if (series.length >= 2) {
      charts.push(lineChart(root.querySelector("#perf"), [
        { name: "Vos", color: "#f5b83d", data: series.map((p) => ({ time: p.day, value: p.ret * 100 })) },
        { name: "S&P 500", color: "#5aa9ff", data: series.map((p) => ({ time: p.day, value: p.bench * 100 })) },
      ]));
    }
  } catch (e) {
    console.error(e);
    root.querySelector("#candles").innerHTML = `<div class="empty">No se pudo dibujar el gráfico: ${esc(e.message)}</div>`;
  }

  // Selección de activo
  root.querySelectorAll("[data-asset]").forEach((el) => {
    el.addEventListener("click", () => { location.hash = `#/inversiones/${el.dataset.asset}`; });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.click(); }
    });
  });

  const ticket = root.querySelector("#ticket");
  const dock = root.querySelector("#trade-dock");
  // Arriba de todo no aparece, para no tapar el gráfico
  onScroll = () => {
    const r = ticket.getBoundingClientRect();
    dock.classList.toggle("off", scrollY < 160 || (r.top < innerHeight - 180 && r.bottom > 80));
  };
  addEventListener("scroll", onScroll, { passive: true });
  requestAnimationFrame(() => onScroll?.());
  root.querySelectorAll("[data-trade]").forEach((b) => b.addEventListener("click", () => {
    ticket.querySelector(`[data-side="${b.dataset.trade}"]`).click();
    ticket.scrollIntoView({ behavior: "smooth", block: "start" });
  }));
  // En celular la lista es horizontal: mostrar el activo elegido
  const watch = root.querySelector("#watch");
  const act = watch.querySelector(".wl-item.active");
  if (act && watch.scrollWidth > watch.clientWidth + 4) watch.scrollLeft = Math.max(0, act.offsetLeft - 24);

  wireTicket(root, ctx, A);

  root.querySelector("#reset")?.addEventListener("click", async () => {
    if (!confirm("¿Borrar todas tus órdenes y volver a US$ 10.000? (solo en este navegador)")) return;
    await S.store.resetGame("stocks");
    S.actions = await S.store.myActions();
    location.reload();
  });
}

function wireTicket(root, ctx, A) {
  const { S } = ctx;
  const tk = root.querySelector("#ticket");
  const st = S.stocks;
  const last = A.c[A.c.length - 1];
  const hold = st.holdings.get(A.id) || { units: 0, resUnits: 0 };
  const free = Math.max(0, hold.units - hold.resUnits);

  tk.querySelectorAll("[data-side]").forEach((b) => b.addEventListener("click", () => {
    side = b.dataset.side;
    tk.innerHTML = ticketHtml(ctx, A);
    wireTicket(root, ctx, A);
  }));
  tk.querySelector('[data-act="login"]')?.addEventListener("click", () => ctx.openAuth("login"));

  const input = tk.querySelector("#tk-amt");
  const est = tk.querySelector("#tk-est");
  const update = () => {
    const v = parseNum(input.value);
    if (!(v > 0)) { est.textContent = "–"; return; }
    est.textContent = side === "buy" ? `${fmtUnits(v / last)} u.` : fmtMoney(v * last);
  };
  input?.addEventListener("input", update);
  tk.querySelectorAll(".quick button").forEach((b) => b.addEventListener("click", () => {
    const p = Number(b.dataset.p);
    if (side === "buy") {
      const v = p === 1 ? st.available : st.available * p;
      input.value = String(Math.floor(v * 100) / 100);
    } else {
      input.value = String(p === 1 ? free : free * p);
    }
    update();
  }));
  input?.addEventListener("keydown", (e) => { if (e.key === "Enter") tk.querySelector("#tk-send")?.click(); });

  tk.querySelector("#tk-send")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const v = parseNum(input.value);
    let payload;
    if (side === "buy") {
      if (!(v >= 1)) return toast("Poné un monto de al menos US$ 1.", "err");
      if (v > st.available + EPS) return toast(`Solo tenés ${fmtMoney(st.available)} disponibles.`, "err");
      payload = { asset: A.id, side: "buy", usd: Math.floor(v * 100) / 100 };
    } else {
      if (!(v > 0)) return toast("Poné cuántas unidades querés vender.", "err");
      if (v > free * (1 + 1e-9) + 1e-12) return toast(`Solo tenés ${fmtUnits(free)} unidades disponibles.`, "err");
      payload = { asset: A.id, side: "sell", units: Math.min(v, free) };
    }
    // Precio que está viendo el jugador: en modo libre la orden se ejecuta a ese cierre.
    payload.day = A.d[A.d.length - 1];
    payload.price = last;
    btn.disabled = true;
    try {
      const a = await ctx.act("stocks", "order", payload);
      const o = ctx.S.stocks.orders.find((x) => x.id === String(a.id));
      if (o?.status === "ejecutada") {
        toast(o.side === "buy"
          ? `Compraste ${fmtUnits(o.execUnits)} u. de ${A.name} a ${fmtPrice(o.price)}.`
          : `Vendiste ${fmtUnits(o.execUnits)} u. de ${A.name} por ${fmtMoney(o.execUsd)}.`, "ok");
      } else if (o?.status === "rechazada") {
        toast(`Orden rechazada: ${o.reason}.`, "err");
      } else {
        toast(`Orden enviada. Se ejecuta al cierre del ${fmtDate(estimateExecMs(A))}.`, "ok");
      }
      ctx.rerender();
    } catch (err) {
      toast(errorEs(err), "err");
      btn.disabled = false;
    }
  });

  tk.querySelectorAll("[data-cancel]").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try {
      await ctx.act("stocks", "cancel", { order: b.dataset.cancel });
      toast("Orden cancelada.", "ok");
      ctx.rerender();
    } catch (err) {
      toast(errorEs(err), "err");
      b.disabled = false;
    }
  }));
}
