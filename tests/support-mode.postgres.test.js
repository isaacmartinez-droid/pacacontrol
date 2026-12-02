import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// PostgreSQL real en memoria: no conecta con Supabase.
test('modo soporte: solo lectura, sesión con motivo, expiración, aislamiento y auditoría', async (t) => {
  const db = new PGlite()
  const admin = '11111111-1111-4111-8111-111111111111'
  const owner = '22222222-2222-4222-8222-222222222222'
  const other = '33333333-3333-4333-8333-333333333333'
  const rows = async (sql, args = []) => (await db.query(sql, args)).rows
  const scalar = async (sql, args = []) => (await rows(sql, args))[0]
  const login = async (id) => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ''])
    if (id) await db.exec('set role authenticated')
  }
  const snapshot = async (sessionId, section) => (await scalar('select public.admin_support_snapshot($1, $2) as result', [sessionId, section])).result

  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      grant usage on schema auth to anon, authenticated;
      grant execute on function auth.uid() to anon, authenticated;`)
    const dir = new URL('../supabase/migrations/', import.meta.url)
    for (const name of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) {
      await db.exec((await readFile(new URL(name, dir), 'utf8')).replace('create extension if not exists pgcrypto;', ''))
    }
    await db.query('insert into auth.users(id) values ($1), ($2), ($3)', [admin, owner, other])
    await db.exec("update public.profiles set access_status = 'active'")
    await db.query("update public.profiles set account_role = 'admin', service_plan = 'internal' where id = $1", [admin])

    for (const [id, name] of [[owner, 'Tienda Luna'], [other, 'Otro negocio']]) {
      await login(id)
      await db.query(`select public.complete_business_onboarding($1, 'manual', 'batches', false, 'both',
        array['pickup','delivery'], array['Pantalones'], 'Pruebas de soporte')`, [name])
    }
    await login(owner)
    const category = await scalar("select id from public.categories where name = 'Pantalones'")
    const customer = await scalar("insert into public.customers(name, phone, notes) values ('Ana Cliente', '+505 8888-1234', 'Vive en el barrio X') returning id")
    const bale = await scalar('insert into public.bales(purchase_cost, received_pieces, target_profit_amount) values (5000, 50, 2000) returning id')
    const inventory = await scalar('insert into public.bale_inventory(bale_id, category_id, received_quantity) values ($1, $2, 50) returning id', [bale.id, category.id])
    const items = JSON.stringify([{ category_id: category.id, bale_inventory_id: inventory.id, price_lines: [{ quantity: 3, unit_price: 200 }] }])
    await db.query("select * from public.register_sale_with_items($1::jsonb, 'cash', $2::uuid)", [items, customer.id])
    await login(other)
    await db.exec("insert into public.customers(name, phone) values ('Cliente ajeno', '+505 7777-0000')")

    let sessionId

    await t.test('solo un administrador abre soporte, con motivo y sobre un negocio', async () => {
      await login(owner)
      await assert.rejects(db.query("select * from public.admin_start_support_session($1, 'Quiero ver otro negocio')", [other]), /administrador/)
      await login(admin)
      await assert.rejects(db.query("select * from public.admin_start_support_session($1, 'corto')", [owner]), /motivo/)
      await assert.rejects(db.query("select * from public.admin_start_support_session($1, 'Revisar mi propia cuenta')", [admin]), /negocio administrable/)
      const started = await scalar("select * from public.admin_start_support_session($1, 'El cliente reporta un saldo incorrecto')", [owner])
      sessionId = started.session_id
      assert.ok(sessionId)
      const minutes = (new Date(started.expires_at) - Date.now()) / 60000
      assert.ok(minutes > 29 && minutes <= 30, 'la sesión dura 30 minutos')
      const event = await scalar("select action, admin_notes from public.admin_account_events where target_user_id = $1 order by created_at desc limit 1", [owner])
      assert.deepEqual(event, { action: 'support_session_started', admin_notes: 'El cliente reporta un saldo incorrecto' })
    })

    await t.test('las instantáneas muestran solo el negocio de la sesión, con teléfonos enmascarados', async () => {
      await login(admin)
      const summary = await snapshot(sessionId, 'summary')
      assert.equal(summary.data.business.name, 'Tienda Luna')
      assert.equal(Number(summary.data.totals.sales), 1)
      assert.equal(Number(summary.data.totals.customers), 1)
      const customers = (await snapshot(sessionId, 'customers')).data
      assert.equal(customers.length, 1)
      assert.equal(customers[0].name, 'Ana Cliente')
      assert.equal(customers[0].phone, '•••• 12 34')
      assert.equal('notes' in customers[0], false)
      const sales = (await snapshot(sessionId, 'sales')).data
      assert.equal(sales.length, 1)
      assert.equal(Number(sales[0].total), 600)
      assert.equal(sales[0].items[0].category, 'Pantalones')
      for (const section of ['bales', 'inventory', 'expenses', 'cash', 'history']) {
        assert.ok(Array.isArray((await snapshot(sessionId, section)).data), section)
      }
      const serialized = JSON.stringify(await Promise.all(['summary', 'customers', 'sales', 'history'].map((section) => snapshot(sessionId, section))))
      assert.equal(serialized.includes('8888'), false, 'no se expone el teléfono completo')
      assert.equal(serialized.includes('Cliente ajeno'), false, 'no se mezclan otros negocios')
      assert.equal(serialized.includes('barrio X'), false, 'no se exponen notas de clientes')
      await assert.rejects(db.query("select public.admin_support_snapshot($1, 'profiles')", [sessionId]), /no válida/)
    })

    await t.test('el administrador no lee ni escribe tablas del negocio directamente', async () => {
      await login(admin)
      assert.equal((await rows('select id from public.customers where owner_id = $1', [owner])).length, 0)
      await assert.rejects(db.query("insert into public.customers(owner_id, name) values ($1, 'Intruso')", [owner]), /row-level security|acceso activo|permission|no pertenece/)
      await assert.rejects(db.query('select * from public.support_access_log'), /permission/)
      const listed = await rows('select * from public.admin_list_support_sessions($1)', [owner])
      assert.equal(listed.length, 1)
      assert.equal(listed[0].is_open, true)
      assert.ok(Number(listed[0].access_count) >= 10, 'cada consulta queda registrada')
    })

    await t.test('el negocio ve la revisión y el motivo, pero no quién la hizo', async () => {
      await login(owner)
      const seen = await rows('select reason, started_at, ended_at from public.support_sessions')
      assert.equal(seen.length, 1)
      assert.equal(seen[0].reason, 'El cliente reporta un saldo incorrecto')
      await assert.rejects(db.query('select admin_id from public.support_sessions'), /permission/)
      await assert.rejects(db.query("update public.support_sessions set reason = 'cambiado'"), /permission/)
      await login(other)
      assert.equal((await rows('select id from public.support_sessions')).length, 0)
      await assert.rejects(db.query('select * from public.admin_list_support_sessions($1)', [owner]), /administrador/)
      await assert.rejects(db.query('select public.admin_support_snapshot($1, $2)', [sessionId, 'summary']), /administrador/)
    })

    await t.test('una sesión cerrada o vencida ya no permite leer', async () => {
      await login(admin)
      await db.query('select public.admin_end_support_session($1)', [sessionId])
      await assert.rejects(snapshot(sessionId, 'summary'), /terminó/)
      await db.exec('reset role')
      const expired = await scalar(`insert into public.support_sessions(owner_id, admin_id, reason, started_at, expires_at)
        values ($1, $2, 'Sesión antigua de prueba', now() - interval '2 hours', now() - interval '90 minutes') returning id`, [owner, admin])
      await login(admin)
      await assert.rejects(snapshot(expired.id, 'summary'), /terminó/)
    })

    await t.test('la auditoría de soporte no se modifica ni se borra', async () => {
      await db.exec('reset role')
      await assert.rejects(db.query("update public.support_sessions set reason = 'Motivo reescrito por error'"), /no puede modificarse/)
      await assert.rejects(db.query('delete from public.support_sessions'), /no puede modificarse/)
      await assert.rejects(db.query('delete from public.support_access_log'), /no puede modificarse/)
      await assert.rejects(db.query("update public.support_access_log set section = 'cash'"), /no puede modificarse/)
    })

    await t.test('eliminar definitivamente un perfil no queda bloqueado por la auditoría', async () => {
      const lone = '44444444-4444-4444-8444-444444444444'
      await login(null)
      await db.query('insert into auth.users(id) values ($1)', [lone])
      await db.query("update public.profiles set access_status = 'active' where id = $1", [lone])
      await login(admin)
      const started = await scalar("select * from public.admin_start_support_session($1, 'Revisión antes del cierre')", [lone])
      await snapshot(started.session_id, 'summary')
      // Borrado desde la consola de servicio: sin identidad de usuario.
      await login(null)
      await db.query('delete from public.profiles where id = $1', [lone])
      assert.equal(Number((await scalar('select count(*) as count from public.support_sessions where owner_id = $1', [lone])).count), 0)
      assert.equal(Number((await scalar('select count(*) as count from public.support_access_log where owner_id = $1', [lone])).count), 0)
    })
  } finally {
    await db.close()
  }
})
