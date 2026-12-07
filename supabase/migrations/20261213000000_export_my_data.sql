-- "Descargar mis datos": devuelve todo lo del negocio de quien inició sesión.
-- Funciona aunque la cuenta esté suspendida o vencida: sus datos son suyos.
create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_tables text[] := array[
    'business_profiles', 'business_settings', 'categories', 'customers',
    'bales', 'bale_inventory', 'bale_other_expense_items', 'products', 'product_variants',
    'damaged_products', 'sales', 'sale_items', 'sale_item_allocations', 'sale_additional_payments',
    'expenses', 'monthly_expense_commitments', 'cash_reconciliations', 'business_history'];
  v_table text;
  v_rows jsonb;
  v_filter text;
  v_result jsonb := '{}'::jsonb;
begin
  if v_owner is null then
    raise exception 'Inicia sesión para descargar tus datos.' using errcode = '42501';
  end if;

  -- Algunas tablas hijas no tienen owner_id: se filtran por su registro padre.
  foreach v_table in array v_tables loop
    v_filter := case v_table
      when 'bale_inventory' then 't.bale_id in (select id from public.bales where owner_id = $1)'
      when 'sale_items' then 't.sale_id in (select id from public.sales where owner_id = $1)'
      when 'sale_item_allocations' then 't.sale_item_id in (select si.id from public.sale_items si join public.sales s on s.id = si.sale_id where s.owner_id = $1)'
      else 't.owner_id = $1'
    end;
    continue when v_filter = 't.owner_id = $1' and not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = v_table and column_name = 'owner_id');
    execute format(
      'select coalesce(jsonb_agg(to_jsonb(t) - ''owner_id'' - ''tenant_id''), ''[]''::jsonb) from public.%I t where %s',
      v_table, v_filter) into v_rows using v_owner;
    v_result := v_result || jsonb_build_object(v_table, v_rows);
  end loop;

  return jsonb_build_object(
    'format', 'controlshop-export',
    'version', 1,
    'exportedAt', now(),
    'tables', v_result);
end
$$;

revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;
