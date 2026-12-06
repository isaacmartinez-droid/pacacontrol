-- Regla del costo al editar un pedido: cada producto conserva el costo por
-- pieza con que se vendió. Solo los productos nuevos del pedido toman el costo
-- actual de su compra. Así la ganancia de ventas pasadas no cambia sola cuando
-- se corrige una compra, y todas las ventas de una compra usan el mismo criterio.
--
-- Se parchea la definición vigente (que ya incluye ajustes posteriores como la
-- zona horaria de Managua) en lugar de copiar una versión anterior completa.
begin;
do $migration$
declare
  v_definition text;
  v_original text;
begin
  select pg_get_functiondef(p.oid) into v_definition
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'update_sale_order';
  if v_definition is null then
    raise exception 'No existe public.update_sale_order.';
  end if;
  v_original := v_definition;

  -- 1. Variables nuevas.
  if strpos(v_definition, '  v_distinct_inventory_count integer;') = 0 then
    raise exception 'update_sale_order cambió: falta la declaración esperada.';
  end if;
  v_definition := replace(v_definition, '  v_distinct_inventory_count integer;',
    '  v_distinct_inventory_count integer;
  v_previous_costs jsonb := ''{}''::jsonb;
  v_unit_cost numeric(12, 2);');

  -- 2. Antes de borrar las líneas anteriores, guarda el costo con que se vendió
  --    cada inventario de este pedido.
  if strpos(v_definition, '  delete from public.sale_items where sale_id = p_sale_id;') = 0 then
    raise exception 'update_sale_order cambió: falta el borrado de líneas esperado.';
  end if;
  v_definition := replace(v_definition, '  delete from public.sale_items where sale_id = p_sale_id;',
    '  select coalesce(jsonb_object_agg(previous.inventory_id, previous.unit_cost), ''{}''::jsonb)
  into v_previous_costs
  from (
    select a.bale_inventory_id::text as inventory_id, max(si.reference_unit_cost) as unit_cost
    from public.sale_items si
    join public.sale_item_allocations a on a.sale_item_id = si.id
    where si.sale_id = p_sale_id and si.reference_unit_cost is not null
    group by a.bale_inventory_id
  ) previous;

  delete from public.sale_items where sale_id = p_sale_id;');

  -- 3. Costo a usar: el anterior si el inventario ya estaba en el pedido.
  if strpos(v_definition, '    v_item_quantity := 0;') = 0 then
    raise exception 'update_sale_order cambió: falta el inicio del producto esperado.';
  end if;
  v_definition := replace(v_definition, '    v_item_quantity := 0;',
    '    v_unit_cost := coalesce((v_previous_costs ->> v_inventory_id::text)::numeric, v_inventory.estimated_unit_cost);
    v_item_quantity := 0;');

  if strpos(v_definition, 'v_inventory.estimated_unit_cost, v_inventory.recommended_unit_price') = 0
    or strpos(v_definition, 'v_total_cost := v_total_cost + v_inventory.estimated_unit_cost * v_item_quantity;') = 0 then
    raise exception 'update_sale_order cambió: falta el cálculo de costo esperado.';
  end if;
  v_definition := replace(v_definition, 'v_inventory.estimated_unit_cost, v_inventory.recommended_unit_price',
    'v_unit_cost, v_inventory.recommended_unit_price');
  v_definition := replace(v_definition, 'v_total_cost := v_total_cost + v_inventory.estimated_unit_cost * v_item_quantity;',
    'v_total_cost := v_total_cost + v_unit_cost * v_item_quantity;');

  -- 4. El trigger apply_category_price_rule_to_sale_item pone el costo actual
  --    al insertar la asignación; en una edición se restituye el costo vendido.
  if strpos(v_definition, '      values (v_sale_item_id, v_inventory_id, v_line_quantity);') = 0 then
    raise exception 'update_sale_order cambió: falta la asignación esperada.';
  end if;
  v_definition := replace(v_definition, '      values (v_sale_item_id, v_inventory_id, v_line_quantity);',
    '      values (v_sale_item_id, v_inventory_id, v_line_quantity);
      update public.sale_items set reference_unit_cost = v_unit_cost where id = v_sale_item_id;');

  execute v_definition;
end;
$migration$;

notify pgrst, 'reload schema';
commit;
