-- Recuperar el acceso sin compartir contraseñas: el administrador genera un
-- enlace de un solo uso y la persona define su nueva contraseña.
-- Igual que las invitaciones, el token original nunca se guarda en la base.
begin;

create table if not exists public.password_reset_links (
  id uuid primary key default gen_random_uuid(),
  code_digest text not null unique check (code_digest ~ '^[0-9a-f]{64}$'),
  code_hint text not null check (char_length(code_hint) = 8),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'processing', 'used', 'revoked', 'expired')),
  expires_at timestamptz not null,
  processing_attempt_id uuid,
  processing_started_at timestamptz,
  created_by uuid not null references public.profiles(id) on delete restrict,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint password_reset_links_expiration check (expires_at > created_at),
  constraint password_reset_links_usage check (
    (status = 'used' and used_at is not null) or (status <> 'used' and used_at is null)
  )
);

-- Solo un enlace vigente por cuenta: crear uno nuevo revoca el anterior.
create unique index if not exists password_reset_links_open_user_idx
  on public.password_reset_links(user_id)
  where status in ('pending', 'processing');

drop trigger if exists password_reset_links_set_updated_at on public.password_reset_links;
create trigger password_reset_links_set_updated_at before update on public.password_reset_links
for each row execute procedure public.set_updated_at();

alter table public.password_reset_links enable row level security;
revoke all on public.password_reset_links from public, anon, authenticated;
grant all on public.password_reset_links to service_role;

create or replace function public.admin_create_password_reset_link(
  p_user_id uuid,
  p_expires_in_hours integer default 24
)
returns table (
  link_id uuid,
  reset_token text,
  username text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_username text;
  v_token text;
  v_id uuid;
  v_expires_at timestamptz;
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  if p_expires_in_hours is null or p_expires_in_hours not between 1 and 72 then
    raise exception 'La vigencia del enlace debe estar entre 1 y 72 horas.';
  end if;

  select * into v_profile from public.profiles where id = p_user_id;
  if not found then
    raise exception 'La cuenta no existe.' using errcode = 'P0002';
  end if;
  if v_profile.account_role = 'admin' or v_profile.service_plan = 'internal' then
    raise exception 'Las cuentas administrativas no se restablecen desde el portal.' using errcode = '42501';
  end if;
  if v_profile.access_status = 'closed' then
    raise exception 'La cuenta está cerrada. Reactívala antes de crear un enlace.';
  end if;

  select lower(split_part(u.email, '@', 1)) into v_username
  from auth.users u where u.id = p_user_id;
  if v_username is null or v_username = '' then
    raise exception 'La cuenta no tiene un usuario de acceso.';
  end if;

  update public.password_reset_links l
  set status = 'revoked', revoked_at = now(), processing_attempt_id = null, processing_started_at = null
  where l.user_id = p_user_id and l.status in ('pending', 'processing');

  v_token := translate(rtrim(encode(uuid_send(gen_random_uuid()), 'base64'), '='), '+/', '-_');
  v_expires_at := now() + make_interval(hours => p_expires_in_hours);

  insert into public.password_reset_links (code_digest, code_hint, user_id, expires_at, created_by)
  values (
    encode(pg_catalog.sha256(convert_to(v_token, 'UTF8')), 'hex'), right(v_token, 8),
    p_user_id, v_expires_at, auth.uid()
  ) returning id into v_id;

  insert into public.admin_account_events (target_user_id, actor_user_id, action, admin_notes)
  values (p_user_id, auth.uid(), 'password_reset_link_created',
    'Enlace de nueva contraseña de un solo uso; vence en ' || p_expires_in_hours || ' h.');

  return query select v_id, v_token, v_username, v_expires_at;
end;
$$;

-- Estas RPC solo pueden ser invocadas por el backend con service_role.
create or replace function public.preview_password_reset(p_code_digest text)
returns table (
  username text,
  display_name text,
  expires_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select lower(split_part(u.email, '@', 1)), p.display_name, l.expires_at
  from public.password_reset_links l
  join public.profiles p on p.id = l.user_id
  join auth.users u on u.id = l.user_id
  where l.code_digest = p_code_digest
    and (
      l.status = 'pending'
      or (l.status = 'processing' and l.processing_started_at < now() - interval '15 minutes')
    )
    and l.expires_at > now();
$$;

create or replace function public.claim_password_reset(p_code_digest text, p_attempt_id uuid)
returns table (
  link_id uuid,
  user_id uuid,
  username text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with claimed as (
    update public.password_reset_links l
    set status = 'processing', processing_attempt_id = p_attempt_id, processing_started_at = now()
    where l.code_digest = p_code_digest
      and (
        l.status = 'pending'
        or (l.status = 'processing' and l.processing_started_at < now() - interval '15 minutes')
      )
      and l.expires_at > now()
    returning l.id, l.user_id
  )
  select c.id, c.user_id, lower(split_part(u.email, '@', 1))
  from claimed c join auth.users u on u.id = c.user_id;
end;
$$;

create or replace function public.release_password_reset(p_attempt_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.password_reset_links
  set status = case when expires_at > now() then 'pending' else 'expired' end,
    processing_attempt_id = null, processing_started_at = null
  where processing_attempt_id = p_attempt_id and status = 'processing';
  return found;
end;
$$;

create or replace function public.complete_password_reset(p_attempt_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_link public.password_reset_links;
begin
  select * into v_link
  from public.password_reset_links
  where processing_attempt_id = p_attempt_id and status = 'processing'
  for update;
  if not found then
    raise exception 'El enlace ya no está disponible.' using errcode = 'P0002';
  end if;

  update public.password_reset_links
  set status = 'used', used_at = now(), processing_attempt_id = null, processing_started_at = null
  where id = v_link.id;

  -- Cierra las sesiones abiertas en otros dispositivos: con la contraseña
  -- anterior ya no se puede renovar el acceso. Se omite donde auth.sessions
  -- no existe (pruebas locales).
  if to_regclass('auth.sessions') is not null then
    begin
      execute 'delete from auth.sessions where user_id = $1' using v_link.user_id;
    exception when insufficient_privilege then
      null; -- La contraseña ya cambió; las sesiones vencerán por su cuenta.
    end;
  end if;

  insert into public.admin_account_events (target_user_id, actor_user_id, action, admin_notes)
  values (v_link.user_id, v_link.user_id, 'password_reset_completed',
    'La persona definió una nueva contraseña con un enlace de un solo uso.');
  return true;
end;
$$;

revoke execute on function public.admin_create_password_reset_link(uuid, integer) from public, anon;
grant execute on function public.admin_create_password_reset_link(uuid, integer) to authenticated;

revoke execute on function public.preview_password_reset(text) from public, anon, authenticated;
revoke execute on function public.claim_password_reset(text, uuid) from public, anon, authenticated;
revoke execute on function public.release_password_reset(uuid) from public, anon, authenticated;
revoke execute on function public.complete_password_reset(uuid) from public, anon, authenticated;
grant execute on function public.preview_password_reset(text) to service_role;
grant execute on function public.claim_password_reset(text, uuid) to service_role;
grant execute on function public.release_password_reset(uuid) to service_role;
grant execute on function public.complete_password_reset(uuid) to service_role;

notify pgrst, 'reload schema';
commit;
