-- Fuente de verdad comercial por cuenta. No cobra ni suspende automáticamente.
-- Los importes se almacenan en centavos NIO para evitar errores de decimales.
begin;

create table if not exists public.account_commercial_terms (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  plan_code text not null check (plan_code in ('standard_monthly', 'founder_monthly', 'demo')),
  billing_status text not null check (billing_status in ('trial', 'active', 'grace', 'suspended', 'closed')),
  currency_code text not null default 'NIO' check (currency_code = 'NIO'),
  monthly_amount_cents integer not null check (monthly_amount_cents between 0 and 100000000),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  current_period_started_at timestamptz,
  current_period_ends_at timestamptz,
  founder_ends_at timestamptz,
  source_invitation_id uuid references public.account_invitations(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_commercial_terms_amount_matches_plan check (
    (plan_code = 'standard_monthly' and monthly_amount_cents = 75000)
    or (plan_code = 'founder_monthly' and monthly_amount_cents = 40000)
    or (plan_code = 'demo' and monthly_amount_cents = 0)
  ),
  constraint account_commercial_terms_trial_dates check (
    (trial_ends_at is null and trial_started_at is null)
    or (trial_started_at is not null and trial_ends_at > trial_started_at)
  ),
  constraint account_commercial_terms_period_dates check (
    (current_period_ends_at is null and current_period_started_at is null)
    or (current_period_started_at is not null and current_period_ends_at > current_period_started_at)
  ),
  constraint account_commercial_terms_founder_dates check (
    (plan_code = 'founder_monthly' and founder_ends_at is not null)
    or (plan_code <> 'founder_monthly' and founder_ends_at is null)
  )
);

create index if not exists account_commercial_terms_status_due_idx
  on public.account_commercial_terms(billing_status, trial_ends_at, current_period_ends_at);

drop trigger if exists account_commercial_terms_set_updated_at on public.account_commercial_terms;
create trigger account_commercial_terms_set_updated_at
before update on public.account_commercial_terms
for each row execute procedure public.set_updated_at();

alter table public.account_commercial_terms enable row level security;
revoke all on public.account_commercial_terms from public, anon, authenticated;
grant all on public.account_commercial_terms to service_role;

-- Los perfiles históricos permanecen disponibles. Se les asigna una condición
-- comercial coherente sin cambiar acceso, fechas ni intentar cobrarles.
insert into public.account_commercial_terms (
  owner_id, plan_code, billing_status, currency_code, monthly_amount_cents,
  trial_started_at, trial_ends_at,
  current_period_started_at, current_period_ends_at,
  founder_ends_at
)
select
  p.id,
  case when p.service_plan = 'demo' then 'demo' else 'standard_monthly' end,
  case
    when p.access_status = 'closed' then 'closed'
    when p.access_status = 'suspended' then 'suspended'
    when p.service_plan = 'pilot_free' and p.trial_ends_at is not null and p.trial_ends_at > now() then 'trial'
    else 'active'
  end,
  'NIO',
  case when p.service_plan = 'demo' then 0 else 75000 end,
  case when p.service_plan = 'pilot_free' and p.trial_ends_at is not null then p.created_at else null end,
  case when p.service_plan = 'pilot_free' then p.trial_ends_at else null end,
  case when p.service_plan = 'paid_monthly' and p.next_payment_due_at is not null then p.updated_at else null end,
  case when p.service_plan = 'paid_monthly' then p.next_payment_due_at else null end,
  null
from public.profiles p
where p.service_plan <> 'internal'
on conflict (owner_id) do nothing;

alter table public.account_invitations
  alter column trial_days set default 15;

alter table public.account_invitations
  drop constraint if exists account_invitations_trial_days_check;
alter table public.account_invitations
  add constraint account_invitations_trial_days_check
  check (trial_days between 0 and 365);

-- Hay invitaciones históricas creadas antes de la regla de 15 días. Se conservan
-- sin cambiar la promesa hecha a su destinatario. La función de alta de abajo
-- limita toda invitación nueva a 15 días o menos.

create or replace function public.admin_create_account_invitation(
  p_business_name text,
  p_owner_name text,
  p_username text,
  p_contact_email text,
  p_contact_phone text,
  p_service_plan text,
  p_trial_days integer,
  p_expires_in_days integer,
  p_legal_terms_version text,
  p_privacy_version text
)
returns table (
  invitation_id uuid,
  invitation_token text,
  username text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text;
  v_username text := lower(trim(p_username));
  v_id uuid;
  v_expires_at timestamptz;
begin
  if not public.current_account_is_admin() then
    raise exception 'No tienes permisos de administrador.' using errcode = '42501';
  end if;
  if p_owner_name is null or char_length(trim(p_owner_name)) not between 1 and 120 then
    raise exception 'Escribe el nombre de la persona responsable.';
  end if;
  if v_username !~ '^[a-z0-9]+(\.[a-z0-9]+)+$' or char_length(v_username) not between 3 and 80 then
    raise exception 'El usuario debe usar el formato nombre.apellido, sin espacios ni tildes.';
  end if;
  if p_contact_email is not null and char_length(trim(p_contact_email)) not between 3 and 254 then
    raise exception 'El correo de contacto no es válido.';
  end if;
  if p_contact_phone is not null and char_length(trim(p_contact_phone)) not between 7 and 30 then
    raise exception 'El teléfono de contacto no es válido.';
  end if;
  if p_service_plan not in ('pilot_free', 'paid_monthly', 'demo') then
    raise exception 'El plan seleccionado no es válido.';
  end if;
  if (p_service_plan = 'pilot_free' and p_trial_days not between 1 and 15)
    or (p_service_plan in ('paid_monthly', 'demo') and p_trial_days <> 0)
    or p_expires_in_days is null or p_expires_in_days not between 1 and 30 then
    raise exception 'La prueba debe durar entre 1 y 15 días; las cuentas mensuales o demo no usan días de prueba.';
  end if;
  if p_legal_terms_version is null or char_length(trim(p_legal_terms_version)) not between 1 and 40
    or p_privacy_version is null or char_length(trim(p_privacy_version)) not between 1 and 40 then
    raise exception 'Las versiones legales no son válidas.';
  end if;
  if exists (
    select 1 from auth.users u
    where lower(split_part(u.email, '@', 1)) = v_username
  ) then
    raise exception 'Ese usuario ya existe.' using errcode = '23505';
  end if;
  if exists (
    select 1 from public.account_invitations i
    where lower(i.username) = v_username and i.status in ('pending', 'processing')
  ) then
    raise exception 'Ya existe una invitación pendiente para ese usuario.' using errcode = '23505';
  end if;

  v_token := translate(rtrim(encode(uuid_send(gen_random_uuid()), 'base64'), '='), '+/', '-_');
  v_expires_at := now() + make_interval(days => p_expires_in_days);

  insert into public.account_invitations (
    code_digest, code_hint, business_name, owner_name, username,
    contact_email, contact_phone, service_plan, trial_days,
    legal_terms_version, privacy_version, expires_at, created_by
  ) values (
    encode(pg_catalog.sha256(convert_to(v_token, 'UTF8')), 'hex'), right(v_token, 8),
    null, trim(p_owner_name), v_username,
    nullif(trim(p_contact_email), ''), nullif(trim(p_contact_phone), ''), p_service_plan, p_trial_days,
    trim(p_legal_terms_version), trim(p_privacy_version), v_expires_at, auth.uid()
  ) returning id into v_id;

  return query select v_id, v_token, v_username, v_expires_at;
end;
$$;

create or replace function public.complete_account_invitation_activation(p_attempt_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation public.account_invitations;
  v_now timestamptz := now();
  v_trial_ends_at timestamptz;
  v_plan_code text;
  v_billing_status text;
  v_period_starts_at timestamptz;
  v_period_ends_at timestamptz;
  v_amount_cents integer;
begin
  select * into v_invitation
  from public.account_invitations
  where processing_attempt_id = p_attempt_id and status = 'processing'
  for update;
  if not found then
    raise exception 'La invitación ya no está disponible.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'La cuenta de acceso no existe.' using errcode = '23503';
  end if;

  v_trial_ends_at := case when v_invitation.service_plan = 'pilot_free'
    then v_now + make_interval(days => v_invitation.trial_days) else null end;
  v_plan_code := case when v_invitation.service_plan = 'demo' then 'demo' else 'standard_monthly' end;
  v_billing_status := case when v_invitation.service_plan = 'pilot_free' then 'trial' else 'active' end;
  v_period_starts_at := case when v_invitation.service_plan = 'paid_monthly' then v_now else null end;
  v_period_ends_at := case when v_invitation.service_plan = 'paid_monthly' then v_now + interval '1 month' else null end;
  v_amount_cents := case when v_invitation.service_plan = 'demo' then 0 else 75000 end;

  update public.profiles
  set display_name = v_invitation.owner_name,
    access_status = 'active', service_plan = v_invitation.service_plan,
    account_role = 'owner', suspension_reason = null,
    trial_ends_at = v_trial_ends_at,
    next_payment_due_at = v_period_ends_at,
    legal_terms_version = v_invitation.legal_terms_version, terms_accepted_at = v_now,
    privacy_version = v_invitation.privacy_version, privacy_accepted_at = v_now,
    last_admin_action_at = v_now, last_admin_action_by = v_invitation.created_by
  where id = p_user_id;
  if not found then
    raise exception 'No se creó el perfil de la cuenta.';
  end if;

  insert into public.account_commercial_terms (
    owner_id, plan_code, billing_status, currency_code, monthly_amount_cents,
    trial_started_at, trial_ends_at,
    current_period_started_at, current_period_ends_at,
    founder_ends_at, source_invitation_id
  ) values (
    p_user_id, v_plan_code, v_billing_status, 'NIO', v_amount_cents,
    case when v_trial_ends_at is not null then v_now else null end, v_trial_ends_at,
    v_period_starts_at, v_period_ends_at,
    null, v_invitation.id
  ) on conflict (owner_id) do update set
    plan_code = excluded.plan_code,
    billing_status = excluded.billing_status,
    currency_code = excluded.currency_code,
    monthly_amount_cents = excluded.monthly_amount_cents,
    trial_started_at = excluded.trial_started_at,
    trial_ends_at = excluded.trial_ends_at,
    current_period_started_at = excluded.current_period_started_at,
    current_period_ends_at = excluded.current_period_ends_at,
    founder_ends_at = excluded.founder_ends_at,
    source_invitation_id = excluded.source_invitation_id;

  update public.business_profiles
  set business_name = null,
    onboarding_status = 'pending', onboarding_step = 0,
    onboarding_draft = jsonb_build_object('ownerName', v_invitation.owner_name)
  where owner_id = p_user_id;

  update public.account_invitations
  set status = 'redeemed', redeemed_by = p_user_id, redeemed_at = v_now,
    processing_attempt_id = null, processing_started_at = null
  where id = v_invitation.id;

  insert into public.admin_account_events (
    target_user_id, actor_user_id, action, new_access_status,
    new_service_plan, new_account_role, admin_notes
  ) values (
    p_user_id, v_invitation.created_by, 'account_activated', 'active',
    v_invitation.service_plan, 'owner', 'Cuenta activada mediante invitación de un solo uso.'
  );
  return true;
end;
$$;

revoke execute on function public.admin_create_account_invitation(text,text,text,text,text,text,integer,integer,text,text) from public, anon;
grant execute on function public.admin_create_account_invitation(text,text,text,text,text,text,integer,integer,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
