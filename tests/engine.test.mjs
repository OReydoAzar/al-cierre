// Tests de los motores. Correr con:  node --test tests/
import test from "node:test";
import assert from "node:assert/strict";
import { replayStocks, portfolio, valueSeries, estimateExecMs } from "../js/engine-stocks.js";
import { replayBets, cutoffMs, legOutcome } from "../js/engine-bets.js";

const iso = (s) => new Date(s).toISOString();
const ts = (s) => Math.floor(Date.parse(s) / 1000);

// Dos activos: SPX (cierra 21:00 UTC) y BTC (cierra 00:00 UTC)
function mkAssets() {
  const spx = { id: "SPX", name: "S&P 500", close: "16:00 NY",
    d: ["2026-11-30", "2026-12-01", "2026-12-02"],
    c: [100, 110, 121], o: [], h: [], l: [], v: [],
    x: [ts("2026-11-30T21:00Z"), ts("2026-12-01T21:00Z"), ts("2026-12-02T21:00Z")] };
  const btc = { id: "BTC", name: "Bitcoin", close: "00:00 UTC",
    d: ["2026-11-30", "2026-12-01"],
    c: [50000, 40000], o: [], h: [], l: [], v: [],
    x: [ts("2026-12-01T00:00Z"), ts("2026-12-02T00:00Z")] };
  return new Map([["SPX", spx], ["BTC", btc]]);
}

const order = (id, at, payload) => ({ id, created_at: iso(at), kind: "order", payload });
const cancel = (id, at, orderId) => ({ id, created_at: iso(at), kind: "cancel", payload: { order: orderId } });

test("una compra se ejecuta al próximo cierre, no al anterior", () => {
  const A = mkAssets();
  // Creada el 1/12 a las 15:00 UTC: el cierre del 30/11 ya pasó -> ejecuta al cierre del 1/12 (110)
  const st = replayStocks([order(1, "2026-12-01T15:00Z", { asset: "SPX", side: "buy", usd: 1100 })], A, 10000);
  const o = st.orders[0];
  assert.equal(o.status, "ejecutada");
  assert.equal(o.price, 110);
  assert.equal(o.execDay, "2026-12-01");
  assert.ok(Math.abs(st.holdings.get("SPX").units - 10) < 1e-9);
  assert.ok(Math.abs(st.cash - 8900) < 1e-9);
  const pf = portfolio(st, A);
  assert.ok(Math.abs(pf.value - (8900 + 10 * 121)) < 1e-9);
});

test("orden creada justo después del cierre va al cierre siguiente", () => {
  const A = mkAssets();
  const st = replayStocks([order(1, "2026-12-01T21:00:01Z", { asset: "SPX", side: "buy", usd: 121 })], A, 1000);
  assert.equal(st.orders[0].price, 121);
});

test("sin vela posterior la orden queda pendiente y reserva efectivo", () => {
  const A = mkAssets();
  const st = replayStocks([
    order(1, "2026-12-03T10:00Z", { asset: "SPX", side: "buy", usd: 600 }),
    order(2, "2026-12-03T11:00Z", { asset: "BTC", side: "buy", usd: 500 }),
  ], A, 1000);
  assert.equal(st.orders[0].status, "pendiente");
  assert.equal(st.orders[1].status, "rechazada");
  assert.equal(st.reserved, 600);
  assert.equal(st.available, 400);
});

test("cancelar antes del cierre devuelve el efectivo; después no tiene efecto", () => {
  const A = mkAssets();
  const st = replayStocks([
    order(1, "2026-12-01T12:00Z", { asset: "SPX", side: "buy", usd: 500 }),
    cancel(2, "2026-12-01T13:00Z", 1),
    order(3, "2026-12-01T12:00Z", { asset: "BTC", side: "buy", usd: 400 }),
    cancel(4, "2026-12-02T01:00Z", 3), // BTC cerró a las 00:00 -> tarde
  ], A, 1000);
  assert.equal(st.orders.find((o) => o.id === "1").status, "cancelada");
  const b = st.orders.find((o) => o.id === "3");
  assert.equal(b.status, "ejecutada");
  assert.equal(b.price, 40000);
  assert.ok(Math.abs(st.cash - 600) < 1e-9);
});

test("vender: solo unidades que se tienen; calcula ganancia realizada", () => {
  const A = mkAssets();
  const st = replayStocks([
    order(1, "2026-11-30T12:00Z", { asset: "SPX", side: "buy", usd: 1000 }), // 10 u a 100
    order(2, "2026-11-30T13:00Z", { asset: "SPX", side: "sell", units: 5 }), // todavía no las tiene
    order(3, "2026-12-01T12:00Z", { asset: "SPX", side: "sell", units: 4 }), // vende 4 a 110
    order(4, "2026-12-01T12:30Z", { asset: "SPX", side: "sell", units: 7 }), // solo quedan 6 libres
  ], A, 1000);
  const by = Object.fromEntries(st.orders.map((o) => [o.id, o]));
  assert.equal(by[1].status, "ejecutada");
  assert.equal(by[2].status, "rechazada");
  assert.equal(by[3].status, "ejecutada");
  assert.equal(by[4].status, "rechazada");
  assert.ok(Math.abs(by[3].pnl - 40) < 1e-9);
  assert.ok(Math.abs(st.holdings.get("SPX").units - 6) < 1e-9);
  assert.ok(Math.abs(st.cash - 440) < 1e-9);
});

test("serie de valor vs S&P 500", () => {
  const A = mkAssets();
  const st = replayStocks([order(1, "2026-11-30T12:00Z", { asset: "BTC", side: "buy", usd: 1000 })], A, 1000);
  const s = valueSeries(st, A);
  assert.equal(s[0].day, "2026-11-30");
  assert.ok(Math.abs(s[0].value - 1000) < 1e-9);
  const last = s[s.length - 1];
  assert.ok(Math.abs(last.value - 800) < 1e-9); // BTC 50000 -> 40000
  assert.ok(Math.abs(last.bench - 0.21) < 1e-9); // SPX 100 -> 121
});

// ---------------- Modo libre (al instante) ----------------

test("modo libre: compra en el momento al cierre que estaba viendo", () => {
  const A = mkAssets();
  // 2/12 a las 15:00 UTC el jugador ve el cierre del 1/12 (110) y compra
  const st = replayStocks([order(1, "2026-12-02T15:00Z", { asset: "SPX", side: "buy", usd: 1100, day: "2026-12-01" })], A, 10000, { instant: true });
  const o = st.orders[0];
  assert.equal(o.status, "ejecutada");
  assert.equal(o.price, 110);
  assert.equal(o.execDay, "2026-12-01");
  assert.ok(Math.abs(st.cash - 8900) < 1e-9);
  assert.equal(st.reserved, 0);
});

test("modo libre: vela que todavía no cerró, o demasiado vieja, se rechaza", () => {
  const A = mkAssets();
  const st = replayStocks([
    order(1, "2026-12-01T15:00Z", { asset: "SPX", side: "buy", usd: 100, day: "2026-12-01" }), // cierra 21:00
    order(2, "2026-12-01T15:00Z", { asset: "SPX", side: "buy", usd: 100, day: "2026-11-15" }), // no existe
  ], A, 1000, { instant: true });
  assert.equal(st.orders[0].status, "rechazada");
  assert.equal(st.orders[1].status, "rechazada");
  const many = { ...A.get("SPX") };
  many.d = ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01"];
  many.c = [90, 91, 92, 93, 100, 110];
  many.x = many.d.map((d) => ts(d + "T21:00Z"));
  const B = new Map([["SPX", many]]);
  const r = replayStocks([
    order(1, "2026-12-02T15:00Z", { asset: "SPX", side: "buy", usd: 100, day: "2026-11-24" }), // 6 velas atrás
    order(2, "2026-12-02T15:00Z", { asset: "SPX", side: "buy", usd: 100, day: "2026-11-25" }), // 5 velas atrás
  ], B, 1000, { instant: true });
  assert.equal(r.orders[0].status, "rechazada");
  assert.equal(r.orders[1].status, "ejecutada");
});

test("modo libre: vender al instante y volver a comprar con esa plata", () => {
  const A = mkAssets();
  const st = replayStocks([
    order(1, "2026-12-01T12:00Z", { asset: "SPX", side: "buy", usd: 1000, day: "2026-11-30" }), // 10 u a 100
    order(2, "2026-12-02T12:00Z", { asset: "SPX", side: "sell", units: 10, day: "2026-12-01" }), // a 110
    order(3, "2026-12-02T12:01Z", { asset: "BTC", side: "buy", usd: 1100, day: "2026-12-01" }),
  ], A, 1000, { instant: true });
  assert.deepEqual(st.orders.map((o) => o.status), ["ejecutada", "ejecutada", "ejecutada"]);
  assert.ok(Math.abs(st.orders[1].pnl - 100) < 1e-9);
  assert.ok(Math.abs(st.cash) < 1e-9);
});

test("competición: el ranking ignora el precio que manda el jugador", () => {
  const A = mkAssets();
  const acts = [order(1, "2026-12-02T15:00Z", { asset: "SPX", side: "buy", usd: 1100, day: "2026-12-01" })];
  const st = replayStocks(acts, A, 10000, { instant: false });
  assert.equal(st.orders[0].price, 121); // próximo cierre (2/12), no el 110 que veía
});

test("órdenes viejas sin precio visto siguen yendo al próximo cierre en modo libre", () => {
  const A = mkAssets();
  const st = replayStocks([order(1, "2026-12-01T15:00Z", { asset: "SPX", side: "buy", usd: 1100 })], A, 10000, { instant: true });
  assert.equal(st.orders[0].price, 110);
  assert.equal(st.orders[0].instant, false);
});

// ---------------- Último cierre ----------------

test("último cierre: lo comprado justo en ese cierre no suma", () => {
  const A = mkAssets();
  // Ejecuta al cierre del 2/12 (121), que es el último publicado
  const st = replayStocks([order(1, "2026-12-02T15:00Z", { asset: "SPX", side: "buy", usd: 1210 })], A, 10000);
  assert.equal(st.orders[0].price, 121);
  assert.ok(Math.abs(portfolio(st, A).dayChange) < 1e-9);
});

test("último cierre: posición previa + compra al cierre anterior + venta en el día", () => {
  const A = mkAssets();
  // SPX: 100 -> 110 -> 121. Último cierre: 110 -> 121.
  const st = replayStocks([
    order(1, "2026-11-30T12:00Z", { asset: "SPX", side: "buy", usd: 1000 }), // 10 u a 100
    order(2, "2026-12-02T12:00Z", { asset: "SPX", side: "buy", usd: 220, day: "2026-12-01" }), // 2 u a 110, en el día
    order(3, "2026-12-02T13:00Z", { asset: "SPX", side: "sell", units: 4, day: "2026-12-01" }), // 4 u a 110
  ], A, 10000, { instant: true });
  // Tenía 10 u en el cierre anterior: 10 × 11 = 110; +2 u: 2 × (121-110) = 22; −4 u vendidas a 110: −4 × 11 = −44
  assert.ok(Math.abs(portfolio(st, A).dayChange - 88) < 1e-9);
  // Igual a: 8 u que quedan × 11
  assert.ok(Math.abs(st.holdings.get("SPX").units - 8) < 1e-9);
});

test("último cierre: comprado al instante con el precio de ayer gana el movimiento del día", () => {
  const A = mkAssets();
  // Ve el cierre del 1/12 (110) cuando el del 2/12 ya cerró pero no se publicó
  const st = replayStocks([order(1, "2026-12-02T22:00Z", { asset: "SPX", side: "buy", usd: 1100, day: "2026-12-01" })], A, 10000, { instant: true });
  assert.ok(Math.abs(portfolio(st, A).dayChange - 110) < 1e-9);
  const s = valueSeries(st, A);
  assert.equal(s[0].day, "2026-12-01");
  assert.ok(Math.abs(s[s.length - 1].value - 10110) < 1e-9);
});

test("estimación del próximo cierre", () => {
  const spx = { close: "16:00 NY" };
  // Martes 1/12/2026 15:00 UTC -> cierra 21:00 UTC (EST)
  assert.equal(estimateExecMs(spx, Date.parse("2026-12-01T15:00Z")), Date.parse("2026-12-01T21:00Z"));
  // Sábado -> lunes
  assert.equal(estimateExecMs(spx, Date.parse("2026-12-05T15:00Z")), Date.parse("2026-12-07T21:00Z"));
  // Julio (horario de verano) -> 20:00 UTC
  assert.equal(estimateExecMs(spx, Date.parse("2026-07-01T15:00Z")), Date.parse("2026-07-01T20:00Z"));
  assert.equal(estimateExecMs({ close: "00:00 UTC" }, Date.parse("2026-12-01T23:59Z")), Date.parse("2026-12-02T00:00Z"));
});

// ---------------- Apuestas ----------------

function mkEvents() {
  const base = { odds: { h: 2.0, d: 3.0, a: 4.0, line: 2.5, o: 1.8, u: 2.0 } };
  const list = [
    { id: "1", k: "2026-12-06T20:00Z", hs: 2, as: 1, res: { r: "H", g: 3, at: "2026-12-07T03:30:00Z" }, ...base },
    { id: "2", k: "2026-12-06T23:00Z", hs: 1, as: 1, res: { r: "D", g: 2, at: "2026-12-07T03:30:00Z" }, ...base },
    { id: "3", k: "2026-12-07T20:00Z", res: { r: "V", g: null, at: "2026-12-07T15:00:00Z" }, ...base },
    { id: "4", k: "2026-12-08T20:00Z", res: null, ...base },
    { id: "5", k: "2026-12-06T20:00Z", hs: 1, as: 0, res: { r: "D", g: null, x: 1, at: "2026-12-07T03:30:00Z" }, ...base },
  ];
  return new Map(list.map((e) => [e.id, e]));
}
const bet = (id, at, legs, stake) => ({ id, created_at: iso(at), kind: "bet", payload: { legs, stake } });

test("horario límite: hasta que empieza el partido", () => {
  const E = mkEvents();
  // Partido 6/12 17:00 ART (20:00 UTC): se puede apostar hasta las 20:00 UTC
  assert.equal(cutoffMs(E.get("1")), Date.parse("2026-12-06T20:00Z"));
  const r = replayBets([
    bet(1, "2026-12-06T19:59Z", [{ e: "1", m: "1x2", s: "H" }], 100),
    bet(2, "2026-12-06T20:00Z", [{ e: "1", m: "1x2", s: "H" }], 100),
  ], E, 1000);
  assert.equal(r.bets[0].status, "ganada");
  assert.equal(r.bets[0].payout, 200);
  assert.equal(r.bets[1].status, "rechazada");
  assert.equal(r.balance, 1100);
});

test("combinada con una selección anulada usa cuota 1", () => {
  const E = mkEvents();
  const r = replayBets([
    bet(1, "2026-12-05T12:00Z", [{ e: "1", m: "1x2", s: "H" }, { e: "3", m: "1x2", s: "A" }, { e: "2", m: "ou", s: "U" }], 10),
  ], E, 1000);
  const b = r.bets[0];
  assert.equal(b.status, "ganada");
  assert.equal(b.payout, 40); // 2.0 * 1 * 2.0
  assert.equal(r.profit, 30);
});

test("alargue: 1X2 cuenta empate y Más/Menos se anula", () => {
  const E = mkEvents();
  assert.equal(legOutcome(E.get("5"), "1x2", "H"), "L");
  assert.equal(legOutcome(E.get("5"), "1x2", "D"), "W");
  assert.equal(legOutcome(E.get("5"), "ou", "O"), "V");
});

test("saldo: no se puede apostar más de lo que hay; la ganancia se acredita al liquidar", () => {
  const E = mkEvents();
  const r = replayBets([
    bet(1, "2026-12-05T12:00Z", [{ e: "1", m: "1x2", s: "A" }], 900), // pierde
    bet(2, "2026-12-05T13:00Z", [{ e: "2", m: "1x2", s: "D" }], 200), // solo quedan 100 -> rechazada
    bet(3, "2026-12-07T04:00Z", [{ e: "4", m: "ou", s: "O" }], 100), // pendiente
  ], E, 1000);
  assert.equal(r.bets[0].status, "perdida");
  assert.equal(r.bets[1].status, "rechazada");
  assert.equal(r.bets[2].status, "pendiente");
  assert.equal(r.balance, 0);
  assert.equal(r.inPlay, 100);
  assert.equal(r.roi, -1);
});

test("no se permiten dos selecciones del mismo partido", () => {
  const E = mkEvents();
  const r = replayBets([bet(1, "2026-12-05T12:00Z", [{ e: "1", m: "1x2", s: "H" }, { e: "1", m: "ou", s: "O" }], 10)], E, 1000);
  assert.equal(r.bets[0].status, "rechazada");
});

test("horario provisorio: solo hasta las 23:59 del día anterior", () => {
  const E = mkEvents();
  const ev = { ...E.get("1"), tv: 0 };
  E.set("1", ev);
  // 6/12 17:00 ART a confirmar -> hasta el 6/12 00:00 ART = 03:00 UTC
  assert.equal(cutoffMs(ev), Date.parse("2026-12-06T03:00Z"));
  const r = replayBets([
    bet(1, "2026-12-06T02:59Z", [{ e: "1", m: "1x2", s: "H" }], 100),
    bet(2, "2026-12-06T10:00Z", [{ e: "1", m: "1x2", s: "H" }], 100),
  ], E, 1000);
  assert.equal(r.bets[0].status, "ganada");
  assert.equal(r.bets[1].status, "rechazada");
});

test("si el partido se adelanta, la apuesta hecha después del nuevo horario se rechaza", () => {
  const E = mkEvents();
  const b = [bet(1, "2026-12-06T19:00Z", [{ e: "1", m: "1x2", s: "H" }], 100)];
  assert.equal(replayBets(b, E, 1000).bets[0].status, "ganada");
  E.set("1", { ...E.get("1"), k: "2026-12-06T18:00Z" });
  const r = replayBets(b, E, 1000);
  assert.equal(r.bets[0].status, "rechazada");
  assert.equal(r.balance, 1000);
});
