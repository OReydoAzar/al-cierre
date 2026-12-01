-- =====================================================================
-- Al Cierre — esquema de Supabase
-- Pegar TODO este archivo en Supabase > SQL Editor > New query, y apretar "Run".
-- Se puede correr más de una vez sin romper nada.
-- =====================================================================

-- Perfiles (apodo visible en el ranking)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null unique check (char_length(nickname) between 2 and 24),
  created_at timestamptz not null default now()
);

-- Acciones de los jugadores: órdenes, cancelaciones y apuestas.
-- Es un registro de solo-agregar: nadie puede modificar ni borrar lo que ya hizo.
create table if not exists public.actions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game text not null check (game in ('stocks', 'bets')),
  kind text not null check (kind in ('order', 'cancel', 'bet')),
  payload jsonb not null check (pg_column_size(payload) < 4000),
  created_at timestamptz not null default now()
);
create index if not exists actions_user_idx on public.actions (user_id, id);

-- La hora y el dueño de cada acción los pone SIEMPRE el servidor:
-- así nadie puede comprar "en el pasado" ni apostar a nombre de otro.
create or replace function public.actions_force_server_fields()
returns trigger language plpgsql as $$
begin
  new.created_at := now();
  new.user_id := auth.uid();
  return new;
end $$;

drop trigger if exists actions_force on public.actions;
create trigger actions_force before insert on public.actions
  for each row execute function public.actions_force_server_fields();

-- Al registrarse, se crea el perfil con el apodo elegido (si está repetido, se le agrega un sufijo).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  nick text;
begin
  nick := coalesce(nullif(trim(new.raw_user_meta_data ->> 'nickname'), ''), split_part(new.email, '@', 1));
  nick := left(nick, 18);
  if char_length(nick) < 2 then
    nick := nick || '_' || substr(new.id::text, 1, 3);
  end if;
  if exists (select 1 from public.profiles where lower(nickname) = lower(nick)) then
    nick := nick || '_' || substr(new.id::text, 1, 4);
  end if;
  insert into public.profiles (id, nickname) values (new.id, nick) on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Seguridad por fila (RLS)
alter table public.profiles enable row level security;
alter table public.actions enable row level security;

drop policy if exists "perfiles visibles" on public.profiles;
create policy "perfiles visibles" on public.profiles
  for select to anon, authenticated using (true);

drop policy if exists "crear mi perfil" on public.profiles;
create policy "crear mi perfil" on public.profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists "editar mi perfil" on public.profiles;
create policy "editar mi perfil" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "acciones visibles para jugadores" on public.actions;
create policy "acciones visibles para jugadores" on public.actions
  for select to authenticated using (true);

drop policy if exists "registrar mis acciones" on public.actions;
create policy "registrar mis acciones" on public.actions
  for insert to authenticated with check (user_id = auth.uid());

-- Sin políticas de UPDATE ni DELETE en actions: no se pueden modificar ni borrar.

grant select on public.profiles to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant select, insert on public.actions to authenticated;
