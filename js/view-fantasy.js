// Pantalla del Fantasy: armar el equipo (4-4-2, máximo 2 por club, sin presupuesto),
// ver los puntos de cada fecha y los mejores jugadores.
// Los datos (jugadores y estadísticas) se cargan recién al entrar, porque pesan.

import {
  FORMATION, MAX_PER_CLUB, POS_NAME, POS_SHORT, attrsAt, countingFechas, fechaStartMs, lineupFor,
  playerFecha, replayFantasy, seasonOf, teamFecha, validateLineup,
} from "./engine-fantasy.js";
import { kickoffMs } from "./engine-bets.js";
import { LEAGUE_SHORT, logoUrl } from "./view-bets.js";
import { errorEs } from "./store.js";
import { esc, fmtDate, fmtDateTime, toast } from "./util.js";
import { closeBtn, empty, isNarrow, loading, setSheet, svg } from "./ui.js";

const SUBS = [["equipo", "Mi equipo"], ["puntos", "Puntos"], ["jugadores", "Jugadores"]];
const ROWS = ["F", "M", "D", "G"]; // de arriba hacia abajo en la cancha
const WEEK = 7 * 86400000;
const PICK_LIMIT = 80;
const TOP_LIMIT = 100;
const PICK_LEAGUES = ["arg.1", "eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.champions", "conmebol.libertadores"];
const PICK_LEAGUE_LABEL = { "uefa.champions": "Otros de Champions", "conmebol.libertadores": "Otros de Libertadores" };

// ---------------------------------------------------------------- Datos

const FD = { meta: null, at: 0, files: new Map(), pending: null, error: null, totals: null };

async function getJSON(path, bust) {
  const url = bust ? `${path}?t=${Math.floor(Date.now() / 300000)}` : `${path}?v=final`;
  const r = await fetch(url, { cache: bust ? "no-cache" : "default" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

/** Jugadores, fechas y estadísticas. Las fechas cerradas no cambian: quedan en el caché del navegador. */
export async function loadFantasy({ force = false } = {}) {
  if (!force && FD.meta && Date.now() - FD.at < 10 * 60000) return FD;
  if (FD.pending) return FD.pending;
  FD.pending = (async () => {
    const [meta, pl] = await Promise.all([getJSON("data/fantasy.json", true), getJSON("data/fantasy-players.json", true)]);
    if (!meta || !pl?.players) throw new Error("Todavía no hay datos del fantasy: el robot los genera en su próxima corrida.");
    meta.players = pl.players;
    const files = new Map();
    await Promise.all((meta.fechas || []).map(async (f) => {
      const old = FD.files.get(f.id);
      if (old && old.done && f.done) { files.set(f.id, old); return; }
      const data = await getJSON(`data/fantasy/${f.id}.json`, !f.done);
      files.set(f.id, { done: f.done, data: data || { ev: {}, st: {} } });
    }));
    FD.meta = meta;
    FD.files = files;
    FD.at = Date.now();
    FD.totals = null;
    FD.error = null;
    return FD;
  })();
  try {
    return await FD.pending;
  } finally {
    FD.pending = null;
  }
}

/** Map id de fecha -> estadísticas (para el motor). */
export function fechaData() {
  const m = new Map();
  for (const [id, f] of FD.files) m.set(id, f.data);
  return m;
}

function fd(id) {
  return FD.files.get(id)?.data || { ev: {}, st: {} };
}

/** Puntos de cada jugador sumando todas las fechas con datos (para ordenar el buscador). */
function playerTotals() {
  if (FD.totals) return FD.totals;
  const F = FD.meta;
  const tot = new Map();
  const fechas = F.fechas || [];
  const last = [...fechas].reverse().find((f) => f.n > 0);
  for (const f of fechas) {
    const st = fd(f.id).st || {};
    const s = Date.parse(f.s);
    for (const pid of Object.keys(st)) {
      const at = attrsAt(F, pid, s);
      if (!at) continue;
      const r = playerFecha(fd(f.id), pid, at.pos);
      const t = tot.get(pid) || { pts: 0, pj: 0, last: 0 };
      t.pts += r.pts;
      t.pj += r.apps.length;
      if (last && f.id === last.id) t.last = r.pts;
      tot.set(pid, t);
    }
  }
  FD.totals = { map: tot, lastId: last?.id || null };
  return FD.totals;
}

// ---------------------------------------------------------------- Estado de la pantalla

let sub = "equipo";
let draft = null; // 11 ids (o null) en el orden de FORMATION
let draftUser = null;
let slotSel = null;
let pickPos = "G";
let pickLg = "all";
let query = "";
let fechaSel = null;
let topPos = "all";
let topQuery = "";

let sheetOpen = false; // buscador de jugadores abierto como hoja (celular)
let escWired = false;

export function destroy() {}

export function leave() {
  sheetOpen = false;
  document.getElementById("view").classList.remove("has-dock");
}

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function team(S, id) {
  return S.data.football.teams[id] || { n: "?", s: "?", logo: "" };
}

function logoImg(S, tid, size = 20) {
  const t = team(S, tid);
  return t.logo ? `<img src="${esc(logoUrl(t.logo, 40))}" alt="" loading="lazy" width="${size}" height="${size}">` : `<span class="noimg"></span>`;
}

const isCup = (lg) => /^(uefa|conmebol)\./.test(lg);

/** Liga principal de cada club (la local si la tiene; si no, la copa). */
let teamLgCache = null;
function teamLeague(S) {
  if (teamLgCache && teamLgCache.src === S.data.football) return teamLgCache.map;
  const map = new Map();
  for (const e of S.events.values()) {
    for (const t of [e.h, e.a]) {
      const cur = map.get(t);
      if (!cur || (isCup(cur) && !isCup(e.lg))) map.set(t, e.lg);
    }
  }
  teamLgCache = { src: S.data.football, map };
  return map;
}

function fechaLabel(F, f, { short = false } = {}) {
  const c = countingFechas(F).find((x) => x.id === f.id);
  const name = c ? `Fecha ${c.num}` : "Fecha de prueba";
  if (short) return `${name} · ${fmtDate(Date.parse(f.s), { weekday: false })}`;
  return `${name} (${fmtDate(Date.parse(f.s), { weekday: false })} al ${fmtDate(Date.parse(f.e) - 1, { weekday: false })})`;
}

function sameIds(a, b) {
  return !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
}

function model(ctx) {
  const { S } = ctx;
  const F = FD.meta;
  const rep = replayFantasy(S.actions.filter((a) => a.game === "fantasy"), F);
  const key = S.store.user?.id || "anon";
  if (draftUser !== key || !draft) {
    draft = rep.latest ? [...rep.latest.ids] : FORMATION.map(() => null);
    draftUser = key;
    slotSel = null;
  }
  const now = Date.now();
  const curStart = fechaStartMs(now);
  const nextStart = curStart + WEEK;
  const fechas = F.fechas || [];
  const cur = fechas.find((f) => Date.parse(f.s) === curStart) || null;
  const season = seasonOf(F, rep, fechaData());
  const dirty = rep.latest ? !sameIds(draft, rep.latest.ids) : draft.some(Boolean);
  return { F, rep, now, curStart, nextStart, fechas, cur, season, dirty };
}

// ---------------------------------------------------------------- Tarjetas

function cardsHtml(ctx, M) {
  const { F, rep, cur, season, nextStart, curStart } = M;
  const last = season.last;
  const lastF = last && F.fechas.find((f) => f.id === last.id);
  let curPts = null;
  const locked = lineupFor(rep, curStart);
  if (cur && locked) curPts = teamFecha(F, fd(cur.id), locked.ids, curStart).total;
  const startCount = Date.parse(F.start);
  return `<div class="cards c4">
    <div class="stat hl"><div class="label">Puntos de la temporada</div><div class="value">${season.total}</div>
      <div class="sub">${season.played ? `en ${season.played} fecha${season.played === 1 ? "" : "s"} con equipo` : `La primera fecha arranca el ${esc(fmtDateTime(startCount))}`}</div></div>
    <div class="stat"><div class="label">Última fecha cerrada</div><div class="value">${last ? last.pts : "–"}</div>
      <div class="sub">${lastF ? esc(fechaLabel(F, lastF)) : "Todavía no cerró ninguna"}</div></div>
    <div class="stat"><div class="label">Fecha en curso</div><div class="value">${curPts == null ? "–" : curPts}</div>
      <div class="sub">${cur ? `${esc(fechaLabel(F, cur, { short: true }))} · ${locked ? `${cur.n} partido${cur.n === 1 ? "" : "s"} con datos` : "no tenías equipo al empezar"}` : ""}</div></div>
    <div class="stat"><div class="label">Próximo cierre</div><div class="value" style="font-size:18px">${esc(fmtDateTime(nextStart))}</div>
      <div class="sub">Lo que guardes ahora juega desde ahí</div></div>
  </div>`;
}

// ---------------------------------------------------------------- Mi equipo

function clubCount(S, ids, exceptIdx = null) {
  const F = FD.meta;
  const m = new Map();
  ids.forEach((pid, i) => {
    if (!pid || i === exceptIdx) return;
    const t = attrsAt(F, pid)?.team;
    if (t) m.set(t, (m.get(t) || 0) + 1);
  });
  return m;
}

function slotHtml(S, i) {
  const F = FD.meta;
  const pid = draft[i];
  const pos = FORMATION[i];
  const sel = slotSel === i;
  if (!pid) {
    return `<button class="fx-slot empty ${sel ? "sel" : ""}" data-slot="${i}"><span class="fx-badge" aria-hidden="true">+</span><span class="nm">${POS_NAME[pos]}</span></button>`;
  }
  const at = attrsAt(F, pid);
  const t = team(S, at.team);
  const tot = playerTotals().map.get(pid);
  return `<div class="fx-slot ${sel ? "sel" : ""}" data-slot="${i}" role="button" tabindex="0" title="Tocá para cambiarlo">
    <span class="fx-badge">${logoImg(S, at.team, 32)}</span><span class="nm">${esc(at.name)}</span><span class="cl">${esc(t.s || t.n)}</span>
    ${tot ? `<span class="pt" title="Puntos en las fechas con datos">${tot.pts} pts</span>` : ""}
    <button class="x-btn x" data-rm="${i}" aria-label="Sacar a ${esc(at.name)}">${svg("cerrar")}</button></div>`;
}

function pitchHtml(S) {
  return `<div class="fx-pitch"><div class="fx-lines" aria-hidden="true"><i></i><i></i></div>${ROWS.map((pos) => `<div class="fx-row">${FORMATION.map((p, i) => (p === pos ? slotHtml(S, i) : "")).join("")}</div>`).join("")}</div>`;
}

function pickerCandidates(S) {
  const F = FD.meta;
  const tl = teamLeague(S);
  const q = norm(query);
  const tot = playerTotals().map;
  const list = [];
  for (const [pid, p] of Object.entries(F.players)) {
    if (p[2] !== pickPos || p[3] === 0) continue;
    if (pickLg !== "all" && tl.get(p[1]) !== pickLg) continue;
    if (q) {
      const t = team(S, p[1]);
      if (!norm(p[0]).includes(q) && !norm(t.n).includes(q) && !norm(t.s).includes(q)) continue;
    }
    list.push({ pid, name: p[0], team: p[1], t: tot.get(pid) || { pts: 0, pj: 0, last: 0 } });
  }
  list.sort((a, b) => b.t.pts - a.t.pts || b.t.pj - a.t.pj || a.name.localeCompare(b.name));
  return list;
}

function pickerListHtml(S) {
  const all = pickerCandidates(S);
  const list = all.slice(0, PICK_LIMIT);
  const replacing = slotSel != null && FORMATION[slotSel] === pickPos ? slotSel : null;
  const clubs = clubCount(S, draft, replacing);
  const inTeam = new Set(draft.filter(Boolean));
  if (!list.length) return `<div class="empty">No hay ${POS_NAME[pickPos].toLowerCase()}s con esa búsqueda.</div>`;
  const rows = list.map((x) => {
    const t = team(S, x.team);
    const full = (clubs.get(x.team) || 0) >= MAX_PER_CLUB;
    const has = inTeam.has(x.pid);
    const why = has ? "En tu equipo" : full ? `Ya tenés ${MAX_PER_CLUB} de ${t.s || t.n}` : "";
    return `<button class="fx-pick" data-pick="${esc(x.pid)}" ${why ? "disabled" : ""} title="${esc(why || "Agregar a tu equipo")}">
      ${logoImg(S, x.team, 22)}<span class="who"><b>${esc(x.name)}</b><span>${esc(t.s || t.n)}${why ? ` · ${esc(why)}` : ""}</span></span>
      <span class="pts"><b>${x.t.pts}</b><span>${x.t.pj ? `${x.t.pj} PJ` : "pts"}</span></span></button>`;
  }).join("");
  return rows + (all.length > PICK_LIMIT ? `<div class="faint fx-more">Mostrando ${PICK_LIMIT} de ${all.length}. Buscá por nombre o club para encontrar al resto.</div>` : "");
}

function pickerHtml(S) {
  const posSeg = ["G", "D", "M", "F"].map((p) => `<button data-ppos="${p}" class="${pickPos === p ? "active" : ""}">${POS_SHORT[p]}</button>`).join("");
  const lgOpts = [`<option value="all">Todas las ligas</option>`, ...PICK_LEAGUES.map((id) =>
    `<option value="${id}" ${pickLg === id ? "selected" : ""}>${esc(PICK_LEAGUE_LABEL[id] || LEAGUE_SHORT[id])}</option>`)].join("");
  const title = slotSel != null && draft[slotSel] ? `Cambiar a ${esc(attrsAt(FD.meta, draft[slotSel]).name)}` : `Elegí ${pickPos === "G" ? "un arquero" : `un ${POS_NAME[pickPos].toLowerCase()}`}`;
  return `<div class="panel-h"><h3>${title}</h3><span class="chip">${draft.filter(Boolean).length}/11</span>${closeBtn("Cerrar el buscador")}</div>
    <div class="panel-b fx-search">
      <input id="fx-q" type="search" placeholder="Buscar jugador o club" value="${esc(query)}" autocomplete="off">
      <div class="fx-search-row"><div class="seg" id="fx-ppos">${posSeg}</div><select id="fx-lg" aria-label="Liga">${lgOpts}</select></div>
    </div>
    <div class="fx-list" id="fx-list">${pickerListHtml(S)}</div>
    <div class="tk-note" style="padding:10px 16px">Ordenados por puntos sumados en las fechas con datos. Sin presupuesto: elegí a quien quieras, con un máximo de ${MAX_PER_CLUB} por club.</div>`;
}

function equipoHtml(ctx, M) {
  const { S } = ctx;
  const { F, rep, curStart, nextStart, cur, dirty } = M;
  const filled = draft.filter(Boolean).length;
  const err = filled === 11 ? validateLineup(F, draft) : "";
  const clubs = clubCount(S, draft);
  const maxClub = Math.max(0, ...clubs.values());
  const locked = lineupFor(rep, curStart);
  const prueba = cur?.prueba;
  const startCount = Date.parse(F.start);
  const can = ctx.canPlay();
  const saveBtn = !can
    ? `<button class="btn primary" data-act="login">Ingresá para guardar tu equipo</button>`
    : `<button class="btn primary" id="fx-save" ${filled === 11 && !err && dirty ? "" : "disabled"}>Guardar equipo</button>`;
  const note = [
    prueba
      ? `<b>Esta semana es de prueba</b>: no cuenta para el ranking. La primera fecha que cuenta empieza el <b>${esc(fmtDateTime(startCount))}</b>.`
      : cur ? `<b>${esc(fechaLabel(F, cur))}</b> en juego: ${locked ? `la juega el equipo que tenías guardado el ${esc(fmtDateTime(curStart))}` : "no tenías equipo cuando empezó, así que sumás desde la próxima"}.` : "",
    `Lo que guardes ahora juega desde el <b>${esc(fmtDateTime(nextStart))}</b>.`,
  ].filter(Boolean).join(" ");
  return `<div class="grid-bets">
    <div>
      <div class="panel">
        <div class="panel-h"><h3>Mi equipo</h3><span class="chip ${filled === 11 ? "ok" : ""}">${filled}/11</span>
          <span class="chip ${maxClub > MAX_PER_CLUB ? "bad" : ""}" title="Máximo ${MAX_PER_CLUB} jugadores por club">Máx. ${MAX_PER_CLUB} por club</span>
          ${dirty ? `<span class="chip wait">Cambios sin guardar</span>` : rep.latest ? `<span class="chip">Guardado ${esc(fmtDateTime(rep.latest.ts))}</span>` : ""}
          <span class="sp"></span>
          ${dirty && rep.latest ? `<button class="btn sm ghost" id="fx-undo">Deshacer cambios</button>` : ""}
          ${filled ? `<button class="btn sm ghost" id="fx-clear">Vaciar</button>` : ""}</div>
        ${pitchHtml(S)}
        <div class="panel-b fx-foot">
          <div class="muted" style="font-size:13px">${err ? `<span class="down">${esc(err)}</span>` : filled < 11 ? `Te faltan ${11 - filled} jugador${11 - filled === 1 ? "" : "es"}. Tocá un puesto vacío.` : dirty ? "¡Listo! Guardalo para que juegue." : "Tu equipo está guardado."}</div>
          <span class="sp"></span>${saveBtn}
        </div>
      </div>
      <div class="banner" style="margin:12px 0 0">${note}</div>
    </div>
    <div class="panel slip sheet" id="fx-picker">${pickerHtml(S)}</div>
  </div>
  <div class="sheet-back" id="fx-back"></div>
  <div class="dock ${can && dirty && filled ? "" : "off"}">
    <div class="txt"><b>${filled}/11 en la cancha</b><span>${err ? esc(err) : filled < 11 ? `Te faltan ${11 - filled}` : "Cambios sin guardar"}</span></div>
    ${filled === 11 && !err ? `<button class="btn primary" data-fx-save>Guardar equipo</button>` : `<button class="btn primary" data-fx-next>Elegir jugador</button>`}
  </div>`;
}

function putPlayer(ctx, pid, { quiet = false } = {}) {
  const { S } = ctx;
  const F = FD.meta;
  const at = attrsAt(F, pid);
  if (!at) return false;
  if (draft.includes(pid)) { if (!quiet) toast(`${at.name} ya está en tu equipo.`, "err"); return false; }
  let idx = slotSel != null && FORMATION[slotSel] === at.pos ? slotSel : draft.findIndex((x, i) => !x && FORMATION[i] === at.pos);
  if (idx < 0) {
    toast(`Ya tenés los ${FORMATION.filter((p) => p === at.pos).length} ${POS_NAME[at.pos].toLowerCase()}${at.pos === "G" ? "" : "es"}: tocá uno en la cancha para cambiarlo.`, "err");
    return false;
  }
  const clubs = clubCount(S, draft, idx);
  if ((clubs.get(at.team) || 0) >= MAX_PER_CLUB) {
    toast(`Ya tenés ${MAX_PER_CLUB} jugadores de ${team(S, at.team).n}.`, "err");
    return false;
  }
  draft[idx] = pid;
  // Pasar al siguiente puesto vacío para armar rápido
  const next = draft.findIndex((x) => !x);
  slotSel = next >= 0 ? next : null;
  if (next >= 0) pickPos = FORMATION[next];
  return true;
}

function wireEquipo(root, ctx) {
  const { S } = ctx;
  root.querySelectorAll("div[data-slot]").forEach((el) => el.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target === el) { e.preventDefault(); el.click(); }
  }));
  root.querySelectorAll("[data-slot]").forEach((el) => el.addEventListener("click", (e) => {
    if (e.target.closest("[data-rm]")) return;
    const i = Number(el.dataset.slot);
    slotSel = slotSel === i ? null : i;
    if (slotSel != null) pickPos = FORMATION[i];
    sheetOpen = isNarrow() && slotSel != null;
    ctx.rerender();
    if (sheetOpen) document.querySelector("#fx-picker [data-sheet-close]")?.focus();
  }));
  root.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
    const i = Number(b.dataset.rm);
    draft[i] = null;
    slotSel = i;
    pickPos = FORMATION[i];
    ctx.rerender();
  }));
  root.querySelectorAll("#fx-ppos [data-ppos]").forEach((b) => b.addEventListener("click", () => {
    pickPos = b.dataset.ppos;
    if (slotSel != null && FORMATION[slotSel] !== pickPos) slotSel = null;
    ctx.rerender();
  }));
  root.querySelector("#fx-lg")?.addEventListener("change", (e) => { pickLg = e.target.value; refreshList(root, S); });
  const q = root.querySelector("#fx-q");
  q?.addEventListener("input", () => { query = q.value; refreshList(root, S); });
  wirePicks(root, ctx);
  root.querySelector("#fx-undo")?.addEventListener("click", () => { draft = null; ctx.rerender(); });
  root.querySelector("#fx-clear")?.addEventListener("click", () => { draft = FORMATION.map(() => null); slotSel = 0; pickPos = "G"; ctx.rerender(); });

  // El buscador como hoja (celular)
  const close = () => {
    sheetOpen = false;
    setSheet(root.querySelector("#fx-picker"), root.querySelector("#fx-back"), false);
  };
  setSheet(root.querySelector("#fx-picker"), root.querySelector("#fx-back"), sheetOpen);
  root.querySelector("#fx-picker [data-sheet-close]")?.addEventListener("click", close);
  root.querySelector("#fx-back")?.addEventListener("click", close);
  root.querySelector("[data-fx-next]")?.addEventListener("click", () => {
    const next = draft.findIndex((x) => !x);
    if (next < 0) return root.querySelector("#fx-picker")?.scrollIntoView();
    slotSel = next;
    pickPos = FORMATION[next];
    sheetOpen = true;
    ctx.rerender();
  });
  root.querySelector("[data-fx-save]")?.addEventListener("click", () => root.querySelector("#fx-save")?.click());
  if (!escWired) {
    escWired = true;
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !sheetOpen) return;
      sheetOpen = false;
      setSheet(document.getElementById("fx-picker"), document.getElementById("fx-back"), false);
    });
  }
  root.querySelector('[data-act="login"]')?.addEventListener("click", () => ctx.openAuth("login"));
  root.querySelector("#fx-save")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const err = validateLineup(FD.meta, draft);
    if (err) return toast(err, "err");
    btn.disabled = true;
    try {
      await ctx.act("fantasy", "team", { p: [...draft] });
      draft = null; // se vuelve a armar desde lo guardado
      toast(`Equipo guardado. Juega desde el ${fmtDateTime(fechaStartMs(Date.now()) + WEEK)}.`, "ok");
      ctx.rerender();
    } catch (err2) {
      toast(errorEs(err2), "err");
      btn.disabled = false;
    }
  });
}

function refreshList(root, S) {
  const box = root.querySelector("#fx-list");
  if (!box) return;
  box.innerHTML = pickerListHtml(S);
  wirePicks(root, currentCtx);
}

let currentCtx = null;

function wirePicks(root, ctx) {
  root.querySelectorAll("#fx-list [data-pick]").forEach((b) => b.addEventListener("click", () => {
    if (!putPlayer(ctx, b.dataset.pick)) return;
    if (slotSel == null) sheetOpen = false; // equipo completo: se cierra para ver la cancha
    ctx.rerender();
  }));
}

// ---------------------------------------------------------------- Puntos

function fechaChips(F, current, attr) {
  return `<div class="chips">${[...F.fechas].reverse().map((f) =>
    `<button class="chip-btn ${current === f.id ? "active" : ""}" data-${attr}="${esc(f.id)}">${esc(fechaLabel(F, f, { short: true }))}${
      f.done ? "" : ` <span class="faint">en curso</span>`}</button>`).join("")}</div>`;
}

function clubEvents(S, tid, s, e) {
  const out = [];
  for (const ev of S.events.values()) {
    if (ev.h !== tid && ev.a !== tid) continue;
    const k = kickoffMs(ev);
    if (k >= s && k < e) out.push(ev);
  }
  return out.sort((a, b) => kickoffMs(a) - kickoffMs(b));
}

function vsTxt(S, ev, tid) {
  const home = ev.h === tid;
  const rival = team(S, home ? ev.a : ev.h);
  const score = ev.hs != null && ev.res && ev.res.r !== "V" ? ` ${home ? ev.hs : ev.as}-${home ? ev.as : ev.hs}` : "";
  return `${home ? "vs" : "en"} ${rival.s || rival.n}${score}`;
}

function partsHtml(parts) {
  return parts.map((p) => `<span class="fx-part ${p.pts > 0 ? "up" : "down"}" title="${esc(p.label)}">${esc(p.label)}${p.n > 1 && !/^Jugó/.test(p.label) ? ` ×${p.n}` : ""} <b>${p.pts > 0 ? "+" : ""}${p.pts}</b></span>`).join("");
}

function puntosHtml(ctx, M) {
  const { S } = ctx;
  const { F, rep } = M;
  if (!fechaSel || !F.fechas.some((f) => f.id === fechaSel)) {
    const withData = [...F.fechas].reverse().find((f) => f.n > 0);
    fechaSel = (withData || F.fechas[F.fechas.length - 1])?.id || null;
  }
  const f = F.fechas.find((x) => x.id === fechaSel);
  if (!f) return `<div class="panel">${empty("lista", "Todavía no hay fechas", "Aparecen cuando el robot publica la primera.")}</div>`;
  const s = Date.parse(f.s), e = Date.parse(f.e);
  const lu = f.prueba ? rep.latest : lineupFor(rep, s);
  let body;
  if (!lu) {
    body = empty("camiseta", f.prueba ? "Todavía no guardaste un equipo" : "No tenías equipo cuando empezó esta fecha",
      "Armalo en «Mi equipo»: juega desde la fecha siguiente a cuando lo guardes.", `<a class="btn primary" href="#/fantasy/equipo">Ir a Mi equipo</a>`);
  } else {
    const data = fd(f.id);
    const res = teamFecha(F, data, lu.ids, s);
    const rows = res.players.map((p) => {
      const evs = clubEvents(S, p.team, s, e);
      const shown = new Set();
      const lines = [];
      for (const ev of evs) {
        const app = p.apps.find((a) => a.e === ev.id);
        shown.add(ev.id);
        if (app) lines.push(`<div class="fx-app"><span class="muted">${esc(vsTxt(S, ev, p.team))} · ${app.min}'</span>${partsHtml(app.parts)}</div>`);
        else if (data.ev?.[ev.id]) lines.push(`<div class="fx-app faint">${esc(vsTxt(S, ev, p.team))} · no jugó</div>`);
        else if (!ev.res) lines.push(`<div class="fx-app faint">${esc(vsTxt(S, ev, p.team))} · juega el ${esc(fmtDateTime(kickoffMs(ev)))}</div>`);
        else lines.push(`<div class="fx-app faint">${esc(vsTxt(S, ev, p.team))} · esperando las estadísticas</div>`);
      }
      for (const app of p.apps) {
        if (!shown.has(app.e)) lines.push(`<div class="fx-app"><span class="muted">${app.min}'</span>${partsHtml(app.parts)}</div>`);
      }
      if (!lines.length) lines.push(`<div class="fx-app faint">Su club no juega en esta fecha</div>`);
      return `<tr><td><span class="fx-pos ${p.pos}">${POS_SHORT[p.pos]}</span></td>
        <td><div class="team">${logoImg(S, p.team)}<span class="tn">${esc(p.name)}</span></div></td>
        <td class="fx-apps">${lines.join("")}</td><td class="num"><b class="fx-total">${p.pts}</b></td></tr>`;
    }).join("");
    body = `<div class="tbl-wrap"><table class="tbl fx-tbl"><thead><tr><th>Pos</th><th>Jugador</th><th>Partidos de la fecha</th><th class="num">Pts</th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td colspan="3"><b>Total del equipo</b></td><td class="num"><b class="fx-total">${res.total}</b></td></tr></tfoot></table></div>`;
    if (f.prueba) body = `<div class="banner" style="margin:12px 16px 0">Fecha de prueba: así le iría a tu equipo actual. No cuenta para el ranking.</div>${body}`;
  }
  const status = f.done ? "Fecha cerrada" : `En curso · ${f.n} partido${f.n === 1 ? "" : "s"} con estadísticas${f.pend ? ` · faltan ${f.pend}` : ""}`;
  return `<div class="filters">${fechaChips(F, fechaSel, "fsel")}</div>
    <div class="panel"><div class="panel-h"><h3>${esc(fechaLabel(F, f))}</h3><span class="sp"></span><span class="faint" style="font-size:12px">${esc(status)}</span></div>
      ${lu && !f.prueba ? `<div class="panel-b faint" style="font-size:12px;padding-bottom:0">Juega el equipo guardado el ${esc(fmtDateTime(lu.ts))}.</div>` : ""}
      ${body}</div>
    <p class="faint" style="font-size:12px">Los puntos se actualizan cuando el robot lee las estadísticas, unas horas después de cada partido.</p>`;
}

// ---------------------------------------------------------------- Jugadores

function jugadoresHtml(ctx, M) {
  const { S } = ctx;
  const { F } = M;
  if (!fechaSel || !F.fechas.some((f) => f.id === fechaSel)) {
    const withData = [...F.fechas].reverse().find((f) => f.n > 0);
    fechaSel = (withData || F.fechas[F.fechas.length - 1])?.id || null;
  }
  const f = F.fechas.find((x) => x.id === fechaSel);
  if (!f) return `<div class="panel">${empty("lista", "Todavía no hay fechas", "Aparecen cuando el robot publica la primera.")}</div>`;
  const s = Date.parse(f.s);
  const data = fd(f.id);
  const q = norm(topQuery);
  const inTeam = new Set(draft.filter(Boolean));
  const list = [];
  for (const pid of Object.keys(data.st || {})) {
    const at = attrsAt(F, pid, s);
    if (!at || (topPos !== "all" && at.pos !== topPos)) continue;
    if (q) {
      const t = team(S, at.team);
      if (!norm(at.name).includes(q) && !norm(t.n).includes(q)) continue;
    }
    const r = playerFecha(data, pid, at.pos);
    const raw = data.st[pid];
    list.push({ ...at, pts: r.pts, pj: raw.length, min: raw.reduce((a, x) => a + x[1], 0), g: raw.reduce((a, x) => a + x[2], 0), a: raw.reduce((a, x) => a + x[3], 0) });
  }
  list.sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
  const rows = list.slice(0, TOP_LIMIT).map((p, i) => {
    const cur = attrsAt(F, p.pid);
    const canAdd = cur && cur.active && !inTeam.has(p.pid);
    return `<tr><td class="num faint">${i + 1}</td>
      <td><div class="team">${logoImg(S, p.team)}<span class="tn">${esc(p.name)}</span></div>
        <span class="row-sub">${p.pj} PJ · ${p.min}'${p.g ? ` · ${p.g} G` : ""}${p.a ? ` · ${p.a} A` : ""}</span></td>
      <td><span class="fx-pos ${p.pos}">${POS_SHORT[p.pos]}</span></td>
      <td class="num wide">${p.pj}</td><td class="num wide">${p.min}'</td><td class="num wide">${p.g || ""}</td><td class="num wide">${p.a || ""}</td>
      <td class="num"><b class="fx-total">${p.pts}</b></td>
      <td>${inTeam.has(p.pid) ? `<span class="chip ok">En tu equipo</span>` : canAdd ? `<button class="btn sm ghost" data-add="${esc(p.pid)}">Elegir</button>` : ""}</td></tr>`;
  }).join("");
  const posSeg = [["all", "Todos"], ["G", "ARQ"], ["D", "DEF"], ["M", "VOL"], ["F", "DEL"]].map(([k, l]) =>
    `<button data-tpos="${k}" class="${topPos === k ? "active" : ""}">${l}</button>`).join("");
  return `<div class="filters">${fechaChips(F, fechaSel, "fsel")}</div>
    <div class="filters"><div class="seg" id="fx-tpos">${posSeg}</div>
      <input id="fx-tq" type="search" class="fx-input" placeholder="Buscar jugador o club" value="${esc(topQuery)}" autocomplete="off"></div>
    <div class="panel"><div class="panel-h"><h3>Los que más sumaron · ${esc(fechaLabel(F, f))}</h3></div>
      ${list.length ? `<div class="tbl-wrap"><table class="tbl jug-tbl"><thead><tr><th class="num">#</th><th>Jugador</th><th>Pos</th>
        <th class="num wide">PJ</th><th class="num wide">Min</th><th class="num wide">G</th><th class="num wide">A</th><th class="num">Pts</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : empty("curva", "Todavía no hay estadísticas en esta fecha", "Aparecen unas horas después de cada partido.")}</div>`;
}

// ---------------------------------------------------------------- Render

export function render(root, ctx, args) {
  currentCtx = ctx;
  if (args[0] && SUBS.some(([k]) => k === args[0])) sub = args[0];
  if (!FD.meta) {
    root.innerHTML = FD.error
      ? `<div class="page-h"><h1>Fantasy</h1></div><div class="banner error" style="margin:0"><b>No se pudieron cargar los datos del fantasy.</b> ${esc(FD.error)}<br>
          <button class="btn primary" type="button" id="fx-retry">Reintentar</button></div>`
      : loading("Cargando jugadores y estadísticas…");
    root.querySelector("#fx-retry")?.addEventListener("click", () => { FD.error = null; ctx.rerender(); });
    if (!FD.error) {
      loadFantasy().then(() => {
        if (location.hash.startsWith("#/fantasy")) ctx.rerender();
      }).catch((e) => {
        console.error(e);
        FD.error = errorEs(e);
        if (location.hash.startsWith("#/fantasy")) ctx.rerender();
      });
    }
    return;
  }
  if (Date.now() - FD.at > 10 * 60000) loadFantasy({ force: true }).then(() => location.hash.startsWith("#/fantasy") && ctx.rerender()).catch(console.warn);

  const M = model(ctx);
  const content = sub === "puntos" ? puntosHtml(ctx, M) : sub === "jugadores" ? jugadoresHtml(ctx, M) : equipoHtml(ctx, M);
  root.innerHTML = `
    <div class="page-h"><h1>Fantasy</h1><span class="sp"></span>
      <span class="data-age">Estadísticas al ${esc(fmtDateTime(Date.parse(M.F.updated)))} · ${Object.keys(M.F.players).length.toLocaleString("es-AR")} jugadores de 8 competiciones</span></div>
    ${cardsHtml(ctx, M)}
    <nav class="subtabs">${SUBS.map(([k, l]) => `<a href="#/fantasy/${k}" class="${sub === k ? "active" : ""}">${l}${k === "equipo" && M.dirty ? ` <span class="count" title="Cambios sin guardar">!</span>` : ""}</a>`).join("")}</nav>
    <div id="fx-content">${content}</div>`;

  root.classList.toggle("has-dock", sub === "equipo" && !!root.querySelector(".dock:not(.off)"));
  if (sub === "equipo") wireEquipo(root, ctx);
  else sheetOpen = false;
  root.querySelectorAll("[data-fsel]").forEach((b) => b.addEventListener("click", () => { fechaSel = b.dataset.fsel; ctx.rerender(); }));
  root.querySelectorAll("#fx-tpos [data-tpos]").forEach((b) => b.addEventListener("click", () => { topPos = b.dataset.tpos; ctx.rerender(); }));
  const tq = root.querySelector("#fx-tq");
  if (tq) {
    let timer = null;
    tq.addEventListener("input", () => {
      topQuery = tq.value;
      clearTimeout(timer);
      timer = setTimeout(() => {
        ctx.rerender();
        const again = document.getElementById("fx-tq");
        again?.focus();
        again?.setSelectionRange(again.value.length, again.value.length);
      }, 250);
    });
  }
  root.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => {
    slotSel = null;
    if (putPlayer(ctx, b.dataset.add)) {
      toast(`${attrsAt(FD.meta, b.dataset.add).name} agregado. Acordate de guardar el equipo en «Mi equipo».`, "ok");
      ctx.rerender();
    }
  }));
}
