-- Producto por unidad, parte 3 (tiendas de productos como cosmeterías):
-- marca, código de barras por variante, importación desde Excel/CSV,
-- vencimientos por renglón de compra y salida por vencimiento más próximo.

-- ---------------------------------------------------------------------------
-- Columnas nuevas
-- ---------------------------------------------------------------------------
alter table public.products
  add column if not exists brand text check (brand is null or char_length(brand) between 1 and 60);

alter table public.product_variants
  add column if not exists barcode text check (barcode is null or barcode ~ '^[0-9A-Za-z\-\.]{3,64}$');

create unique index if not exists product_variants_owner_barcode_key
  on public.product_variants(owner_id, barcode) where barcode is not null;

alter table public.bale_inventory
  add column if not exists expires_on date;

create index if not exists bale_inventory_expires_on_idx
  on public.bale_inventory(expires_on) where expires_on is not null;

-- La vista de inventario expone vencimiento, marca y código (al final, para
-- poder reemplazarla sin cambiar las columnas existentes).
create or replace view public.bale_inventory_pricing
with (security_invoker = true)
as
with inventory_totals as (
  select
    b.id as bale_id,
    b.code as bale_code,
    b.owner_id,
    b.target_margin_percent,
    b.target_profit_amount,
    b.archived_at,
    b.purchase_mode,
    b.purchase_cost + b.transport_cost + b.other_expenses as investment,
    greatest(b.received_pieces - coalesce(sum(bi.damaged_quantity), 0), 0) as sellable_pieces
  from public.bales b
  left join public.bale_inventory bi on bi.bale_id = b.id
  group by b.id
), unit_costs as (
  select it.*, it.investment / nullif(it.sellable_pieces, 0) as estimated_unit_cost
  from inventory_totals it
), base_prices as (
  select uc.*,
    ceil((((uc.investment + uc.target_profit_amount) / nullif(uc.sellable_pieces, 0)) / 5)) * 5
      as base_recommended_price
  from unit_costs uc
)
select
  bi.id,
  bi.bale_id,
  bi.category_id,
  c.name as category_name,
  bp.bale_code,
  bi.received_quantity,
  bi.sold_quantity,
  bi.damaged_quantity,
  bi.available_quantity,
  bi.price_level,
  bi.custom_recommended_price,
  bp.target_margin_percent,
  (case when bp.purchase_mode = 'units' then coalesce(bi.landed_unit_cost, 0)
    else coalesce(bp.estimated_unit_cost, 0) end)::numeric(12, 2) as estimated_unit_cost,
  coalesce(bp.base_recommended_price, 0)::numeric(12, 2) as base_recommended_price,
  case
    when bp.purchase_mode = 'units' then coalesce(pv.sale_price, p.sale_price)
    when bi.price_level = 'custom' then bi.custom_recommended_price
    when bi.price_level = 'economic' and c.economic_price is not null then c.economic_price
    when bi.price_level = 'standard' and c.standard_price is not null then c.standard_price
    when bi.price_level = 'premium' and c.premium_price is not null then c.premium_price
    when bi.price_level = 'standard' then ceil((bp.base_recommended_price * 1.20) / 5) * 5
    when bi.price_level = 'premium' then ceil((bp.base_recommended_price * 1.50) / 5) * 5
    else bp.base_recommended_price
  end::numeric(12, 2) as recommended_unit_price,
  bp.target_profit_amount,
  bi.is_active,
  bp.archived_at as bale_archived_at,
  bp.purchase_mode,
  bi.product_variant_id,
  pv.product_id,
  p.name as product_name,
  pv.value_1 as variant_value_1,
  pv.value_2 as variant_value_2,
  bi.unit_cost,
  bi.landed_unit_cost,
  bi.expires_on,
  p.brand as product_brand,
  pv.barcode as variant_barcode
from public.bale_inventory bi
join base_prices bp on bp.bale_id = bi.bale_id
join public.categories c on c.id = bi.category_id
left join public.product_variants pv on pv.id = bi.product_variant_id
left join public.products p on p.id = pv.product_id;

-- ---------------------------------------------------------------------------
-- Guardar producto con marca y códigos de barras
-- ---------------------------------------------------------------------------
create or replace function public.save_product_details(
  p_product_id uuid,
  p_name text,
  p_category_id uuid,
  p_sale_price numeric,
  p_attributes jsonb,
  p_variants jsonb,
  p_brand text default null
)
returns public.products language plpgsql security definer set search_path = public as $$
declare
  v_product public.products;
  v_brand text := public.clean_product_text(p_brand);
  v_item jsonb;
  v_code text;
  v_codes text[] := array[]::text[];
begin
  if v_brand is not null and char_length(v_brand) > 60 then
    raise exception 'La marca puede tener hasta 60 caracteres.';
  end if;
  if jsonb_typeof(p_variants) = 'array' then
    for v_item in select value from jsonb_array_elements(p_variants) loop
      v_code := nullif(btrim(coalesce(v_item ->> 'barcode', '')), '');
      continue when v_code is null;
      if v_code !~ '^[0-9A-Za-z\-\.]{3,64}$' then
        raise exception 'El código de barras % no es válido: usa solo números y letras (3 a 64).', v_code;
      end if;
      if v_code = any(v_codes) then
        raise exception 'El código de barras % está repetido en el producto.', v_code;
      end if;
      v_codes := array_append(v_codes, v_code);
    end loop;
  end if;

  v_product := public.save_product(p_product_id, p_name, p_category_id, p_sale_price, p_attributes, p_variants);

  update public.products set brand = v_brand where id = v_product.id returning * into v_product;

  -- Libera primero los códigos que cambian, luego asigna (permite intercambios).
  update public.product_variants set barcode = null where product_id = v_product.id and barcode is not null;
  for v_item in select value from jsonb_array_elements(p_variants) loop
    v_code := nullif(btrim(coalesce(v_item ->> 'barcode', '')), '');
    continue when v_code is null;
    begin
      update public.product_variants set barcode = v_code
      where product_id = v_product.id and is_active
        and coalesce(lower(value_1), '') = coalesce(lower(public.clean_product_text(v_item ->> 'value_1')), '')
        and coalesce(lower(value_2), '') = coalesce(lower(public.clean_product_text(v_item ->> 'value_2')), '');
    exception when unique_violation then
      raise exception 'El código de barras % ya lo usa otro producto.', v_code;
    end;
  end loop;
  return v_product;
end;
$$;
revoke execute on function public.save_product_details(uuid, text, uuid, numeric, jsonb, jsonb, text) from public, anon;
grant execute on function public.save_product_details(uuid, text, uuid, numeric, jsonb, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Importar productos (todo o nada)
-- ---------------------------------------------------------------------------
-- p_products: [{name, brand, category, sale_price, attributes, variants:[{value_1,
-- value_2, sale_price, sku, barcode}]}]. La categoría se busca por nombre y
-- se crea si no existe. Un error indica el producto que lo causó.
create or replace function public.import_products(p_products jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_index integer := 0;
  v_category_name text;
  v_category_id uuid;
  v_name text;
begin
  if auth.uid() is null or not public.current_account_is_active() then
    raise exception 'Esta cuenta no tiene acceso activo.' using errcode = '42501';
  end if;
  if p_products is null or jsonb_typeof(p_products) is distinct from 'array'
    or jsonb_array_length(p_products) not between 1 and 500 then
    raise exception 'El archivo debe traer entre 1 y 500 productos.';
  end if;

  for v_item in select value from jsonb_array_elements(p_products) loop
    v_index := v_index + 1;
    v_name := public.clean_product_text(v_item ->> 'name');
    begin
      if jsonb_typeof(v_item) is distinct from 'object' then
        raise exception 'Revisa los datos del producto.';
      end if;
      if exists (select 1 from public.products where owner_id = auth.uid() and lower(name) = lower(v_name)) then
        raise exception 'Ya existe un producto con ese nombre.';
      end if;
      v_category_name := public.clean_product_text(v_item ->> 'category');
      if v_category_name is null or char_length(v_category_name) > 60 then
        raise exception 'Escribe la categoría (máximo 60 caracteres).';
      end if;
      select id into v_category_id from public.categories
      where owner_id = auth.uid() and lower(name) = lower(v_category_name)
      order by created_at, id limit 1;
      if v_category_id is null then
        insert into public.categories(owner_id, slug, name, is_user_created)
        values (auth.uid(), 'category-' || replace(gen_random_uuid()::text, '-', ''), v_category_name, true)
        returning id into v_category_id;
      end if;
      if jsonb_typeof(v_item -> 'sale_price') is distinct from 'number' then
        raise exception 'Escribe un precio de venta mayor que cero.';
      end if;
      perform public.save_product_details(null, v_item ->> 'name', v_category_id,
        (v_item ->> 'sale_price')::numeric, coalesce(v_item -> 'attributes', '[]'::jsonb),
        v_item -> 'variants', v_item ->> 'brand');
    exception when others then
      raise exception 'Producto % (%): %', v_index, coalesce(v_name, 'sin nombre'), sqlerrm;
    end;
  end loop;
  return v_index;
end;
$$;
revoke execute on function public.import_products(jsonb) from public, anon;
grant execute on function public.import_products(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Compras por producto con fecha de vencimiento por renglón
-- ---------------------------------------------------------------------------
create or replace function public.apply_purchase_expirations(p_bale_id uuid, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_line jsonb;
  v_date date;
begin
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_date := null;
    if nullif(v_line ->> 'expires_on', '') is not null then
      begin
        v_date := (v_line ->> 'expires_on')::date;
      exception when others then
        raise exception 'Revisa las fechas de vencimiento.';
      end;
      if v_date < date '2000-01-01' or v_date > date '2100-12-31' then
        raise exception 'Revisa las fechas de vencimiento.';
      end if;
    end if;
    update public.bale_inventory set expires_on = v_date
    where bale_id = p_bale_id and product_variant_id = (v_line ->> 'product_variant_id')::uuid
      and expires_on is distinct from v_date;
  end loop;
end;
$$;
revoke execute on function public.apply_purchase_expirations(uuid, jsonb) from public, anon, authenticated;

create or replace function public.register_product_purchase_with_expiry(
  p_purchase_date date,
  p_transport_cost numeric,
  p_target_profit_amount numeric,
  p_lines jsonb,
  p_other_expense_items jsonb default '[]'::jsonb
)
returns public.bales language plpgsql security definer set search_path = public as $$
declare
  v_bale public.bales;
begin
  v_bale := public.register_product_purchase(p_purchase_date, p_transport_cost, p_target_profit_amount, p_lines, p_other_expense_items);
  perform public.apply_purchase_expirations(v_bale.id, p_lines);
  return v_bale;
end;
$$;
revoke execute on function public.register_product_purchase_with_expiry(date, numeric, numeric, jsonb, jsonb) from public, anon;
grant execute on function public.register_product_purchase_with_expiry(date, numeric, numeric, jsonb, jsonb) to authenticated;

create or replace function public.update_product_purchase_with_expiry(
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
begin
  v_bale := public.update_product_purchase(p_bale_id, p_purchase_date, p_transport_cost, p_target_profit_amount, p_lines, p_other_expense_items, p_notes);
  perform public.apply_purchase_expirations(v_bale.id, p_lines);
  return v_bale;
end;
$$;
revoke execute on function public.update_product_purchase_with_expiry(uuid, date, numeric, numeric, jsonb, jsonb, text) from public, anon;
grant execute on function public.update_product_purchase_with_expiry(uuid, date, numeric, numeric, jsonb, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Al vender sale primero lo que vence antes; sin fecha, la compra más antigua
-- ---------------------------------------------------------------------------
do $fifo$
declare
  v_def text := pg_get_functiondef('public.expand_product_sale_items(jsonb, uuid)'::regprocedure);
  v_old text := 'order by b.purchase_date, b.bale_number, bi.id';
begin
  if position(v_old in v_def) = 0 then
    raise exception 'No se encontró el orden de salida de expand_product_sale_items.';
  end if;
  execute replace(v_def, v_old, 'order by bi.expires_on nulls last, b.purchase_date, b.bale_number, bi.id');
end;
$fifo$;
