-- Libro comercial inmutable. Registra cobros manuales sin integrar una pasarela
-- ni almacenar tarjetas, cuentas bancarias o comprobantes sensibles.
begin;

create table if not exists public.account_billing_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  entry_type text not null check (entry_type in (
    'charge_scheduled', 'payment_confirmed', 'credit_applied',
    'period_extended', 'adjustment', 'account_suspended', 'account_reactivated'
  )),
  -- La llave es creada por el portal antes de enviar la petición. Evita que un
  -- reintento de red o doble clic contabilice el mismo movimiento dos veces.
  request_id uuid not null unique,
  pricing_plan_code text check (pricing_plan_code is null or pricing_plan_code in (
    'standard_monthly', 'founder_monthly', 'demo'
  )),
  amount_cents integer not null default 0,
  currency_code text not null default 'NIO' check (currency_code = 'NIO'),
  payment_method text check (payment_method is null or payment_method in ('cash', 'transfer', 'other')),
  payment_reference text check (payment_reference is null or char_length(trim(payment_reference)) between 3 and 120),
  received_at timestamptz,
  effective_at timestamptz not null default now(),
  covered_period_started_at timestamptz,
  covered_period_ends_at timestamptz,
  related_entry_id uuid references public.account_billing_entries(id) on delete restrict,
  internal_note text check (internal_note is null or char_length(trim(internal_note)) between 1 and 500),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint account_billing_entries_amount_by_type check (
    (entry_type in ('charge_scheduled', 'payment_confirmed', 'credit_applied') and amount_cents > 0)
    or (entry_type = 'adjustment' and amount_cents <> 0)
    or (entry_type in ('period_extended', 'account_suspended', 'account_reactivated') and amount_cents = 0)
  ),
  constraint account_billing_entries_payment_evidence check (
    (entry_type = 'payment_confirmed'
      and payment_method is not null
      and payment_reference is not null
      and received_at is not null)
    or (entry_type <> 'payment_confirmed'
      and payment_method is null
      and payment_reference is null
      and received_at is null)
  ),
  constraint account_billing_entries_period_dates check (
    (covered_period_started_at is null and covered_period_ends_at is null)
    or (covered_period_started_at is not null
      and covered_period_ends_at is not null
      and covered_period_ends_at > covered_period_started_at)
  )
);

-- Una misma referencia de pago no puede volver a aplicarse a la misma cuenta.
-- La referencia debe ser mínima: por ejemplo, el folio del recibo o comprobante;
-- nunca se deben guardar números de tarjeta o cuenta.
create unique index if not exists account_billing_entries_payment_reference_idx
  on public.account_billing_entries(owner_id, lower(payment_reference))
  where entry_type = 'payment_confirmed';
create index if not exists account_billing_entries_owner_created_idx
  on public.account_billing_entries(owner_id, created_at desc);
create index if not exists account_billing_entries_effective_idx
  on public.account_billing_entries(effective_at desc, entry_type);

alter table public.account_billing_entries enable row level security;
revoke all on public.account_billing_entries from public, anon, authenticated;
grant all on public.account_billing_entries to service_role;

-- Incluso service_role debe añadir un movimiento correctivo en vez de alterar
-- un registro existente. El único escape consciente sería una migración futura
-- que cambie explícitamente esta regla, no una operación normal de la app.
create or replace function public.prevent_account_billing_entry_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'El libro de cobros es inmutable; registra un movimiento correctivo en lugar de editar o borrar.'
    using errcode = '55000';
end;
$$;

revoke execute on function public.prevent_account_billing_entry_mutation() from public, anon, authenticated;
drop trigger if exists account_billing_entries_immutable on public.account_billing_entries;
create trigger account_billing_entries_immutable
before update or delete on public.account_billing_entries
for each row execute procedure public.prevent_account_billing_entry_mutation();

create or replace function public.admin_list_account_billing_entries(p_owner_id uuid)
returns table (
  entry_id uuid,
  owner_id uuid,
  entry_type text,
  request_id uuid,
  pricing_plan_code text,
  amount_cents integer,
  currency_code text,
  payment_method text,
  payment_reference text,
  received_at timestamptz,
  effective_at timestamptz,
  covered_period_started_at timestamptz,
  covered_period_ends_at timestamptz,
  related_entry_id uuid,
  internal_note text,
  created_by uuid,
  created_by_name text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  if p_owner_id is null then
    raise exception 'Selecciona una cuenta.';
  end if;

  return query
  select
    e.id, e.owner_id, e.entry_type, e.request_id, e.pricing_plan_code,
    e.amount_cents, e.currency_code, e.payment_method, e.payment_reference,
    e.received_at, e.effective_at, e.covered_period_started_at,
    e.covered_period_ends_at, e.related_entry_id, e.internal_note,
    e.created_by, actor.display_name, e.created_at
  from public.account_billing_entries e
  left join public.profiles actor on actor.id = e.created_by
  where e.owner_id = p_owner_id
  order by e.created_at desc, e.id desc;
end;
$$;

create or replace function public.admin_confirm_account_payment(
  p_owner_id uuid,
  p_payment_method text,
  p_payment_reference text,
  p_internal_note text,
  p_request_id uuid,
  p_received_at timestamptz default null
)
returns table (
  entry_id uuid,
  owner_id uuid,
  pricing_plan_code text,
  amount_cents integer,
  currency_code text,
  covered_period_started_at timestamptz,
  covered_period_ends_at timestamptz,
  recorded_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_term public.account_commercial_terms;
  v_profile public.profiles;
  v_existing public.account_billing_entries;
  v_now timestamptz := now();
  v_received_at timestamptz := coalesce(p_received_at, now());
  v_method text := lower(trim(coalesce(p_payment_method, '')));
  v_reference text := nullif(trim(coalesce(p_payment_reference, '')), '');
  v_note text := nullif(trim(coalesce(p_internal_note, '')), '');
  v_period_starts_at timestamptz;
  v_period_ends_at timestamptz;
  v_plan_code text;
  v_amount_cents integer;
  v_entry_id uuid;
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  if p_owner_id is null or p_request_id is null then
    raise exception 'Selecciona una cuenta y conserva la llave de confirmación.';
  end if;
  if v_method not in ('cash', 'transfer', 'other') then
    raise exception 'El método de pago no es válido.';
  end if;
  if v_reference is null or char_length(v_reference) not between 3 and 120 then
    raise exception 'Escribe una referencia mínima del comprobante (entre 3 y 120 caracteres).';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'La nota interna no puede superar 500 caracteres.';
  end if;
  if v_received_at > v_now + interval '5 minutes' or v_received_at < v_now - interval '1 year' then
    raise exception 'La fecha de recepción del pago no es válida.';
  end if;

  select * into v_existing
  from public.account_billing_entries
  where request_id = p_request_id;
  if found then
    if v_existing.entry_type <> 'payment_confirmed' then
      raise exception 'Esta llave de confirmación ya pertenece a otro movimiento.' using errcode = '23505';
    end if;
    return query select
      v_existing.id, v_existing.owner_id, v_existing.pricing_plan_code,
      v_existing.amount_cents, v_existing.currency_code,
      v_existing.covered_period_started_at, v_existing.covered_period_ends_at,
      v_existing.created_at;
    return;
  end if;

  select * into v_term
  from public.account_commercial_terms term
  where term.owner_id = p_owner_id
  for update;
  if not found then
    raise exception 'La cuenta no tiene condiciones comerciales configuradas.' using errcode = 'P0002';
  end if;
  select * into v_profile
  from public.profiles
  where id = p_owner_id
  for update;
  if not found or v_profile.account_role = 'admin' or v_profile.service_plan = 'internal' then
    raise exception 'Solo se puede registrar un cobro para una cuenta cliente.';
  end if;
  if v_profile.access_status = 'closed' or v_term.billing_status = 'closed' then
    raise exception 'No se puede cobrar una cuenta cerrada; primero debe reactivarse formalmente.';
  end if;
  if v_term.plan_code = 'demo' then
    raise exception 'Las cuentas demo no tienen mensualidad.';
  end if;

  v_period_starts_at := greatest(
    v_now,
    coalesce(v_term.current_period_ends_at, v_now),
    coalesce(v_term.trial_ends_at, v_now)
  );
  v_plan_code := v_term.plan_code;
  if v_plan_code = 'founder_monthly'
    and v_term.founder_ends_at <= v_period_starts_at then
    v_plan_code := 'standard_monthly';
  end if;
  v_amount_cents := case v_plan_code
    when 'founder_monthly' then 40000
    when 'standard_monthly' then 75000
    else 0
  end;
  if v_amount_cents = 0 then
    raise exception 'La cuenta no tiene una mensualidad cobrable.';
  end if;
  v_period_ends_at := v_period_starts_at + interval '1 month';

  insert into public.account_billing_entries (
    owner_id, entry_type, request_id, pricing_plan_code, amount_cents,
    currency_code, payment_method, payment_reference, received_at,
    effective_at, covered_period_started_at, covered_period_ends_at,
    internal_note, created_by
  ) values (
    p_owner_id, 'payment_confirmed', p_request_id, v_plan_code, v_amount_cents,
    'NIO', v_method, v_reference, v_received_at, v_received_at,
    v_period_starts_at, v_period_ends_at, v_note, auth.uid()
  ) returning id into v_entry_id;

  update public.account_commercial_terms term
  set plan_code = v_plan_code,
    billing_status = 'active',
    monthly_amount_cents = v_amount_cents,
    trial_started_at = null,
    trial_ends_at = null,
    current_period_started_at = v_period_starts_at,
    current_period_ends_at = v_period_ends_at,
    founder_ends_at = case when v_plan_code = 'founder_monthly' then term.founder_ends_at else null end
  where term.owner_id = p_owner_id;

  update public.profiles
  set access_status = 'active',
    service_plan = 'paid_monthly',
    suspension_reason = null,
    trial_ends_at = null,
    next_payment_due_at = v_period_ends_at,
    last_admin_action_at = v_now,
    last_admin_action_by = auth.uid()
  where id = p_owner_id;

  insert into public.admin_account_events (
    target_user_id, actor_user_id, action,
    previous_access_status, new_access_status,
    previous_service_plan, new_service_plan,
    previous_account_role, new_account_role, admin_notes
  ) values (
    p_owner_id, auth.uid(),
    case when v_profile.access_status = 'suspended' then 'payment_reactivated' else 'payment_confirmed' end,
    v_profile.access_status, 'active',
    v_profile.service_plan, 'paid_monthly',
    v_profile.account_role, v_profile.account_role,
    v_note
  );

  return query select
    v_entry_id, p_owner_id, v_plan_code, v_amount_cents, 'NIO'::text,
    v_period_starts_at, v_period_ends_at, v_now;
end;
$$;

create or replace function public.admin_apply_account_month_credit(
  p_owner_id uuid,
  p_credit_reason text,
  p_internal_note text,
  p_request_id uuid
)
returns table (
  entry_id uuid,
  owner_id uuid,
  pricing_plan_code text,
  amount_cents integer,
  currency_code text,
  covered_period_started_at timestamptz,
  covered_period_ends_at timestamptz,
  recorded_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_term public.account_commercial_terms;
  v_profile public.profiles;
  v_existing public.account_billing_entries;
  v_now timestamptz := now();
  v_reason text := nullif(trim(coalesce(p_credit_reason, '')), '');
  v_note text := nullif(trim(coalesce(p_internal_note, '')), '');
  v_period_starts_at timestamptz;
  v_period_ends_at timestamptz;
  v_plan_code text;
  v_amount_cents integer;
  v_entry_id uuid;
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  if p_owner_id is null or p_request_id is null then
    raise exception 'Selecciona una cuenta y conserva la llave del crédito.';
  end if;
  if v_reason is null or char_length(v_reason) not between 3 and 120 then
    raise exception 'Explica el motivo del crédito en entre 3 y 120 caracteres.';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'La nota interna no puede superar 500 caracteres.';
  end if;

  select * into v_existing
  from public.account_billing_entries
  where request_id = p_request_id;
  if found then
    if v_existing.entry_type <> 'credit_applied' then
      raise exception 'Esta llave ya pertenece a otro movimiento.' using errcode = '23505';
    end if;
    return query select v_existing.id, v_existing.owner_id,
      v_existing.pricing_plan_code, v_existing.amount_cents, v_existing.currency_code,
      v_existing.covered_period_started_at, v_existing.covered_period_ends_at,
      v_existing.created_at;
    return;
  end if;

  select * into v_term from public.account_commercial_terms term where term.owner_id = p_owner_id for update;
  if not found then
    raise exception 'La cuenta no tiene condiciones comerciales configuradas.' using errcode = 'P0002';
  end if;
  select * into v_profile from public.profiles where id = p_owner_id for update;
  if not found or v_profile.account_role = 'admin' or v_profile.service_plan = 'internal' then
    raise exception 'Solo se puede aplicar un crédito a una cuenta cliente.';
  end if;
  if v_profile.access_status = 'closed' or v_term.billing_status = 'closed' then
    raise exception 'No se puede acreditar una cuenta cerrada.';
  end if;
  if v_term.plan_code = 'demo' then
    raise exception 'Las cuentas demo no requieren créditos mensuales.';
  end if;

  v_period_starts_at := greatest(v_now, coalesce(v_term.current_period_ends_at, v_now), coalesce(v_term.trial_ends_at, v_now));
  v_plan_code := case
    when v_term.plan_code = 'founder_monthly' and v_term.founder_ends_at > v_period_starts_at then 'founder_monthly'
    else 'standard_monthly'
  end;
  v_amount_cents := case when v_plan_code = 'founder_monthly' then 40000 else 75000 end;
  v_period_ends_at := v_period_starts_at + interval '1 month';

  insert into public.account_billing_entries (
    owner_id, entry_type, request_id, pricing_plan_code, amount_cents,
    currency_code, effective_at, covered_period_started_at, covered_period_ends_at,
    internal_note, created_by
  ) values (
    p_owner_id, 'credit_applied', p_request_id, v_plan_code, v_amount_cents,
    'NIO', v_now, v_period_starts_at, v_period_ends_at,
    concat('Crédito mensual: ', v_reason, case when v_note is null then '' else ' — ' || v_note end), auth.uid()
  ) returning id into v_entry_id;

  update public.account_commercial_terms term
  set plan_code = v_plan_code, billing_status = 'active', monthly_amount_cents = v_amount_cents,
    trial_started_at = null, trial_ends_at = null,
    current_period_started_at = v_period_starts_at, current_period_ends_at = v_period_ends_at,
    founder_ends_at = case when v_plan_code = 'founder_monthly' then term.founder_ends_at else null end
  where term.owner_id = p_owner_id;
  update public.profiles
  set access_status = 'active', service_plan = 'paid_monthly', suspension_reason = null,
    trial_ends_at = null, next_payment_due_at = v_period_ends_at,
    last_admin_action_at = v_now, last_admin_action_by = auth.uid()
  where id = p_owner_id;
  insert into public.admin_account_events (
    target_user_id, actor_user_id, action, previous_access_status, new_access_status,
    previous_service_plan, new_service_plan, previous_account_role, new_account_role, admin_notes
  ) values (
    p_owner_id, auth.uid(), 'commercial_credit_applied',
    v_profile.access_status, 'active', v_profile.service_plan, 'paid_monthly',
    v_profile.account_role, v_profile.account_role,
    concat('Crédito mensual: ', v_reason, case when v_note is null then '' else ' — ' || v_note end)
  );

  return query select v_entry_id, p_owner_id, v_plan_code, v_amount_cents,
    'NIO'::text, v_period_starts_at, v_period_ends_at, v_now;
end;
$$;

create or replace function public.admin_extend_account_period(
  p_owner_id uuid,
  p_extension_days integer,
  p_reason text,
  p_internal_note text,
  p_request_id uuid
)
returns table (
  entry_id uuid,
  owner_id uuid,
  billing_status text,
  covered_period_started_at timestamptz,
  covered_period_ends_at timestamptz,
  recorded_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_term public.account_commercial_terms;
  v_profile public.profiles;
  v_existing public.account_billing_entries;
  v_now timestamptz := now();
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_note text := nullif(trim(coalesce(p_internal_note, '')), '');
  v_period_starts_at timestamptz;
  v_period_ends_at timestamptz;
  v_next_status text;
  v_entry_id uuid;
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  if p_owner_id is null or p_request_id is null then
    raise exception 'Selecciona una cuenta y conserva la llave de extensión.';
  end if;
  if p_extension_days is null or p_extension_days not between 1 and 31 then
    raise exception 'Una extensión debe durar entre 1 y 31 días.';
  end if;
  if v_reason is null or char_length(v_reason) not between 3 and 120 then
    raise exception 'Explica el motivo de la extensión en entre 3 y 120 caracteres.';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'La nota interna no puede superar 500 caracteres.';
  end if;

  select * into v_existing from public.account_billing_entries where request_id = p_request_id;
  if found then
    if v_existing.entry_type <> 'period_extended' then
      raise exception 'Esta llave ya pertenece a otro movimiento.' using errcode = '23505';
    end if;
    return query select v_existing.id, v_existing.owner_id,
      case when v_existing.pricing_plan_code is null then 'trial' else 'active' end,
      v_existing.covered_period_started_at, v_existing.covered_period_ends_at, v_existing.created_at;
    return;
  end if;

  select * into v_term from public.account_commercial_terms term where term.owner_id = p_owner_id for update;
  if not found then
    raise exception 'La cuenta no tiene condiciones comerciales configuradas.' using errcode = 'P0002';
  end if;
  select * into v_profile from public.profiles where id = p_owner_id for update;
  if not found or v_profile.account_role = 'admin' or v_profile.service_plan = 'internal' then
    raise exception 'Solo se puede extender una cuenta cliente.';
  end if;
  if v_profile.access_status = 'closed' or v_term.billing_status = 'closed' or v_term.plan_code = 'demo' then
    raise exception 'La cuenta no admite una extensión comercial.';
  end if;

  if v_term.billing_status = 'trial' then
    v_period_starts_at := coalesce(v_term.trial_started_at, v_now);
    v_period_ends_at := greatest(v_now, coalesce(v_term.trial_ends_at, v_now)) + make_interval(days => p_extension_days);
    v_next_status := 'trial';
  else
    v_period_starts_at := coalesce(v_term.current_period_started_at, v_now);
    v_period_ends_at := greatest(v_now, coalesce(v_term.current_period_ends_at, v_now)) + make_interval(days => p_extension_days);
    v_next_status := 'active';
  end if;

  insert into public.account_billing_entries (
    owner_id, entry_type, request_id, pricing_plan_code, amount_cents, currency_code,
    effective_at, covered_period_started_at, covered_period_ends_at, internal_note, created_by
  ) values (
    p_owner_id, 'period_extended', p_request_id,
    case when v_next_status = 'trial' then null else v_term.plan_code end,
    0, 'NIO', v_now, v_period_starts_at, v_period_ends_at,
    concat('Extensión de ', p_extension_days, ' día(s): ', v_reason,
      case when v_note is null then '' else ' — ' || v_note end), auth.uid()
  ) returning id into v_entry_id;

  if v_next_status = 'trial' then
    update public.account_commercial_terms term
    set billing_status = 'trial', trial_started_at = v_period_starts_at,
      trial_ends_at = v_period_ends_at, current_period_started_at = null,
      current_period_ends_at = null
    where term.owner_id = p_owner_id;
    update public.profiles
    set access_status = 'active', service_plan = 'pilot_free', suspension_reason = null,
      trial_ends_at = v_period_ends_at, next_payment_due_at = null,
      last_admin_action_at = v_now, last_admin_action_by = auth.uid()
    where id = p_owner_id;
  else
    update public.account_commercial_terms term
    set billing_status = 'active', current_period_started_at = v_period_starts_at,
      current_period_ends_at = v_period_ends_at
    where term.owner_id = p_owner_id;
    update public.profiles
    set access_status = 'active', service_plan = 'paid_monthly', suspension_reason = null,
      trial_ends_at = null, next_payment_due_at = v_period_ends_at,
      last_admin_action_at = v_now, last_admin_action_by = auth.uid()
    where id = p_owner_id;
  end if;

  insert into public.admin_account_events (
    target_user_id, actor_user_id, action, previous_access_status, new_access_status,
    previous_service_plan, new_service_plan, previous_account_role, new_account_role, admin_notes
  ) values (
    p_owner_id, auth.uid(), 'commercial_period_extended',
    v_profile.access_status, 'active', v_profile.service_plan,
    case when v_next_status = 'trial' then 'pilot_free' else 'paid_monthly' end,
    v_profile.account_role, v_profile.account_role,
    concat('Extensión de ', p_extension_days, ' día(s): ', v_reason,
      case when v_note is null then '' else ' — ' || v_note end)
  );

  return query select v_entry_id, p_owner_id, v_next_status,
    v_period_starts_at, v_period_ends_at, v_now;
end;
$$;

-- Fuente de lectura para el futuro panel de Cobros. Mantiene la tabla interna
-- cerrada y entrega solo los datos necesarios a un administrador autenticado.
create or replace function public.admin_list_commercial_accounts()
returns table (
  owner_id uuid,
  display_name text,
  email text,
  access_status text,
  plan_code text,
  billing_status text,
  currency_code text,
  monthly_amount_cents integer,
  trial_ends_at timestamptz,
  current_period_ends_at timestamptz,
  founder_ends_at timestamptz,
  last_entry_type text,
  last_entry_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;

  return query
  select t.owner_id, p.display_name, u.email::text, p.access_status,
    t.plan_code, t.billing_status, t.currency_code, t.monthly_amount_cents,
    t.trial_ends_at, t.current_period_ends_at, t.founder_ends_at,
    latest.entry_type, latest.created_at
  from public.account_commercial_terms t
  join public.profiles p on p.id = t.owner_id
  left join auth.users u on u.id = t.owner_id
  left join lateral (
    select e.entry_type, e.created_at
    from public.account_billing_entries e
    where e.owner_id = t.owner_id
    order by e.created_at desc, e.id desc
    limit 1
  ) latest on true
  where p.account_role <> 'admin' and p.service_plan <> 'internal'
  order by coalesce(t.current_period_ends_at, t.trial_ends_at) nulls last, p.created_at desc;
end;
$$;

revoke execute on function public.admin_list_account_billing_entries(uuid) from public, anon;
revoke execute on function public.admin_confirm_account_payment(uuid, text, text, text, uuid, timestamptz) from public, anon;
revoke execute on function public.admin_apply_account_month_credit(uuid, text, text, uuid) from public, anon;
revoke execute on function public.admin_extend_account_period(uuid, integer, text, text, uuid) from public, anon;
revoke execute on function public.admin_list_commercial_accounts() from public, anon;
grant execute on function public.admin_list_account_billing_entries(uuid) to authenticated;
grant execute on function public.admin_confirm_account_payment(uuid, text, text, text, uuid, timestamptz) to authenticated;
grant execute on function public.admin_apply_account_month_credit(uuid, text, text, uuid) to authenticated;
grant execute on function public.admin_extend_account_period(uuid, integer, text, text, uuid) to authenticated;
grant execute on function public.admin_list_commercial_accounts() to authenticated;

notify pgrst, 'reload schema';
commit;
