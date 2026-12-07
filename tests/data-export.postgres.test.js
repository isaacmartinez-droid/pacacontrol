import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// PostgreSQL real en memoria: no conecta ni modifica ninguna base remota.
test('descargar mis datos devuelve solo lo propio, aun con la cuenta suspendida', async () => {
  const db = new PGlite()
  const owner = '11111111-1111-4111-8111-111111111111'
  const other = '22222222-2222-4222-8222-222222222222'
  const as = async (user) => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ''])
    await db.exec('set role authenticated')
  }
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    grant usage on schema auth to authenticated, anon;
    grant execute on function auth.uid() to authenticated, anon;
  `)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  for (const name of (await readdir(directory)).filter((n) => n.endsWith('.sql')).sort()) {
    const sql = (await readFile(new URL(name, directory), 'utf8')).replace('create extension if not exists pgcrypto;', '')
    try { await db.exec(sql) } catch (error) { throw new Error('Fallo en migracion ' + name + ': ' + error.message, { cause: error }) }
  }
  await db.query('insert into auth.users (id) values ($1), ($2)', [owner, other])
  await db.exec("update public.profiles set access_status = 'active'")
  for (const user of [owner, other]) {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user])
    await db.query(`select public.complete_business_onboarding('Negocio', 'manual', 'both', false, 'both',
      array['pickup'], array['Zapatos'], 'Pruebas')`)
  }
  await db.query("insert into public.customers (owner_id, name) values ($1, 'Clienta ajena')", [other])
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner])
  await db.query("insert into public.customers (owner_id, name) values ($1, 'Clienta propia')", [owner])
  await db.query("insert into public.expenses (owner_id, concept, amount, expense_date, category, payment_method) values ($1, 'Bolsas', 120, '2026-12-01', 'supplies', 'cash')", [owner])

  await db.query("update public.profiles set access_status = 'suspended' where id = $1", [owner])
  await as(owner)
  const { export_my_data: data } = (await db.query('select public.export_my_data()')).rows[0]
  assert.equal(data.format, 'controlshop-export')
  assert.deepEqual(data.tables.customers.map((c) => c.name), ['Clienta propia'])
  assert.equal(data.tables.expenses.length, 1)
  assert.equal(data.tables.categories.length, 1)
  for (const table of ['bale_inventory', 'sale_items', 'sale_item_allocations', 'bale_other_expense_items', 'sale_additional_payments']) assert.ok(table in data.tables, table)
  assert.ok('sales' in data.tables && 'products' in data.tables && 'business_history' in data.tables)
  assert.ok(!JSON.stringify(data).includes(other), 'no trae nada de otra cuenta')
  assert.ok(!('owner_id' in data.tables.customers[0]))

  await as(null)
  await assert.rejects(db.query('select public.export_my_data()'), /Inicia sesión/)
  await db.exec('reset role; set role anon')
  await assert.rejects(db.query('select public.export_my_data()'), /permission denied/)
})
