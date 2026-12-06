-- Modo soporte de solo lectura. No modifica políticas ni datos de los
-- negocios: un administrador abre una sesión con motivo obligatorio, de 30
-- minutos, y lee instantáneas mediante RPC SECURITY DEFINER que validan la
-- sesión y registran cada consulta. No existe ninguna RPC de escritura.
-- El negocio puede ver cuándo y por qué se revisó su cuenta, sin conocer qué
-- administrador lo hizo.
begin;

create table if not exists public.support_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  admin_id uuid references public.profiles(id) on delete set null,
  reason text not null check (char_length(btrim(reason)) between 10 and 500),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  check (expires_at > started_at),
  check (admin_id is null or admin_id <> owner_id)
);
create index if not exists support_sessions_owner_started_idx
  on public.support_sessions(owner_id, started_at desc);
create index if not exists support_sessions_admin_open_idx
  on public.support_sessions(admin_id, owner_id) where ended_at is null;

alter table public.support_sessions enable row level security;
revoke all on public.support_sessions from public, anon, authenticated;
-- El negocio ve sus revisiones, pero no la columna admin_id.
create policy "Owners read support sessions on their account" on public.support_sessions
  for select to authenticated using (owner_id = (select auth.uid()));
grant select (id, owner_id, reason, started_at, expires_at, ended_at) on public.support_sessions to authenticated;
grant all on public.support_sessions to service_role;

create table if not exists public.support_access_log (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.support_sessions(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  admin_id uuid references public.profiles(id) on delete set null,
  section text not null,
  accessed_at timestamptz not null default now()
);
create index if not exists support_access_log_session_idx on public.support_access_log(session_id, accessed_at);
alter table public.support_access_log enable row level security;
revoke all on public.support_access_log from public, anon, authenticated;
grant all on public.support_access_log to service_role;

-- La auditoría de soporte no se edita ni se borra desde la aplicación.
create or replace function public.prevent_support_audit_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Única actualización permitida: cerrar una sesión abierta sin tocar nada más.
  if tg_table_name = 'support_sessions' and tg_op = 'UPDATE' then
    if old.ended_at is null and new.ended_at is not null
      and new.id = old.id and new.owner_id = old.owner_id
      and new.admin_id is not distinct from old.admin_id and new.reason = old.reason
      and new.started_at = old.started_at and new.expires_at = old.expires_at then
      return new;
    end if;
  end if;
  -- Permite el borrado en cascada al eliminar definitivamente una cuenta.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  raise exception 'La auditoría de soporte no puede modificarse.';
end;
$$;

drop trigger if exists support_sessions_immutable on public.support_sessions;
create trigger support_sessions_immutable before update or delete on public.support_sessions
  for each row execute function public.prevent_support_audit_mutation();
drop trigger if exists support_access_log_immutable on public.support_access_log;
create trigger support_access_log_immutable before update or delete on public.support_access_log
  for each row execute function public.prevent_support_audit_mutation();

-- Conserva solo los últimos 4 dígitos del teléfono de un cliente del negocio.
create or replace function public.mask_support_phone(p_phone text)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_phone is null or btrim(p_phone) = '' then null
    when char_length(regexp_replace(p_phone, '\D', '', 'g')) < 4 then '••••'
    else '•••• ' || substr(right(regexp_replace(p_phone, '\D', '', 'g'), 4), 1, 2)
      || ' ' || right(regexp_replace(p_phone, '\D', '', 'g'), 2)
  end;
$$;

create or replace function public.admin_start_support_session(p_owner_id uuid, p_reason text)
returns table (session_id uuid, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_session public.support_sessions%rowtype;
begin
  if not public.current_account_is_admin() then
    raise exception 'Solo un administrador puede abrir el modo soporte.';
  end if;
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then
    raise exception 'Escribe un motivo de soporte de 10 a 500 caracteres.';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_owner_id and id <> v_admin
      and account_role <> 'admin' and service_plan <> 'internal'
  ) then
    raise exception 'La cuenta indicada no es un negocio administrable.';
  end if;

  -- Una sola sesión abierta por administrador y negocio.
  update public.support_sessions s set ended_at = now()
    where s.admin_id = v_admin and s.owner_id = p_owner_id and s.ended_at is null;

  insert into public.support_sessions(owner_id, admin_id, reason, expires_at)
    values (p_owner_id, v_admin, v_reason, now() + interval '30 minutes')
    returning * into v_session;

  insert into public.admin_account_events(target_user_id, actor_user_id, action, admin_notes)
    values (p_owner_id, v_admin, 'support_session_started', v_reason);

  return query select v_session.id, v_session.expires_at;
end;
$$;

create or replace function public.admin_end_support_session(p_session_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := (select auth.uid());
  v_owner uuid;
begin
  if not public.current_account_is_admin() then
    raise exception 'Solo un administrador puede cerrar el modo soporte.';
  end if;
  update public.support_sessions set ended_at = least(now(), expires_at)
    where id = p_session_id and admin_id = v_admin and ended_at is null
    returning owner_id into v_owner;
  if v_owner is not null then
    insert into public.admin_account_events(target_user_id, actor_user_id, action)
      values (v_owner, v_admin, 'support_session_ended');
  end if;
end;
$$;

create or replace function public.admin_list_support_sessions(p_owner_id uuid)
returns table (
  session_id uuid, admin_name text, reason text, started_at timestamptz,
  expires_at timestamptz, ended_at timestamptz, is_open boolean, access_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.current_account_is_admin() then
    raise exception 'Solo un administrador puede consultar el modo soporte.';
  end if;
  return query
    select s.id, coalesce(p.display_name, 'Administrador'), s.reason, s.started_at, s.expires_at, s.ended_at,
      (s.ended_at is null and s.expires_at > now()),
      (select count(*) from public.support_access_log l where l.session_id = s.id)
    from public.support_sessions s
    left join public.profiles p on p.id = s.admin_id
    where s.owner_id = p_owner_id
    order by s.started_at desc
    limit 50;
end;
$$;

-- Instantánea de una sección. Filtra siempre por el negocio de la sesión,
-- porque SECURITY DEFINER no aplica las políticas por fila.
create or replace function public.admin_support_snapshot(p_session_id uuid, p_section text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := (select auth.uid());
  v_owner uuid;
  v_expires timestamptz;
  v_result jsonb;
begin
  if not public.current_account_is_admin() then
    raise exception 'Solo un administrador puede usar el modo soporte.';
  end if;
  select s.owner_id, s.expires_at into v_owner, v_expires
    from public.support_sessions s
    where s.id = p_session_id and s.admin_id = v_admin and s.ended_at is null and s.expires_at > now();
  if v_owner is null then
    raise exception 'La sesión de soporte terminó o no existe. Abre una nueva con su motivo.';
  end if;
  if p_section not in ('summary', 'bales', 'inventory', 'sales', 'customers', 'expenses', 'cash', 'history') then
    raise exception 'Sección de soporte no válida.';
  end if;

  insert into public.support_access_log(session_id, owner_id, admin_id, section)
    values (p_session_id, v_owner, v_admin, p_section);

  if p_section = 'summary' then
    select jsonb_build_object(
      'business', (select jsonb_build_object(
          'name', bp.business_name, 'activity', bp.activity_description, 'template', bp.template_key,
          'inventoryMode', bp.inventory_mode, 'salesMode', bp.sales_mode,
          'onboardingStatus', bp.onboarding_status, 'onboardingStep', bp.onboarding_step, 'completedAt', bp.completed_at)
        from public.business_profiles bp where bp.owner_id = v_owner),
      'account', (select jsonb_build_object('displayName', p.display_name, 'accessStatus', p.access_status, 'servicePlan', p.service_plan)
        from public.profiles p where p.id = v_owner),
      'totals', jsonb_build_object(
        'activeBales', (select count(*) from public.bales b where b.owner_id = v_owner and b.archived_at is null),
        'archivedBales', (select count(*) from public.bales b where b.owner_id = v_owner and b.archived_at is not null),
        'availablePieces', (select coalesce(sum(i.available_pieces), 0) from public.inventory_summary i where i.owner_id = v_owner),
        'customers', (select count(*) from public.customers c where c.owner_id = v_owner),
        'sales', (select count(*) from public.sales s where s.owner_id = v_owner),
        'salesTotal', (select coalesce(sum(s.total), 0) from public.sales s where s.owner_id = v_owner),
        'receivables', (select coalesce(sum(greatest(s.total - s.paid_amount, 0)), 0) from public.sales s where s.owner_id = v_owner),
        'pendingDeliveries', (select count(*) from public.sales s where s.owner_id = v_owner and s.delivery_status in ('to_prepare', 'ready', 'on_the_way')),
        'expensesTotal', (select coalesce(sum(e.amount), 0) from public.expenses e where e.owner_id = v_owner),
        'lastSaleAt', (select max(s.sold_at) from public.sales s where s.owner_id = v_owner)),
      'daily', coalesce((select jsonb_agg(to_jsonb(d) - 'owner_id' - 'id' order by d.summary_date desc)
        from (select * from public.daily_summaries ds where ds.owner_id = v_owner order by ds.summary_date desc limit 14) d), '[]'::jsonb)
    ) into v_result;
  elsif p_section = 'bales' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'code', b.code, 'purchaseDate', b.purchase_date, 'receivedPieces', b.received_pieces,
      'soldPieces', b.sold_pieces, 'damagedPieces', b.damaged_pieces, 'availablePieces', b.available_pieces,
      'totalInvestment', b.total_investment, 'targetProfit', b.target_profit_amount,
      'archivedAt', b.archived_at, 'notes', b.notes) order by b.purchase_date desc, b.code desc), '[]'::jsonb)
    into v_result
    from (select * from public.bale_summary bs where bs.owner_id = v_owner order by bs.purchase_date desc limit 200) b;
  elsif p_section = 'inventory' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', i.name, 'receivedPieces', i.received_pieces, 'soldPieces', i.sold_pieces,
      'damagedPieces', i.damaged_pieces, 'availablePieces', i.available_pieces) order by i.name), '[]'::jsonb)
    into v_result
    from public.inventory_summary i where i.owner_id = v_owner;
  elsif p_section = 'sales' then
    -- Las notas de pedidos pueden contener direcciones: se omiten.
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'soldAt', s.sold_at, 'customerName', coalesce(c.name, 'Venta de mostrador'),
      'total', s.total, 'paidAmount', s.paid_amount, 'balance', greatest(s.total - s.paid_amount, 0),
      'paymentStatus', s.payment_status, 'deliveryStatus', s.delivery_status,
      'fulfillmentMethod', s.fulfillment_method, 'paymentMethod', s.payment_method,
      'items', coalesce((select jsonb_agg(jsonb_build_object('category', coalesce(cat.name, 'Sin categoría'), 'quantity', si.quantity, 'unitPrice', si.unit_price) order by cat.name)
        from public.sale_items si left join public.categories cat on cat.id = si.category_id where si.sale_id = s.id), '[]'::jsonb)
    ) order by s.sold_at desc), '[]'::jsonb)
    into v_result
    from (select * from public.sales x where x.owner_id = v_owner order by x.sold_at desc limit 200) s
    left join public.customers c on c.id = s.customer_id;
  elsif p_section = 'customers' then
    -- Nombres visibles para dar soporte; teléfono enmascarado y notas omitidas.
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'phone', public.mask_support_phone(c.phone), 'isPriority', c.is_priority,
      'purchases', c.purchases, 'totalSpent', c.total_spent,
      'balance', (select coalesce(sum(greatest(s.total - s.paid_amount, 0)), 0) from public.sales s where s.owner_id = v_owner and s.customer_id = c.id)
    ) order by c.name), '[]'::jsonb)
    into v_result
    from public.customer_summary c where c.owner_id = v_owner;
  elsif p_section = 'expenses' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'date', e.expense_date, 'concept', e.concept, 'category', e.category,
      'amount', e.amount, 'paymentMethod', e.payment_method, 'baleCode', b.code) order by e.expense_date desc), '[]'::jsonb)
    into v_result
    from (select * from public.expenses x where x.owner_id = v_owner order by x.expense_date desc limit 200) e
    left join public.bales b on b.id = e.bale_id;
  elsif p_section = 'cash' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'startDate', r.start_date, 'endDate', r.end_date, 'openingAmount', r.opening_amount,
      'cashCollected', r.cash_collected, 'cashExpenses', r.cash_expenses, 'expectedAmount', r.expected_amount,
      'countedAmount', r.counted_amount, 'difference', r.difference, 'createdAt', r.created_at) order by r.end_date desc), '[]'::jsonb)
    into v_result
    from (select * from public.cash_reconciliations x where x.owner_id = v_owner order by x.end_date desc limit 50) r;
  else
    -- Se omiten los estados anteriores y posteriores: pueden contener teléfonos.
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', h.id, 'createdAt', h.created_at, 'entityType', h.entity_type, 'action', h.action,
      'description', h.description) order by h.created_at desc), '[]'::jsonb)
    into v_result
    from (select * from public.business_history x where x.owner_id = v_owner order by x.created_at desc limit 200) h;
  end if;

  return jsonb_build_object('section', p_section, 'expiresAt', v_expires, 'data', v_result);
end;
$$;

revoke all on function public.prevent_support_audit_mutation() from public, anon, authenticated;
revoke all on function public.mask_support_phone(text) from public, anon, authenticated;
revoke all on function public.admin_start_support_session(uuid, text) from public, anon;
revoke all on function public.admin_end_support_session(uuid) from public, anon;
revoke all on function public.admin_list_support_sessions(uuid) from public, anon;
revoke all on function public.admin_support_snapshot(uuid, text) from public, anon;
grant execute on function public.admin_start_support_session(uuid, text) to authenticated;
grant execute on function public.admin_end_support_session(uuid) to authenticated;
grant execute on function public.admin_list_support_sessions(uuid) to authenticated;
grant execute on function public.admin_support_snapshot(uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;
