import test from "node:test";
import assert from "node:assert/strict";
import {
  FORMATION, attrsAt, fechaStartMs, lineupFor, replayFantasy, scoreApp, seasonOf, teamFecha, validateLineup,
} from "../js/engine-fantasy.js";

// 11 jugadores de 6 clubes distintos (máximo 2 por club) + extras
function mkPool() {
  const players = {};
  const add = (pid, pos, team) => { players[pid] = [`J${pid}`, team, pos]; };
  add("g1", "G", "A"); add("g2", "G", "A");
  add("d1", "D", "A"); add("d2", "D", "B"); add("d3", "D", "B"); add("d4", "D", "C"); add("d5", "D", "A");
  add("m1", "M", "C"); add("m2", "M", "D"); add("m3", "M", "D"); add("m4", "M", "E"); add("m5", "M", "Z");
  add("f1", "F", "E"); add("f2", "F", "F"); add("f3", "F", "F");
  return {
    players,
    prev: { m5: [["A", "M", "2026-12-10T00:00:00Z"]] }, // m5 jugaba en A hasta el 10/12
    fechas: [
      { id: "2026-12-08", s: "2026-12-08T15:00:00Z", e: "2026-12-15T15:00:00Z", done: true, prueba: true },
      { id: "2026-12-15", s: "2026-12-15T15:00:00Z", e: "2026-12-22T15:00:00Z", done: true },
      { id: "2026-12-22", s: "2026-12-22T15:00:00Z", e: "2026-12-29T15:00:00Z", done: false },
    ],
  };
}
const TEAM = ["g1", "d1", "d2", "d3", "d4", "m1", "m2", "m3", "m4", "f1", "f2"];
const act = (id, at, p) => ({ id, created_at: at, kind: "team", game: "fantasy", payload: { p } });

test("fecha: de martes 12:00 hora argentina (15:00 UTC) al martes siguiente", () => {
  assert.equal(fechaStartMs(Date.parse("2026-12-08T15:00Z")), Date.parse("2026-12-08T15:00Z"));
  assert.equal(fechaStartMs(Date.parse("2026-12-08T14:59Z")), Date.parse("2026-12-01T15:00Z"));
  assert.equal(fechaStartMs(Date.parse("2026-12-13T22:00Z")), Date.parse("2026-12-08T15:00Z"));
  assert.equal(fechaStartMs(Date.parse("2026-12-15T02:00Z")), Date.parse("2026-12-08T15:00Z"));
});

test("equipo válido: 4-4-2 y máximo 2 por club", () => {
  const F = mkPool();
  assert.equal(validateLineup(F, TEAM), "");
  assert.match(validateLineup(F, TEAM.slice(0, 10)), /11 jugadores/);
  assert.match(validateLineup(F, [...TEAM.slice(0, 10), "f1"]), /repetido/);
  assert.match(validateLineup(F, ["d5", ...TEAM.slice(1)]), /no es arquero/);
  // g1, d1 y d5 son del club A -> 3 del mismo club
  assert.match(validateLineup(F, ["g1", "d1", "d5", "d3", "d4", ...TEAM.slice(5)]), /Más de 2/);
  // f3 es del club F como f2: 2 está bien
  assert.equal(validateLineup(F, [...TEAM.slice(0, 9), "f3", "f2"]), "");
});

test("el club se toma del momento en que se guardó el equipo (pases)", () => {
  const F = mkPool();
  assert.equal(attrsAt(F, "m5", Date.parse("2026-12-09T00:00Z")).team, "A");
  assert.equal(attrsAt(F, "m5", Date.parse("2026-12-11T00:00Z")).team, "Z");
  // Antes del pase, m5 era del club A: con g1 y d1 serían 3 de A
  const t = ["g1", "d1", "d2", "d3", "d4", "m5", "m2", "m3", "m4", "f1", "f2"];
  assert.match(validateLineup(F, t, Date.parse("2026-12-09T00:00Z")), /Más de 2/);
  assert.equal(validateLineup(F, t, Date.parse("2026-12-11T00:00Z")), "");
});

test("puntos: tabla del Fantasy de la Premier", () => {
  // [partido, min, g, a, gc, sv, ps, pm, yc, rc, og]
  assert.equal(scoreApp("D", ["1", 90, 1, 1, 0, 0, 0, 0, 0, 0, 0]).pts, 2 + 6 + 3 + 4);
  assert.equal(scoreApp("F", ["1", 30, 2, 0, 0, 0, 0, 0, 1, 0, 0]).pts, 1 + 8 - 1);
  assert.equal(scoreApp("G", ["1", 90, 0, 0, 3, 7, 1, 0, 0, 0, 0]).pts, 2 + 2 - 1 + 5);
  assert.equal(scoreApp("M", ["1", 59, 0, 0, 0, 0, 0, 1, 0, 0, 0]).pts, 1 - 2); // sin valla invicta (<60)
  assert.equal(scoreApp("M", ["1", 75, 0, 0, 0, 0, 0, 0, 1, 1, 1]).pts, 2 + 1 - 3 - 2); // roja incluye amarilla
  assert.equal(scoreApp("F", ["1", 90, 0, 0, 0, 0, 0, 0, 0, 0, 0]).pts, 2); // delantero: sin valla invicta
});

test("juega el último equipo guardado ANTES de que empiece la fecha", () => {
  const F = mkPool();
  const alt = [...TEAM.slice(0, 9), "f3", "f2"];
  const rep = replayFantasy([
    act(1, "2026-12-14T10:00:00Z", TEAM),
    act(2, "2026-12-15T15:00:00Z", alt), // justo al empezar: ya es para la próxima
    act(3, "2026-12-16T10:00:00Z", ["g1", "d1", "d5"]), // inválido: se ignora
  ], F);
  assert.equal(rep.valid.length, 2);
  assert.equal(rep.teams.find((t) => t.id === "3").ok, false);
  assert.deepEqual(lineupFor(rep, Date.parse("2026-12-15T15:00Z")).ids, TEAM);
  assert.deepEqual(lineupFor(rep, Date.parse("2026-12-22T15:00Z")).ids, alt);
  assert.equal(lineupFor(rep, Date.parse("2026-12-08T15:00Z")), null);
});

test("temporada: suma las fechas que cuentan; doble fecha suma los dos partidos", () => {
  const F = mkPool();
  const rep = replayFantasy([act(1, "2026-12-01T10:00:00Z", TEAM)], F);
  const files = new Map([
    ["2026-12-08", { st: { f1: [["9", 90, 3, 0, 0, 0, 0, 0, 0, 0, 0]] } }], // prueba: no cuenta
    ["2026-12-15", { st: { f1: [["1", 90, 1, 0, 0, 0, 0, 0, 0, 0, 0], ["2", 20, 0, 1, 0, 0, 0, 0, 0, 0, 0]], g1: [["1", 90, 0, 0, 0, 3, 0, 0, 0, 0, 0]] } }],
    ["2026-12-22", { st: { d2: [["3", 90, 0, 0, 1, 0, 0, 0, 0, 0, 0]] } }],
  ]);
  const t = teamFecha(F, files.get("2026-12-15"), TEAM, Date.parse("2026-12-15T15:00Z"));
  assert.equal(t.players[FORMATION.length - 2].pts, (2 + 4) + (1 + 3));
  assert.equal(t.total, 10 + (2 + 4 + 1));
  const s = seasonOf(F, rep, files);
  assert.equal(s.rows.length, 2);
  assert.equal(s.total, 17 + 2);
  assert.equal(s.last.id, "2026-12-15"); // la del 22 todavía no cerró
});
