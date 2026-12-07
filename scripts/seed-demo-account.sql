-- Llena una cuenta de DEMOSTRACIÓN con datos inventados y creíbles (para videos).
-- Uso: reemplazar __EMAIL__ por el correo interno de la cuenta demo y ejecutar.
-- Usa las mismas funciones que la app, actuando como esa cuenta. No toca otras cuentas.
-- Se niega a correr si la cuenta ya tiene compras.
do $seed$
declare
  v_owner uuid := (select id from auth.users where email = '__EMAIL__');
  v_today date := (now() at time zone 'America/Managua')::date;
  v_bale public.bales;
  v_customers uuid[] := '{}';
  v_customer uuid;
  v_inv record;
  v_day int;
  v_n int;
  v_qty int;
  v_price numeric;
  v_status text;
  v_paid numeric;
  v_method text;
  v_fulfillment text;
  v_sold_at timestamptz;
  v_purchase record;
begin
  if v_owner is null then raise exception 'No existe la cuenta demo __EMAIL__ (actívala primero).'; end if;
  if exists (select 1 from public.bales where owner_id = v_owner) then
    raise exception 'La cuenta demo ya tiene compras; no se vuelve a llenar.';
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform setseed(0.42);

  -- Clientes
  insert into public.customers (owner_id, name, phone, is_priority, notes) values
    (v_owner, 'María José López', '8845 2210', true, 'Compra cada semana'),
    (v_owner, 'Karla Rodríguez', '8712 9034', false, null),
    (v_owner, 'Ana Lucía Mendoza', '8590 1176', false, 'Paga los viernes'),
    (v_owner, 'Rosa Elena Pérez', '8233 4567', true, null),
    (v_owner, 'Daniela Castillo', '8901 3348', false, null),
    (v_owner, 'Fátima Gutiérrez', '8476 6612', false, 'Prefiere delivery'),
    (v_owner, 'Yolanda Martínez', '8364 0981', false, null),
    (v_owner, 'Claudia Hernández', '8655 7720', false, null);
  select array_agg(id order by created_at, name) into v_customers from public.customers where owner_id = v_owner;

  -- Compras (de la más vieja a la más nueva)
  for v_purchase in
    select * from (values
      (34, 9800::numeric, 350::numeric, '[{"name":"Blusas","quantity":70,"damagedPieces":0,"priceLevel":"standard"},{"name":"Vestidos","quantity":30,"damagedPieces":0,"priceLevel":"standard"},{"name":"Jeans","quantity":25,"damagedPieces":0,"priceLevel":"standard"}]'::jsonb, '[{"concept":"Bolsas y ganchos","amount":180}]'::jsonb),
      (22, 7600::numeric, 300::numeric, '[{"name":"Jeans","quantity":45,"damagedPieces":0,"priceLevel":"standard"},{"name":"Shorts","quantity":40,"damagedPieces":0,"priceLevel":"standard"}]'::jsonb, '[]'::jsonb),
      (12, 11200::numeric, 400::numeric, '[{"name":"Blusas","quantity":60,"damagedPieces":0,"priceLevel":"standard"},{"name":"Vestidos","quantity":35,"damagedPieces":0,"priceLevel":"standard"},{"name":"Ropa de niño","quantity":50,"damagedPieces":0,"priceLevel":"standard"}]'::jsonb, '[{"concept":"Comisión del bodeguero","amount":250}]'::jsonb),
      (4, 6900::numeric, 250::numeric, '[{"name":"Calzado","quantity":30,"damagedPieces":0,"priceLevel":"standard"},{"name":"Carteras","quantity":20,"damagedPieces":0,"priceLevel":"standard"}]'::jsonb, '[]'::jsonb)
    ) as t(days_ago, cost, transport, entries, extras)
  loop
    select * into v_bale from public.create_bale_with_expense_details(
      v_today - v_purchase.days_ago, v_purchase.cost, v_purchase.transport, 0,
      v_purchase.entries, v_purchase.extras);
    update public.bales set target_profit_amount = round(v_purchase.cost * 0.6) where id = v_bale.id;
    update public.bale_inventory set price_level = 'standard' where bale_id = v_bale.id;
  end loop;

  -- Ventas de los últimos 33 días
  for v_day in reverse 33..0 loop
    v_n := case when extract(isodow from v_today - v_day) in (6, 7) then 3 + floor(random() * 3) else 1 + floor(random() * 3) end;
    for i in 1..v_n loop
      select bi.id, bi.category_id into v_inv
      from public.bale_inventory bi join public.bales b on b.id = bi.bale_id
      where b.owner_id = v_owner and b.purchase_date <= v_today - v_day
        and bi.received_quantity - bi.sold_quantity - bi.damaged_quantity > 2
      order by random() limit 1;
      continue when v_inv.id is null;

      v_qty := 1 + floor(random() * 3)::int;
      v_price := (array[150, 180, 200, 220, 250, 280, 300, 350])[1 + floor(random() * 8)::int];
      v_customer := case when random() < 0.65 then v_customers[1 + floor(random() * array_length(v_customers, 1))::int] else null end;
      v_status := case when v_customer is not null and random() < 0.25 then 'partial' else 'paid' end;
      v_paid := case when v_status = 'partial' then round(v_qty * v_price * 0.4) else null end;
      v_method := (array['cash', 'cash', 'transfer', 'transfer', 'card'])[1 + floor(random() * 5)::int];
      v_fulfillment := case when v_customer is not null and random() < 0.3 then 'delivery' else 'pickup' end;
      v_sold_at := ((v_today - v_day) + time '09:00' + (floor(random() * 600) || ' minutes')::interval) at time zone 'America/Managua';

      perform public.register_sale_with_items(
        p_items := jsonb_build_array(jsonb_build_object(
          'category_id', v_inv.category_id, 'bale_inventory_id', v_inv.id,
          'price_lines', jsonb_build_array(jsonb_build_object('quantity', v_qty, 'unit_price', v_price)))),
        p_payment_method := v_method,
        p_customer_id := v_customer,
        p_fulfillment_method := v_fulfillment,
        p_payment_status := v_status,
        p_paid_amount := v_paid,
        p_delivery_cost := case when v_fulfillment = 'delivery' then 60 else 0 end,
        p_delivery_charge := case when v_fulfillment = 'delivery' then 80 else 0 end,
        p_sold_at := v_sold_at);
    end loop;
  end loop;

  -- Pedidos con delivery ya entregados, salvo los de los últimos 2 días
  update public.sales set delivery_status = 'delivered'
  where owner_id = v_owner and fulfillment_method = 'delivery' and sold_at < now() - interval '2 days';

  -- Las ventas atrasadas se pagaron el día de la venta, no hoy.
  set local session_replication_role = replica;
  update public.sales set first_payment_at = sold_at
  where owner_id = v_owner and first_payment_at is not null and first_payment_at <> sold_at;
  set local session_replication_role = origin;

  -- Gastos del negocio
  insert into public.expenses (owner_id, concept, amount, expense_date, category, payment_method) values
    (v_owner, 'Bolsas y etiquetas', 220, v_today - 30, 'supplies', 'cash'),
    (v_owner, 'Recarga de internet', 300, v_today - 25, 'utilities', 'cash'),
    (v_owner, 'Publicidad en Facebook', 450, v_today - 18, 'marketing', 'card'),
    (v_owner, 'Pasaje al mercado', 120, v_today - 12, 'transport', 'cash'),
    (v_owner, 'Luz del local', 680, v_today - 8, 'utilities', 'transfer'),
    (v_owner, 'Ganchos y perchero', 350, v_today - 3, 'supplies', 'cash');

  -- Cierres diarios por fecha de cada venta y gasto.
  for v_day in 0..40 loop
    perform public.refresh_daily_summaries(v_today - v_day);
  end loop;
end
$seed$;

select
  (select count(*) from public.bales b join auth.users u on u.id = b.owner_id where u.email = '__EMAIL__') as compras,
  (select count(*) from public.sales s join auth.users u on u.id = s.owner_id where u.email = '__EMAIL__') as ventas,
  (select count(*) from public.customers c join auth.users u on u.id = c.owner_id where u.email = '__EMAIL__') as clientes;
