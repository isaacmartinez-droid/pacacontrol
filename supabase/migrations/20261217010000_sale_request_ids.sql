-- Una venta no se registra dos veces si se corta la señal.
-- La app manda una clave por envío; si la respuesta no llegó y se reintenta con
-- la misma clave, la base devuelve la venta ya guardada en vez de crear otra.
-- (La API en Go ya lo hacía con Idempotency-Key; esto cubre el modo directo.)
begin;

alter table public.sales add column if not exists client_request_id uuid;
create unique index if not exists sales_owner_client_request_idx
  on public.sales(owner_id, client_request_id) where client_request_id is not null;

-- Nueva firma con un parámetro más (con valor por defecto). Se quita la de 10
-- para que las llamadas existentes no queden ambiguas.
drop function if exists public.register_sale_with_items(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric);

create or replace function public.register_sale_with_items(
  p_items jsonb,
  p_payment_method text,
  p_customer_id uuid default null,
  p_fulfillment_method text default 'pickup',
  p_sold_at timestamptz default now(),
  p_notes text default null,
  p_payment_status text default 'paid',
  p_paid_amount numeric default null,
  p_delivery_cost numeric default 0,
  p_delivery_charge numeric default 0,
  p_client_request_id uuid default null
)
returns public.sales language plpgsql security definer set search_path = public as $$
declare
  v_sale public.sales;
  v_has_products boolean;
  v_sold_at timestamptz := coalesce(p_sold_at, now());
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión para registrar una venta.'; end if;
  -- Reintento del mismo envío (la respuesta anterior no llegó): devolver la venta ya guardada.
  if p_client_request_id is not null then
    select * into v_sale from public.sales
      where owner_id = auth.uid() and client_request_id = p_client_request_id;
    if found then return v_sale; end if;
  end if;
  if v_sold_at > now() + interval '10 minutes' then
    raise exception 'La fecha de la venta no puede ser futura.';
  end if;
  if v_sold_at < now() - interval '366 days' then
    raise exception 'La fecha de la venta no puede tener más de un año.';
  end if;
  v_has_products := jsonb_typeof(p_items) = 'array' and exists (
    select 1 from jsonb_array_elements(p_items) e
    where jsonb_typeof(e.value) = 'object' and e.value ? 'product_variant_id'
  );

  perform set_config('controlshop.product_sale', 'on', true);
  select * into v_sale from public.register_sale_with_items_base(
    public.expand_product_sale_items(p_items, null), p_payment_method, p_customer_id,
    p_fulfillment_method, v_sold_at, p_notes, p_payment_status, p_paid_amount,
    p_delivery_cost, p_delivery_charge);
  perform set_config('controlshop.product_sale', '', true);

  -- El costo de lo vendido por producto es el costo real de cada unidad
  -- (compra + gastos repartidos) que ya quedó en cada renglón de la venta.
  if v_has_products then
    update public.sales s
    set estimated_merchandise_cost = coalesce((
      select sum(si.quantity * si.reference_unit_cost) from public.sale_items si where si.sale_id = s.id
    ), 0)
    where s.id = v_sale.id
    returning * into v_sale;
  end if;

  -- Venta de un día anterior: lo cobrado al vender cuenta en ese día.
  if (v_sale.sold_at at time zone 'America/Managua')::date < (now() at time zone 'America/Managua')::date
    and v_sale.first_payment_at is not null then
    update public.sales set first_payment_at = sold_at
      where id = v_sale.id
      returning * into v_sale;
  end if;

  if p_client_request_id is not null then
    update public.sales set client_request_id = p_client_request_id
      where id = v_sale.id
      returning * into v_sale;
  end if;

  if v_has_products or v_sale.first_payment_at = v_sale.sold_at then
    perform public.refresh_daily_summaries((v_sale.sold_at at time zone 'America/Managua')::date);
  end if;
  return v_sale;
end;
$$;

revoke execute on function public.register_sale_with_items(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric, uuid) from public, anon;
grant execute on function public.register_sale_with_items(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
