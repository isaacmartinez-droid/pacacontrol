-- Modo "producto por unidad" (parte 1): productos con variantes y compras por
-- producto. El modo lote (bales = compra, bale_inventory = renglones por
-- categoría) no cambia. La venta por producto llega en la parte 2; mientras
-- tanto los renglones de compras por producto no se pueden vender, dañar ni
-- corregir.
begin;

-- ---------------------------------------------------------------------------
-- Productos
-- ---------------------------------------------------------------------------
create or replace function public.product_attributes_are_valid(p_attributes jsonb)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  v_item jsonb;
  v_keys text[] := array[]::text[];
  v_key text;
  v_label text;
begin
  if p_attributes is null or jsonb_typeof(p_attributes) is distinct from 'array'
    or jsonb_array_length(p_attributes) > 2 then
    return false;
  end if;
  for v_item in select value from jsonb_array_elements(p_attributes) loop
    if jsonb_typeof(v_item) is distinct from 'object' then return false; end if;
    v_key := v_item ->> 'key';
    v_label := nullif(trim(coalesce(v_item ->> 'label', '')), '');
    if v_key is null or v_key not in ('size', 'color', 'presentation', 'material', 'custom')
      or v_key = any(v_keys) then
      return false;
    end if;
    if v_key = 'custom' and (v_label is null or char_length(v_label) > 30) then return false; end if;
    if v_key <> 'custom' and v_label is not null then return false; end if;
    v_keys := array_append(v_keys, v_key);
  end loop;
  return true;
end;
$$;
revoke execute on function public.product_attributes_are_valid(jsonb) from public, anon;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 80),
  category_id uuid not null references public.categories(id),
  sale_price numeric(12, 2) not null check (sale_price > 0),
  attributes jsonb not null default '[]'::jsonb check (public.product_attributes_are_valid(attributes)),
  archived_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);
create unique index if not exists products_owner_name_key on public.products(owner_id, lower(name));
create index if not exists products_owner_idx on public.products(owner_id, archived_at, name);
create index if not exists products_category_idx on public.products(category_id);

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  product_id uuid not null references public.products(id),
  value_1 text check (value_1 is null or char_length(value_1) between 1 and 40),
  value_2 text check (value_2 is null or char_length(value_2) between 1 and 40),
  sku text check (sku is null or char_length(sku) between 1 and 60),
  sale_price numeric(12, 2) check (sale_price is null or sale_price > 0),
  is_active boolean not null default true,
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  check (value_2 is null or value_1 is not null)
);
create unique index if not exists product_variants_values_key
  on public.product_variants(product_id, coalesce(lower(value_1), ''), coalesce(lower(value_2), ''));
create unique index if not exists product_variants_owner_sku_key
  on public.product_variants(owner_id, lower(sku)) where sku is not null;
create index if not exists product_variants_owner_idx on public.product_variants(owner_id, product_id, sort_order);

drop trigger if exists products_set_updated_at on public.products;
create trigger products_set_updated_at before update on public.products
for each row execute procedure public.set_updated_at();
drop trigger if exists product_variants_set_updated_at on public.product_variants;
create trigger product_variants_set_updated_at before update on public.product_variants
for each row execute procedure public.set_updated_at();

drop trigger if exists business_write_access on public.products;
create trigger business_write_access before insert or update or delete on public.products
for each row execute function public.enforce_business_write_access();
drop trigger if exists business_write_access on public.product_variants;
create trigger business_write_access before insert or update or delete on public.product_variants
for each row execute function public.enforce_business_write_access();

create or replace function public.validate_product()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.categories where id = new.category_id and owner_id = new.owner_id) then
    raise exception 'La categoría y el producto deben pertenecer al mismo negocio.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.attributes is distinct from old.attributes
    and exists (select 1 from public.product_variants where product_id = new.id) then
    raise exception 'No puedes cambiar las características de un producto que ya tiene variantes registradas.';
  end if;
  return new;
end;
$$;
revoke execute on function public.validate_product() from public, anon, authenticated;
drop trigger if exists products_validate on public.products;
create trigger products_validate before insert or update on public.products
for each row execute function public.validate_product();

create or replace function public.validate_product_variant()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_product public.products;
  v_count integer;
  v_active integer;
begin
  -- El bloqueo serializa altas de variantes del mismo producto.
  select * into v_product from public.products where id = new.product_id for update;
  if v_product.id is null or v_product.owner_id is distinct from new.owner_id then
    raise exception 'La variante y el producto deben pertenecer al mismo negocio.' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and new.product_id is distinct from old.product_id then
    raise exception 'Una variante no puede cambiar de producto.';
  end if;
  v_count := jsonb_array_length(v_product.attributes);
  if (v_count = 0 and (new.value_1 is not null or new.value_2 is not null))
    or (v_count = 1 and (new.value_1 is null or new.value_2 is not null))
    or (v_count = 2 and (new.value_1 is null or new.value_2 is null)) then
    raise exception 'Cada variante debe tener un valor por cada característica del producto.' using errcode = '23514';
  end if;
  if new.is_active and (tg_op = 'INSERT' or not old.is_active) then
    select count(*) into v_active from public.product_variants
    where product_id = new.product_id and is_active and id <> new.id;
    if v_active >= 50 then
      raise exception 'Un producto admite como máximo 50 variantes.';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.validate_product_variant() from public, anon, authenticated;
drop trigger if exists product_variants_validate on public.product_variants;
create trigger product_variants_validate before insert or update on public.product_variants
for each row execute function public.validate_product_variant();

alter table public.products enable row level security;
alter table public.product_variants enable row level security;
drop policy if exists "Users read their products" on public.products;
create policy "Users read their products" on public.products for select to authenticated
using (owner_id = (select auth.uid()) and public.current_account_is_active());
drop policy if exists "Users read their product variants" on public.product_variants;
create policy "Users read their product variants" on public.product_variants for select to authenticated
using (owner_id = (select auth.uid()) and public.current_account_is_active());

-- Las escrituras pasan solo por las funciones de abajo.
revoke all on public.products, public.product_variants from public, anon, authenticated;
grant select on public.products, public.product_variants to authenticated;
grant all on public.products, public.product_variants to service_role;

-- ---------------------------------------------------------------------------
-- Compras por producto sobre las tablas de compras existentes
-- ---------------------------------------------------------------------------
alter table public.bales
  add column if not exists purchase_mode text not null default 'batch';
alter table public.bales drop constraint if exists bales_purchase_mode_check;
alter table public.bales add constraint bales_purchase_mode_check check (purchase_mode in ('batch', 'units'));

alter table public.bale_inventory
  add column if not exists product_variant_id uuid references public.product_variants(id),
  add column if not exists unit_cost numeric(12, 2) check (unit_cost is null or unit_cost >= 0),
  add column if not exists landed_unit_cost numeric(12, 4) check (landed_unit_cost is null or landed_unit_cost >= 0);

alter table public.bale_inventory drop constraint if exists bale_inventory_bale_id_category_id_key;
create unique index if not exists bale_inventory_batch_category_key
  on public.bale_inventory(bale_id, category_id) where product_variant_id is null;
create unique index if not exists bale_inventory_variant_key
  on public.bale_inventory(bale_id, product_variant_id) where product_variant_id is not null;
create index if not exists bale_inventory_variant_idx on public.bale_inventory(product_variant_id)
  where product_variant_id is not null;

-- Solo register_product_purchase activa esta marca, local a su transacción.
create or replace function public.product_purchase_in_progress()
returns boolean language sql stable set search_path = public as $$
  select coalesce(current_setting('controlshop.product_purchase', true), '') = 'on';
$$;
revoke execute on function public.product_purchase_in_progress() from public, anon, authenticated;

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
    raise exception 'Las compras por producto todavía no se pueden corregir. Disponible pronto.';
  end if;
  return new;
end;
$$;
revoke execute on function public.protect_product_purchase() from public, anon, authenticated;
drop trigger if exists bales_protect_product_purchase on public.bales;
create trigger bales_protect_product_purchase before insert or update on public.bales
for each row execute function public.protect_product_purchase();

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
    raise exception 'Las compras por producto todavía no se pueden corregir. Disponible pronto.';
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
drop trigger if exists bale_inventory_validate_product_line on public.bale_inventory;
create trigger bale_inventory_validate_product_line before insert or update on public.bale_inventory
for each row execute function public.validate_bale_inventory_product_line();

-- Bloqueos temporales hasta la venta por producto (parte 2).
create or replace function public.reject_units_purchase_movements()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from public.bale_inventory bi join public.bales b on b.id = bi.bale_id
    where bi.id = new.bale_inventory_id and b.purchase_mode = 'units'
  ) then
    if tg_table_name = 'damaged_products' then
      raise exception 'Los daños de compras por producto estarán disponibles pronto.';
    end if;
    raise exception 'Las compras por producto se venden desde la venta por producto (próximamente).';
  end if;
  return new;
end;
$$;
revoke execute on function public.reject_units_purchase_movements() from public, anon, authenticated;
drop trigger if exists sale_allocations_reject_units_purchase on public.sale_item_allocations;
create trigger sale_allocations_reject_units_purchase before insert or update on public.sale_item_allocations
for each row execute function public.reject_units_purchase_movements();
drop trigger if exists damaged_products_reject_units_purchase on public.damaged_products;
create trigger damaged_products_reject_units_purchase before insert or update on public.damaged_products
for each row execute function public.reject_units_purchase_movements();

-- ---------------------------------------------------------------------------
-- Vistas
-- ---------------------------------------------------------------------------
-- Los renglones de compras por producto no cuentan como piezas por categoría.
create or replace view public.inventory_summary
with (security_invoker = true) as
select c.id as category_id, c.owner_id, c.slug, c.name,
  coalesce(sum(bi.received_quantity), 0)::integer as received_pieces,
  coalesce(sum(bi.sold_quantity), 0)::integer as sold_pieces,
  coalesce(sum(bi.damaged_quantity), 0)::integer as damaged_pieces,
  coalesce(sum(bi.available_quantity), 0)::integer as available_pieces,
  c.economic_price, c.standard_price, c.premium_price, c.is_user_created
from public.categories c
left join public.bale_inventory bi on bi.category_id = c.id and bi.is_active
  and bi.product_variant_id is null
left join public.bales b on b.id = bi.bale_id and b.archived_at is null
where bi.id is null or b.id is not null
group by c.id;

create or replace view public.bale_summary
with (security_invoker = true)
as
select
  b.id, b.owner_id, b.bale_number, b.code, b.purchase_date,
  b.purchase_cost, b.transport_cost, b.other_expenses, b.received_pieces,
  b.notes, b.created_at, b.updated_at,
  coalesce(sum(bi.sold_quantity), 0)::integer as sold_pieces,
  coalesce(sum(bi.damaged_quantity), 0)::integer as damaged_pieces,
  coalesce(sum(bi.available_quantity), 0)::integer as available_pieces,
  b.purchase_cost + b.transport_cost + b.other_expenses as total_investment,
  b.target_margin_percent,
  b.target_profit_amount,
  b.archived_at,
  b.archived_reason,
  b.purchase_mode
from public.bales b
left join public.bale_inventory bi on bi.bale_id = b.id
group by b.id;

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
  bi.landed_unit_cost
from public.bale_inventory bi
join base_prices bp on bp.bale_id = bi.bale_id
join public.categories c on c.id = bi.category_id
left join public.product_variants pv on pv.id = bi.product_variant_id
left join public.products p on p.id = pv.product_id;

grant select on public.inventory_summary, public.bale_summary, public.bale_inventory_pricing to authenticated;

-- ---------------------------------------------------------------------------
-- Funciones
-- ---------------------------------------------------------------------------
create or replace function public.clean_product_text(p_value text)
returns text language sql immutable set search_path = public as $$
  select nullif(regexp_replace(trim(coalesce(p_value, '')), '\s+', ' ', 'g'), '');
$$;
revoke execute on function public.clean_product_text(text) from public, anon;

create or replace function public.save_product(
  p_product_id uuid,
  p_name text,
  p_category_id uuid,
  p_sale_price numeric,
  p_attributes jsonb,
  p_variants jsonb
)
returns public.products language plpgsql security definer set search_path = public as $$
declare
  v_product public.products;
  v_name text := public.clean_product_text(p_name);
  v_count integer;
  v_item jsonb;
  v_v1 text;
  v_v2 text;
  v_sku text;
  v_price numeric;
  v_keys text[] := array[]::text[];
  v_skus text[] := array[]::text[];
  v_order integer := 0;
  v_existing public.product_variants;
  v_attributes jsonb;
begin
  if auth.uid() is null or not public.current_account_is_active() then
    raise exception 'Esta cuenta no tiene acceso activo.' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 80 then
    raise exception 'Escribe el nombre del producto (máximo 80 caracteres).';
  end if;
  if p_sale_price is null or p_sale_price <= 0 or p_sale_price >= 10000000000
    or p_sale_price::text in ('NaN', 'Infinity', '-Infinity') then
    raise exception 'Escribe un precio de venta mayor que cero.';
  end if;
  if not exists (select 1 from public.categories where id = p_category_id and owner_id = auth.uid()) then
    raise exception 'Elige una categoría de tu negocio.';
  end if;
  -- Normaliza etiquetas: solo la característica libre lleva nombre.
  if p_attributes is null or jsonb_typeof(p_attributes) is distinct from 'array' then
    raise exception 'Revisa las características del producto.';
  end if;
  select coalesce(jsonb_agg(
    case when a ->> 'key' = 'custom'
      then jsonb_build_object('key', 'custom', 'label', public.clean_product_text(a ->> 'label'))
      else jsonb_build_object('key', a ->> 'key') end order by ord), '[]'::jsonb)
  into v_attributes
  from jsonb_array_elements(p_attributes) with ordinality as t(a, ord)
  where jsonb_typeof(a) = 'object';
  if jsonb_array_length(v_attributes) <> jsonb_array_length(p_attributes)
    or not public.product_attributes_are_valid(v_attributes) then
    raise exception 'Elige hasta 2 características distintas; la personalizada necesita nombre.';
  end if;
  v_count := jsonb_array_length(v_attributes);

  if p_variants is null or jsonb_typeof(p_variants) is distinct from 'array'
    or jsonb_array_length(p_variants) not between 1 and 50 then
    raise exception 'El producto necesita entre 1 y 50 variantes.';
  end if;
  -- Valida el arreglo completo antes de escribir.
  for v_item in select value from jsonb_array_elements(p_variants) loop
    if jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Revisa las variantes del producto.';
    end if;
    v_v1 := public.clean_product_text(v_item ->> 'value_1');
    v_v2 := public.clean_product_text(v_item ->> 'value_2');
    if (v_count = 0 and (v_v1 is not null or v_v2 is not null))
      or (v_count = 1 and (v_v1 is null or v_v2 is not null))
      or (v_count = 2 and (v_v1 is null or v_v2 is null))
      or char_length(coalesce(v_v1, '')) > 40 or char_length(coalesce(v_v2, '')) > 40 then
      raise exception 'Cada variante necesita un valor por característica (máximo 40 caracteres).';
    end if;
    if lower(coalesce(v_v1, '') || chr(31) || coalesce(v_v2, '')) = any(v_keys) then
      raise exception 'Hay variantes repetidas.';
    end if;
    v_keys := array_append(v_keys, lower(coalesce(v_v1, '') || chr(31) || coalesce(v_v2, '')));
    v_sku := public.clean_product_text(v_item ->> 'sku');
    if v_sku is not null then
      if char_length(v_sku) > 60 or lower(v_sku) = any(v_skus) then
        raise exception 'Revisa los códigos (SKU): no pueden repetirse.';
      end if;
      v_skus := array_append(v_skus, lower(v_sku));
    end if;
    if v_item ? 'sale_price' and jsonb_typeof(v_item -> 'sale_price') <> 'null' then
      if jsonb_typeof(v_item -> 'sale_price') <> 'number' then
        raise exception 'Revisa los precios de las variantes.';
      end if;
      v_price := (v_item ->> 'sale_price')::numeric;
      if v_price <= 0 or v_price >= 10000000000 or v_price::text in ('NaN', 'Infinity', '-Infinity') then
        raise exception 'Revisa los precios de las variantes.';
      end if;
    end if;
  end loop;

  if p_product_id is null then
    insert into public.products(owner_id, name, category_id, sale_price, attributes)
    values (auth.uid(), v_name, p_category_id, round(p_sale_price, 2), v_attributes)
    returning * into v_product;
  else
    select * into v_product from public.products
    where id = p_product_id and owner_id = auth.uid() for update;
    if not found then raise exception 'No se encontró el producto.'; end if;

    -- Variantes que ya no están: se desactivan si tienen compras; si no, se borran.
    for v_existing in select * from public.product_variants where product_id = v_product.id loop
      if v_product.attributes is distinct from v_attributes
        or not (lower(coalesce(v_existing.value_1, '') || chr(31) || coalesce(v_existing.value_2, '')) = any(v_keys)) then
        if exists (select 1 from public.bale_inventory where product_variant_id = v_existing.id) then
          if v_product.attributes is distinct from v_attributes then
            raise exception 'No puedes cambiar las características de un producto que ya tiene compras.';
          end if;
          update public.product_variants set is_active = false where id = v_existing.id and is_active;
        else
          delete from public.product_variants where id = v_existing.id;
        end if;
      end if;
    end loop;

    update public.products set name = v_name, category_id = p_category_id,
      sale_price = round(p_sale_price, 2), attributes = v_attributes
    where id = v_product.id returning * into v_product;
  end if;

  -- Los SKU que cambian de variante se liberan antes de reasignarlos.
  update public.product_variants set sku = null
  where product_id = v_product.id and sku is not null and not (lower(sku) = any(v_skus));

  for v_item in select value from jsonb_array_elements(p_variants) loop
    v_v1 := public.clean_product_text(v_item ->> 'value_1');
    v_v2 := public.clean_product_text(v_item ->> 'value_2');
    v_sku := public.clean_product_text(v_item ->> 'sku');
    v_price := case when jsonb_typeof(v_item -> 'sale_price') = 'number'
      then round((v_item ->> 'sale_price')::numeric, 2) end;
    select * into v_existing from public.product_variants
    where product_id = v_product.id
      and coalesce(lower(value_1), '') = coalesce(lower(v_v1), '')
      and coalesce(lower(value_2), '') = coalesce(lower(v_v2), '');
    if v_existing.id is not null then
      update public.product_variants set value_1 = v_v1, value_2 = v_v2, sku = null,
        sale_price = v_price, is_active = true, sort_order = v_order
      where id = v_existing.id;
    else
      insert into public.product_variants(owner_id, product_id, value_1, value_2, sku, sale_price, sort_order)
      values (auth.uid(), v_product.id, v_v1, v_v2, null, v_price, v_order)
      returning * into v_existing;
    end if;
    v_order := v_order + 1;
  end loop;

  -- Asigna SKU al final para permitir intercambios entre variantes.
  for v_item in select value from jsonb_array_elements(p_variants) loop
    v_sku := public.clean_product_text(v_item ->> 'sku');
    if v_sku is not null then
      begin
        update public.product_variants set sku = v_sku
        where product_id = v_product.id
          and coalesce(lower(value_1), '') = coalesce(lower(public.clean_product_text(v_item ->> 'value_1')), '')
          and coalesce(lower(value_2), '') = coalesce(lower(public.clean_product_text(v_item ->> 'value_2')), '');
      exception when unique_violation then
        raise exception 'El código (SKU) % ya lo usa otro producto.', v_sku;
      end;
    end if;
  end loop;
  return v_product;
exception when unique_violation then
  raise exception 'Ya existe un producto con ese nombre.';
end;
$$;

create or replace function public.set_product_archived(p_product_id uuid, p_archived boolean)
returns public.products language plpgsql security definer set search_path = public as $$
declare v_product public.products;
begin
  if auth.uid() is null or not public.current_account_is_active() then
    raise exception 'Esta cuenta no tiene acceso activo.' using errcode = '42501';
  end if;
  if p_archived is null then raise exception 'Indica si quieres archivar el producto.'; end if;
  update public.products
  set archived_at = case when p_archived then coalesce(archived_at, now()) else null end
  where id = p_product_id and owner_id = auth.uid()
  returning * into v_product;
  if not found then raise exception 'No se encontró el producto.'; end if;
  return v_product;
end;
$$;

create or replace function public.register_product_purchase(
  p_purchase_date date,
  p_transport_cost numeric,
  p_target_profit_amount numeric,
  p_lines jsonb,
  p_other_expense_items jsonb default '[]'::jsonb
)
returns public.bales language plpgsql security definer set search_path = public as $$
declare
  v_bale public.bales;
  v_line jsonb;
  v_item jsonb;
  v_variant_id uuid;
  v_variant_ids uuid[] := array[]::uuid[];
  v_quantity integer;
  v_cost numeric;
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
begin
  if auth.uid() is null or not public.current_account_is_active() then
    raise exception 'Esta cuenta no tiene acceso activo.' using errcode = '42501';
  end if;
  if p_purchase_date is null
    or p_transport_cost is null or p_transport_cost < 0 or p_transport_cost >= 10000000000
    or p_transport_cost::text in ('NaN', 'Infinity', '-Infinity')
    or p_target_profit_amount is null or p_target_profit_amount < 0 or p_target_profit_amount >= 10000000000
    or p_target_profit_amount::text in ('NaN', 'Infinity', '-Infinity') then
    raise exception 'Revisa la fecha, el transporte y la ganancia deseada de la compra.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) is distinct from 'array'
    or jsonb_array_length(p_lines) not between 1 and 200 then
    raise exception 'La compra necesita entre 1 y 200 renglones.';
  end if;
  v_other := public.bale_other_expense_total(coalesce(p_other_expense_items, '[]'::jsonb));
  v_lines_count := jsonb_array_length(p_lines);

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
    if not exists (
      select 1 from public.product_variants pv join public.products p on p.id = pv.product_id
      where pv.id = v_variant_id and pv.owner_id = auth.uid() and pv.is_active and p.archived_at is null
    ) then
      raise exception 'Revisa los productos de la compra.';
    end if;
    v_variant_ids := array_append(v_variant_ids, v_variant_id);
    v_quantity := (v_line ->> 'quantity')::integer;
    v_purchase := v_purchase + v_quantity * v_cost;
    v_pieces := v_pieces + v_quantity;
  end loop;
  if v_purchase <= 0 or v_purchase >= 10000000000 or v_pieces > 2000000000 then
    raise exception 'El costo total de la compra debe ser mayor que cero.';
  end if;
  v_extra := round(p_transport_cost, 2) + v_other;
  v_investment := v_purchase + v_extra;

  perform set_config('controlshop.product_purchase', 'on', true);
  insert into public.bales(owner_id, purchase_date, purchase_cost, transport_cost,
    other_expenses, received_pieces, target_profit_amount, purchase_mode)
  values (auth.uid(), p_purchase_date, v_purchase, round(p_transport_cost, 2),
    v_other, v_pieces, round(p_target_profit_amount, 2), 'units')
  returning * into v_bale;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_index := v_index + 1;
    v_variant_id := (v_line ->> 'product_variant_id')::uuid;
    v_quantity := (v_line ->> 'quantity')::integer;
    v_cost := round((v_line ->> 'unit_cost')::numeric, 2);
    if v_index < v_lines_count then
      -- Transporte y otros gastos se reparten según el valor de cada renglón.
      v_landed := round(v_cost + (v_extra * (v_quantity * v_cost) / v_purchase) / v_quantity, 4);
      v_assigned := v_assigned + v_landed * v_quantity;
    else
      -- El último renglón absorbe el residuo del redondeo.
      v_landed := greatest(round((v_investment - v_assigned) / v_quantity, 4), 0);
    end if;
    select p.category_id into v_category from public.product_variants pv
      join public.products p on p.id = pv.product_id where pv.id = v_variant_id;
    insert into public.bale_inventory(bale_id, category_id, received_quantity, price_level,
      product_variant_id, unit_cost, landed_unit_cost)
    values (v_bale.id, v_category, v_quantity, 'standard', v_variant_id, v_cost, v_landed);
  end loop;

  for v_item in select value from jsonb_array_elements(coalesce(p_other_expense_items, '[]'::jsonb)) loop
    insert into public.bale_other_expense_items(owner_id, bale_id, concept, amount, sort_order)
    values (auth.uid(), v_bale.id, regexp_replace(trim(v_item ->> 'concept'), '\s+', ' ', 'g'),
      round((v_item ->> 'amount')::numeric, 2), v_order);
    v_order := v_order + 1;
  end loop;
  perform set_config('controlshop.product_purchase', '', true);
  return v_bale;
end;
$$;

revoke execute on function public.save_product(uuid, text, uuid, numeric, jsonb, jsonb) from public, anon;
revoke execute on function public.set_product_archived(uuid, boolean) from public, anon;
revoke execute on function public.register_product_purchase(date, numeric, numeric, jsonb, jsonb) from public, anon;
grant execute on function public.save_product(uuid, text, uuid, numeric, jsonb, jsonb) to authenticated;
grant execute on function public.set_product_archived(uuid, boolean) to authenticated;
grant execute on function public.register_product_purchase(date, numeric, numeric, jsonb, jsonb) to authenticated;

-- Las funciones de corrección de compras por lote rechazan compras por
-- producto con un mensaje claro antes de validar nada más. La versión original
-- se conserva con otro nombre y solo la llama su envoltura.
create or replace function public.reject_units_purchase_edit(p_bale_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.bales where id = p_bale_id and owner_id = auth.uid() and purchase_mode = 'units') then
    raise exception 'Las compras por producto todavía no se pueden corregir. Disponible pronto.';
  end if;
end;
$$;
revoke execute on function public.reject_units_purchase_edit(uuid) from public, anon, authenticated;

do $wrap$
declare
  v_spec record;
begin
  for v_spec in select * from (values
    ('update_bale_details', 'uuid, date, numeric, numeric, numeric, numeric, jsonb, text'),
    ('update_bale_details_with_profit', 'uuid, date, numeric, numeric, numeric, numeric, jsonb, text'),
    ('update_bale_with_expense_details', 'uuid, date, numeric, numeric, numeric, jsonb, jsonb, text')
  ) as t(name, args) loop
    if to_regprocedure(format('public.%s_batch(%s)', v_spec.name, v_spec.args)) is null then
      execute format('alter function public.%I(%s) rename to %I', v_spec.name, v_spec.args, v_spec.name || '_batch');
      execute format('revoke execute on function public.%I(%s) from public, anon, authenticated', v_spec.name || '_batch', v_spec.args);
    end if;
  end loop;
end;
$wrap$;

create or replace function public.update_bale_details(
  p_bale_id uuid, p_purchase_date date, p_purchase_cost numeric, p_transport_cost numeric,
  p_other_expenses numeric, p_target_margin numeric, p_inventory_lines jsonb, p_notes text default null
) returns public.bales language plpgsql security definer set search_path = public as $$
declare v_bale public.bales;
begin
  perform public.reject_units_purchase_edit(p_bale_id);
  select * into v_bale from public.update_bale_details_batch(p_bale_id, p_purchase_date, p_purchase_cost,
    p_transport_cost, p_other_expenses, p_target_margin, p_inventory_lines, p_notes);
  return v_bale;
end;
$$;

create or replace function public.update_bale_details_with_profit(
  p_bale_id uuid, p_purchase_date date, p_purchase_cost numeric, p_transport_cost numeric,
  p_other_expenses numeric, p_target_profit_amount numeric, p_inventory_lines jsonb, p_notes text default null
) returns public.bales language plpgsql security definer set search_path = public as $$
declare v_bale public.bales;
begin
  perform public.reject_units_purchase_edit(p_bale_id);
  select * into v_bale from public.update_bale_details_with_profit_batch(p_bale_id, p_purchase_date, p_purchase_cost,
    p_transport_cost, p_other_expenses, p_target_profit_amount, p_inventory_lines, p_notes);
  return v_bale;
end;
$$;

create or replace function public.update_bale_with_expense_details(
  p_bale_id uuid, p_purchase_date date, p_purchase_cost numeric, p_transport_cost numeric,
  p_target_profit_amount numeric, p_inventory_lines jsonb, p_other_expense_items jsonb default null,
  p_notes text default null
) returns public.bales language plpgsql security definer set search_path = public as $$
declare v_bale public.bales;
begin
  perform public.reject_units_purchase_edit(p_bale_id);
  select * into v_bale from public.update_bale_with_expense_details_batch(p_bale_id, p_purchase_date,
    p_purchase_cost, p_transport_cost, p_target_profit_amount, p_inventory_lines, p_other_expense_items, p_notes);
  return v_bale;
end;
$$;

revoke execute on function public.update_bale_details(uuid, date, numeric, numeric, numeric, numeric, jsonb, text) from public, anon;
revoke execute on function public.update_bale_details_with_profit(uuid, date, numeric, numeric, numeric, numeric, jsonb, text) from public, anon;
revoke execute on function public.update_bale_with_expense_details(uuid, date, numeric, numeric, numeric, jsonb, jsonb, text) from public, anon;
grant execute on function public.update_bale_details(uuid, date, numeric, numeric, numeric, numeric, jsonb, text) to authenticated;
grant execute on function public.update_bale_details_with_profit(uuid, date, numeric, numeric, numeric, numeric, jsonb, text) to authenticated;
grant execute on function public.update_bale_with_expense_details(uuid, date, numeric, numeric, numeric, jsonb, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
commit;
