# Cómo poner en marcha "Al Cierre"

## Dónde está ahora
- Página publicada: https://oreydoazar.github.io/al-cierre/
- Repo: https://github.com/OReydoAzar/al-cierre
- El robot actualiza precios y partidos solo (00:41, 06:23 de respaldo y 12:17 hora argentina).
- **Falta solo Supabase** (cuentas + ranking). Sin eso, cada uno juega en su navegador y no hay ranking.

---

## Paso 1 — Crear el proyecto en Supabase (gratis)
1. Entrá a https://supabase.com y creá una cuenta.
2. **New project** → cualquier nombre, región *South America (São Paulo)*. Guardá la contraseña que te pide.

## Paso 2 — Crear las tablas
1. En el proyecto: **SQL Editor** → **New query**.
2. Pegá todo el contenido de `supabase/schema.sql` → **Run**.

## Paso 3 — Dejar entrar amigos sin confirmar mail
1. **Authentication** → **Sign In / Providers** → **Email**.
2. Desactivá **"Confirm email"** → Guardar.
3. **Authentication** → **URL Configuration** → *Site URL*: `https://oreydoazar.github.io/al-cierre/`

## Paso 4 — Copiar las claves
1. **Project Settings** → **API** (o *Data API*).
2. Copiá **Project URL** y la clave **anon / public**.
   (Nunca la `service_role`.)
3. Pegalas en `js/config.js`:
   ```js
   SUPABASE_URL: "https://xxxx.supabase.co",
   SUPABASE_ANON_KEY: "eyJhbGciOi...",
   ```

## Paso 5 — Publicar el cambio
Lo más fácil: decile a Claude **"ya pegué las claves de Supabase, subilo"**.

A mano:
```bash
git pull
git commit -am "Supabase"
git push
```
(`git pull` primero, porque el robot también hace commits.)

En 2-3 minutos la página pasa a modo online.

## Paso 6 — Invitar amigos
Pasales el link. Cada uno toca **Ingresar → Soy nuevo**, elige apodo y ya aparece en el ranking.

---

## Probarlo en tu compu (opcional)
```bash
python -m http.server 8000
```
Abrí http://localhost:8000 (con doble clic en `index.html` no anda).

Tests: `node --test tests/engine.test.mjs`

## Si algo falla
- Si el robot se desactiva (60 días sin cambios): pestaña **Actions** del repo → reactivarlo con un clic.
- Detalle completo en `README.md`; estado del proyecto en `PROGRESO.md`.
