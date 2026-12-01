// Ranking entre amigos (solo en modo online). Recalcula a todos con las mismas reglas.

import { CONFIG } from "./config.js";
import { portfolio, replayStocks } from "./engine-stocks.js";
import { replayBets } from "./engine-bets.js";
import { errorEs } from "./store.js";
import { cls, esc, firstGreater, fmtMoney, fmtOdds, fmtPct } from "./util.js";

let cache = null;

export function destroy() {}

async function load(ctx) {
  const { S } = ctx;
  const [players, actions] = await Promise.all([S.store.players(), S.store.allActions()]);
  const byUser = new Map();
  for (const a of actions) {
    if (!byUser.has(a.user_id)) byUser.set(a.user_id, []);
    byUser.get(a.user_id).push(a);
  }
  const spx = S.assets.get("SPX");
  const rowsS = [], rowsB = [];
  for (const p of players) {
    const acts = byUser.get(p.id) || [];
    const sa = acts.filter((a) => a.game === "stocks");
    const ba = acts.filter((a) => a.game === "bets");
    const st = replayStocks(sa, S.assets, CONFIG.STOCKS_INITIAL);
    const pf = portfolio(st, S.assets);
    let bench = null;
    if (st.startTs != null && spx) {
      const i = firstGreater(spx.x, st.startTs);
      if (i < spx.x.length) bench = spx.c[spx.c.length - 1] / spx.c[i] - 1;
    }
    rowsS.push({
      id: p.id, nick: p.nickname, value: pf.value, ret: pf.ret, vs: bench == null ? null : pf.ret - bench,
      trades: st.orders.filter((o) => o.status === "ejecutada").length, top: pf.positions[0]?.name || null, active: sa.length > 0,
    });
    const bt = replayBets(ba, S.events, CONFIG.BETS_INITIAL, CONFIG.MAX_LEGS);
    rowsB.push({
      id: p.id, nick: p.nickname, equity: bt.equity, profit: bt.profit, roi: bt.roi, hit: bt.hitRate,
      count: bt.count, won: bt.won, lost: bt.lost, best: bt.bestWin, active: ba.length > 0,
    });
  }
  rowsS.sort((a, b) => b.value - a.value || (b.active ? 1 : 0) - (a.active ? 1 : 0));
  rowsB.sort((a, b) => b.equity - a.equity || (b.active ? 1 : 0) - (a.active ? 1 : 0));
  return { at: Date.now(), rowsS, rowsB };
}

const MEDAL = ["🥇", "🥈", "🥉"];

function pos(i) {
  return `<td class="rank-pos">${i < 3 ? `<span class="medal">${MEDAL[i]}</span>` : i + 1}</td>`;
}

function draw(root, ctx, data) {
  const me = ctx.S.store.user?.id;
  const nick = (r) => `<b>${esc(r.nick)}</b>${r.id === me ? ' <span class="chip wait">vos</span>' : ""}${!r.active ? ' <span class="faint" style="font-size:12px">· sin jugar todavía</span>' : ""}`;
  const stocks = data.rowsS.map((r, i) => `<tr class="${r.id === me ? "me" : ""}">${pos(i)}<td>${nick(r)}</td>
      <td class="num"><b>${fmtMoney(r.value)}</b></td><td class="num ${cls(r.ret)}">${fmtPct(r.ret)}</td>
      <td class="num ${r.vs == null ? "flat" : cls(r.vs)}">${r.vs == null ? "–" : fmtPct(r.vs) + " pts"}</td>
      <td class="num">${r.trades}</td><td class="muted">${esc(r.top || "–")}</td></tr>`).join("");
  const bets = data.rowsB.map((r, i) => `<tr class="${r.id === me ? "me" : ""}">${pos(i)}<td>${nick(r)}</td>
      <td class="num"><b>${fmtMoney(r.equity)}</b></td><td class="num ${cls(r.profit)}">${fmtMoney(r.profit, { sign: true })}</td>
      <td class="num ${r.roi == null ? "flat" : cls(r.roi)}">${fmtPct(r.roi)}</td>
      <td class="num">${r.hit == null ? "–" : fmtPct(r.hit, { sign: false, decimals: 0 })}</td>
      <td class="num">${r.count}</td><td class="num">${r.best ? `${fmtOdds(r.best.odds)}` : "–"}</td></tr>`).join("");
  root.innerHTML = `
    <div class="page-h"><h1>Ranking</h1><span class="sp"></span>
      <button class="btn sm ghost" id="rk-refresh">Actualizar</button></div>
    <div class="grid-2 even" style="margin-top:0">
      <div class="panel"><div class="panel-h"><h3>Inversiones</h3><span class="sp"></span><span class="faint" style="font-size:12px">por valor de cartera</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>Jugador</th><th class="num">Cartera</th><th class="num">Rend.</th>
          <th class="num">vs S&amp;P</th><th class="num">Oper.</th><th>Mayor posición</th></tr></thead><tbody>${stocks}</tbody></table></div></div>
      <div class="panel"><div class="panel-h"><h3>Apuestas</h3><span class="sp"></span><span class="faint" style="font-size:12px">por saldo total (disponible + en juego)</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>Jugador</th><th class="num">Saldo</th><th class="num">Ganancia</th>
          <th class="num">ROI</th><th class="num">Aciertos</th><th class="num">Apuestas</th><th class="num">Mejor cuota</th></tr></thead><tbody>${bets}</tbody></table></div></div>
    </div>
    <p class="faint" style="font-size:12px;margin-top:12px">«vs S&amp;P» es la diferencia entre tu rendimiento y el del S&amp;P 500 desde tu primera orden:
      si es positiva, le estás ganando a comprar el índice y olvidarte. ROI = ganancia / total apostado en apuestas resueltas.</p>`;
  root.querySelector("#rk-refresh").addEventListener("click", () => { cache = null; ctx.rerender(); });
}

export function render(root, ctx) {
  const { S } = ctx;
  if (S.store.mode !== "online") {
    root.innerHTML = `<div class="page-h"><h1>Ranking</h1></div>
      <div class="panel"><div class="empty"><b>El ranking necesita el modo online</b>
        Ahora el juego está en modo local: cada uno juega en su navegador. Para competir con amigos hay que conectar
        Supabase (gratis), como explica el paso 3 del README. Después de eso, cada uno crea su cuenta y aparece acá.</div></div>`;
    return;
  }
  if (S.store.initError) {
    root.innerHTML = `<div class="panel"><div class="empty"><b>Sin conexión con el servidor</b>${esc(S.store.initError)}</div></div>`;
    return;
  }
  if (!S.store.user) {
    root.innerHTML = `<div class="page-h"><h1>Ranking</h1></div><div class="panel"><div class="empty"><b>Ingresá para ver el ranking</b>
      <div style="margin-top:12px"><button class="btn primary" id="rk-login">Ingresar o crear cuenta</button></div></div></div>`;
    root.querySelector("#rk-login").addEventListener("click", () => ctx.openAuth("login"));
    return;
  }
  if (cache && Date.now() - cache.at < 120000) { draw(root, ctx, cache); return; }
  root.innerHTML = `<div class="loading"><div class="spinner"></div>Calculando el ranking…</div>`;
  load(ctx).then((data) => {
    cache = data;
    if (location.hash.startsWith("#/ranking")) draw(root, ctx, data);
  }).catch((e) => {
    console.error(e);
    root.innerHTML = `<div class="banner error"><b>No se pudo cargar el ranking.</b> ${esc(errorEs(e))}</div>`;
  });
}
