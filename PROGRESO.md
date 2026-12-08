# PROGRESO — Juego "Al Cierre" (inversiones + apuestas entre amigos)

> Archivo de estado para retomar si se corta la luz o la sesión.
> Cada hito se guarda además con un commit de git local (`git log` muestra el avance).

## Decisiones del usuario (01/12/2026)
- Cada uno juega con su cuenta, **y además ranking compartido entre amigos**.
- Tiene cuenta de GitHub (gh CLI logueado). Hosting: GitHub Pages + GitHub Actions (gratis).
- Activos: S&P 500, Nasdaq 100, NVIDIA, Apple, Microsoft, Alphabet, Amazon, Tesla,
  MercadoLibre, Oro, Petróleo, Bitcoin, Ethereum + efectivo USD.
- Acepta todas las sugerencias: órdenes al **próximo cierre**, cripto cierra 00:00 UTC,
  cuotas de apertura congeladas, apuestas cierran el día anterior al partido (cambiado el 08/12: ahora hasta el inicio),
  medir vs S&P 500 (inversiones) y ROI (apuestas).
- Pidió: velas diarias en acciones; tablas de posiciones por liga en apuestas;
  y "cualquier otra cosa que le guste a los jugadores".

## Decisión 02/12/2026: dos modos en Inversiones
- **Libre** (modo local / sin ranking): compra y venta AL INSTANTE al último cierre publicado que ve el jugador
  (payload.day). Si alguien hace trampa con el atraso del precio, que la haga.
- **Competición** (online, ranking): orden al próximo cierre, se puede cancelar hasta el cierre.
  El ranking recalcula siempre con `{ instant: false }`, ignora el precio que manda el cliente.
- Pendiente de decidir con el usuario: ¿cartera libre aparte para los que tienen cuenta?
- Arreglado: recuadro "Último cierre" contaba como ganancia lo comprado justo en ese cierre.
- Arreglado: el cron del robot nunca se disparó (0 corridas programadas al 02/12); se movió a minutos no en punto + respaldo.

## Decisión 02/12/2026: ranking por grupos privados
- El ranking es solo entre los que ponen el mismo código de grupo (tablas `groups` y `group_members`,
  funciones `create_group` / `join_group` / `leave_group` en `supabase/schema.sql`).
- RLS: cada uno ve solo perfiles y jugadas de quienes comparten algún grupo con él.
- Invitación: `#/ranking/unirse/CODIGO`; unirse siempre se confirma con un botón.
- (El "no quiere código de invitación" de antes era para registrarse: registrarse sigue siendo libre.)

## Fuentes de datos (verificadas 01/12/2026, todas gratis y sin clave)
- Precios: Yahoo Finance chart API v8 (con User-Agent).
- Fútbol: ESPN API pública (scoreboard por mes `?dates=YYYYMM`): partidos, resultados, escudos,
  y **cuotas DraftKings con apertura ("open")**: 1X2 y Más/Menos. Ligas: eng.1, esp.1, ger.1, ita.1, fra.1, arg.1, uefa.champions, conmebol.libertadores (08/12).
- Tablas: ESPN standings (Argentina viene en Zona A / Zona B).
- => No hace falta The Odds API ni ninguna clave.

## Arquitectura
- Sitio estático (HTML + JS sin build) en GitHub Pages. Librerías en `vendor/` (Lightweight Charts 4.2.3, supabase-js 2).
- Robot `.github/workflows/robot.yml` (00:41, 06:23 respaldo, 12:17 y 18:47 ARG) corre `scripts/*.py` (solo stdlib) → commit de `data/*.json` → deploy Pages.
- Jugadores: Supabase con tabla append-only `actions` (hora del servidor por trigger). `supabase/schema.sql`.
  Si `js/config.js` no tiene claves → modo local (localStorage), sin ranking.
- Motores deterministas `js/engine-stocks.js` y `js/engine-bets.js`: recalculan todo desde las acciones + datos.

## Estado
- [x] Scripts de datos (precios, fútbol, tablas) — probados con datos reales
- [x] Motores de cálculo + tests (`node --test tests/engine.test.mjs`, 20 OK)
- [x] Almacenamiento (local / Supabase) + SQL
- [x] UI Inversiones (velas + volumen + medias, marcadores de mis operaciones, ticket, pendientes/cancelar, cartera + dona, rendimiento vs S&P, historial)
- [x] UI Apuestas (partidos por día con forma, cupón simple/combinada, mis apuestas + gráfico, tablas con zonas y forma, resultados)
- [x] UI Ranking, Cómo se juega, login/registro, apodo
- [x] Workflow de GitHub Actions + ping a Supabase
- [x] README con pasos de puesta en marcha
- [x] Prueba en Chrome headless (escritorio y celular), sin errores de consola

## Pendiente (necesita al usuario)
1. [HECHO] Repo público https://github.com/OReydoAzar/al-cierre (commits con email noreply; el usuario NO quiere su email expuesto).
2. [HECHO] Pages activo: https://oreydoazar.github.io/al-cierre/ (robot probado OK en GitHub). Hacer `git pull` antes de tocar nada: el robot commitea datos.
   - Resuelto: oro/petróleo se publican recién a las 18:00 NY.
   - El usuario NO quiere código de invitación para registrarse (sí códigos de grupo para el ranking, ver arriba).
3. [HECHO] Supabase conectado (08/12): esquema corrido, "Confirm email" desactivado, URL + publishable key en `js/config.js`.
   - Falta que el usuario pruebe registro y grupo en la página, y confirme el *Site URL* en Supabase.

## 08/12/2026: Champions League + Copa Libertadores en Apuestas
- Agregadas al robot y a la UI (commit local). La Libertadores 2027 aparece sola cuando ESPN publique el calendario (feb).
- Publicado el 08/12 13:30 ARG y robot corrido a mano: 18 partidos de Champions con cuota, 4.725 jugadores en el fantasy.

## 08/12/2026: apuestas hasta el inicio del partido
- Pedido del usuario: apostar a partidos del día mientras no arrancaron.
- Horario confirmado → hasta el kickoff (la página cierra 1 min antes). Horario provisorio de ESPN
  (`timeValid: false` → `tv: 0` en football.json) → hasta las 23:59 del día anterior.
- El motor revalida con el horario vigente: si se adelanta un partido, se rechazan las apuestas posteriores.

## Fantasy (HECHO y PUBLICADO 08/12; falta que el usuario corra el SQL)
Decisiones del usuario (08/12): SIN capitán; tope de 2 jugadores por club; sin presupuesto; 1 ARQ + 4 DEF + 4 VOL + 2 DEL.
Puntos = tabla oficial del Fantasy Premier League (verificada en premierleague.com/en/news/2174909), menos lo que ESPN no da:
  minutos <60: 1 / 60+: 2 · gol ARQ 10, DEF 6, VOL 5, DEL 4 · asistencia 3 · valla invicta (60+ min) ARQ/DEF 4, VOL 1 ·
  cada 3 atajadas +1 · penal atajado +5 · penal errado -2 · cada 2 goles recibidos ARQ/DEF -1 · amarilla -1 · roja -3 (incluye la amarilla) · gol en contra -2.
  NO: bonus (BPS) ni contribuciones defensivas (ESPN no da quites/despejes/intercepciones).
Diseño técnico:
- Fecha = martes 12:00 ART (15:00 UTC) a martes siguiente. Equipo para la fecha = último equipo válido guardado antes del inicio.
- Fecha de prueba 08/12-15/12 (no cuenta); la primera que cuenta empieza el 15/12.
- Robot `scripts/update_fantasy.py`: planteles (1 vez por día) → `data/fantasy.json` (players + historial de club/posición);
  estadísticas por partido terminado → `data/fantasy/<AAAA-MM-DD>.json` (congeladas al leerlas, 3 h después del inicio).
- Motor `js/engine-fantasy.js` (puntaje en JS), vista `js/view-fantasy.js`, ranking en `js/view-ranking.js`.
- Supabase: jugada `game='fantasy'`, `kind='team'`, payload `{p:[11 ids]}` → hay que ampliar los check (SQL al usuario).

Estado 08/12: robot, motor (6 tests), pantalla (cancha + buscador, puntos por fecha con detalle, mejores jugadores),
ranking (puntos, ganador de la fecha, ver equipo ajeno solo de la fecha en curso), reglas. Probado en Chrome (escritorio,
celular, claro/oscuro) con datos reales de la semana 01/12-08/12 (62 partidos), sin errores de consola.
Jugadores en `data/fantasy-players.json` (se reescribe solo si cambia, para no inflar el repo).
Para el usuario: volver a correr `supabase/schema.sql` entero en Supabase (amplía los check de `actions`).

## Propuesta original del fantasy (08/12)
- Factible a $0: ESPN da planteles con posición (G/D/M/F) y estadísticas por jugador y partido
  (`summary?event=ID` → rosters: titular/entró, goles, asistencias, atajadas, goles recibidos, amarillas, rojas, goles en contra, remates; cambios con minuto en keyEvents).
- ESPN NO da calificaciones (notas tipo SofaScore) → puntaje propio por estadísticas, estilo Fantasy de la Premier.
- Pedido del usuario: sin presupuesto, cualquier jugador, 1 ARQ + 4 DEF + 4 VOL + 2 DEL, ranking entre amigos, puntos por fecha.
- Propuesta: fecha = semana de martes a martes (12:00 ARG); equipo congelado durante la fecha; capitán x2; pool = las 8 competiciones.
- Hace falta un SQL chico en Supabase (ampliar los `check` de `game` y `kind` en `actions`).

## Próximo paso
- Usuario: volver a correr `supabase/schema.sql` entero en Supabase (sin eso no se pueden guardar equipos online).
- Ver el 15/12 que la fecha 1 del fantasy arranque y se llenen las estadísticas (data/fantasy/2026-12-15.json).
Que el usuario pruebe el modo online. Ideas a futuro: logros/medallas, más mercados (ambos marcan),
historial de ranking semanal.
