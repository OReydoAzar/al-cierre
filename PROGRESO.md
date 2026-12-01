# PROGRESO — Juego "Al Cierre" (inversiones + apuestas entre amigos)

> Archivo de estado para retomar si se corta la luz o la sesión.
> Cada hito se guarda además con un commit de git local (`git log` muestra el avance).

## Decisiones del usuario (01/12/2026)
- Cada uno juega con su cuenta, **y además ranking compartido entre amigos**.
- Tiene cuenta de GitHub (gh CLI logueado). Hosting: GitHub Pages + GitHub Actions (gratis).
- Activos: S&P 500, Nasdaq 100, NVIDIA, Apple, Microsoft, Alphabet, Amazon, Tesla,
  MercadoLibre, Oro, Petróleo, Bitcoin, Ethereum + efectivo USD.
- Acepta todas las sugerencias: órdenes al **próximo cierre**, cripto cierra 00:00 UTC,
  cuotas de apertura congeladas, apuestas cierran el día anterior al partido,
  medir vs S&P 500 (inversiones) y ROI (apuestas).
- Pidió: velas diarias en acciones; tablas de posiciones por liga en apuestas;
  y "cualquier otra cosa que le guste a los jugadores".

## Fuentes de datos (verificadas 01/12/2026, todas gratis y sin clave)
- Precios: Yahoo Finance chart API v8 (con User-Agent).
- Fútbol: ESPN API pública (scoreboard por mes `?dates=YYYYMM`): partidos, resultados, escudos,
  y **cuotas DraftKings con apertura ("open")**: 1X2 y Más/Menos. Ligas: eng.1, esp.1, ger.1, ita.1, fra.1, arg.1.
- Tablas: ESPN standings (Argentina viene en Zona A / Zona B).
- => No hace falta The Odds API ni ninguna clave.

## Arquitectura
- Sitio estático (HTML + JS sin build) en GitHub Pages. Librerías en `vendor/` (Lightweight Charts 4.2.3, supabase-js 2).
- Robot `.github/workflows/robot.yml` (00:30 y 12:00 ARG) corre `scripts/*.py` (solo stdlib) → commit de `data/*.json` → deploy Pages.
- Jugadores: Supabase con tabla append-only `actions` (hora del servidor por trigger). `supabase/schema.sql`.
  Si `js/config.js` no tiene claves → modo local (localStorage), sin ranking.
- Motores deterministas `js/engine-stocks.js` y `js/engine-bets.js`: recalculan todo desde las acciones + datos.

## Estado
- [x] Scripts de datos (precios, fútbol, tablas) — probados con datos reales
- [x] Motores de cálculo + tests (`node --test tests/engine.test.mjs`, 12 OK)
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
   - Detalle abierto: update_prices.py puede guardar un precio provisorio de oro/petróleo si corre entre la liquidación y el cierre de la rueda electrónica (se corrige en la corrida siguiente).
3. Crear proyecto Supabase, correr `supabase/schema.sql`, desactivar "Confirm email", pegar URL + anon key en `js/config.js`.

## Próximo paso
Esperar al usuario para los 3 pasos de arriba. Ideas a futuro: logros/medallas, más mercados (ambos marcan),
historial de ranking semanal.
