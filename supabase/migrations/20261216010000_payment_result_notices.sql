-- Avisos al cliente cuando se confirma o se rechaza su pago.
-- También limpia los recordatorios de vencimiento que ya no aplican después de
-- un pago: antes quedaban guardados y el aviso amarillo podía seguir saliendo.
begin;

alter table public.account_commercial_notices
  add column if not exists dismissed_at timestamptz;
alter table public.account_commercial_notices
  drop constraint if exists account_commercial_notices_notice_type_check;
alter table public.account_commercial_notices
  add constraint account_commercial_notices_notice_type_check check (notice_type in (
    'trial_7_days', 'trial_3_days', 'trial_1_day', 'trial_expired',
    'payment_7_days', 'payment_3_days', 'payment_1_day', 'payment_expired',
    'grace_started', 'account_suspended', 'payment_confirmed', 'payment_rejected'
  ));

-- Cada pago confirmado (desde un aviso o registrado a mano en el portal)
-- borra los recordatorios pendientes y deja el aviso de confirmación.
create or replace function public.notify_payment_confirmed()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.entry_type <> 'payment_confirmed' then return new; end if;
  delete from public.account_commercial_notices
    where owner_id = new.owner_id and notice_type <> 'payment_confirmed';
  update public.account_commercial_notices set dismissed_at = now()
    where owner_id = new.owner_id and notice_type = 'payment_confirmed' and dismissed_at is null;
  insert into public.account_commercial_notices(owner_id, notice_type, due_at)
    values (new.owner_id, 'payment_confirmed', new.covered_period_ends_at)
    on conflict (owner_id, notice_type, due_at) do update set dismissed_at = null, created_at = now();
  return new;
end;
$$;
revoke all on function public.notify_payment_confirmed() from public, anon, authenticated;

drop trigger if exists account_billing_entries_notify_payment on public.account_billing_entries;
create trigger account_billing_entries_notify_payment
  after insert on public.account_billing_entries
  for each row execute function public.notify_payment_confirmed();

-- El rechazo deja un aviso que lleva a "Pagar", donde se ve el motivo.
create or replace function public.notify_payment_rejected()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'rejected' and old.status = 'pending' then
    insert into public.account_commercial_notices(owner_id, notice_type, due_at)
      values (new.owner_id, 'payment_rejected', new.reviewed_at)
      on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.notify_payment_rejected() from public, anon, authenticated;

drop trigger if exists account_payment_reports_notify_rejected on public.account_payment_reports;
create trigger account_payment_reports_notify_rejected
  after update of status on public.account_payment_reports
  for each row execute function public.notify_payment_rejected();

-- Un nuevo aviso de pago cierra el aviso de rechazo anterior.
create or replace function public.dismiss_rejected_on_new_report()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.account_commercial_notices set dismissed_at = now()
    where owner_id = new.owner_id and notice_type = 'payment_rejected' and dismissed_at is null;
  return new;
end;
$$;
revoke all on function public.dismiss_rejected_on_new_report() from public, anon, authenticated;

drop trigger if exists account_payment_reports_dismiss_rejected on public.account_payment_reports;
create trigger account_payment_reports_dismiss_rejected
  after insert on public.account_payment_reports
  for each row execute function public.dismiss_rejected_on_new_report();

-- El cliente cierra un aviso (solo los suyos).
create or replace function public.dismiss_commercial_notice(p_notice_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión.' using errcode = '42501';
  end if;
  update public.account_commercial_notices set dismissed_at = now()
    where id = p_notice_id and owner_id = auth.uid() and dismissed_at is null;
end;
$$;
revoke all on function public.dismiss_commercial_notice(uuid) from public, anon;
grant execute on function public.dismiss_commercial_notice(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
