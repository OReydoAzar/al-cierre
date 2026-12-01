# PROGRESO — Juego "Al Cierre" (inversiones + apuestas entre amigos)

> Archivo de estado para retomar si se corta la luz o la sesión.
> Cada hito se guarda además con un commit de git local (`git log` muestra el avance).

## Decisiones del usuario (01/12/2026)
- Cada uno juega con su cuenta, **y además ranking compartido entre amigos**.
- Tiene cuenta de GitHub. Hosting: GitHub Pages + GitHub Actions (gratis).
- Activos: S&P 500, Nasdaq 100, NVIDIA, Apple, Microsoft, Alphabet, Amazon, Tesla,
  MercadoLibre, Oro, Petróleo, Bitcoin, Ethereum + efectivo USD.
- Acepta todas las sugerencias: órdenes al **próximo cierre**, cripto cierra 00:00 UTC,
  cuotas de apertura congeladas, apuestas cierran el día anterior al partido,
  medir vs S&P 500 (inversiones) y ROI (apuestas).
- Pidió: velas diarias en acciones; tablas de posiciones por liga en apuestas;
  y "cualquier otra cosa que le guste a los jugadores".

## Fuentes de datos (verificadas 01/12/2026, todas gratis y sin clave)
- Precios: Yahoo Finance chart API v8 (`query1.finance.yahoo.com/v8/finance/chart/SYM?range=2y&interval=1d`, con User-Agent).
- Fútbol: ESPN API pública (`site.api.espn.com/apis/site/v2/sports/soccer/{liga}/scoreboard?dates=YYYYMM`).
  Trae partidos, resultados, escudos, y **cuotas DraftKings con apertura ("open") y cierre**: 1X2 y Más/Menos.
  Ligas: eng.1, esp.1, ger.1, ita.1, fra.1, arg.1.
- Tablas: `site.api.espn.com/apis/v2/sports/soccer/{liga}/standings` (Argentina viene en zonas/grupos).
- => No hace falta The Odds API ni ninguna clave.

## Arquitectura
- Sitio estático (HTML + JS sin build) en GitHub Pages.
- Robot diario (GitHub Actions) corre `scripts/*.py` (solo stdlib) → actualiza `data/*.json` → commit → deploy Pages.
- Jugadores: Supabase (gratis) con tabla append-only `actions` (timestamp del servidor). Si no está configurado → modo local (localStorage), sin ranking.
- Motores deterministas (`js/engine-*.js`): recalculan carteras y apuestas desde las acciones + datos.

## Estado
- [x] Scripts de datos (precios, fútbol, tablas)
- [x] Motores de cálculo + tests (node --test tests/engine.test.mjs, 12 OK)
- [ ] Almacenamiento (local / Supabase) + SQL
- [ ] UI: Inversiones (velas, órdenes, cartera, rendimiento vs S&P)
- [ ] UI: Apuestas (partidos, cupón simple/combinada, mis apuestas, tablas, resultados)
- [ ] UI: Ranking, Cómo se juega, login
- [ ] Workflow de GitHub Actions
- [ ] README con pasos de puesta en marcha
- [ ] Prueba en navegador headless

## Próximo paso
Almacenamiento (js/store.js) + SQL de Supabase, luego UI.
