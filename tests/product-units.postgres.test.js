import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// PostgreSQL real en memoria: no conecta ni modifica ninguna base remota.
test('productos con variantes y compras por producto', async (t) => {
  const db = new PGlite()
  const owner = '11111111-1111-4111-8111-111111111111'
  const otherOwner = '22222222-2222-4222-8222-222222222222'
  const scalar = async (sql, params = []) => (await db.query(sql, params)).rows[0]
  const as = async (user) => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user])
    await db.exec('set role authenticated')
  }
  const rejects = async (sql, params, pattern) => {
    await db.exec('begin')
    try { await assert.rejects(db.query(sql, params), pattern) }
    finally { await db.exec('rollback') }
  }
  const saveProduct = (id, name, categoryId, price, attributes, variants) => scalar(
    'select * from public.save_product($1::uuid,$2,$3::uuid,$4,$5::jsonb,$6::jsonb)',
    [id, name, categoryId, price, JSON.stringify(attributes), JSON.stringify(variants)],
  )
  const purchase = (lines, transport = 0, other = []) => scalar(
    'select * from public.register_product_purchase($1::date,$2,$3,$4::jsonb,$5::jsonb)',
    ['2026-12-01', transport, 0, JSON.stringify(lines), JSON.stringify(other)],
  )

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
  `)
  const directory = new URL('../supabase/migrations/', import.meta.url)
  const files = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()
  for (const name of files) {
    const sql = (await readFile(new URL(name, directory), 'utf8')).replace('create extension if not exists pgcrypto;', '')
    try { await db.exec(sql) } catch (error) { throw new Error('Fallo en migracion ' + name + ': ' + error.message, { cause: error }) }
  }
  await db.query('insert into auth.users (id) values ($1), ($2)', [owner, otherOwner])
  await db.exec("update public.profiles set access_status = 'active'")
  for (const user of [owner, otherOwner]) {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user])
    await db.query(`select public.complete_business_onboarding('Negocio', 'manual', 'both', false, 'both',
      array['pickup'], array['Zapatos'], 'Pruebas')`)
  }
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner])
  // Compra por lote previa a la migración de datos: queda como 'batch'.
  const category = await scalar("select id from public.categories where owner_id = $1 and name = 'Zapatos'", [owner])
  const otherCategory = await scalar("select id from public.categories where owner_id = $1 and name = 'Zapatos'", [otherOwner])
  const batch = await scalar('insert into public.bales (purchase_cost, received_pieces, target_profit_amount) values (1000, 10, 0) returning *')
  const batchLine = await scalar('insert into public.bale_inventory (bale_id, category_id, received_quantity) values ($1, $2, 10) returning *', [batch.id, category.id])
  assert.equal(batch.purchase_mode, 'batch')

  await as(owner)

  await t.test('características 0, 1 y 2 y sus rechazos', async () => {
    const plain = await saveProduct(null, 'Gorra lisa', category.id, 150, [], [{}])
    const plainVariants = (await db.query('select * from public.product_variants where product_id=$1', [plain.id])).rows
    assert.equal(plainVariants.length, 1)
    assert.equal(plainVariants[0].value_1, null)
    const one = await saveProduct(null, 'Sandalia', category.id, 300, [{ key: 'size' }], [{ value_1: '38' }, { value_1: '39' }])
    assert.equal((await scalar('select count(*)::int as n from public.product_variants where product_id=$1', [one.id])).n, 2)
    const two = await saveProduct(null, 'Tenis', category.id, 900, [{ key: 'size' }, { key: 'custom', label: 'Suela' }],
      [{ value_1: '40', value_2: 'Goma', sku: 'TEN-40', sale_price: 950 }, { value_1: '41', value_2: 'Goma' }])
    assert.deepEqual(two.attributes, [{ key: 'size' }, { key: 'custom', label: 'Suela' }])
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)', ['X', category.id, '[{"key":"size"},{"key":"color"},{"key":"material"}]', '[{"value_1":"a","value_2":"b"}]'], /hasta 2/)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)', ['X', category.id, '[{"key":"size"},{"key":"size"}]', '[{"value_1":"a","value_2":"b"}]'], /hasta 2/)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)', ['X', category.id, '[{"key":"custom"}]', '[{"value_1":"a"}]'], /personalizada/)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)', ['X', category.id, '[{"key":"weight"}]', '[{"value_1":"a"}]'], /hasta 2/)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)', ['X', category.id, '[{"key":"size"}]', '[{"value_1":"a","value_2":"b"}]'], /un valor por característica/)
    await rejects('select public.save_product(null,$1,$2,$3,$4::jsonb,$5::jsonb)', ['X', category.id, 'NaN', '[]', '[{}]'], /precio/)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)', ['gorra LISA', category.id, '[]', '[{}]'], /mismo nombre|ese nombre/)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)', ['Y', otherCategory.id, '[]', '[{}]'], /categoría/)
  })

  await t.test('límite de 50 variantes y duplicados', async () => {
    const fifty = Array.from({ length: 50 }, (_, i) => ({ value_1: String(i + 1) }))
    await saveProduct(null, 'Calcetín', category.id, 50, [{ key: 'size' }], fifty)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)',
      ['Media', category.id, '[{"key":"size"}]', JSON.stringify([...fifty, { value_1: '51' }])], /50 variantes/)
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)',
      ['Media', category.id, '[{"key":"color"}]', '[{"value_1":"Negro"},{"value_1":"negro "}]'], /repetidas/)
  })

  await t.test('SKU único por dueño y aislamiento entre dueños', async () => {
    await rejects('select public.save_product(null,$1,$2,100,$3::jsonb,$4::jsonb)',
      ['Bota', category.id, '[]', '[{"sku":"ten-40"}]'], /SKU/)
    await as(otherOwner)
    await saveProduct(null, 'Bota', otherCategory.id, 100, [], [{ sku: 'TEN-40' }])
    assert.equal((await db.query('select * from public.products')).rows.every((p) => p.owner_id === otherOwner), true)
    await rejects("insert into public.products(name, category_id, sale_price) values ('Directo', $1, 10)", [otherCategory.id], /permission denied/)
    await as(owner)
    assert.equal((await db.query('select * from public.product_variants where owner_id=$1', [otherOwner])).rows.length, 0)
  })

  await t.test('compra por producto reparte gastos por valor', async () => {
    const tenis = await scalar("select id from public.products where name='Tenis'")
    const [v40, v41] = (await db.query('select id from public.product_variants where product_id=$1 order by sort_order', [tenis.id])).rows
    const bale = await purchase([
      { product_variant_id: v40.id, quantity: 10, unit_cost: 100 },
      { product_variant_id: v41.id, quantity: 5, unit_cost: 40 },
    ], 120, [{ concept: 'Bolsas', amount: 30 }])
    assert.equal(bale.purchase_mode, 'units')
    assert.equal(Number(bale.purchase_cost), 1200)
    assert.equal(bale.received_pieces, 15)
    assert.equal(Number(bale.other_expenses), 30)
    const lines = (await db.query('select * from public.bale_inventory where bale_id=$1 order by received_quantity desc', [bale.id])).rows
    assert.equal(Number(lines[0].landed_unit_cost), 112.5)
    assert.equal(Number(lines[1].landed_unit_cost), 45)
    assert.equal(lines.reduce((s, l) => s + l.received_quantity * Number(l.landed_unit_cost), 0), 1350)
    assert.equal(lines[0].category_id, category.id)
    const summary = await scalar('select * from public.bale_summary where id=$1', [bale.id])
    assert.equal(Number(summary.total_investment), 1350)
    const pricing = (await db.query('select * from public.bale_inventory_pricing where bale_id=$1 order by received_quantity desc', [bale.id])).rows
    assert.equal(Number(pricing[0].estimated_unit_cost), 112.5)
    assert.equal(Number(pricing[0].recommended_unit_price), 950)
    assert.equal(Number(pricing[1].recommended_unit_price), 900)
    assert.equal(pricing[0].product_name, 'Tenis')
    const inv = await scalar('select * from public.inventory_summary where category_id=$1', [category.id])
    assert.equal(inv.received_pieces, 10, 'solo cuenta el lote')
    const batchPricing = await scalar('select * from public.bale_inventory_pricing where id=$1', [batchLine.id])
    assert.equal(Number(batchPricing.estimated_unit_cost), 100)

    // Venta, daño y edición sobre renglones por producto se rechazan.
    const sale = JSON.stringify([{ category_id: category.id, bale_inventory_id: lines[0].id, price_lines: [{ quantity: 1, unit_price: 950 }] }])
    await rejects("select * from public.register_sale_with_items($1::jsonb, 'cash', null)", [sale], /venta por producto/)
    await rejects('select public.register_damaged_product($1, 1, $2)', [lines[0].id, 'Roto'], /pronto/)
    await rejects("select * from public.update_bale_with_expense_details($1,'2026-12-02',1200,0,0,'[]'::jsonb,null,null)", [bale.id], /Disponible pronto|todavía no/)
    await rejects('update public.bale_inventory set received_quantity = 99 where id=$1', [lines[0].id], /permission denied|Disponible pronto/)

    // Desactivar variante con existencias sí; borrarla no.
    await saveProduct(tenis.id, 'Tenis', category.id, 900, [{ key: 'size' }, { key: 'custom', label: 'Suela' }], [{ value_1: '41', value_2: 'Goma' }])
    assert.equal((await scalar('select is_active from public.product_variants where id=$1', [v40.id])).is_active, false)
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', '', false)")
    await rejects('delete from public.product_variants where id=$1', [v40.id], /foreign key|violates/)
    await as(owner)
    await rejects('select public.save_product($1,$2,$3,900,$4::jsonb,$5::jsonb)', [tenis.id, 'Tenis', category.id, '[{"key":"color"}]', '[{"value_1":"Rojo"}]'], /características/)
    // Una variante inactiva no se puede comprar.
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb)', ['2026-12-01', JSON.stringify([{ product_variant_id: v40.id, quantity: 1, unit_cost: 1 }])], /Revisa los productos/)
  })

  await t.test('validaciones atómicas de la compra', async () => {
    const before = (await scalar('select count(*)::int as n from public.bales')).n
    const sandal = (await db.query("select pv.id from public.product_variants pv join public.products p on p.id=pv.product_id where p.name='Sandalia' order by sort_order")).rows
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb)', ['2026-12-01', '[]'], /entre 1 y 200/)
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb)', ['2026-12-01', JSON.stringify([{ product_variant_id: sandal[0].id, quantity: 1, unit_cost: 0 }])], /mayor que cero/)
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb)', ['2026-12-01', JSON.stringify([{ product_variant_id: sandal[0].id, quantity: 1.5, unit_cost: 5 }])], /cantidad entera/)
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb)', ['2026-12-01', JSON.stringify([{ product_variant_id: sandal[0].id, quantity: 1, unit_cost: 5 }, { product_variant_id: sandal[0].id, quantity: 1, unit_cost: 5 }])], /dos veces/)
    await rejects('select public.register_product_purchase($1::date,$2,0,$3::jsonb)', ['2026-12-01', 'NaN', JSON.stringify([{ product_variant_id: sandal[0].id, quantity: 1, unit_cost: 5 }])], /transporte/)
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb,$3::jsonb)', ['2026-12-01', JSON.stringify([{ product_variant_id: sandal[0].id, quantity: 1, unit_cost: 5 }]), '[{"concept":"x","amount":"mucho"}]'], /otro gasto/)
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb)', ['2026-12-01', '{"a":1}'], /entre 1 y 200/)
    const foreign = await (async () => { await db.exec('reset role'); const r = await scalar("select pv.id from public.product_variants pv where owner_id=$1", [otherOwner]); await as(owner); return r })()
    await rejects('select public.register_product_purchase($1::date,0,0,$2::jsonb)', ['2026-12-01', JSON.stringify([{ product_variant_id: foreign.id, quantity: 1, unit_cost: 5 }])], /Revisa los productos/)
    await rejects("insert into public.bales (purchase_cost, received_pieces, purchase_mode) values (10, 1, 'units')", [], /pantalla de compras/)
    assert.equal((await scalar('select count(*)::int as n from public.bales')).n, before)
  })

  await db.exec('reset role')
})
