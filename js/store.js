// Almacenamiento de las acciones de los jugadores.
// - Modo online (Supabase configurado en config.js): cuentas, hora del servidor y ranking
//   por grupos privados (cada grupo tiene un código; solo compiten los que lo pusieron).
// - Modo local: todo queda en este navegador (localStorage). Sin ranking.

import { CONFIG } from "./config.js";

const LS_ACTIONS = "alcierre.actions.v1";
const LS_NICK = "alcierre.nick";

class LocalStore {
  constructor() {
    this.mode = "local";
    this.user = null;
    this.listeners = [];
  }
  async init() {
    this.user = { id: "local", nickname: localStorage.getItem(LS_NICK) || "Yo" };
  }
  onChange(cb) { this.listeners.push(cb); }
  _emit() { this.listeners.forEach((cb) => cb()); }
  _read() {
    try { return JSON.parse(localStorage.getItem(LS_ACTIONS) || "[]"); } catch { return []; }
  }
  async myActions() { return this._read(); }
  async addAction(game, kind, payload) {
    const list = this._read();
    const id = list.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0) + 1;
    const act = { id, user_id: "local", game, kind, payload, created_at: new Date().toISOString() };
    list.push(act);
    localStorage.setItem(LS_ACTIONS, JSON.stringify(list));
    return act;
  }
  async setNickname(nick) {
    localStorage.setItem(LS_NICK, nick);
    this.user.nickname = nick;
    this._emit();
  }
  async resetGame(game) {
    localStorage.setItem(LS_ACTIONS, JSON.stringify(this._read().filter((a) => a.game !== game)));
  }
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`No se pudo cargar ${src}`));
    document.head.appendChild(s);
  });
}

const ERRORS_ES = [
  [/invalid login credentials/i, "Email o contraseña incorrectos."],
  [/user already registered/i, "Ya existe una cuenta con ese email. Probá ingresar."],
  [/password should be at least/i, "La contraseña tiene que tener al menos 6 caracteres."],
  [/email not confirmed/i, "Falta confirmar el email: revisá tu correo (y la carpeta de spam)."],
  [/unable to validate email|invalid email/i, "El email no es válido."],
  [/rate limit|too many/i, "Demasiados intentos. Esperá un rato y probá de nuevo."],
  [/failed to fetch|network/i, "No hay conexión con el servidor. Revisá tu internet."],
  [/actions_(game|kind)_check/i, "El servidor todavía no tiene habilitado el fantasy: falta correr el SQL actualizado en Supabase (README, paso 3)."],
];

export function errorEs(err) {
  const msg = err?.message || String(err);
  for (const [re, es] of ERRORS_ES) if (re.test(msg)) return es;
  return msg;
}

class SupabaseStore {
  constructor() {
    this.mode = "online";
    this.user = null;
    this.listeners = [];
  }
  async init() {
    await loadScript("vendor/supabase.js");
    this.sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
    const { data } = await this.sb.auth.getSession();
    await this._setSession(data.session);
    this.sb.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") return;
      // No llamar a Supabase dentro del callback (recomendación de la librería)
      setTimeout(async () => {
        await this._setSession(session);
        this._emit();
      }, 0);
    });
  }
  onChange(cb) { this.listeners.push(cb); }
  _emit() { this.listeners.forEach((cb) => cb()); }

  async _setSession(session) {
    if (!session) { this.user = null; return; }
    const u = session.user;
    let { data: prof } = await this.sb.from("profiles").select("id,nickname").eq("id", u.id).maybeSingle();
    if (!prof) {
      const nick = (u.user_metadata?.nickname || u.email.split("@")[0]).slice(0, 18);
      const ins = await this.sb.from("profiles").insert({ id: u.id, nickname: nick }).select().maybeSingle();
      prof = ins.data || { id: u.id, nickname: nick };
    }
    this.user = { id: u.id, nickname: prof.nickname, email: u.email };
  }

  async signUp(email, password, nickname) {
    const { data, error } = await this.sb.auth.signUp({
      email, password,
      options: { data: { nickname }, emailRedirectTo: location.origin + location.pathname },
    });
    if (error) throw error;
    if (data.session) { await this._setSession(data.session); this._emit(); }
    return { needsConfirm: !data.session };
  }
  async signIn(email, password) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    await this._setSession(data.session);
    this._emit();
  }
  async signOut() {
    await this.sb.auth.signOut();
    this.user = null;
    this._emit();
  }
  async setNickname(nick) {
    const { error } = await this.sb.from("profiles").update({ nickname: nick }).eq("id", this.user.id);
    if (error) throw new Error(/duplicate|unique/i.test(error.message) ? "Ese apodo ya lo usa otro jugador." : error.message);
    this.user.nickname = nick;
    this._emit();
  }
  async _fetchAll(filter) {
    const out = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      let q = this.sb.from("actions").select("id,user_id,game,kind,payload,created_at").order("id", { ascending: true });
      q = filter(q).range(from, from + PAGE - 1);
      const { data, error } = await q;
      if (error) throw error;
      out.push(...data);
      if (data.length < PAGE) break;
    }
    return out;
  }
  async myActions() {
    if (!this.user) return [];
    return this._fetchAll((q) => q.eq("user_id", this.user.id));
  }
  /** Jugadas de una lista de jugadores (la base solo devuelve las de compañeros de grupo). */
  async actionsOf(userIds) {
    if (!userIds.length) return [];
    return this._fetchAll((q) => q.in("user_id", userIds));
  }
  /** Perfiles de una lista de jugadores. */
  async players(userIds) {
    if (!userIds.length) return [];
    const { data, error } = await this.sb.from("profiles").select("id,nickname,created_at").in("id", userIds);
    if (error) throw error;
    return data;
  }

  // ---- Grupos privados: el ranking es solo entre los que pusieron el mismo código.
  /** Mis grupos, cada uno con sus integrantes ({ user_id, joined_at }). */
  async myGroups() {
    if (!this.user) return [];
    const [g, m] = await Promise.all([
      this.sb.from("groups").select("id,code,name,created_by,created_at").order("created_at"),
      this.sb.from("group_members").select("group_id,user_id,joined_at"),
    ]);
    if (g.error) throw g.error;
    if (m.error) throw m.error;
    return g.data.map((x) => ({ ...x, id: String(x.id), members: m.data.filter((r) => String(r.group_id) === String(x.id)) }));
  }
  async _rpc(fn, args) {
    const { data, error } = await this.sb.rpc(fn, args);
    if (error) throw error;
    return data;
  }
  async createGroup(name) {
    const g = await this._rpc("create_group", { group_name: name });
    return { ...g, id: String(g.id) };
  }
  async joinGroup(code) {
    const g = await this._rpc("join_group", { join_code: code });
    return { ...g, id: String(g.id) };
  }
  async leaveGroup(id) {
    await this._rpc("leave_group", { gid: Number(id) });
  }
  async addAction(game, kind, payload) {
    const { data, error } = await this.sb.from("actions").insert({ game, kind, payload }).select().single();
    if (error) throw error;
    return data;
  }
}

export async function createStore() {
  const online = CONFIG.SUPABASE_URL && CONFIG.SUPABASE_ANON_KEY;
  const store = online ? new SupabaseStore() : new LocalStore();
  try {
    await store.init();
  } catch (e) {
    // Sin conexión con Supabase: se puede mirar el mercado, pero no operar.
    console.error(e);
    store.user = null;
    store.initError = errorEs(e);
  }
  return store;
}
