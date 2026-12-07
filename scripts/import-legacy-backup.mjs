// Pasa un respaldo de la versión anterior (/traer-datos) a una cuenta nueva.
// Uso: node scripts/import-legacy-backup.mjs <respaldo.json> <usuario-nuevo> <ref> [--run]
// Sin --run solo escribe el SQL. La cuenta nueva no debe tener compras, ventas ni gastos.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [file, username, ref] = process.argv.slice(2)
const run = process.argv.includes('--run')
if (!file || !username || !/^[a-z0-9]{20}$/.test(ref ?? '')) {
  console.error('Uso: node scripts/import-legacy-backup.mjs <respaldo.json> <usuario-nuevo> <ref> [--run]')
  process.exit(1)
}

const backup = JSON.parse(readFileSync(file, 'utf8'))
if (backup.format !== 'controlshop-legacy-export' || !/^[0-9a-f-]{36}$/.test(backup.legacyUserId)) throw new Error('El archivo no es un respaldo de ControlShop.')

// Orden de inserción: primero lo que otros registros referencian.
const ORDER = [
  'business_profiles', 'business_settings', 'categories', 'customers',
  'bales', 'bale_inventory', 'bale_other_expense_items', 'damaged_products',
  'sales', 'sale_items', 'sale_item_allocations', 'sale_additional_payments',
  'expenses', 'monthly_expense_commitments', 'cash_reconciliations', 'business_history',
]
const tables = Object.fromEntries(ORDER.filter((t) => backup.tables[t]?.length).map((t) => [t, backup.tables[t]]))
const counts = Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, rows.length]))
const email = `${username.trim().toLowerCase()}@${ref}.supabase.co`
const payload = JSON.stringify(tables).replaceAll(backup.legacyUserId, '00000000-0000-0000-0000-00000000feed')
const tag = `legacy_${Math.random().toString(36).slice(2, 10)}`
if (payload.includes(`$${tag}$`) || /'/.test(email)) throw new Error('Datos inesperados.')

const sql = `
do $do$
declare
  d jsonb := $${tag}$${payload}$${tag}$::jsonb;
  v_owner uuid := (select id from auth.users where email = '${email}');
  t text;
  cols text;
  v_date date;
begin
  if v_owner is null then raise exception 'No existe la cuenta nueva ${email}'; end if;
  if exists (select 1 from public.bales where owner_id = v_owner)
    or exists (select 1 from public.sales where owner_id = v_owner)
    or exists (select 1 from public.expenses where owner_id = v_owner) then
    raise exception 'La cuenta nueva ya tiene compras, ventas o gastos; no se importa encima.';
  end if;

  d := replace(d::text, '00000000-0000-0000-0000-00000000feed', v_owner::text)::jsonb;

  -- Datos iniciales que creó el asistente de la cuenta nueva: los reemplaza el respaldo.
  delete from public.business_history where owner_id = v_owner;
  delete from public.customers where owner_id = v_owner;
  delete from public.categories where owner_id = v_owner;
  if d ? 'business_settings' then delete from public.business_settings where owner_id = v_owner; end if;
  if d ? 'business_profiles' then delete from public.business_profiles where owner_id = v_owner; end if;

  -- Copia fiel: sin disparadores, para no recalcular existencias ni renumerar compras.
  set local session_replication_role = replica;
  foreach t in array array[${ORDER.map((t) => `'${t}'`).join(', ')}] loop
    continue when not d ? t;
    -- Sin disparadores no se completa tenant_id: el negocio es la propia cuenta.
    if exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'tenant_id') then
      d := jsonb_set(d, array[t], (select jsonb_agg(r || jsonb_build_object('tenant_id', v_owner)) from jsonb_array_elements(d -> t) r));
    end if;
    select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
    from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = t and c.is_generated = 'NEVER'
      and exists (select 1 from jsonb_array_elements(d -> t) r where r ? c.column_name);
    execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I, $1)', t, cols, cols, t)
      using d -> t;
  end loop;
  set local session_replication_role = origin;

  update public.business_profiles
  set onboarding_status = 'completed',
      vocabulary = case when vocabulary ->> 'purchaseSingular' = 'Paca'
        then vocabulary || '{"purchaseSingular":"Compra","purchasePlural":"Compras"}'::jsonb else vocabulary end
  where owner_id = v_owner;

  for v_date in
    select distinct (sold_at at time zone 'America/Managua')::date from public.sales where owner_id = v_owner
    union select distinct expense_date from public.expenses where owner_id = v_owner
  loop
    perform public.refresh_daily_summaries(v_date);
  end loop;
end
$do$;
select 'importado' as resultado,
  (select count(*) from public.bales b join auth.users u on u.id = b.owner_id where u.email = '${email}') as compras,
  (select count(*) from public.sales s join auth.users u on u.id = s.owner_id where u.email = '${email}') as ventas,
  (select count(*) from public.expenses e join auth.users u on u.id = e.owner_id where u.email = '${email}') as gastos;
`

const out = join(tmpdir(), `import-legacy-${username}.sql`)
writeFileSync(out, sql)
console.log('Respaldo:', counts)
console.log('SQL:', out)
if (run) {
  const result = execFileSync('npx', ['--yes', 'supabase@latest', 'db', 'query', `--remote=${ref}`, '--yes', '--file', out], { encoding: 'utf8', shell: true })
  console.log(result.slice(result.indexOf('{') >= 0 ? 0 : 0))
}
