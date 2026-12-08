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

-- Acciones de los jugadores: órdenes, cancelaciones, apuestas y equipos del fantasy.
-- Es un registro de solo-agregar: nadie puede modificar ni borrar lo que ya hizo.
create table if not exists public.actions (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  game text not null check (game in ('stocks', 'bets', 'fantasy')),
  kind text not null check (kind in ('order', 'cancel', 'bet', 'team')),
  payload jsonb not null check (pg_column_size(payload) < 4000),
  created_at timestamptz not null default now()
);
create index if not exists actions_user_idx on public.actions (user_id, id);

-- Juegos y jugadas permitidos. Se rehace siempre, así una base creada antes del fantasy queda al día.
alter table public.actions drop constraint if exists actions_game_check;
alter table public.actions add constraint actions_game_check check (game in ('stocks', 'bets', 'fantasy'));
alter table public.actions drop constraint if exists actions_kind_check;
alter table public.actions add constraint actions_kind_check check (kind in ('order', 'cancel', 'bet', 'team'));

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

-- Grupos privados: el ranking es solo entre los que pusieron el mismo código.
create table if not exists public.groups (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null check (char_length(name) between 2 and 40),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.group_members (
  group_id bigint not null references public.groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user_idx on public.group_members (user_id);

-- Grupos a los que pertenezco y compañeros de grupo (incluido yo).
-- "security definer" para que las reglas de seguridad no se llamen a sí mismas.
create or replace function public.my_group_ids()
returns setof bigint language sql stable security definer set search_path = public as $$
  select group_id from public.group_members where user_id = auth.uid()
$$;

create or replace function public.my_mates()
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct b.user_id
  from public.group_members a join public.group_members b on b.group_id = a.group_id
  where a.user_id = auth.uid()
$$;

-- Crear un grupo: genera un código de 8 caracteres y te suma como primer integrante.
create or replace function public.create_group(group_name text)
returns public.groups language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
  c text;
begin
  if auth.uid() is null then raise exception 'Ingresá para crear un grupo.'; end if;
  group_name := trim(coalesce(group_name, ''));
  if char_length(group_name) not between 2 and 40 then
    raise exception 'El nombre del grupo tiene que tener entre 2 y 40 caracteres.';
  end if;
  if (select count(*) from public.groups where created_by = auth.uid()) >= 10 then
    raise exception 'Ya creaste 10 grupos: no se pueden crear más.';
  end if;
  loop
    c := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.groups where code = c);
  end loop;
  insert into public.groups (code, name, created_by) values (c, group_name, auth.uid()) returning * into g;
  insert into public.group_members (group_id, user_id) values (g.id, auth.uid());
  return g;
end $$;

-- Unirse con un código (se ignoran espacios, guiones y mayúsculas/minúsculas).
create or replace function public.join_group(join_code text)
returns public.groups language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
begin
  if auth.uid() is null then raise exception 'Ingresá para unirte a un grupo.'; end if;
  select * into g from public.groups
    where code = upper(regexp_replace(coalesce(join_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then raise exception 'No existe ningún grupo con ese código.'; end if;
  if not exists (select 1 from public.group_members where group_id = g.id and user_id = auth.uid()) then
    if (select count(*) from public.group_members where group_id = g.id) >= 50 then
      raise exception 'Ese grupo está lleno (50 jugadores).';
    end if;
    insert into public.group_members (group_id, user_id) values (g.id, auth.uid());
  end if;
  return g;
end $$;

-- Salir de un grupo. Si queda vacío, se borra.
create or replace function public.leave_group(gid bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.group_members where group_id = gid and user_id = auth.uid();
  if not exists (select 1 from public.group_members where group_id = gid) then
    delete from public.groups where id = gid;
  end if;
end $$;

revoke execute on function public.my_group_ids(), public.my_mates(), public.create_group(text),
  public.join_group(text), public.leave_group(bigint) from public, anon;
grant execute on function public.my_group_ids(), public.my_mates(), public.create_group(text),
  public.join_group(text), public.leave_group(bigint) to authenticated;

-- Seguridad por fila (RLS)
alter table public.profiles enable row level security;
alter table public.actions enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;

-- Solo ves tu perfil y los de quienes comparten un grupo con vos.
drop policy if exists "perfiles visibles" on public.profiles;
create policy "perfiles visibles" on public.profiles
  for select to authenticated using (id = auth.uid() or id in (select public.my_mates()));

drop policy if exists "crear mi perfil" on public.profiles;
create policy "crear mi perfil" on public.profiles
  for insert to authenticated with check (id = auth.uid());

drop policy if exists "editar mi perfil" on public.profiles;
create policy "editar mi perfil" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Solo ves tus jugadas y las de quienes comparten un grupo con vos.
drop policy if exists "acciones visibles para jugadores" on public.actions;
create policy "acciones visibles para jugadores" on public.actions
  for select to authenticated using (user_id = auth.uid() or user_id in (select public.my_mates()));

drop policy if exists "registrar mis acciones" on public.actions;
create policy "registrar mis acciones" on public.actions
  for insert to authenticated with check (user_id = auth.uid());

-- Sin políticas de UPDATE ni DELETE en actions: no se pueden modificar ni borrar.

-- Grupos: solo se ven los tuyos. Crear, unirse y salir, solo con las funciones de arriba.
drop policy if exists "mis grupos" on public.groups;
create policy "mis grupos" on public.groups
  for select to authenticated using (id in (select public.my_group_ids()));

drop policy if exists "integrantes de mis grupos" on public.group_members;
create policy "integrantes de mis grupos" on public.group_members
  for select to authenticated using (group_id in (select public.my_group_ids()));

revoke all on public.profiles, public.actions, public.groups, public.group_members from anon;
grant select on public.profiles to authenticated;
grant insert, update on public.profiles to authenticated;
grant select, insert on public.actions to authenticated;
grant select on public.groups, public.group_members to authenticated;
