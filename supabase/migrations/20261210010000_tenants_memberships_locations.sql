-- Fase C, paso C1: negocio, personas y sucursales (docs/fase-c/datos.md).
--
-- Solo agrega. Cada cuenta existente recibe un negocio con el MISMO id que su
-- perfil (tenant.id = owner_id), una membresía de dueña y una sucursal
-- "Principal". Las tablas de negocio ganan tenant_id = owner_id.
--
-- Las políticas RLS actuales (owner_id = auth.uid()) NO cambian aquí: mientras
-- cada negocio tenga una sola persona, filtrar por dueño o por negocio da lo
-- mismo. Se cambian en C2, cuando existan empleados.
--
-- Zona horaria y moneda se guardan por negocio, pero todavía no se pueden
-- cambiar: las funciones SQL actuales asumen America/Managua y córdobas.

begin;

-- ---------------------------------------------------------------------------
-- Tablas
-- ---------------------------------------------------------------------------

create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Mi negocio' check (length(btrim(name)) between 1 and 120),
  country text not null default 'NI' check (country ~ '^[A-Z]{2}$'),
  currency text not null default 'NIO' check (currency ~ '^[A-Z]{3}$'),
  timezone text not null default 'America/Managua' check (length(timezone) between 1 and 64),
  locale text not null default 'es-NI' check (length(locale) between 2 and 16),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.memberships (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'cashier', 'warehouse')),
  status text not null default 'active' check (status in ('active', 'invited', 'revoked')),
  -- Vacío significa todas las sucursales.
  allowed_location_ids uuid[] not null default '{}',
  max_discount_percent numeric(5,2) check (max_discount_percent between 0 and 100),
  invited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);

-- Un solo dueño por negocio.
create unique index if not exists memberships_one_owner
  on public.memberships (tenant_id) where role = 'owner';
create index if not exists memberships_user_idx
  on public.memberships (user_id) where status = 'active';

create table if not exists public.locations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  kind text not null default 'store' check (kind in ('store', 'warehouse')),
  is_default boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists locations_tenant_idx on public.locations (tenant_id);
-- Una sola sucursal predeterminada activa por negocio.
create unique index if not exists locations_one_default
  on public.locations (tenant_id) where is_default and archived_at is null;

drop trigger if exists tenants_set_updated_at on public.tenants;
create trigger tenants_set_updated_at before update on public.tenants
  for each row execute function public.set_updated_at();
drop trigger if exists memberships_set_updated_at on public.memberships;
create trigger memberships_set_updated_at before update on public.memberships
  for each row execute function public.set_updated_at();
drop trigger if exists locations_set_updated_at on public.locations;
create trigger locations_set_updated_at before update on public.locations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Un negocio por cada cuenta, existente o nueva
-- ---------------------------------------------------------------------------

create or replace function public.ensure_owner_tenant(p_owner uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.tenants (id, name)
  values (p_owner, coalesce(nullif(btrim(p_name), ''), 'Mi negocio'))
  on conflict (id) do nothing;

  insert into public.memberships (tenant_id, user_id, role)
  values (p_owner, p_owner, 'owner')
  on conflict (tenant_id, user_id) do nothing;

  insert into public.locations (tenant_id, name, is_default)
  select p_owner, 'Principal', true
  where not exists (select 1 from public.locations l where l.tenant_id = p_owner);
end;
$$;

revoke all on function public.ensure_owner_tenant(uuid, text) from public, anon, authenticated;

create or replace function public.create_owner_tenant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ensure_owner_tenant(new.id, new.display_name);
  return new;
end;
$$;

revoke all on function public.create_owner_tenant() from public, anon, authenticated;

-- El nombre empieza por "a" a propósito: Postgres dispara los triggers en orden
-- alfabético y el negocio debe existir antes de que profiles_create_business_*
-- inserten filas con tenant_id.
drop trigger if exists profiles_a_create_tenant on public.profiles;
create trigger profiles_a_create_tenant after insert on public.profiles
  for each row execute function public.create_owner_tenant();

-- Al borrar la cuenta se borra su negocio, igual que hoy se borran sus datos.
create or replace function public.delete_owner_tenant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.tenants where id = old.id;
  return old;
end;
$$;

revoke all on function public.delete_owner_tenant() from public, anon, authenticated;

drop trigger if exists profiles_delete_tenant on public.profiles;
create trigger profiles_delete_tenant after delete on public.profiles
  for each row execute function public.delete_owner_tenant();

-- Rellenar las cuentas existentes. El nombre sale del perfil del negocio y,
-- si no hay, del nombre de la cuenta.
select public.ensure_owner_tenant(p.id, coalesce(bp.business_name, p.display_name))
from public.profiles p
left join public.business_profiles bp on bp.owner_id = p.id;

-- El nombre del negocio se sigue editando en business_profiles; se copia aquí.
create or replace function public.sync_business_name_to_tenant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if nullif(btrim(new.business_name), '') is not null then
    update public.tenants set name = btrim(new.business_name)
    where id = new.owner_id and name is distinct from btrim(new.business_name);
  end if;
  return new;
end;
$$;

revoke all on function public.sync_business_name_to_tenant() from public, anon, authenticated;

drop trigger if exists business_profiles_sync_tenant_name on public.business_profiles;
create trigger business_profiles_sync_tenant_name
  after insert or update of business_name on public.business_profiles
  for each row execute function public.sync_business_name_to_tenant();

-- ---------------------------------------------------------------------------
-- tenant_id en las tablas de negocio
-- ---------------------------------------------------------------------------

-- Las funciones SQL actuales solo escriben owner_id; este trigger completa
-- tenant_id. En C1 siempre son iguales.
create or replace function public.fill_tenant_from_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.tenant_id is null then
    new.tenant_id := new.owner_id;
  end if;
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'bale_other_expense_items', 'bales', 'business_history', 'business_profiles',
    'business_settings', 'cash_reconciliations', 'categories', 'customers',
    'daily_summaries', 'damaged_products', 'expenses', 'monthly_expense_commitments',
    'products', 'product_variants',
    'sale_additional_payments', 'sales'
  ] loop
    execute format('alter table public.%I add column if not exists tenant_id uuid', t);
    -- Rellenar sin disparar los triggers de la tabla: cambiarían updated_at,
    -- rechazarían pacas archivadas y recalcularían resúmenes.
    execute format('alter table public.%I disable trigger user', t);
    execute format('update public.%I set tenant_id = owner_id where tenant_id is null', t);
    execute format('alter table public.%I enable trigger user', t);
    execute format('alter table public.%I alter column tenant_id set not null', t);
    execute format(
      'alter table public.%I drop constraint if exists %I, add constraint %I
         foreign key (tenant_id) references public.tenants(id) on delete cascade',
      t, t || '_tenant_id_fkey', t || '_tenant_id_fkey');
    execute format('drop trigger if exists a_fill_tenant on public.%I', t);
    execute format(
      'create trigger a_fill_tenant before insert on public.%I
         for each row execute function public.fill_tenant_from_owner()', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Negocio activo
-- ---------------------------------------------------------------------------

-- Negocio de la petición: el que fija la API en app.tenant_id o, si no hay
-- (la app con Supabase directo), el propio de la cuenta. Devuelve null si la
-- persona no tiene una membresía activa en él.
create or replace function public.current_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.tenant_id
  from public.memberships m
  where m.user_id = auth.uid()
    and m.status = 'active'
    and m.tenant_id = coalesce(nullif(current_setting('app.tenant_id', true), '')::uuid, auth.uid());
$$;

-- security definer evita que las políticas de memberships se consulten a sí
-- mismas (recursión infinita).
create or replace function public.has_tenant_role(p_tenant uuid, p_roles text[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.tenant_id = p_tenant
      and m.user_id = auth.uid()
      and m.status = 'active'
      and (p_roles is null or m.role = any (p_roles))
  );
$$;

revoke all on function public.current_tenant_id() from public, anon;
revoke all on function public.has_tenant_role(uuid, text[]) from public, anon;
grant execute on function public.current_tenant_id() to authenticated;
grant execute on function public.has_tenant_role(uuid, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Acceso. En C1 solo lectura: crear negocios, invitar personas y editar
-- sucursales llega en C2.
-- ---------------------------------------------------------------------------

alter table public.tenants enable row level security;
alter table public.memberships enable row level security;
alter table public.locations enable row level security;

-- Sin exigir cuenta activa: /v1/me las necesita para explicar por qué no hay
-- acceso, igual que profiles.
drop policy if exists "Members read their tenants" on public.tenants;
create policy "Members read their tenants" on public.tenants
  for select to authenticated
  using (public.has_tenant_role(id));

drop policy if exists "People read their memberships" on public.memberships;
create policy "People read their memberships" on public.memberships
  for select to authenticated
  using (user_id = (select auth.uid()) or public.has_tenant_role(tenant_id, array['owner', 'admin']));

drop policy if exists "Members read their locations" on public.locations;
create policy "Members read their locations" on public.locations
  for select to authenticated
  using (public.has_tenant_role(tenant_id) and public.current_account_is_active());

revoke all on public.tenants, public.memberships, public.locations from anon, authenticated;
grant select on public.tenants, public.memberships, public.locations to authenticated;

commit;
