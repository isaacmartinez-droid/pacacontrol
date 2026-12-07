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

    // Un renglón por producto no se vende por su id ni se corrige con las funciones de lote.
    const sale = JSON.stringify([{ category_id: category.id, bale_inventory_id: lines[0].id, price_lines: [{ quantity: 1, unit_price: 950 }] }])
    await rejects("select * from public.register_sale_with_items($1::jsonb, 'cash', null)", [sale], /eligiendo el producto/)
    await rejects("select * from public.update_bale_with_expense_details($1,'2026-12-02',1200,0,0,'[]'::jsonb,null,null)", [bale.id], /pantalla de edición/)
    await rejects('update public.bale_inventory set received_quantity = 99 where id=$1', [lines[0].id], /permission denied|pantalla de edición/)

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

  await t.test('venta FIFO, venta mixta, corregir pedido, corregir compra y daños', async () => {
    const boot = await saveProduct(null, 'Botín', category.id, 500, [{ key: 'size' }], [{ value_1: '36' }, { value_1: '37' }])
    const [v36, v37] = (await db.query('select id from public.product_variants where product_id=$1 order by sort_order', [boot.id])).rows
    const purchaseOn = (date, lines, transport = 0) => scalar(
      'select * from public.register_product_purchase($1::date,$2,0,$3::jsonb,$4::jsonb)',
      [date, transport, JSON.stringify(lines), '[]'],
    )
    const older = await purchaseOn('2026-11-01', [{ product_variant_id: v36.id, quantity: 2, unit_cost: 100 }])
    const newer = await purchaseOn('2026-11-15', [
      { product_variant_id: v36.id, quantity: 5, unit_cost: 200 },
      { product_variant_id: v37.id, quantity: 3, unit_cost: 150 },
    ])
    const row = async (baleId, variantId) => scalar('select * from public.bale_inventory where bale_id=$1 and product_variant_id=$2', [baleId, variantId])
    const sell = (items) => scalar("select * from public.register_sale_with_items($1::jsonb, 'cash', null)", [JSON.stringify(items)])
    const customer = await scalar("insert into public.customers (name) values ('Ana') returning id")
    const sellOnCredit = (items) => scalar("select * from public.register_sale_with_items($1::jsonb, 'cash', $2, p_payment_status := 'pending')", [JSON.stringify(items), customer.id])

    // FIFO entre dos compras y mezclado con un artículo por lote.
    const mixed = await sellOnCredit([
      { product_variant_id: v36.id, price_lines: [{ quantity: 3, unit_price: 500 }] },
      { category_id: category.id, bale_inventory_id: batchLine.id, price_lines: [{ quantity: 1, unit_price: 150 }] },
    ])
    assert.equal((await row(older.id, v36.id)).sold_quantity, 2)
    assert.equal((await row(newer.id, v36.id)).sold_quantity, 1)
    assert.equal(Number(mixed.merchandise_total), 1650)
    assert.equal(Number(mixed.estimated_merchandise_cost), 2 * 100 + 200 + 100)
    const items = (await db.query('select si.quantity, si.reference_unit_cost, si.recommended_unit_price from public.sale_items si where si.sale_id=$1 order by si.reference_unit_cost, si.quantity', [mixed.id])).rows
    assert.deepEqual(items.map((i) => [i.quantity, Number(i.reference_unit_cost)]), [[1, 100], [2, 100], [1, 200]])
    assert.equal(Number(items.find((i) => Number(i.reference_unit_cost) === 200).recommended_unit_price), 500)
    const summary = await scalar('select * from public.inventory_summary where category_id=$1', [category.id])
    assert.equal(summary.sold_pieces, 1, 'el lote sigue contando aparte')

    // Sin existencias suficientes, repetida o por id directo: no se registra nada.
    const before = (await scalar('select count(*)::int as n from public.sales')).n
    await rejects("select * from public.register_sale_with_items($1::jsonb, 'cash', null)", [JSON.stringify([{ product_variant_id: v37.id, price_lines: [{ quantity: 4, unit_price: 500 }] }])], /Solo hay 3 disponibles de Botín 37/)
    await rejects("select * from public.register_sale_with_items($1::jsonb, 'cash', null)", [JSON.stringify([
      { product_variant_id: v37.id, price_lines: [{ quantity: 1, unit_price: 500 }] },
      { product_variant_id: v37.id, price_lines: [{ quantity: 1, unit_price: 400 }] },
    ])], /misma variante/)
    await rejects("select * from public.register_sale_with_items($1::jsonb, 'cash', null)", [JSON.stringify([{ product_variant_id: v37.id, price_lines: [{ quantity: 1.5, unit_price: 500 }] }])], /cantidad y precio/)
    assert.equal((await scalar('select count(*)::int as n from public.sales')).n, before)

    // Corregir el pedido devuelve existencias y vuelve a tomar la compra más antigua.
    const edited = await scalar("select * from public.update_sale_order($1, $2::jsonb, $3, 'pickup', null, 0, 0)", [mixed.id, JSON.stringify([
      { product_variant_id: v36.id, price_lines: [{ quantity: 1, unit_price: 500 }] },
      { category_id: category.id, bale_inventory_id: batchLine.id, price_lines: [{ quantity: 1, unit_price: 150 }] },
    ]), customer.id])
    assert.equal((await row(older.id, v36.id)).sold_quantity, 1)
    assert.equal((await row(newer.id, v36.id)).sold_quantity, 0)
    assert.equal(Number(edited.merchandise_total), 650)
    assert.equal(Number(edited.estimated_merchandise_cost), 200)
    // Puede volver a crecer hasta lo disponible más lo que ya tenía.
    await scalar("select * from public.update_sale_order($1, $2::jsonb, $3, 'pickup', null, 0, 0)", [mixed.id, JSON.stringify([
      { product_variant_id: v36.id, price_lines: [{ quantity: 2, unit_price: 500 }, { quantity: 5, unit_price: 450 }] },
    ]), customer.id])
    assert.equal((await row(older.id, v36.id)).sold_quantity, 2)
    assert.equal((await row(newer.id, v36.id)).sold_quantity, 5)
    assert.equal((await scalar('select sold_quantity from public.bale_inventory where id=$1', [batchLine.id])).sold_quantity, 0)
    await rejects("select * from public.update_sale_order($1, $2::jsonb, $3, 'pickup', null, 0, 0)", [mixed.id, JSON.stringify([
      { product_variant_id: v36.id, price_lines: [{ quantity: 8, unit_price: 500 }] },
    ]), customer.id], /Solo hay 7 disponibles/)

    // Daños por variante en una compra por producto.
    await scalar("select * from public.update_sale_order($1, $2::jsonb, $3, 'pickup', null, 0, 0)", [mixed.id, JSON.stringify([
      { product_variant_id: v36.id, price_lines: [{ quantity: 2, unit_price: 500 }] },
    ]), customer.id])
    await scalar('select * from public.register_damaged_product($1, 1, $2)', [(await row(newer.id, v36.id)).id, 'Roto'])
    assert.equal((await row(newer.id, v36.id)).available_quantity, 4)
    await rejects('select public.register_damaged_product($1, 5, $2)', [(await row(newer.id, v36.id)).id, 'Roto'], /4 piezas disponibles/)

    // Corregir la compra: nunca por debajo de lo vendido y dañado.
    const sold37 = await sell([{ product_variant_id: v37.id, price_lines: [{ quantity: 2, unit_price: 500 }] }])
    assert.equal(Number(sold37.estimated_merchandise_cost), 300)
    const update = (lines, transport = 0, other = []) => scalar(
      'select * from public.update_product_purchase($1,$2::date,$3,0,$4::jsonb,$5::jsonb,$6)',
      [newer.id, '2026-11-16', transport, JSON.stringify(lines), JSON.stringify(other), 'Nota'],
    )
    await rejects('select public.update_product_purchase($1,$2::date,0,0,$3::jsonb)', [newer.id, '2026-11-16', JSON.stringify([
      { product_variant_id: v36.id, quantity: 5, unit_cost: 200 }, { product_variant_id: v37.id, quantity: 1, unit_cost: 150 },
    ])], /Botín 37 ya se vendieron o dañaron 2/)
    await rejects('select public.update_product_purchase($1,$2::date,0,0,$3::jsonb)', [newer.id, '2026-11-16', JSON.stringify([
      { product_variant_id: v36.id, quantity: 5, unit_cost: 200 },
    ])], /No puedes quitar Botín 37/)
    await rejects('select public.update_product_purchase($1,$2::date,0,0,$3::jsonb)', [batch.id, '2026-11-16', JSON.stringify([
      { product_variant_id: v36.id, quantity: 5, unit_cost: 200 },
    ])], /compra por producto/)
    const fixed = await update([
      { product_variant_id: v36.id, quantity: 6, unit_cost: 220 },
      { product_variant_id: v37.id, quantity: 3, unit_cost: 150 },
    ], 100, [{ concept: 'Bolsas', amount: 20 }])
    assert.equal(Number(fixed.purchase_cost), 6 * 220 + 3 * 150)
    assert.equal(fixed.received_pieces, 9)
    assert.equal(Number(fixed.other_expenses), 20)
    assert.equal(fixed.notes, 'Nota')
    const fixedRows = (await db.query('select * from public.bale_inventory where bale_id=$1', [newer.id])).rows
    const landedTotal = fixedRows.reduce((sum, r) => sum + r.received_quantity * Number(r.landed_unit_cost), 0)
    assert.ok(Math.abs(landedTotal - (1770 + 120)) < 0.01, 'el costo real suma la inversión: ' + landedTotal)
    assert.equal((await row(newer.id, v36.id)).received_quantity, 6)
    // Las ventas ya hechas conservan su costo.
    assert.equal(Number((await scalar('select estimated_merchandise_cost from public.sales where id=$1', [sold37.id])).estimated_merchandise_cost), 300)
    const history = await scalar("select count(*)::int as n from public.business_history where entity_id=$1 and action='purchase_corrected'", [newer.id])
    assert.equal(history.n, 1)
    // Agregar una variante nueva a la compra también se puede.
    await update([
      { product_variant_id: v36.id, quantity: 6, unit_cost: 220 },
      { product_variant_id: v37.id, quantity: 3, unit_cost: 150 },
    ])
    assert.equal((await scalar('select count(*)::int as n from public.bale_inventory where bale_id=$1', [newer.id])).n, 2)
  })

  await t.test('parte 3: marca, código de barras, importación y vencimientos', async () => {
    const details = (id, name, price, attributes, variants, brand) => scalar(
      'select * from public.save_product_details($1::uuid,$2,$3::uuid,$4,$5::jsonb,$6::jsonb,$7)',
      [id, name, category.id, price, JSON.stringify(attributes), JSON.stringify(variants), brand],
    )
    const base = await details(null, 'Base líquida', 450, [{ key: 'custom', label: 'Tono' }],
      [{ value_1: 'Claro', barcode: '7501234567890' }, { value_1: 'Medio', barcode: '7501234567891' }], 'Luna')
    assert.equal(base.brand, 'Luna')
    const codes = (await db.query('select value_1, barcode from public.product_variants where product_id=$1 order by sort_order', [base.id])).rows
    assert.deepEqual(codes.map((r) => r.barcode), ['7501234567890', '7501234567891'])
    // Intercambiar códigos entre variantes del mismo producto se permite.
    await details(base.id, 'Base líquida', 450, [{ key: 'custom', label: 'Tono' }],
      [{ value_1: 'Claro', barcode: '7501234567891' }, { value_1: 'Medio', barcode: '7501234567890' }], 'Luna')
    // Único por negocio, válido y sin repetir dentro del producto.
    await rejects('select public.save_product_details(null,$1,$2,100,$3::jsonb,$4::jsonb,null)', ['Labial', category.id, '[]', JSON.stringify([{ barcode: '7501234567890' }])], /ya lo usa otro producto/)
    await rejects('select public.save_product_details(null,$1,$2,100,$3::jsonb,$4::jsonb,null)', ['Labial', category.id, '[]', JSON.stringify([{ barcode: 'a b' }])], /no es válido/)
    await rejects('select public.save_product_details(null,$1,$2,100,$3::jsonb,$4::jsonb,null)', ['Labial', category.id, '[{"key":"color"}]', JSON.stringify([{ value_1: 'Rojo', barcode: '123456' }, { value_1: 'Rosa', barcode: '123456' }])], /repetido/)
    // Otro negocio puede usar el mismo código.
    await db.exec('reset role'); await as(otherOwner)
    await scalar('select * from public.save_product_details(null,$1,$2,100,$3::jsonb,$4::jsonb,null)', ['Base', otherCategory.id, '[]', JSON.stringify([{ barcode: '7501234567890' }])])
    await as(owner)

    // Importación: crea categorías nuevas; todo o nada con el producto que falla.
    const imported = await scalar('select public.import_products($1::jsonb) as n', [JSON.stringify([
      { name: 'Rímel', brand: 'Bella', category: 'Maquillaje', sale_price: 250, attributes: [], variants: [{ barcode: '111222333' }] },
      { name: 'Perfume floral', category: 'perfumes', sale_price: 900, attributes: [{ key: 'presentation' }], variants: [{ value_1: '50 ml' }, { value_1: '100 ml', sale_price: 1500 }] },
    ])])
    assert.equal(imported.n, 2)
    assert.equal((await scalar("select count(*)::int as n from public.categories where owner_id=$1 and name in ('Maquillaje','perfumes')", [owner])).n, 2)
    const before = (await scalar('select count(*)::int as n from public.products')).n
    await rejects('select public.import_products($1::jsonb)', [JSON.stringify([
      { name: 'Esmalte', category: 'Uñas', sale_price: 80, attributes: [], variants: [{}] },
      { name: 'Rímel', category: 'Maquillaje', sale_price: 250, attributes: [], variants: [{}] },
    ])], /Producto 2 \(Rímel\): Ya existe/)
    assert.equal((await scalar('select count(*)::int as n from public.products')).n, before)
    await rejects('select public.import_products($1::jsonb)', ['[]'], /entre 1 y 500/)

    // Vencimientos: sale primero lo que vence antes, aunque la compra sea más nueva.
    const [claro] = (await db.query("select id from public.product_variants where product_id=$1 and value_1='Claro'", [base.id])).rows
    const buy = (date, expires, qty) => scalar(
      'select * from public.register_product_purchase_with_expiry($1::date,0,0,$2::jsonb,$3::jsonb)',
      [date, JSON.stringify([{ product_variant_id: claro.id, quantity: qty, unit_cost: 100, expires_on: expires }]), '[]'],
    )
    const noDate = await buy('2026-10-01', null, 2)
    const late = await buy('2026-10-05', '2027-06-30', 2)
    const soon = await buy('2026-11-20', '2027-01-15', 2)
    assert.equal((await scalar('select expires_on::text as d from public.bale_inventory where bale_id=$1', [soon.id])).d, '2027-01-15')
    await scalar("select * from public.register_sale_with_items($1::jsonb, 'cash', null)", [JSON.stringify([{ product_variant_id: claro.id, price_lines: [{ quantity: 3, unit_price: 450 }] }])])
    const sold = async (baleId) => (await scalar('select sold_quantity from public.bale_inventory where bale_id=$1', [baleId])).sold_quantity
    assert.deepEqual([await sold(soon.id), await sold(late.id), await sold(noDate.id)], [2, 1, 0])
    await rejects('select public.register_product_purchase_with_expiry($1::date,0,0,$2::jsonb)', ['2026-12-01', JSON.stringify([{ product_variant_id: claro.id, quantity: 1, unit_cost: 10, expires_on: 'mañana' }])], /vencimiento/)
    // Corregir la compra cambia o quita la fecha.
    await scalar('select * from public.update_product_purchase_with_expiry($1,$2::date,0,0,$3::jsonb)', [late.id, '2026-10-05', JSON.stringify([{ product_variant_id: claro.id, quantity: 2, unit_cost: 100, expires_on: '' }])])
    assert.equal((await scalar('select expires_on from public.bale_inventory where bale_id=$1', [late.id])).expires_on, null)
    const view = await scalar('select expires_on::text as d, product_brand, variant_barcode from public.bale_inventory_pricing where bale_id=$1', [soon.id])
    assert.deepEqual([view.d, view.product_brand, view.variant_barcode], ['2027-01-15', 'Luna', '7501234567891'])
  })

  await db.exec('reset role')
})
