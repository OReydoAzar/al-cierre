// Ranking por grupos privados (solo en modo online). Alguien crea un grupo, comparte el
// código, y compiten solo los que lo pusieron. Recalcula a todos con las mismas reglas.

import { CONFIG } from "./config.js";
import { benchReturn, portfolio, replayStocks } from "./engine-stocks.js";
import { replayBets } from "./engine-bets.js";
import { errorEs } from "./store.js";
import { cls, esc, fmtMoney, fmtOdds, fmtPct, toast } from "./util.js";

const LS_GROUP = "alcierre.group";
const TTL = 120000;

let groupsCache = null; // { user, at, list }
const rankCache = new Map(); // id de grupo -> { at, rowsS, rowsB }

export function destroy() {}

function invalidate() {
  groupsCache = null;
  rankCache.clear();
}

function cleanCode(s) {
  return String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

async function loadGroups(S) {
  const uid = S.store.user?.id;
  if (groupsCache && groupsCache.user === uid && Date.now() - groupsCache.at < TTL) return groupsCache.list;
  const list = await S.store.myGroups();
  groupsCache = { user: uid, at: Date.now(), list };
  return list;
}

async function loadRanking(ctx, g) {
  const { S } = ctx;
  const ids = g.members.map((m) => m.user_id);
  const [players, actions] = await Promise.all([S.store.players(ids), S.store.actionsOf(ids)]);
  const byUser = new Map();
  for (const a of actions) {
    if (!byUser.has(a.user_id)) byUser.set(a.user_id, []);
    byUser.get(a.user_id).push(a);
  }
  const rowsS = [], rowsB = [];
  for (const p of players) {
    const acts = byUser.get(p.id) || [];
    const sa = acts.filter((a) => a.game === "stocks");
    const ba = acts.filter((a) => a.game === "bets");
    // El ranking siempre usa las reglas de competición (al próximo cierre), sin importar el payload.
    const st = replayStocks(sa, S.assets, CONFIG.STOCKS_INITIAL, { instant: false });
    const pf = portfolio(st, S.assets);
    const bench = benchReturn(st, S.assets);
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

function inviteText(g) {
  const url = `${location.origin}${location.pathname}#/ranking/unirse/${g.code}`;
  return `Sumate a mi grupo "${g.name}" en Al Cierre: ${url} (código ${g.code})`;
}

async function copyText(ctx, text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Invitación copiada: pegala en el chat con tus amigos.", "ok");
  } catch {
    ctx.modal("Invitación", `<p class="muted" style="margin-top:0">Copiá este texto y mandáselo a tus amigos:</p>
      <textarea readonly rows="4" style="width:100%;font:inherit">${esc(text)}</textarea>`, (el) => el.querySelector("textarea").select());
  }
}

// ------------------------------------------------------------------ Crear / unirse

function formsHtml(prefill = "") {
  return `<div class="grid-2 even" style="margin-top:0">
    <div class="panel"><div class="panel-h"><h3>Unirme con un código</h3></div><div class="panel-b">
      <form data-form="join">
        <div class="field"><label for="g-code">Código que te pasó un amigo</label>
          <input id="g-code" class="code-input" type="text" maxlength="16" autocomplete="off" placeholder="Ej: 7F3A9C21" value="${esc(prefill)}"></div>
        <div class="form-msg" data-msg></div>
        <button class="btn primary block" type="submit">Unirme al grupo</button>
      </form></div></div>
    <div class="panel"><div class="panel-h"><h3>Crear un grupo</h3></div><div class="panel-b">
      <form data-form="create">
        <div class="field"><label for="g-name">Nombre del grupo</label>
          <input id="g-name" type="text" maxlength="40" autocomplete="off" placeholder="Ej: Los del fútbol de los jueves"></div>
        <div class="form-msg" data-msg></div>
        <button class="btn block" type="submit">Crear y obtener el código</button>
      </form></div></div>
  </div>`;
}

function wireForms(el, ctx, onDone) {
  const { S } = ctx;
  el.querySelectorAll("form[data-form]").forEach((f) => f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = f.querySelector("[data-msg]");
    const btn = f.querySelector('button[type="submit"]');
    const isJoin = f.dataset.form === "join";
    const val = f.querySelector("input").value;
    msg.className = "form-msg";
    if (isJoin && !cleanCode(val)) { msg.className = "form-msg err"; msg.textContent = "Escribí el código."; return; }
    if (!isJoin && val.trim().length < 2) { msg.className = "form-msg err"; msg.textContent = "Ponele un nombre de al menos 2 letras."; return; }
    btn.disabled = true;
    msg.textContent = "Un momento…";
    try {
      const g = isJoin ? await S.store.joinGroup(cleanCode(val)) : await S.store.createGroup(val.trim());
      invalidate();
      localStorage.setItem(LS_GROUP, g.id);
      toast(isJoin ? `¡Listo! Ya estás en "${g.name}".` : `Grupo creado. Pasales el código ${g.code} a tus amigos.`, "ok");
      onDone();
    } catch (err) {
      msg.className = "form-msg err";
      msg.textContent = errorEs(err);
      btn.disabled = false;
    }
  }));
}

function goRanking(ctx) {
  if (location.hash.replace(/\/$/, "") === "#/ranking") ctx.rerender();
  else location.hash = "#/ranking";
}

function drawNoGroups(root, ctx, prefill) {
  root.innerHTML = `<div class="page-h"><h1>Ranking</h1></div>
    <div class="banner" style="margin:0 0 16px"><b>El ranking es privado.</b> Solo compiten entre sí los que ponen el mismo código de grupo.
      Creá un grupo y pasales el código a tus amigos, o sumate al de alguien. Podés estar en varios grupos.</div>
    ${formsHtml(prefill)}`;
  wireForms(root, ctx, () => goRanking(ctx));
  root.querySelector(prefill ? "#g-code" : "#g-name")?.focus();
}

// ------------------------------------------------------------------ Ranking del grupo

function tablesHtml(ctx, data) {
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
  return `<div class="grid-2 even">
      <div class="panel"><div class="panel-h"><h3>Inversiones</h3><span class="sp"></span><span class="faint" style="font-size:12px">por valor de cartera</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>Jugador</th><th class="num">Cartera</th><th class="num">Rend.</th>
          <th class="num">vs S&amp;P</th><th class="num">Oper.</th><th>Mayor posición</th></tr></thead><tbody>${stocks}</tbody></table></div></div>
      <div class="panel"><div class="panel-h"><h3>Apuestas</h3><span class="sp"></span><span class="faint" style="font-size:12px">por saldo total (disponible + en juego)</span></div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>Jugador</th><th class="num">Saldo</th><th class="num">Ganancia</th>
          <th class="num">ROI</th><th class="num">Aciertos</th><th class="num">Apuestas</th><th class="num">Mejor cuota</th></tr></thead><tbody>${bets}</tbody></table></div></div>
    </div>
    <p class="faint" style="font-size:12px;margin-top:12px">«vs S&amp;P» es la diferencia entre tu rendimiento y el del S&amp;P 500 desde tu primera operación:
      si es positiva, le estás ganando a comprar el índice y olvidarte. ROI = ganancia / total apostado en apuestas resueltas.</p>`;
}

function drawGroup(root, ctx, groups, g) {
  const n = g.members.length;
  root.innerHTML = `
    <div class="page-h"><h1>Ranking</h1><span class="sp"></span>
      ${groups.length > 1 ? `<div class="seg" id="rk-groups">${groups.map((x) =>
        `<button data-g="${esc(x.id)}" class="${x.id === g.id ? "active" : ""}">${esc(x.name)}</button>`).join("")}</div>` : ""}
      <button class="btn sm ghost" id="rk-refresh">Actualizar</button></div>
    <div class="panel" style="margin-bottom:16px"><div class="panel-b group-bar">
      <div><div class="k">Grupo</div><div class="v">${esc(g.name)}</div>
        <div class="faint" style="font-size:12px">${n} ${n === 1 ? "jugador: invitá a tus amigos" : "jugadores"}</div></div>
      <div><div class="k">Código</div><div class="group-code">${esc(g.code)}</div></div>
      <span class="sp"></span>
      <div class="acts">
        <button class="btn sm primary" id="rk-invite">Copiar invitación</button>
        <button class="btn sm ghost" id="rk-more">Crear o unirme a otro grupo</button>
        <button class="btn sm ghost" id="rk-leave">Salir del grupo</button>
      </div>
    </div></div>
    <div id="rk-body"><div class="loading"><div class="spinner"></div>Calculando el ranking…</div></div>`;

  root.querySelector("#rk-groups")?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-g]"); if (!b) return;
    localStorage.setItem(LS_GROUP, b.dataset.g);
    ctx.rerender();
  });
  root.querySelector("#rk-refresh").addEventListener("click", () => { invalidate(); ctx.rerender(); });
  root.querySelector("#rk-invite").addEventListener("click", () => copyText(ctx, inviteText(g)));
  root.querySelector("#rk-more").addEventListener("click", () => {
    ctx.modal("Otro grupo", formsHtml(), (el, close) => wireForms(el, ctx, () => { close(); goRanking(ctx); }));
  });
  root.querySelector("#rk-leave").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (!confirm(`¿Salir del grupo "${g.name}"? Tus inversiones y apuestas no se borran; solo dejás de aparecer en este ranking.`)) return;
    btn.disabled = true;
    try {
      await ctx.S.store.leaveGroup(g.id);
      invalidate();
      localStorage.removeItem(LS_GROUP);
      toast(`Saliste de "${g.name}".`, "ok");
      ctx.rerender();
    } catch (err) {
      toast(errorEs(err), "err");
      btn.disabled = false;
    }
  });

  const body = root.querySelector("#rk-body");
  const show = (data) => { body.innerHTML = tablesHtml(ctx, data); };
  const hit = rankCache.get(g.id);
  if (hit && Date.now() - hit.at < TTL) { show(hit); return; }
  loadRanking(ctx, g).then((data) => {
    rankCache.set(g.id, data);
    if (location.hash.startsWith("#/ranking") && root.contains(body)) show(data);
  }).catch((e) => {
    console.error(e);
    body.innerHTML = `<div class="banner error"><b>No se pudo cargar el ranking.</b> ${esc(errorEs(e))}</div>`;
  });
}

// ------------------------------------------------------------------ Render

export function render(root, ctx, args = []) {
  const { S } = ctx;
  const invite = args[0] === "unirse" ? cleanCode(args[1]) : "";
  if (S.store.mode !== "online") {
    root.innerHTML = `<div class="page-h"><h1>Ranking</h1></div>
      <div class="panel"><div class="empty"><b>El ranking necesita el modo online</b>
        Ahora el juego está en modo local: cada uno juega en su navegador. Para competir con amigos hay que conectar
        Supabase (gratis), como explica el paso 3 del README. Después, cada uno crea su cuenta y se suma a un grupo con un código.</div></div>`;
    return;
  }
  if (S.store.initError) {
    root.innerHTML = `<div class="panel"><div class="empty"><b>Sin conexión con el servidor</b>${esc(S.store.initError)}</div></div>`;
    return;
  }
  if (!S.store.user) {
    root.innerHTML = `<div class="page-h"><h1>Ranking</h1></div><div class="panel"><div class="empty">
      <b>${invite ? `Te invitaron a un grupo (código ${esc(invite)})` : "Ingresá para ver el ranking"}</b>
      ${invite ? "Ingresá o creá tu cuenta, y después confirmá que querés sumarte." : "El ranking es privado: solo compiten los amigos que comparten un código de grupo."}
      <div style="margin-top:12px"><button class="btn primary" id="rk-login">Ingresar o crear cuenta</button></div></div></div>`;
    root.querySelector("#rk-login").addEventListener("click", () => ctx.openAuth(invite ? "signup" : "login"));
    return;
  }
  root.innerHTML = `<div class="loading"><div class="spinner"></div>Buscando tus grupos…</div>`;
  loadGroups(S).then((groups) => {
    if (!location.hash.startsWith("#/ranking")) return;
    const invited = invite && groups.find((x) => x.code === invite);
    if (invited) {
      // Ya estaba en ese grupo: mostrarlo.
      localStorage.setItem(LS_GROUP, invited.id);
      history.replaceState(null, "", "#/ranking");
    } else if (invite) {
      // Unirse es una decisión del jugador: se confirma con el botón.
      drawNoGroups(root, ctx, invite);
      root.querySelector(".banner").innerHTML = `<b>Te invitaron a un grupo.</b> Si querés competir con ellos, tocá <b>Unirme al grupo</b>.
        Solo vas a ver y competir con los que tienen este código.`;
      return;
    }
    if (!groups.length) { drawNoGroups(root, ctx, ""); return; }
    const want = localStorage.getItem(LS_GROUP);
    const g = groups.find((x) => x.id === want) || groups[0];
    drawGroup(root, ctx, groups, g);
  }).catch((e) => {
    console.error(e);
    root.innerHTML = `<div class="banner error"><b>No se pudieron cargar tus grupos.</b> ${esc(errorEs(e))}</div>`;
  });
}
