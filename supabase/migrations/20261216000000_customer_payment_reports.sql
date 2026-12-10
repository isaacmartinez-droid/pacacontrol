-- Pago por transferencia con aviso del cliente.
-- 1. El administrador guarda los datos de la cuenta donde recibe transferencias.
-- 2. El cliente ve el monto y esos datos, transfiere y avisa con el número de
--    comprobante. Si su cuenta venció, recibe 3 días de confianza.
-- 3. El administrador aprueba (se registra el pago en el libro con la función
--    existente) o rechaza (se devuelve la cuenta al estado que tenía).
-- No se guardan tarjetas, contraseñas bancarias ni fotos de comprobantes.
begin;

-- Datos para recibir transferencias: una sola fila.
create table if not exists public.billing_payment_settings (
  id boolean primary key default true check (id),
  bank_name text not null check (char_length(trim(bank_name)) between 2 and 60),
  account_holder text not null check (char_length(trim(account_holder)) between 2 and 80),
  account_number text not null check (char_length(trim(account_number)) between 4 and 40),
  account_currency text not null default 'NIO' check (account_currency in ('NIO', 'USD')),
  instructions text check (instructions is null or char_length(trim(instructions)) between 1 and 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
alter table public.billing_payment_settings enable row level security;
revoke all on public.billing_payment_settings from public, anon, authenticated;
grant all on public.billing_payment_settings to service_role;

create table if not exists public.account_payment_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  pricing_plan_code text not null check (pricing_plan_code in ('standard_monthly', 'founder_monthly')),
  amount_cents integer not null check (amount_cents > 0),
  currency_code text not null default 'NIO' check (currency_code = 'NIO'),
  bank_reference text not null check (char_length(trim(bank_reference)) between 3 and 60),
  paid_on date not null,
  payer_note text check (payer_note is null or char_length(trim(payer_note)) between 1 and 200),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  -- Estado anterior, para devolver la cuenta a como estaba si se rechaza.
  trust_granted boolean not null default false,
  trust_ends_at timestamptz,
  previous_billing_status text,
  previous_access_status text,
  previous_suspension_reason text,
  previous_grace_ends_at timestamptz,
  review_note text check (review_note is null or char_length(trim(review_note)) between 3 and 200),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  billing_entry_id uuid references public.account_billing_entries(id) on delete restrict,
  created_at timestamptz not null default now()
);

-- Un solo aviso pendiente por cuenta.
create unique index if not exists account_payment_reports_one_pending_idx
  on public.account_payment_reports(owner_id) where status = 'pending';
create index if not exists account_payment_reports_status_idx
  on public.account_payment_reports(status, created_at desc);
create index if not exists account_payment_reports_owner_idx
  on public.account_payment_reports(owner_id, created_at desc);

alter table public.account_payment_reports enable row level security;
revoke all on public.account_payment_reports from public, anon, authenticated;
create policy "Owners read their payment reports" on public.account_payment_reports
  for select to authenticated using (owner_id = (select auth.uid()));
grant select on public.account_payment_reports to authenticated;
grant all on public.account_payment_reports to service_role;

-- Plan y monto que se cobrarían hoy, con la misma regla que
-- admin_confirm_account_payment (el plan fundador pasa a estándar al vencer).
create or replace function public.billing_amount_for_term(p_term public.account_commercial_terms)
returns table (plan_code text, amount_cents integer)
language plpgsql stable set search_path = '' as $$
declare
  v_start timestamptz := greatest(now(), coalesce(p_term.current_period_ends_at, now()), coalesce(p_term.trial_ends_at, now()));
  v_plan text := p_term.plan_code;
begin
  if v_plan = 'founder_monthly' and p_term.founder_ends_at <= v_start then
    v_plan := 'standard_monthly';
  end if;
  return query select v_plan, case v_plan when 'founder_monthly' then 40000 when 'standard_monthly' then 75000 else 0 end;
end;
$$;
revoke all on function public.billing_amount_for_term(public.account_commercial_terms) from public, anon, authenticated;

-- Lo que ve el cliente en "Pagar": monto, vencimiento, datos bancarios y su
-- último aviso. Funciona también con la cuenta suspendida.
create or replace function public.get_my_payment_status()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_term public.account_commercial_terms;
  v_settings public.billing_payment_settings;
  v_report public.account_payment_reports;
  v_plan text;
  v_amount integer;
  v_can_report boolean := true;
  v_blocked_reason text;
begin
  if v_uid is null then
    raise exception 'Inicia sesión para ver tu pago.' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  select * into v_term from public.account_commercial_terms where owner_id = v_uid;
  select * into v_settings from public.billing_payment_settings where id;
  select * into v_report from public.account_payment_reports
    where owner_id = v_uid order by created_at desc limit 1;

  if v_term.owner_id is not null then
    select b.plan_code, b.amount_cents into v_plan, v_amount from public.billing_amount_for_term(v_term) b;
  end if;

  if v_term.owner_id is null or v_profile.account_role = 'admin' or v_profile.service_plan = 'internal' then
    v_can_report := false; v_blocked_reason := 'not_billable';
  elsif v_term.plan_code = 'demo' or coalesce(v_amount, 0) = 0 then
    v_can_report := false; v_blocked_reason := 'demo';
  elsif v_profile.access_status = 'closed' or v_term.billing_status = 'closed' then
    v_can_report := false; v_blocked_reason := 'closed';
  elsif v_profile.access_status = 'suspended' and coalesce(v_profile.suspension_reason, '') <> 'payment_overdue' then
    v_can_report := false; v_blocked_reason := 'suspended_by_admin';
  elsif v_report.status = 'pending' then
    v_can_report := false; v_blocked_reason := 'pending';
  elsif v_settings.id is null then
    v_can_report := false; v_blocked_reason := 'no_bank_details';
  end if;

  return jsonb_build_object(
    'plan_code', v_plan,
    'amount_cents', coalesce(v_amount, 0),
    'currency_code', 'NIO',
    'billing_status', v_term.billing_status,
    'access_status', v_profile.access_status,
    'due_at', case when v_term.billing_status = 'trial' then v_term.trial_ends_at else v_term.current_period_ends_at end,
    'grace_ends_at', v_term.grace_ends_at,
    'can_report', v_can_report,
    'blocked_reason', v_blocked_reason,
    'bank', case when v_settings.id is null then null else jsonb_build_object(
      'bank_name', v_settings.bank_name,
      'account_holder', v_settings.account_holder,
      'account_number', v_settings.account_number,
      'account_currency', v_settings.account_currency,
      'instructions', v_settings.instructions
    ) end,
    'last_report', case when v_report.id is null then null else jsonb_build_object(
      'id', v_report.id,
      'status', v_report.status,
      'bank_reference', v_report.bank_reference,
      'paid_on', v_report.paid_on,
      'amount_cents', v_report.amount_cents,
      'trust_ends_at', v_report.trust_ends_at,
      'review_note', v_report.review_note,
      'created_at', v_report.created_at,
      'reviewed_at', v_report.reviewed_at
    ) end
  );
end;
$$;
revoke all on function public.get_my_payment_status() from public, anon;
grant execute on function public.get_my_payment_status() to authenticated;

-- El cliente avisa que ya transfirió.
create or replace function public.submit_payment_report(p_bank_reference text, p_paid_on date, p_payer_note text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_today date := (now() at time zone 'America/Managua')::date;
  v_reference text := nullif(trim(coalesce(p_bank_reference, '')), '');
  v_note text := nullif(trim(coalesce(p_payer_note, '')), '');
  v_profile public.profiles;
  v_term public.account_commercial_terms;
  v_plan text;
  v_amount integer;
  v_recent_rejected integer;
  v_grant boolean := false;
  v_trust_ends timestamptz;
  v_report_id uuid;
begin
  if v_uid is null then
    raise exception 'Inicia sesión para avisar tu pago.' using errcode = '42501';
  end if;
  if v_reference is null or char_length(v_reference) not between 3 and 60 then
    raise exception 'Escribe el número de comprobante o referencia de la transferencia.';
  end if;
  if p_paid_on is null or p_paid_on > v_today or p_paid_on < v_today - 60 then
    raise exception 'La fecha de la transferencia no es válida.';
  end if;
  if v_note is not null and char_length(v_note) > 200 then
    raise exception 'La nota no puede pasar de 200 caracteres.';
  end if;

  select * into v_term from public.account_commercial_terms where owner_id = v_uid for update;
  select * into v_profile from public.profiles where id = v_uid for update;
  if v_term.owner_id is null or v_profile.id is null
    or v_profile.account_role = 'admin' or v_profile.service_plan = 'internal' then
    raise exception 'Esta cuenta no tiene mensualidad.';
  end if;
  if v_term.plan_code = 'demo' then
    raise exception 'Las cuentas demo no pagan mensualidad.';
  end if;
  if v_profile.access_status = 'closed' or v_term.billing_status = 'closed' then
    raise exception 'La cuenta está cerrada. Escríbenos por WhatsApp para reactivarla.';
  end if;
  if v_profile.access_status = 'suspended' and coalesce(v_profile.suspension_reason, '') <> 'payment_overdue' then
    raise exception 'La cuenta está pausada por otro motivo. Escríbenos por WhatsApp.';
  end if;
  if not exists (select 1 from public.billing_payment_settings where id) then
    raise exception 'Todavía no hay datos para transferir. Escríbenos por WhatsApp.';
  end if;
  if exists (select 1 from public.account_payment_reports where owner_id = v_uid and status = 'pending') then
    raise exception 'Ya enviaste un aviso de pago. Lo estamos revisando.';
  end if;
  if exists (
    select 1 from public.account_payment_reports
    where owner_id = v_uid and lower(bank_reference) = lower(v_reference) and status <> 'rejected'
  ) then
    raise exception 'Ese comprobante ya fue usado en otro aviso.';
  end if;

  select b.plan_code, b.amount_cents into v_plan, v_amount from public.billing_amount_for_term(v_term) b;
  if coalesce(v_amount, 0) = 0 then
    raise exception 'Esta cuenta no tiene mensualidad.';
  end if;

  -- Los 3 días de confianza solo se dan si la cuenta ya venció y no hubo un
  -- aviso rechazado en los últimos 60 días (evita encadenar avisos falsos).
  select count(*) into v_recent_rejected from public.account_payment_reports
    where owner_id = v_uid and status = 'rejected' and reviewed_at > v_now - interval '60 days';
  v_grant := v_recent_rejected = 0 and (
    v_term.billing_status in ('grace', 'suspended')
    or (v_term.billing_status = 'trial' and v_term.trial_ends_at <= v_now)
    or (v_term.billing_status = 'active' and v_term.current_period_ends_at <= v_now)
  );

  if v_grant then
    v_trust_ends := greatest(coalesce(v_term.grace_ends_at, v_now), v_now + interval '3 days');
  end if;

  insert into public.account_payment_reports (
    owner_id, pricing_plan_code, amount_cents, bank_reference, paid_on, payer_note,
    trust_granted, trust_ends_at, previous_billing_status, previous_access_status,
    previous_suspension_reason, previous_grace_ends_at
  ) values (
    v_uid, v_plan, v_amount, v_reference, p_paid_on, v_note,
    v_grant, v_trust_ends, v_term.billing_status, v_profile.access_status,
    v_profile.suspension_reason, v_term.grace_ends_at
  ) returning id into v_report_id;

  if v_grant then
    update public.account_commercial_terms
      set billing_status = 'grace', grace_ends_at = v_trust_ends
      where owner_id = v_uid;
    update public.profiles
      set access_status = 'active', suspension_reason = null
      where id = v_uid;
  end if;

  return jsonb_build_object('report_id', v_report_id, 'trust_granted', v_grant, 'trust_ends_at', v_trust_ends);
end;
$$;
revoke all on function public.submit_payment_report(text, date, text) from public, anon;
grant execute on function public.submit_payment_report(text, date, text) to authenticated;

-- Portal: datos bancarios.
create or replace function public.admin_get_payment_settings()
returns table (bank_name text, account_holder text, account_number text, account_currency text, instructions text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  return query select s.bank_name, s.account_holder, s.account_number, s.account_currency, s.instructions, s.updated_at
    from public.billing_payment_settings s where s.id;
end;
$$;

create or replace function public.admin_save_payment_settings(
  p_bank_name text, p_account_holder text, p_account_number text,
  p_account_currency text, p_instructions text default null
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  insert into public.billing_payment_settings (id, bank_name, account_holder, account_number, account_currency, instructions, updated_at, updated_by)
  values (true, trim(p_bank_name), trim(p_account_holder), trim(p_account_number), coalesce(p_account_currency, 'NIO'),
    nullif(trim(coalesce(p_instructions, '')), ''), now(), auth.uid())
  on conflict (id) do update set
    bank_name = excluded.bank_name, account_holder = excluded.account_holder,
    account_number = excluded.account_number, account_currency = excluded.account_currency,
    instructions = excluded.instructions, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end;
$$;

-- Portal: avisos de pago.
create or replace function public.admin_list_payment_reports(p_status text default 'pending')
returns table (
  report_id uuid, owner_id uuid, display_name text, email text,
  pricing_plan_code text, amount_cents integer, bank_reference text, paid_on date,
  payer_note text, status text, trust_granted boolean, trust_ends_at timestamptz,
  review_note text, reviewed_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  return query
  select r.id, r.owner_id, coalesce(p.display_name, 'Cuenta sin nombre'), u.email::text,
    r.pricing_plan_code, r.amount_cents, r.bank_reference, r.paid_on,
    r.payer_note, r.status, r.trust_granted, r.trust_ends_at,
    r.review_note, r.reviewed_at, r.created_at
  from public.account_payment_reports r
  join public.profiles p on p.id = r.owner_id
  left join auth.users u on u.id = r.owner_id
  where p_status is null or r.status = p_status
  order by case when r.status = 'pending' then r.created_at end asc nulls last,
    r.reviewed_at desc nulls last
  limit 200;
end;
$$;

create or replace function public.admin_approve_payment_report(p_report_id uuid, p_request_id uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_report public.account_payment_reports;
  v_entry record;
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  select * into v_report from public.account_payment_reports where id = p_report_id for update;
  if v_report.id is null then
    raise exception 'No encontramos ese aviso de pago.' using errcode = 'P0002';
  end if;
  if v_report.status = 'approved' then
    return jsonb_build_object('report_id', v_report.id, 'billing_entry_id', v_report.billing_entry_id);
  end if;
  if v_report.status <> 'pending' then
    raise exception 'Ese aviso ya fue revisado.';
  end if;

  -- Registra el pago con la regla existente (libro inmutable, nuevo período).
  select * into v_entry from public.admin_confirm_account_payment(
    v_report.owner_id, 'transfer', v_report.bank_reference,
    'Aviso de pago del cliente', p_request_id,
    (v_report.paid_on::timestamp + interval '12 hours') at time zone 'America/Managua'
  );

  update public.account_payment_reports
    set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(), billing_entry_id = v_entry.entry_id
    where id = v_report.id;
  return jsonb_build_object('report_id', v_report.id, 'billing_entry_id', v_entry.entry_id, 'period_ends_at', v_entry.covered_period_ends_at);
end;
$$;

create or replace function public.admin_reject_payment_report(p_report_id uuid, p_review_note text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_report public.account_payment_reports;
  v_term public.account_commercial_terms;
  v_note text := nullif(trim(coalesce(p_review_note, '')), '');
  v_now timestamptz := now();
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  if v_note is null or char_length(v_note) not between 3 and 200 then
    raise exception 'Escribe el motivo para el cliente (entre 3 y 200 caracteres).';
  end if;
  select * into v_report from public.account_payment_reports where id = p_report_id for update;
  if v_report.id is null then
    raise exception 'No encontramos ese aviso de pago.' using errcode = 'P0002';
  end if;
  if v_report.status <> 'pending' then
    raise exception 'Ese aviso ya fue revisado.';
  end if;

  update public.account_payment_reports
    set status = 'rejected', review_note = v_note, reviewed_by = auth.uid(), reviewed_at = v_now
    where id = v_report.id;

  -- Quitar la confianza solo si la cuenta sigue en la gracia que dio el aviso.
  select * into v_term from public.account_commercial_terms where owner_id = v_report.owner_id for update;
  if v_report.trust_granted and v_term.billing_status = 'grace' and v_term.grace_ends_at = v_report.trust_ends_at then
    if v_report.previous_billing_status = 'suspended'
      or (v_report.previous_billing_status = 'grace' and coalesce(v_report.previous_grace_ends_at, v_now) <= v_now) then
      -- Estaba suspendida, o su gracia original ya pasó: vuelve a suspenderse.
      update public.account_commercial_terms set billing_status = 'suspended', grace_ends_at = v_report.previous_grace_ends_at
        where owner_id = v_report.owner_id;
      update public.profiles set access_status = 'suspended', suspension_reason = 'payment_overdue',
        last_admin_action_at = v_now, last_admin_action_by = auth.uid()
        where id = v_report.owner_id;
    else
      -- Estaba en gracia vigente, o vencida sin procesar: se devuelve igual y
      -- el ciclo automático sigue su curso normal.
      update public.account_commercial_terms
        set billing_status = v_report.previous_billing_status, grace_ends_at = v_report.previous_grace_ends_at
        where owner_id = v_report.owner_id;
    end if;
  end if;
end;
$$;

revoke all on function public.admin_get_payment_settings() from public, anon;
revoke all on function public.admin_save_payment_settings(text, text, text, text, text) from public, anon;
revoke all on function public.admin_list_payment_reports(text) from public, anon;
revoke all on function public.admin_approve_payment_report(uuid, uuid) from public, anon;
revoke all on function public.admin_reject_payment_report(uuid, text) from public, anon;
grant execute on function public.admin_get_payment_settings() to authenticated;
grant execute on function public.admin_save_payment_settings(text, text, text, text, text) to authenticated;
grant execute on function public.admin_list_payment_reports(text) to authenticated;
grant execute on function public.admin_approve_payment_report(uuid, uuid) to authenticated;
grant execute on function public.admin_reject_payment_report(uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;
