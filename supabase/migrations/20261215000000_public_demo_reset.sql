-- Demo pública: cada noche borra lo que hicieron los visitantes en la cuenta
-- demo.publica y la vuelve a llenar con datos inventados.
-- No crea la cuenta: si no existe en esta base (por ejemplo en producción), no hace nada.
create or replace function public.reset_public_demo()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := (select id from auth.users where email like 'demo.publica@%' limit 1);
  v_today date := (now() at time zone 'America/Managua')::date;
  v_bale public.bales;
  v_customers uuid[];
  v_customer uuid;
  v_inv record;
  v_day int;
  v_n int;
  v_qty int;
  v_price numeric;
  v_status text;
  v_method text;
  v_fulfillment text;
  v_purchase record;
  v_cat uuid;
  v_tenis public.products;
  v_base public.products;
  v_perfume public.products;
  v_variant record;
  v_status_profile text;
begin
  if v_owner is null then return 'sin cuenta demo'; end if;
  if (select plan_code from public.account_commercial_terms where owner_id = v_owner) is distinct from 'demo' then
    raise exception 'La cuenta demo.publica no está en el plan demo; no se reinicia.';
  end if;

  -- 1. Borrar todo lo del negocio, sin disparadores (no hay historial ni protecciones que respetar).
  set local session_replication_role = replica;
  delete from public.sale_item_allocations a using public.sale_items i, public.sales s
    where a.sale_item_id = i.id and i.sale_id = s.id and s.owner_id = v_owner;
  delete from public.sale_items i using public.sales s where i.sale_id = s.id and s.owner_id = v_owner;
  delete from public.sale_additional_payments where owner_id = v_owner;
  delete from public.sales where owner_id = v_owner;
  delete from public.damaged_products where owner_id = v_owner;
  delete from public.expenses where owner_id = v_owner;
  delete from public.bale_other_expense_items where owner_id = v_owner;
  delete from public.bale_inventory bi using public.bales b where bi.bale_id = b.id and b.owner_id = v_owner;
  delete from public.bales where owner_id = v_owner;
  delete from public.product_variants where owner_id = v_owner;
  delete from public.products where owner_id = v_owner;
  delete from public.customers where owner_id = v_owner;
  delete from public.categories where owner_id = v_owner;
  delete from public.cash_reconciliations where owner_id = v_owner;
  delete from public.monthly_expense_commitments where owner_id = v_owner;
  delete from public.daily_summaries where owner_id = v_owner;
  delete from public.business_history where owner_id = v_owner;
  delete from public.api_idempotency_keys where owner_id = v_owner;
  delete from public.push_subscriptions where owner_id = v_owner;
  set local session_replication_role = origin;

  -- 2. La cuenta sigue activa, con términos aceptados y nombre de negocio fijo.
  update public.profiles set access_status = 'active' where id = v_owner and access_status <> 'active';

  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform setseed(0.42);

  select onboarding_status into v_status_profile from public.business_profiles where owner_id = v_owner;
  if v_status_profile is distinct from 'completed' then
    perform public.complete_business_onboarding('Variedades Sofía', 'clothing_footwear', 'both', true, 'both',
      array['pickup', 'delivery'], array['Blusas', 'Vestidos', 'Jeans'], null);
  end if;
  -- Perfil y ajustes del negocio vuelven a valores fijos aunque los visitantes los cambien.
  update public.business_profiles set business_name = 'Variedades Sofía', activity_description = null,
    inventory_mode = 'both', tracks_variants = true, sales_mode = 'both', fulfillment_methods = array['pickup', 'delivery'],
    vocabulary = coalesce(vocabulary, '{}'::jsonb) || '{"purchaseSingular":"Compra","purchasePlural":"Compras"}'::jsonb
  where owner_id = v_owner;
  delete from public.business_settings where owner_id = v_owner;
  insert into public.business_settings (owner_id) values (v_owner);
  -- El saludo de Inicio sale del usuario: en la demo dice "Sofía".
  update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"username":"sofía"}'::jsonb
  where id = v_owner;

  -- 3. Clientes
  insert into public.customers (owner_id, name, phone, is_priority, notes) values
    (v_owner, 'María José López', '8845 2210', true, 'Compra cada semana'),
    (v_owner, 'Karla Rodríguez', '8712 9034', false, null),
    (v_owner, 'Ana Lucía Mendoza', '8590 1176', false, 'Paga los viernes'),
    (v_owner, 'Rosa Elena Pérez', '8233 4567', true, null),
    (v_owner, 'Daniela Castillo', '8901 3348', false, null),
    (v_owner, 'Fátima Gutiérrez', '8476 6612', false, 'Prefiere delivery'),
    (v_owner, 'Yolanda Martínez', '8364 0981', false, null),
    (v_owner, 'Claudia Hernández', '8655 7720', false, null);
  select array_agg(id order by name) into v_customers from public.customers where owner_id = v_owner;

  -- 4. Compras por lote
  for v_purchase in
    select * from (values
      (34, 9800::numeric, 350::numeric, '[{"name":"Blusas","quantity":70,"damagedPieces":0,"priceLevel":"standard"},{"name":"Vestidos","quantity":30,"damagedPieces":0,"priceLevel":"standard"},{"name":"Jeans","quantity":25,"damagedPieces":0,"priceLevel":"standard"}]'::jsonb, '[{"concept":"Bolsas y ganchos","amount":180}]'::jsonb),
      (22, 7600::numeric, 300::numeric, '[{"name":"Jeans","quantity":45,"damagedPieces":0,"priceLevel":"standard"},{"name":"Shorts","quantity":40,"damagedPieces":0,"priceLevel":"standard"}]'::jsonb, '[]'::jsonb),
      (12, 11200::numeric, 400::numeric, '[{"name":"Blusas","quantity":60,"damagedPieces":0,"priceLevel":"standard"},{"name":"Vestidos","quantity":35,"damagedPieces":0,"priceLevel":"standard"},{"name":"Ropa de niño","quantity":50,"damagedPieces":0,"priceLevel":"standard"}]'::jsonb, '[{"concept":"Comisión del bodeguero","amount":250}]'::jsonb)
    ) as t(days_ago, cost, transport, entries, extras)
  loop
    select * into v_bale from public.create_bale_with_expense_details(
      v_today - v_purchase.days_ago, v_purchase.cost, v_purchase.transport, 0, v_purchase.entries, v_purchase.extras);
    update public.bales set target_profit_amount = round(v_purchase.cost * 0.6) where id = v_bale.id;
    update public.bale_inventory set price_level = 'standard' where bale_id = v_bale.id;
  end loop;

  -- 5. Productos con variantes, marca y código de barras
  insert into public.categories (owner_id, name, slug, is_user_created) select v_owner, n, 'category-' || gen_random_uuid(), true from unnest(array['Calzado', 'Maquillaje', 'Perfumes']) n
    where not exists (select 1 from public.categories c where c.owner_id = v_owner and c.name = n);
  select id into v_cat from public.categories where owner_id = v_owner and name = 'Calzado';
  v_tenis := public.save_product_details(null, 'Tenis deportivo', v_cat, 950,
    '[{"key":"size"},{"key":"color"}]'::jsonb,
    '[{"value_1":"37","value_2":"Blanco","barcode":"7401000000371"},{"value_1":"38","value_2":"Blanco","barcode":"7401000000381"},{"value_1":"39","value_2":"Negro","barcode":"7401000000392"},{"value_1":"40","value_2":"Negro","barcode":"7401000000402"}]'::jsonb,
    'Andina');
  select id into v_cat from public.categories where owner_id = v_owner and name = 'Maquillaje';
  v_base := public.save_product_details(null, 'Base líquida', v_cat, 480,
    '[{"key":"custom","label":"Tono"}]'::jsonb,
    '[{"value_1":"Claro","barcode":"7502000000011"},{"value_1":"Medio","barcode":"7502000000028"},{"value_1":"Canela","barcode":"7502000000035"}]'::jsonb,
    'Luna Beauty');
  select id into v_cat from public.categories where owner_id = v_owner and name = 'Perfumes';
  v_perfume := public.save_product_details(null, 'Perfume floral', v_cat, 1200,
    '[{"key":"presentation"}]'::jsonb,
    '[{"value_1":"50 ml","barcode":"7503000000505"},{"value_1":"100 ml","sale_price":1900,"barcode":"7503000001007"}]'::jsonb,
    'Brisa');

  perform public.register_product_purchase_with_expiry(v_today - 30, 200, 0, (
    select jsonb_agg(jsonb_build_object('product_variant_id', pv.id, 'quantity', 6, 'unit_cost', 520))
    from public.product_variants pv where pv.product_id = v_tenis.id), '[]'::jsonb);
  perform public.register_product_purchase_with_expiry(v_today - 28, 120, 0, (
    select jsonb_agg(jsonb_build_object('product_variant_id', pv.id, 'quantity', 8, 'unit_cost', 230,
      'expires_on', case when pv.value_1 = 'Canela' then v_today + 20 else v_today + 240 end))
    from public.product_variants pv where pv.product_id = v_base.id), '[]'::jsonb);
  perform public.register_product_purchase_with_expiry(v_today - 28, 0, 0, (
    select jsonb_agg(jsonb_build_object('product_variant_id', pv.id, 'quantity', 4,
      'unit_cost', case when pv.value_1 = '50 ml' then 600 else 950 end, 'expires_on', v_today + 400))
    from public.product_variants pv where pv.product_id = v_perfume.id), '[]'::jsonb);

  -- 6. Ventas por lote de los últimos 33 días
  for v_day in reverse 33..0 loop
    v_n := case when extract(isodow from v_today - v_day) in (6, 7) then 3 + floor(random() * 3) else 1 + floor(random() * 3) end;
    for i in 1..v_n loop
      select bi.id, bi.category_id into v_inv
      from public.bale_inventory bi join public.bales b on b.id = bi.bale_id
      where b.owner_id = v_owner and b.purchase_mode is distinct from 'units' and b.purchase_date <= v_today - v_day
        and bi.received_quantity - bi.sold_quantity - bi.damaged_quantity > 2
      order by random() limit 1;
      continue when v_inv.id is null;
      v_qty := 1 + floor(random() * 3)::int;
      v_price := (array[150, 180, 200, 220, 250, 280, 300, 350])[1 + floor(random() * 8)::int];
      v_customer := case when random() < 0.65 then v_customers[1 + floor(random() * array_length(v_customers, 1))::int] else null end;
      v_status := case when v_customer is not null and random() < 0.25 then 'partial' else 'paid' end;
      v_method := (array['cash', 'cash', 'transfer', 'transfer', 'card'])[1 + floor(random() * 5)::int];
      v_fulfillment := case when v_customer is not null and random() < 0.3 then 'delivery' else 'pickup' end;
      perform public.register_sale_with_items(
        p_items := jsonb_build_array(jsonb_build_object('category_id', v_inv.category_id, 'bale_inventory_id', v_inv.id,
          'price_lines', jsonb_build_array(jsonb_build_object('quantity', v_qty, 'unit_price', v_price)))),
        p_payment_method := v_method,
        p_customer_id := v_customer,
        p_fulfillment_method := v_fulfillment,
        p_payment_status := v_status,
        p_paid_amount := case when v_status = 'partial' then round(v_qty * v_price * 0.4) else null end,
        p_delivery_cost := case when v_fulfillment = 'delivery' then 60 else 0 end,
        p_delivery_charge := case when v_fulfillment = 'delivery' then 80 else 0 end,
        p_sold_at := ((v_today - v_day) + time '09:00' + (floor(random() * 600) || ' minutes')::interval) at time zone 'America/Managua');
    end loop;
  end loop;

  -- 7. Ventas por producto repartidas en las últimas 4 semanas (una cada 3 días),
  -- para que ningún día quede como pico frente a la semana anterior.
  for v_day in reverse 27..0 loop
    continue when v_day % 3 <> 0;
    select pv.id, coalesce(pv.sale_price, p.sale_price) price into v_variant
    from public.product_variants pv join public.products p on p.id = pv.product_id
    where p.owner_id = v_owner
    order by p.name, pv.sort_order
    offset (v_day / 3) % (select count(*) from public.product_variants pv2 join public.products p2 on p2.id = pv2.product_id where p2.owner_id = v_owner)
    limit 1;
    continue when v_variant.id is null;
    perform public.register_sale_with_items(
      p_items := jsonb_build_array(jsonb_build_object('product_variant_id', v_variant.id,
        'price_lines', jsonb_build_array(jsonb_build_object('quantity', 1, 'unit_price', v_variant.price)))),
      p_payment_method := 'cash',
      p_customer_id := v_customers[1 + (v_day % 8)],
      p_fulfillment_method := 'pickup',
      p_payment_status := 'paid',
      p_sold_at := ((v_today - v_day) + time '15:00') at time zone 'America/Managua');
  end loop;

  update public.sales set delivery_status = 'delivered'
  where owner_id = v_owner and fulfillment_method = 'delivery' and sold_at < now() - interval '2 days';

  -- Las ventas atrasadas se pagaron el día de la venta, no hoy.
  set local session_replication_role = replica;
  update public.sales set first_payment_at = sold_at
  where owner_id = v_owner and first_payment_at is not null and first_payment_at <> sold_at;
  set local session_replication_role = origin;

  -- 8. Gastos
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

  return 'demo reiniciada';
end;
$$;

revoke all on function public.reset_public_demo() from public, anon, authenticated;

-- Cada día a las 3:00 de Managua (9:00 UTC), si pg_cron está disponible.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'reset-public-demo';
    perform cron.schedule('reset-public-demo', '0 9 * * *', 'select public.reset_public_demo()');
  end if;
end
$$;
