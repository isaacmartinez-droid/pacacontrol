-- Ciclo comercial automático. Esta migración no cobra ni borra datos: crea
-- avisos privados, concede la gracia acordada y suspende operaciones vencidas.
begin;

alter table public.account_commercial_terms
  add column if not exists grace_ends_at timestamptz;

create table if not exists public.account_commercial_notices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  notice_type text not null check (notice_type in (
    'trial_7_days', 'trial_3_days', 'trial_1_day', 'trial_expired',
    'payment_7_days', 'payment_3_days', 'payment_1_day', 'payment_expired',
    'grace_started', 'account_suspended'
  )),
  due_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (owner_id, notice_type, due_at)
);
alter table public.account_commercial_notices enable row level security;
revoke all on public.account_commercial_notices from public, anon, authenticated;
create policy "Owners read their commercial notices" on public.account_commercial_notices
  for select to authenticated using (owner_id = (select auth.uid()));
grant select on public.account_commercial_notices to authenticated;
grant all on public.account_commercial_notices to service_role;

create table if not exists public.account_commercial_lifecycle_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  action text not null check (action in ('grace_started', 'suspended')),
  actor_type text not null default 'system' check (actor_type = 'system'),
  occurred_at timestamptz not null default now(),
  detail text not null
);
alter table public.account_commercial_lifecycle_events enable row level security;
revoke all on public.account_commercial_lifecycle_events from public, anon, authenticated;
grant all on public.account_commercial_lifecycle_events to service_role;

-- Esta RPC está reservada al proceso de servidor con service_role. Es
-- idempotente: los avisos tienen llave única y cada transición filtra su estado.
create or replace function public.reconcile_commercial_account_lifecycle(p_now timestamptz default now())
returns table (notices_created integer, grace_started integer, accounts_suspended integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_notices integer := 0;
  v_grace integer := 0;
  v_suspended integer := 0;
  r record;
  v_due timestamptz;
  v_prefix text;
  v_offset integer;
  v_notice text;
begin
  -- Generar una única vez los avisos de 7, 3 y 1 días dentro de su ventana.
  for r in
    select t.owner_id, t.billing_status, t.trial_ends_at, t.current_period_ends_at
    from public.account_commercial_terms t join public.profiles p on p.id = t.owner_id
    where t.billing_status in ('trial', 'active') and p.access_status = 'active'
  loop
    v_due := case when r.billing_status = 'trial' then r.trial_ends_at else r.current_period_ends_at end;
    v_prefix := case when r.billing_status = 'trial' then 'trial' else 'payment' end;
    if v_due is null then continue; end if;
    foreach v_offset in array array[7, 3, 1] loop
      if p_now >= v_due - make_interval(days => v_offset)
        and p_now < v_due - make_interval(days => v_offset - 1) then
        v_notice := v_prefix || '_' || v_offset || case when v_offset = 1 then '_day' else '_days' end;
        insert into public.account_commercial_notices(owner_id, notice_type, due_at)
        values (r.owner_id, v_notice, v_due) on conflict do nothing;
        if found then v_notices := v_notices + 1; end if;
      end if;
    end loop;
  end loop;

  -- El vencimiento abre una gracia de tres días y conserva el acceso.
  for r in
    select t.owner_id, t.billing_status,
      case when t.billing_status = 'trial' then t.trial_ends_at else t.current_period_ends_at end as due_at
    from public.account_commercial_terms t join public.profiles p on p.id = t.owner_id
    where t.billing_status in ('trial', 'active') and p.access_status = 'active'
  loop
    if r.due_at is null or r.due_at > p_now then continue; end if;
    update public.account_commercial_terms
      set billing_status = 'grace', grace_ends_at = r.due_at + interval '3 days'
      where owner_id = r.owner_id and billing_status = r.billing_status;
    if found then
      insert into public.account_commercial_notices(owner_id, notice_type, due_at)
        values (r.owner_id, case when r.billing_status = 'trial' then 'trial_expired' else 'payment_expired' end, r.due_at) on conflict do nothing;
      insert into public.account_commercial_notices(owner_id, notice_type, due_at)
        values (r.owner_id, 'grace_started', r.due_at + interval '3 days') on conflict do nothing;
      insert into public.account_commercial_lifecycle_events(owner_id, action, detail)
        values (r.owner_id, 'grace_started', 'Vencimiento alcanzado; se concedieron 3 días de gracia.');
      v_grace := v_grace + 1;
    end if;
  end loop;

  -- Solo se bloquean operaciones después de la gracia; los datos permanecen.
  for r in select owner_id, grace_ends_at from public.account_commercial_terms where billing_status = 'grace' and grace_ends_at <= p_now loop
    update public.account_commercial_terms set billing_status = 'suspended'
      where owner_id = r.owner_id and billing_status = 'grace';
    if found then
      update public.profiles set access_status = 'suspended', suspension_reason = 'payment_overdue',
        last_admin_action_at = p_now, last_admin_action_by = null where id = r.owner_id;
      insert into public.account_commercial_notices(owner_id, notice_type, due_at)
        values (r.owner_id, 'account_suspended', r.grace_ends_at) on conflict do nothing;
      insert into public.account_commercial_lifecycle_events(owner_id, action, detail)
        values (r.owner_id, 'suspended', 'La gracia terminó sin un pago o crédito confirmado.');
      v_suspended := v_suspended + 1;
    end if;
  end loop;
  return query select v_notices, v_grace, v_suspended;
end;
$$;

revoke all on function public.reconcile_commercial_account_lifecycle(timestamptz) from public, anon, authenticated;
grant execute on function public.reconcile_commercial_account_lifecycle(timestamptz) to service_role;
notify pgrst, 'reload schema';
commit;
