# Al Cierre — inversiones, apuestas y fantasy entre amigos

Juego web con tres juegos:

- **Inversiones** (US$ 10.000): 13 activos reales (índices, tecnológicas, MercadoLibre, oro, petróleo, Bitcoin, Ethereum). Velas diarias, órdenes que se ejecutan **al precio de cierre**, cartera, y comparación contra el S&P 500.
- **Apuestas** (US$ 1.000): partidos de las 5 grandes ligas de Europa + Liga Profesional argentina + Champions League y Copa Libertadores, con **cuotas de apertura congeladas**. Apuestas simples y combinadas, tablas de posiciones con forma de cada equipo, resultados.
- **Fantasy**: equipo de 11 en 4-4-2 con jugadores reales de esas 8 competiciones, sin presupuesto y con máximo 2 por club. Suma puntos cada fecha (martes a martes) con la tabla del Fantasy de la Premier League, a partir de las estadísticas de cada partido.
- **Ranking** entre amigos y página de reglas.

Todo cuesta **US$ 0**: GitHub Pages (la página), GitHub Actions (el robot diario) y Supabase (cuentas y ranking), en sus planes gratis.

---

## Cómo funciona

```
GitHub Actions (robot, 4 veces por día)
  ├─ scripts/update_prices.py    → data/prices.json     (Yahoo Finance)
  ├─ scripts/update_football.py  → data/football.json   (ESPN: partidos, cuotas, resultados)
  │                                data/standings.json  (ESPN: tablas)
  ├─ scripts/update_fantasy.py   → data/fantasy-players.json (ESPN: planteles)
  │                                data/fantasy.json, data/fantasy/<fecha>.json (estadísticas por jugador)
  └─ publica la página en GitHub Pages

Página (index.html + js/)
  ├─ lee data/*.json
  ├─ guarda las jugadas de cada uno en Supabase (o en el navegador, en modo local)
  └─ recalcula carteras y apuestas con reglas fijas (js/engine-*.js)
```

No hace falta ninguna clave de APIs de datos: Yahoo y ESPN son públicas.

---

## Puesta en marcha

### Paso 1 — Subir el proyecto a GitHub

El repositorio tiene que ser **público** (GitHub Pages gratis solo funciona con repos públicos).

Opción fácil: pedile a Claude "subilo a GitHub" (usa el `gh` que ya tenés instalado).

Opción manual, desde esta carpeta:

```bash
gh repo create al-cierre --public --source . --push
```

### Paso 2 — Activar la página y el robot

1. En GitHub, abrí el repo → **Settings** → **Pages** → en *Build and deployment / Source* elegí **GitHub Actions**.
2. Andá a la pestaña **Actions** → workflow **"Robot diario y publicación"** → **Run workflow**.
3. Cuando termine (2-3 minutos), la página queda en `https://TU-USUARIO.github.io/al-cierre/`.

Desde ahí el robot corre solo a las **00:41**, a las **06:23** (respaldo), a las **12:17** y a las **18:47** (hora argentina). GitHub puede demorar las corridas programadas varios minutos, y a veces una se pierde.

> Si GitHub alguna vez desactiva el robot por inactividad (pasa después de 60 días sin cambios en el repo), se reactiva con un clic en la pestaña Actions.

### Paso 3 — Cuentas y ranking (Supabase)

Sin este paso el juego anda en **modo local**: cada uno juega en su navegador y no hay ranking.

1. Creá una cuenta gratis en <https://supabase.com> → **New project** (cualquier nombre, región *South America (São Paulo)*). Guardá la contraseña de la base que te pide.
2. En el proyecto: **SQL Editor** → **New query** → pegá todo el contenido de [`supabase/schema.sql`](supabase/schema.sql) → **Run**.
   Si ya lo habías corrido antes de que existiera el fantasy, volvé a correrlo entero: se puede correr más de una vez sin borrar nada.
3. **Authentication** → **Sign In / Providers** → **Email**: desactivá **"Confirm email"** (así tus amigos entran sin tener que confirmar un mail). Guardá.
4. **Authentication** → **URL Configuration** → *Site URL*: poné la dirección de tu página (`https://TU-USUARIO.github.io/al-cierre/`).
5. **Project Settings** → **API** (o *Data API*): copiá **Project URL** y la clave **anon / public**.
6. Pegalas en [`js/config.js`](js/config.js):
   ```js
   SUPABASE_URL: "https://xxxx.supabase.co",
   SUPABASE_ANON_KEY: "eyJhbGciOi...",
   ```
   La clave *anon* está hecha para ir en la página: es pública. **Nunca** pongas la clave *service_role*.
7. Subí el cambio (`git commit -am "Supabase" && git push`) o pedíselo a Claude. En un par de minutos la página pasa a modo online.

Los proyectos gratis de Supabase se pausan si pasan 7 días sin uso; el robot diario le hace una consulta mínima para que eso no pase.

### Paso 4 — Invitar amigos

El ranking es por **grupos privados**: solo compiten entre sí los que ponen el mismo código.

1. Entrá a la pestaña **Ranking** → **Crear un grupo** (ponele un nombre). El juego te da un código de 8 caracteres.
2. Tocá **Copiar invitación** y mandalo por WhatsApp: trae el link y el código.
3. Cada amigo abre el link, toca **Ingresar → Soy nuevo**, elige un apodo y confirma **Unirme al grupo**.

Cada uno puede estar en varios grupos y salir cuando quiera. Nadie fuera de tus grupos ve tu apodo ni tus jugadas.

---

## Probar en tu compu

```bash
python -m http.server 8000
```

y abrí <http://localhost:8000>. (Abrir `index.html` con doble clic no funciona: el navegador bloquea la lectura de los datos.)

Para actualizar los datos a mano: `python scripts/update_prices.py`, `python scripts/update_football.py` y después `python scripts/update_fantasy.py`.

Tests de las reglas de cálculo: `node --test tests/engine.test.mjs tests/fantasy.test.mjs`.

---

## Reglas importantes (resumen)

- **Inversiones, modo libre** (sin Supabase, sin ranking): se compra y se vende en el momento, al último precio de cierre publicado.
- **Inversiones, modo competición** (con cuenta, cuenta para el ranking): toda orden se ejecuta al próximo precio de cierre. Acciones e índices cierran a las 18:00 ARG (17:00 de marzo a noviembre), oro 15:30, petróleo 16:30 y cripto 21:00. Las órdenes pendientes se pueden cancelar hasta ese cierre. El ranking siempre recalcula con esta regla.
- **Apuestas:** cuota de apertura congelada. Se apuesta hasta que empieza el partido (con horario a confirmar, hasta las 23:59 del día anterior). 1X2 a los 90 minutos: si hay alargue o penales, cuenta empate. En ese caso Más/Menos goles se anula.
- **Fantasy:** juega el último equipo guardado antes de que empiece la fecha (martes 12:00 ARG). Puntos del Fantasy de la Premier League salvo bonus y contribuciones defensivas (ESPN no da esos datos).
- **Juego limpio:** la hora de cada jugada la pone el servidor, y nada se puede borrar ni modificar.

El detalle completo está en la pestaña **Cómo se juega**.

## Personalizar

- Capital inicial y máximo de selecciones en una combinada: [`js/config.js`](js/config.js). Si lo cambiás con el juego empezado, cambian los números de todos.
- Lista de activos: `ASSETS` en [`scripts/update_prices.py`](scripts/update_prices.py) (símbolos de Yahoo Finance).
- Ligas: `LEAGUES` en [`scripts/update_football.py`](scripts/update_football.py) (códigos de ESPN). Para el fantasy, también `DOMESTIC` / `CUPS` en [`scripts/update_fantasy.py`](scripts/update_fantasy.py).
- Puntos y tope por club del fantasy: `PTS` y `MAX_PER_CLUB` en [`js/engine-fantasy.js`](js/engine-fantasy.js). Si los cambiás con el torneo empezado, se recalculan los puntos de todos.

## Limitaciones conocidas

- Yahoo Finance y ESPN no son APIs oficiales: si cambian su formato, el robot puede fallar hasta que se ajuste el script. El juego sigue funcionando con los últimos datos y resuelve lo pendiente cuando vuelven.
- Las cuotas de DraftKings no siempre están para todos los partidos (sobre todo en Argentina). Sin cuota, no se puede apostar a ese partido.
- Los feriados de EE.UU. no se avisan antes: una orden mandada en un feriado se ejecuta al cierre del siguiente día hábil.

Datos: Yahoo Finance, ESPN / DraftKings. Gráficos: [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) (Apache 2.0). Juego sin dinero real.
