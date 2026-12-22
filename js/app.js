import { CONFIG } from "./config.js";
import { createStore, errorEs } from "./store.js";
import { indexPrices, replayStocks } from "./engine-stocks.js";
import { indexEvents, replayBets } from "./engine-bets.js";
import { esc, fmtDateTime, h, toast } from "./util.js";
import { svg } from "./ui.js";
import * as Stocks from "./view-stocks.js";
import * as Bets from "./view-bets.js";
import * as Fantasy from "./view-fantasy.js";
import * as Ranking from "./view-ranking.js";
import * as Rules from "./view-rules.js";

const VIEWS = { inversiones: Stocks, apuestas: Bets, fantasy: Fantasy, ranking: Ranking, reglas: Rules };

const S = {
  data: null, assets: null, events: null, store: null,
  actions: [], stocks: null, bets: null, loadedAt: 0,
};
let current = null;

async function loadJSON(path) {
  // GitHub Pages cachea ~10 min; el parámetro evita quedarse con datos viejos.
  const r = await fetch(`${path}?t=${Math.floor(Date.now() / 300000)}`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

async function loadData() {
  const [prices, football, standings] = await Promise.all([
    loadJSON("data/prices.json"), loadJSON("data/football.json"), loadJSON("data/standings.json"),
  ]);
  S.data = { prices, football, standings };
  S.assets = indexPrices(prices);
  S.events = indexEvents(football);
  S.loadedAt = Date.now();
}

/**
 * Modo libre (sin ranking): las compras se hacen al instante, al precio que se está viendo.
 * Con cuenta online se compite en el ranking: órdenes al próximo cierre, sin trampas.
 */
function instantStocks() {
  return S.store?.mode !== "online";
}

function recompute() {
  const mine = S.actions;
  S.stocks = replayStocks(mine.filter((a) => a.game === "stocks"), S.assets, CONFIG.STOCKS_INITIAL,
    { instant: instantStocks() });
  S.bets = replayBets(mine.filter((a) => a.game === "bets"), S.events, CONFIG.BETS_INITIAL, CONFIG.MAX_LEGS);
}

async function reloadActions() {
  try {
    S.actions = S.store.user && !S.store.initError ? await S.store.myActions() : [];
  } catch (e) {
    console.error(e);
    toast("No se pudieron leer tus jugadas: " + errorEs(e), "err");
    S.actions = [];
  }
  recompute();
}

export const ctx = {
  S,
  canPlay: () => !!S.store?.user && !S.store.initError,
  online: () => S.store?.mode === "online",
  instantStocks,
  async act(game, kind, payload) {
    if (!ctx.canPlay()) {
      openAuth();
      throw new Error("Ingresá para jugar");
    }
    const a = await S.store.addAction(game, kind, payload);
    S.actions.push(a);
    recompute();
    return a;
  },
  rerender: () => render(),
  openAuth: (mode) => openAuth(mode),
  modal,
};

// ---------------------------------------------------------------- Router

function parseRoute() {
  const parts = (location.hash || "").replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const name = VIEWS[parts[0]] ? parts[0] : "inversiones";
  return { name, args: parts.slice(1) };
}

function render() {
  const { name, args } = parseRoute();
  const root = document.getElementById("view");
  if (current && current.destroy) current.destroy();
  if (current && current !== VIEWS[name]) current.leave?.();
  current = VIEWS[name];
  document.body.classList.remove("sheet-open");
  document.querySelectorAll("#tabs a").forEach((a) => {
    a.classList.toggle("active", a.dataset.tab === name);
    if (a.dataset.tab === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  try {
    current.render(root, ctx, args);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="banner error"><b>Algo falló al mostrar esta pantalla.</b> ${esc(e.message)}</div>`;
  }
  renderChrome();
}

// ---------------------------------------------------------------- Tema claro / oscuro

function setupTheme() {
  const btn = document.getElementById("theme-btn");
  const paint = () => {
    const light = document.documentElement.dataset.theme === "light";
    btn.innerHTML = `${svg(light ? "luna" : "sol")}<span>${light ? "Oscuro" : "Claro"}</span>`;
    btn.title = light ? "Cambiar a modo oscuro" : "Cambiar a modo claro";
    btn.setAttribute("aria-label", btn.title);
    document.querySelector('meta[name="theme-color"]').content = light ? "#ffffff" : "#0a0e14";
  };
  btn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("alcierre.theme", next); } catch (e) { console.warn(e); }
    paint();
    if (S.store && S.data) render(); // los gráficos toman los colores al dibujarse
  });
  paint();
}

// ---------------------------------------------------------------- Barra, avisos

function renderChrome() {
  const box = document.getElementById("userbox");
  const st = S.store;
  // En pantallas anchas van los botones sueltos; en el celular, uno solo con la inicial que abre "Tu cuenta".
  const acct = () => `<button class="btn ghost acct" data-act="account" aria-label="Tu cuenta"><i>${esc(st.user.nickname.slice(0, 1).toUpperCase())}</i><span>${esc(st.user.nickname)}</span></button>`;
  if (st.mode === "local") {
    box.innerHTML = `<span class="who wide">Modo local · <b>${esc(st.user.nickname)}</b></span>
      <button class="btn sm ghost wide" data-act="nick">Apodo</button>${acct()}`;
  } else if (st.user) {
    box.innerHTML = `<span class="who wide">Hola, <b>${esc(st.user.nickname)}</b></span>
      <button class="btn sm ghost wide" data-act="nick">Apodo</button>
      <button class="btn sm ghost wide" data-act="logout">Salir</button>${acct()}`;
  } else {
    box.innerHTML = `<button class="btn sm primary" data-act="login">Ingresar</button>`;
  }
  box.querySelector('[data-act="login"]')?.addEventListener("click", () => openAuth("login"));
  box.querySelector('[data-act="logout"]')?.addEventListener("click", async () => {
    await st.signOut();
  });
  box.querySelector('[data-act="nick"]')?.addEventListener("click", openNick);
  box.querySelector('[data-act="account"]')?.addEventListener("click", openAccount);

  const banners = [];
  if (st.initError) {
    banners.push(`<div class="banner error"><b>No se pudo conectar con el servidor de jugadores.</b> ${esc(st.initError)} Podés mirar el mercado, pero no operar.</div>`);
  } else if (st.mode === "local") {
    banners.push(`<div class="banner"><b>Modo local:</b> tus jugadas se guardan solo en este navegador. Para jugar con amigos y tener ranking, hay que conectar Supabase (ver README, paso 3).</div>`);
  }
  const upd = Date.parse(S.data.prices.updated);
  const ageH = (Date.now() - upd) / 3600000;
  if (ageH > 36) {
    banners.push(`<div class="banner warn"><b>Ojo:</b> los datos no se actualizan desde el ${fmtDateTime(upd)}. El robot diario puede estar demorado; las órdenes y apuestas se van a resolver igual cuando vuelva.</div>`);
  }
  document.getElementById("banner").innerHTML = banners.join("");
  document.getElementById("footer-updated").textContent = ` · Datos actualizados: ${fmtDateTime(upd)} (hora argentina)`;
}

// ---------------------------------------------------------------- Modales

function modal(title, bodyHtml, onMount) {
  const root = document.getElementById("modal-root");
  const el = h(`<div class="modal-back">
    <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="panel-h"><h3>${esc(title)}</h3><button class="x-btn close" aria-label="Cerrar">×</button></div>
      <div class="panel-b">${bodyHtml}</div>
    </div></div>`);
  const close = () => { el.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  el.addEventListener("mousedown", (e) => { if (e.target === el) close(); });
  el.querySelector(".close").addEventListener("click", close);
  document.addEventListener("keydown", onKey);
  root.appendChild(el);
  onMount?.(el, close);
  el.querySelector("input")?.focus();
  return close;
}

function openAuth(mode = "login") {
  if (S.store.mode !== "online") return;
  const isSignup = mode === "signup";
  modal(isSignup ? "Crear cuenta" : "Ingresar", `
    <form id="auth-form" autocomplete="on">
      <div class="seg" style="margin-bottom:14px">
        <button type="button" data-m="login" class="${!isSignup ? "active" : ""}">Ya tengo cuenta</button>
        <button type="button" data-m="signup" class="${isSignup ? "active" : ""}">Soy nuevo</button>
      </div>
      ${isSignup ? `<div class="field"><label for="f-nick">Apodo (lo ven tus amigos en el ranking)</label>
        <input id="f-nick" type="text" maxlength="18" required placeholder="Ej: ElLobo"></div>` : ""}
      <div class="field"><label for="f-email">Email</label><input id="f-email" type="email" required autocomplete="email"></div>
      <div class="field"><label for="f-pass">Contraseña</label>
        <input id="f-pass" type="password" required minlength="6" autocomplete="${isSignup ? "new-password" : "current-password"}"></div>
      <div class="form-msg" id="f-msg"></div>
      <button class="btn primary block" type="submit">${isSignup ? "Crear cuenta y jugar" : "Ingresar"}</button>
    </form>`, (el, close) => {
    el.querySelectorAll("[data-m]").forEach((b) => b.addEventListener("click", () => { close(); openAuth(b.dataset.m); }));
    const msg = el.querySelector("#f-msg");
    el.querySelector("#auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = el.querySelector('button[type="submit"]');
      btn.disabled = true;
      msg.className = "form-msg";
      msg.textContent = "Un momento…";
      const email = el.querySelector("#f-email").value.trim();
      const pass = el.querySelector("#f-pass").value;
      try {
        if (isSignup) {
          const nick = el.querySelector("#f-nick").value.trim();
          if (nick.length < 2) throw new Error("El apodo tiene que tener al menos 2 letras.");
          const r = await S.store.signUp(email, pass, nick);
          if (r.needsConfirm) {
            msg.className = "form-msg ok";
            msg.textContent = "¡Listo! Te mandamos un email para confirmar la cuenta. Después ingresá desde acá.";
            btn.disabled = false;
            return;
          }
        } else {
          await S.store.signIn(email, pass);
        }
        close();
        toast(`¡Bienvenido, ${S.store.user?.nickname || ""}!`, "ok");
      } catch (err) {
        msg.className = "form-msg err";
        msg.textContent = errorEs(err);
        btn.disabled = false;
      }
    });
  });
}

function openAccount() {
  const st = S.store;
  const online = st.mode === "online";
  modal("Tu cuenta", `<div class="acct-list">
      <p>${online ? "Hola, " : "Modo local · "}<b>${esc(st.user.nickname)}</b></p>
      <button class="btn block" data-go="nick">Cambiar apodo</button>
      ${online ? `<button class="btn ghost block" data-go="out">Salir</button>` : ""}
    </div>`, (el, close) => {
    el.querySelector('[data-go="nick"]').addEventListener("click", () => { close(); openNick(); });
    el.querySelector('[data-go="out"]')?.addEventListener("click", async () => { close(); await st.signOut(); });
  });
}

function openNick() {
  modal("Cambiar apodo", `
    <form id="nick-form">
      <div class="field"><label for="f-n">Apodo</label>
        <input id="f-n" type="text" maxlength="18" value="${esc(S.store.user.nickname)}" required></div>
      <div class="form-msg" id="n-msg"></div>
      <button class="btn primary block" type="submit">Guardar</button>
    </form>`, (el, close) => {
    el.querySelector("#nick-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = el.querySelector("#f-n").value.trim();
      const msg = el.querySelector("#n-msg");
      if (v.length < 2) { msg.className = "form-msg err"; msg.textContent = "Mínimo 2 letras."; return; }
      try {
        await S.store.setNickname(v);
        close();
        renderChrome();
      } catch (err) {
        msg.className = "form-msg err";
        msg.textContent = errorEs(err);
      }
    });
  });
}

// ---------------------------------------------------------------- Inicio

async function boot() {
  setupTheme();
  const root = document.getElementById("view");
  try {
    const [store] = await Promise.all([createStore(), loadData()]);
    S.store = store;
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="banner error" style="margin:0"><b>No se pudieron cargar los datos.</b> ${esc(e.message)}<br>
      Revisá tu conexión y probá de nuevo. Si estás abriendo el archivo directamente, usá un servidor (ver README) o la página publicada.<br>
      <button class="btn primary" type="button">Reintentar</button></div>`;
    root.querySelector("button").addEventListener("click", () => location.reload());
    return;
  }
  await reloadActions();
  S.store.onChange(async () => {
    await reloadActions();
    render();
  });
  window.addEventListener("hashchange", render);
  // Al volver a la pestaña después de un rato, refrescar datos y jugadas.
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || Date.now() - S.loadedAt < 10 * 60000) return;
    try {
      await loadData();
      await reloadActions();
      render();
    } catch (e) { console.warn(e); }
  });
  render();
}

boot();
