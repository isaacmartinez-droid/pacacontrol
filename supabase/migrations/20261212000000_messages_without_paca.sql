-- Los mensajes de error y del historial dicen "compra" en vez de "paca".
-- Reescribe solo los textos de estas funciones; la lógica no cambia.
do $$
declare
  f record;
  def text;
begin
  for f in
    select p.oid
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'protect_archived_bale_details', 'validate_expense_bale_owner',
        'update_bale_details_batch', 'update_bale_details_with_profit_batch',
        'ensure_active_bale_inventory', 'protect_archived_bale_inventory',
        'create_bale_with_inventory', 'register_sale', 'register_sale_with_prices',
        'set_bale_archived', 'register_sale_with_items_base', 'update_sale_order_base')
      and p.prosrc ~ '[Pp]aca'
  loop
    def := pg_get_functiondef(f.oid);
    def := regexp_replace(def, '\mpacas\M', 'compras', 'g');
    def := regexp_replace(def, '\mPacas\M', 'Compras', 'g');
    def := regexp_replace(def, '\mpaca\M', 'compra', 'g');
    def := regexp_replace(def, '\mPaca\M', 'Compra', 'g');
    def := replace(def, 'de donde salieron las prendas', 'de donde salió la mercadería');
    def := replace(def, 'piezas disponibles', 'unidades disponibles');
    execute def;
  end loop;
end
$$;
