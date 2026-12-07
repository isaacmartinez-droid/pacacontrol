-- Productos por unidad, parte 2: vender, corregir y registrar daños.
--
-- * Venta: un artículo puede llevar product_variant_id en lugar de
--   bale_inventory_id. Se reparte por FIFO entre las compras de esa variante
--   (la más antigua primero) y se registra con las mismas funciones de siempre,
--   así que pagos, entregas, historial y resúmenes no cambian.
-- * Corrección: update_product_purchase cambia cantidades y costos por
--   variante y recalcula el costo con gastos repartidos. Nunca deja una
--   variante por debajo de lo vendido y dañado.
-- * Daños: register_damaged_product acepta renglones de compras por producto.
begin;

-- ---------------------------------------------------------------------------
-- Marca local de la transacción: solo la activan las funciones de venta.
-- ---------------------------------------------------------------------------
create or replace function public.product_sale_in_progress()
returns boolean language sql stable set search_path = public as $$
  select coalesce(current_setting('controlshop.product_sale', true), '') = 'on';
$$;
revoke execute on function public.product_sale_in_progress() from public, anon, authenticated;

-- Las asignaciones a compras por producto solo entran desde la venta por
-- producto (que aplica FIFO). Los daños ya se permiten.
create or replace function public.reject_units_purchase_movements()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'damaged_products' or public.product_sale_in_progress() then
    return new;
  end if;
  if exists (
    select 1 from public.bale_inventory bi join public.bales b on b.id = bi.bale_id
    where bi.id = new.bale_inventory_id and b.purchase_mode = 'units'
  ) then
    raise exception 'Vende los productos eligiendo el producto y su variante.';
  end if;
  return new;
end;
$$;
revoke execute on function public.reject_units_purchase_movements() from public, anon, authenticated;
drop trigger if exists damaged_products_reject_units_purchase on public.damaged_products;

-- Mensajes de las protecciones de la parte 1, ahora que sí hay corrección.
create or replace function public.reject_units_purchase_edit(p_bale_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.bales where id = p_bale_id and owner_id = auth.uid() and purchase_mode = 'units') then
    raise exception 'Corrige las compras por producto desde su pantalla de edición.';
  end if;
end;
$$;
revoke execute on function public.reject_units_purchase_edit(uuid) from public, anon, authenticated;

create or replace function public.protect_product_purchase()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.purchase_mode = 'units' and not public.product_purchase_in_progress() then
      raise exception 'Registra las compras por producto desde la pantalla de compras.';
    end if;
    return new;
  end if;
  if new.purchase_mode is distinct from old.purchase_mode then
    raise exception 'No se puede cambiar el tipo de una compra.';
  end if;
  if old.purchase_mode = 'units' and not public.product_purchase_in_progress() and (
    new.purchase_date is distinct from old.purchase_date
    or new.purchase_cost is distinct from old.purchase_cost
    or new.transport_cost is distinct from old.transport_cost
    or new.other_expenses is distinct from old.other_expenses
    or new.received_pieces is distinct from old.received_pieces
    or new.target_profit_amount is distinct from old.target_profit_amount
    or new.notes is distinct from old.notes
  ) then
    raise exception 'Corrige las compras por producto desde su pantalla de edición.';
  end if;
  return new;
end;
$$;
revoke execute on function public.protect_product_purchase() from public, anon, authenticated;

create or replace function public.validate_bale_inventory_product_line()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_bale public.bales;
  v_variant public.product_variants;
  v_category uuid;
begin
  select * into v_bale from public.bales where id = new.bale_id;
  if v_bale.purchase_mode is distinct from 'units' then
    if new.product_variant_id is not null or new.unit_cost is not null or new.landed_unit_cost is not null then
      raise exception 'Las compras por lote no llevan productos.' using errcode = '23514';
    end if;
    return new;
  end if;
  if not public.product_purchase_in_progress() and (
    tg_op = 'INSERT'
    or new.received_quantity is distinct from old.received_quantity
    or new.category_id is distinct from old.category_id
    or new.product_variant_id is distinct from old.product_variant_id
    or new.unit_cost is distinct from old.unit_cost
    or new.landed_unit_cost is distinct from old.landed_unit_cost
  ) then
    raise exception 'Corrige las compras por producto desde su pantalla de edición.';
  end if;
  if new.product_variant_id is null or new.unit_cost is null or new.landed_unit_cost is null then
    raise exception 'Cada renglón de una compra por producto necesita variante y costo.' using errcode = '23514';
  end if;
  select * into v_variant from public.product_variants where id = new.product_variant_id;
  select category_id into v_category from public.products where id = v_variant.product_id;
  if v_variant.owner_id is distinct from v_bale.owner_id then
    raise exception 'Los registros relacionados deben pertenecer al mismo negocio.' using errcode = '23514';
  end if;
  if new.category_id is distinct from v_category then
    raise exception 'La categoría del renglón debe ser la del producto.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function public.validate_bale_inventory_product_line() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reparto FIFO de los artículos por producto
-- ---------------------------------------------------------------------------
-- Convierte {product_variant_id, price_lines} en uno o más artículos
-- {category_id, bale_inventory_id, price_lines}, tomando primero de la compra
-- más antigua. Con p_sale_id (corrección de pedido) cuenta como disponible lo
-- que ese mismo pedido ya tenía apartado. Los artículos por lote pasan igual.
create or replace function public.expand_product_sale_items(p_items jsonb, p_sale_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_result jsonb := '[]'::jsonb;
  v_item jsonb;
  v_line jsonb;
  v_variant_id uuid;
  v_variant_ids uuid[] := array[]::uuid[];
  v_inventory_id uuid;
  v_label text;
  v_quantities integer[];
  v_prices jsonb[];
  v_line_count integer;
  v_line_index integer;
  v_line_left integer;
  v_row record;
  v_row_left integer;
  v_row_lines jsonb;
  v_take integer;
  v_available integer;
begin
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' then
    return p_items;
  end if;

  -- Primero valida la forma y reúne las variantes, para bloquear en orden fijo.
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) = 'object' and v_item ? 'product_variant_id' then
      begin
        v_variant_id := (v_item ->> 'product_variant_id')::uuid;
      exception when others then
        raise exception 'Revisa el producto de cada artículo.';
      end;
      if v_variant_id is null then raise exception 'Elige el producto y su variante.'; end if;
      if v_variant_id = any(v_variant_ids) then
        raise exception 'No repitas la misma variante; agrega sus precios dentro del mismo artículo.';
      end if;
      if not exists (select 1 from public.product_variants where id = v_variant_id and owner_id = auth.uid()) then
        raise exception 'Un producto elegido no existe o no te pertenece.';
      end if;
      if jsonb_typeof(v_item -> 'price_lines') is distinct from 'array'
        or jsonb_array_length(v_item -> 'price_lines') = 0 then
        raise exception 'Cada artículo necesita al menos una cantidad y precio.';
      end if;
      for v_line in select value from jsonb_array_elements(v_item -> 'price_lines') loop
        if jsonb_typeof(v_line) is distinct from 'object'
          or jsonb_typeof(v_line -> 'quantity') is distinct from 'number'
          or jsonb_typeof(v_line -> 'unit_price') is distinct from 'number'
          or coalesce(v_line ->> 'quantity', '') !~ '^[1-9][0-9]{0,6}$' then
          raise exception 'Cada renglón necesita cantidad y precio numéricos.';
        end if;
      end loop;
      v_variant_ids := array_append(v_variant_ids, v_variant_id);
    elsif jsonb_typeof(v_item) = 'object' and coalesce(v_item ->> 'bale_inventory_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_inventory_id := (v_item ->> 'bale_inventory_id')::uuid;
      if exists (
        select 1 from public.bale_inventory bi join public.bales b on b.id = bi.bale_id
        where bi.id = v_inventory_id and b.purchase_mode = 'units'
      ) then
        raise exception 'Vende los productos eligiendo el producto y su variante.';
      end if;
    end if;
  end loop;

  if cardinality(v_variant_ids) = 0 then
    return p_items;
  end if;

  perform bi.id
  from public.bale_inventory bi
  join public.bales b on b.id = bi.bale_id
  where bi.product_variant_id = any(v_variant_ids) and b.owner_id = auth.uid()
  order by bi.id
  for update of bi;

  for v_item in select value from jsonb_array_elements(p_items) loop
    if not (jsonb_typeof(v_item) = 'object' and v_item ? 'product_variant_id') then
      v_result := v_result || jsonb_build_array(v_item);
      continue;
    end if;

    v_variant_id := (v_item ->> 'product_variant_id')::uuid;
    select p.name || coalesce(' ' || nullif(concat_ws(' · ', nullif(pv.value_1, ''), nullif(pv.value_2, '')), ''), '')
    into v_label
    from public.product_variants pv join public.products p on p.id = pv.product_id
    where pv.id = v_variant_id;

    select array_agg((value ->> 'quantity')::integer order by ordinality),
      array_agg(value -> 'unit_price' order by ordinality)
    into v_quantities, v_prices
    from jsonb_array_elements(v_item -> 'price_lines') with ordinality;
    v_line_count := cardinality(v_quantities);
    v_line_index := 1;
    v_line_left := v_quantities[1];
    v_available := 0;

    for v_row in
      select bi.id, bi.category_id,
        (bi.available_quantity + coalesce((
          select sum(a.quantity)
          from public.sale_item_allocations a
          join public.sale_items si on si.id = a.sale_item_id
          where si.sale_id = p_sale_id and a.bale_inventory_id = bi.id
        ), 0))::integer as available
      from public.bale_inventory bi
      join public.bales b on b.id = bi.bale_id
      where bi.product_variant_id = v_variant_id and b.owner_id = auth.uid()
        and bi.is_active and b.archived_at is null
      order by b.purchase_date, b.bale_number, bi.id
    loop
      continue when v_row.available <= 0;
      v_available := v_available + v_row.available;
      continue when v_line_index > v_line_count;
      v_row_left := v_row.available;
      v_row_lines := '[]'::jsonb;
      while v_row_left > 0 and v_line_index <= v_line_count loop
        v_take := least(v_row_left, v_line_left);
        v_row_lines := v_row_lines || jsonb_build_array(jsonb_build_object(
          'quantity', v_take, 'unit_price', v_prices[v_line_index]));
        v_row_left := v_row_left - v_take;
        v_line_left := v_line_left - v_take;
        if v_line_left = 0 then
          v_line_index := v_line_index + 1;
          if v_line_index <= v_line_count then v_line_left := v_quantities[v_line_index]; end if;
        end if;
      end loop;
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'category_id', v_row.category_id, 'bale_inventory_id', v_row.id, 'price_lines', v_row_lines));
    end loop;

    if v_line_index <= v_line_count then
      raise exception 'Solo hay % disponibles de %.', v_available, v_label;
    end if;
  end loop;

  return v_result;
end;
$$;
revoke execute on function public.expand_product_sale_items(jsonb, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Envolturas de venta y corrección de pedido
-- ---------------------------------------------------------------------------
-- La versión anterior se conserva con otro nombre y solo la llama su envoltura.
do $wrap$
begin
  if to_regprocedure('public.register_sale_with_items_base(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric)') is null then
    alter function public.register_sale_with_items(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric)
      rename to register_sale_with_items_base;
    revoke execute on function public.register_sale_with_items_base(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric)
      from public, anon, authenticated;
  end if;
  if to_regprocedure('public.update_sale_order_base(uuid, jsonb, uuid, text, text, numeric, numeric)') is null then
    alter function public.update_sale_order(uuid, jsonb, uuid, text, text, numeric, numeric)
      rename to update_sale_order_base;
    revoke execute on function public.update_sale_order_base(uuid, jsonb, uuid, text, text, numeric, numeric)
      from public, anon, authenticated;
  end if;
end;
$wrap$;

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
  p_delivery_charge numeric default 0
)
returns public.sales language plpgsql security definer set search_path = public as $$
declare
  v_sale public.sales;
  v_has_products boolean;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión para registrar una venta.'; end if;
  v_has_products := jsonb_typeof(p_items) = 'array' and exists (
    select 1 from jsonb_array_elements(p_items) e
    where jsonb_typeof(e.value) = 'object' and e.value ? 'product_variant_id'
  );

  perform set_config('controlshop.product_sale', 'on', true);
  select * into v_sale from public.register_sale_with_items_base(
    public.expand_product_sale_items(p_items, null), p_payment_method, p_customer_id,
    p_fulfillment_method, p_sold_at, p_notes, p_payment_status, p_paid_amount,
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
    perform public.refresh_daily_summaries((v_sale.sold_at at time zone 'America/Managua')::date);
  end if;
  return v_sale;
end;
$$;

create or replace function public.update_sale_order(
  p_sale_id uuid,
  p_items jsonb,
  p_customer_id uuid default null,
  p_fulfillment_method text default 'pickup',
  p_notes text default null,
  p_delivery_cost numeric default 0,
  p_delivery_charge numeric default 0
)
returns public.sales language plpgsql security definer set search_path = public as $$
declare
  v_sale public.sales;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión.'; end if;
  perform 1 from public.sales where id = p_sale_id and owner_id = auth.uid() for update;
  if not found then raise exception 'No se encontró el pedido.'; end if;

  perform set_config('controlshop.product_sale', 'on', true);
  select * into v_sale from public.update_sale_order_base(
    p_sale_id, public.expand_product_sale_items(p_items, p_sale_id), p_customer_id,
    p_fulfillment_method, p_notes, p_delivery_cost, p_delivery_charge);
  perform set_config('controlshop.product_sale', '', true);
  return v_sale;
end;
$$;

revoke execute on function public.register_sale_with_items(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric) from public, anon;
revoke execute on function public.update_sale_order(uuid, jsonb, uuid, text, text, numeric, numeric) from public, anon;
grant execute on function public.register_sale_with_items(jsonb, text, uuid, text, timestamptz, text, text, numeric, numeric, numeric) to authenticated;
grant execute on function public.update_sale_order(uuid, jsonb, uuid, text, text, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Corregir una compra por producto
-- ---------------------------------------------------------------------------
create or replace function public.update_product_purchase(
  p_bale_id uuid,
  p_purchase_date date,
  p_transport_cost numeric,
  p_target_profit_amount numeric,
  p_lines jsonb,
  p_other_expense_items jsonb default '[]'::jsonb,
  p_notes text default null
)
returns public.bales language plpgsql security definer set search_path = public as $$
declare
  v_bale public.bales;
  v_after public.bales;
  v_before jsonb;
  v_line jsonb;
  v_item jsonb;
  v_row record;
  v_variant_id uuid;
  v_variant_ids uuid[] := array[]::uuid[];
  v_existing public.bale_inventory;
  v_quantity integer;
  v_cost numeric;
  v_used integer;
  v_purchase numeric := 0;
  v_pieces integer := 0;
  v_other numeric;
  v_extra numeric;
  v_investment numeric;
  v_assigned numeric := 0;
  v_landed numeric;
  v_index integer := 0;
  v_lines_count integer;
  v_category uuid;
  v_order integer := 0;
  v_label text;
begin
  if auth.uid() is null or not public.current_account_is_active() then
    raise exception 'Esta cuenta no tiene acceso activo.' using errcode = '42501';
  end if;
  select * into v_bale from public.bales where id = p_bale_id and owner_id = auth.uid() for update;
  if not found or v_bale.purchase_mode <> 'units' then
    raise exception 'No se encontró la compra por producto.';
  end if;
  if v_bale.archived_at is not null then
    raise exception 'Reactiva esta compra antes de corregirla.';
  end if;
  if p_purchase_date is null
    or p_transport_cost is null or p_transport_cost < 0 or p_transport_cost >= 10000000000
    or p_transport_cost::text in ('NaN', 'Infinity', '-Infinity')
    or p_target_profit_amount is null or p_target_profit_amount < 0 or p_target_profit_amount >= 10000000000
    or p_target_profit_amount::text in ('NaN', 'Infinity', '-Infinity') then
    raise exception 'Revisa la fecha, el transporte y la ganancia deseada de la compra.';
  end if;
  if p_notes is not null and char_length(p_notes) > 1000 then
    raise exception 'Las notas admiten como máximo 1000 caracteres.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 200 then
    raise exception 'La compra necesita entre 1 y 200 renglones.';
  end if;
  v_other := public.bale_other_expense_total(coalesce(p_other_expense_items, '[]'::jsonb));
  v_lines_count := jsonb_array_length(p_lines);

  perform bi.id from public.bale_inventory bi where bi.bale_id = p_bale_id order by bi.id for update;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(v_line) is distinct from 'object'
      or jsonb_typeof(v_line -> 'quantity') is distinct from 'number'
      or coalesce(v_line ->> 'quantity', '') !~ '^[1-9][0-9]{0,6}$'
      or jsonb_typeof(v_line -> 'unit_cost') is distinct from 'number'
      or jsonb_typeof(v_line -> 'product_variant_id') is distinct from 'string' then
      raise exception 'Cada renglón necesita variante, cantidad entera y costo unitario.';
    end if;
    begin
      v_variant_id := (v_line ->> 'product_variant_id')::uuid;
      v_cost := round((v_line ->> 'unit_cost')::numeric, 2);
    exception when others then
      raise exception 'Revisa los renglones de la compra.';
    end;
    if v_cost < 0 or v_cost >= 10000000000 or v_cost::text in ('NaN', 'Infinity', '-Infinity') then
      raise exception 'Revisa los costos unitarios.';
    end if;
    if v_variant_id = any(v_variant_ids) then
      raise exception 'Una variante aparece dos veces en la compra.';
    end if;
    v_quantity := (v_line ->> 'quantity')::integer;
    select * into v_existing from public.bale_inventory where bale_id = p_bale_id and product_variant_id = v_variant_id;
    if found then
      v_used := v_existing.sold_quantity + v_existing.damaged_quantity;
      if v_quantity < v_used then
        select p.name || coalesce(' ' || nullif(concat_ws(' · ', nullif(pv.value_1, ''), nullif(pv.value_2, '')), ''), '')
        into v_label from public.product_variants pv join public.products p on p.id = pv.product_id where pv.id = v_variant_id;
        raise exception 'De % ya se vendieron o dañaron %; la cantidad no puede ser menor.', v_label, v_used;
      end if;
    elsif not exists (
      select 1 from public.product_variants pv join public.products p on p.id = pv.product_id
      where pv.id = v_variant_id and pv.owner_id = auth.uid() and pv.is_active and p.archived_at is null
    ) then
      raise exception 'Revisa los productos de la compra.';
    end if;
    v_variant_ids := array_append(v_variant_ids, v_variant_id);
    v_purchase := v_purchase + v_quantity * v_cost;
    v_pieces := v_pieces + v_quantity;
  end loop;
  if v_purchase <= 0 or v_purchase >= 10000000000 or v_pieces > 2000000000 then
    raise exception 'El costo total de la compra debe ser mayor que cero.';
  end if;

  for v_row in
    select bi.*, p.name || coalesce(' ' || nullif(concat_ws(' · ', nullif(pv.value_1, ''), nullif(pv.value_2, '')), ''), '') as label
    from public.bale_inventory bi
    join public.product_variants pv on pv.id = bi.product_variant_id
    join public.products p on p.id = pv.product_id
    where bi.bale_id = p_bale_id and not (bi.product_variant_id = any(v_variant_ids))
  loop
    if v_row.sold_quantity + v_row.damaged_quantity > 0 then
      raise exception 'No puedes quitar % porque ya tiene ventas o daños.', v_row.label;
    end if;
  end loop;

  select jsonb_build_object(
    'bale', to_jsonb(v_bale),
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
      'product_variant_id', bi.product_variant_id, 'received_quantity', bi.received_quantity,
      'unit_cost', bi.unit_cost, 'landed_unit_cost', bi.landed_unit_cost) order by bi.id)
      from public.bale_inventory bi where bi.bale_id = p_bale_id), '[]'::jsonb),
    'other_expense_items', coalesce((select jsonb_agg(to_jsonb(e) order by e.sort_order, e.id)
      from public.bale_other_expense_items e where e.bale_id = p_bale_id), '[]'::jsonb)
  ) into v_before;

  v_extra := round(p_transport_cost, 2) + v_other;
  v_investment := v_purchase + v_extra;

  perform set_config('controlshop.product_purchase', 'on', true);

  delete from public.bale_other_expense_items where bale_id = p_bale_id;
  for v_item in select value from jsonb_array_elements(coalesce(p_other_expense_items, '[]'::jsonb)) loop
    insert into public.bale_other_expense_items(owner_id, bale_id, concept, amount, sort_order)
    values (auth.uid(), p_bale_id, regexp_replace(trim(v_item ->> 'concept'), '\s+', ' ', 'g'),
      round((v_item ->> 'amount')::numeric, 2), v_order);
    v_order := v_order + 1;
  end loop;

  delete from public.bale_inventory
  where bale_id = p_bale_id and not (product_variant_id = any(v_variant_ids));

  update public.bales set
    purchase_date = p_purchase_date,
    purchase_cost = v_purchase,
    transport_cost = round(p_transport_cost, 2),
    other_expenses = v_other,
    received_pieces = v_pieces,
    target_profit_amount = round(p_target_profit_amount, 2),
    notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = p_bale_id
  returning * into v_after;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_index := v_index + 1;
    v_variant_id := (v_line ->> 'product_variant_id')::uuid;
    v_quantity := (v_line ->> 'quantity')::integer;
    v_cost := round((v_line ->> 'unit_cost')::numeric, 2);
    if v_index < v_lines_count then
      v_landed := round(v_cost + (v_extra * (v_quantity * v_cost) / v_purchase) / v_quantity, 4);
      v_assigned := v_assigned + v_landed * v_quantity;
    else
      v_landed := greatest(round((v_investment - v_assigned) / v_quantity, 4), 0);
    end if;
    update public.bale_inventory
    set received_quantity = v_quantity, unit_cost = v_cost, landed_unit_cost = v_landed
    where bale_id = p_bale_id and product_variant_id = v_variant_id;
    if not found then
      select p.category_id into v_category from public.product_variants pv
        join public.products p on p.id = pv.product_id where pv.id = v_variant_id;
      insert into public.bale_inventory(bale_id, category_id, received_quantity, price_level,
        product_variant_id, unit_cost, landed_unit_cost)
      values (p_bale_id, v_category, v_quantity, 'standard', v_variant_id, v_cost, v_landed);
    end if;
  end loop;

  perform set_config('controlshop.product_purchase', '', true);

  insert into public.business_history(owner_id, entity_type, entity_id, action, description, before_state, after_state)
  values (auth.uid(), 'bale', p_bale_id, 'purchase_corrected',
    'Compra por producto corregida; las ventas ya hechas conservan su costo.',
    v_before, jsonb_build_object(
      'bale', to_jsonb(v_after),
      'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'product_variant_id', bi.product_variant_id, 'received_quantity', bi.received_quantity,
        'unit_cost', bi.unit_cost, 'landed_unit_cost', bi.landed_unit_cost) order by bi.id)
        from public.bale_inventory bi where bi.bale_id = p_bale_id), '[]'::jsonb),
      'other_expense_items', coalesce((select jsonb_agg(to_jsonb(e) order by e.sort_order, e.id)
        from public.bale_other_expense_items e where e.bale_id = p_bale_id), '[]'::jsonb)));
  return v_after;
end;
$$;
revoke execute on function public.update_product_purchase(uuid, date, numeric, numeric, jsonb, jsonb, text) from public, anon;
grant execute on function public.update_product_purchase(uuid, date, numeric, numeric, jsonb, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
commit;
