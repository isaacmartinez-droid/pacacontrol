import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

// PostgreSQL real en memoria: no conecta ni modifica ninguna base remota.
test('aviso de pago: confianza de 3 días, rechazo, aprobación y permisos', async () => {
  const db = new PGlite()
  const owner = '11111111-1111-4111-8111-111111111111'
  const other = '22222222-2222-4222-8222-222222222222'
  const admin = '33333333-3333-4333-8333-333333333333'
  const as = async (user) => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ''])
    await db.exec('set role authenticated')
  }
  const asSuper = () => db.exec('reset role')
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0]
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
  await db.query('insert into auth.users (id, email) values ($1, $4), ($2, $5), ($3, $6)', [owner, other, admin, 'a@x.test', 'b@x.test', 'c@x.test'])
  await db.exec("update public.profiles set access_status = 'active', service_plan = 'paid_monthly'")
  await db.query("update public.profiles set account_role = 'admin', service_plan = 'internal' where id = $1", [admin])
  // La cuenta venció y ya pasó su gracia: está suspendida por falta de pago.
  await db.query(`insert into public.account_commercial_terms (owner_id, plan_code, billing_status, currency_code, monthly_amount_cents, current_period_started_at, current_period_ends_at, grace_ends_at)
    values ($1, 'standard_monthly', 'suspended', 'NIO', 75000, now() - interval '35 days', now() - interval '5 days', now() - interval '2 days'),
           ($2, 'standard_monthly', 'active', 'NIO', 75000, now() - interval '5 days', now() + interval '25 days', null)`, [owner, other])
  await db.query("update public.profiles set access_status = 'suspended', suspension_reason = 'payment_overdue' where id = $1", [owner])
  const today = (await one("select (now() at time zone 'America/Managua')::date::text as d")).d

  // Sin datos bancarios no se puede avisar.
  await as(owner)
  let status = (await one('select public.get_my_payment_status() as s')).s
  assert.equal(status.blocked_reason, 'no_bank_details')
  assert.equal(status.amount_cents, 75000)
  await assert.rejects(db.query('select public.submit_payment_report($1, $2::date)', ['ABC123', today]), /datos para transferir/)

  // Un cliente no puede guardar datos bancarios ni ver avisos.
  await assert.rejects(db.query("select public.admin_save_payment_settings('Banco', 'Yo', '99999', 'NIO')"), /permisos de administrador/)
  await assert.rejects(db.query('select * from public.admin_list_payment_reports(null)'), /permisos de administrador/)

  await as(admin)
  await db.query("select public.admin_save_payment_settings('Banco Prueba', 'Titular', '0000-1111', 'NIO', 'Pon tu negocio')")

  // El cliente avisa: recibe 3 días y vuelve a entrar.
  await as(owner)
  status = (await one('select public.get_my_payment_status() as s')).s
  assert.equal(status.can_report, true)
  assert.equal(status.bank.account_number, '0000-1111')
  await assert.rejects(db.query('select public.submit_payment_report($1, $2::date)', ['ab', today]), /comprobante/)
  await assert.rejects(db.query("select public.submit_payment_report('ABC123', (current_date + 3))"), /fecha/)
  const first = (await one('select public.submit_payment_report($1, $2::date, $3) as r', ['ABC123', today, 'pago'])).r
  assert.equal(first.trust_granted, true)
  await asSuper()
  let account = await one('select p.access_status, t.billing_status from public.profiles p join public.account_commercial_terms t on t.owner_id = p.id where p.id = $1', [owner])
  assert.deepEqual(account, { access_status: 'active', billing_status: 'grace' })

  // Un solo aviso pendiente; otro usuario no ve el aviso ajeno.
  await as(owner)
  await assert.rejects(db.query('select public.submit_payment_report($1, $2::date)', ['OTRO999', today]), /Ya enviaste/)
  await as(other)
  assert.equal((await db.query('select * from public.account_payment_reports')).rows.length, 0)
  await assert.rejects(db.query('select public.admin_approve_payment_report($1, gen_random_uuid())', [first.report_id]), /permisos de administrador/)

  // Rechazo: la cuenta vuelve a suspenderse.
  await as(admin)
  await assert.rejects(db.query('select public.admin_reject_payment_report($1, $2)', [first.report_id, 'x']), /motivo/)
  await db.query('select public.admin_reject_payment_report($1, $2)', [first.report_id, 'No aparece en el banco'])
  await asSuper()
  account = await one('select p.access_status, t.billing_status from public.profiles p join public.account_commercial_terms t on t.owner_id = p.id where p.id = $1', [owner])
  assert.deepEqual(account, { access_status: 'suspended', billing_status: 'suspended' })

  // El rechazo deja un aviso para el cliente.
  const notices = async () => (await db.query('select notice_type from public.account_commercial_notices where owner_id = $1 and dismissed_at is null order by notice_type', [owner])).rows.map((r) => r.notice_type)
  await db.query("insert into public.account_commercial_notices (owner_id, notice_type, due_at) values ($1, 'payment_3_days', now() - interval '8 days')", [owner])
  assert.deepEqual(await notices(), ['payment_3_days', 'payment_rejected'])

  // Segundo aviso tras un rechazo: sin confianza. El cliente ve el motivo.
  await as(owner)
  status = (await one('select public.get_my_payment_status() as s')).s
  assert.equal(status.last_report.review_note, 'No aparece en el banco')
  const second = (await one('select public.submit_payment_report($1, $2::date) as r', ['DEF456', today])).r
  assert.equal(second.trust_granted, false)
  await asSuper()
  assert.deepEqual(await notices(), ['payment_3_days'], 'el nuevo aviso cierra el de rechazo')

  // Aprobación: pago en el libro, cuenta activa con un mes nuevo. Repetir no duplica.
  await as(admin)
  const pending = (await db.query("select * from public.admin_list_payment_reports('pending')")).rows
  assert.equal(pending.length, 1)
  assert.equal(pending[0].email, 'a@x.test')
  await db.query('select public.admin_approve_payment_report($1, gen_random_uuid())', [second.report_id])
  await db.query('select public.admin_approve_payment_report($1, gen_random_uuid())', [second.report_id])
  await asSuper()
  account = await one(`select p.access_status, t.billing_status, t.current_period_ends_at > now() + interval '27 days' as new_month,
    (select count(*)::int from public.account_billing_entries e where e.owner_id = p.id and e.entry_type = 'payment_confirmed') as payments
    from public.profiles p join public.account_commercial_terms t on t.owner_id = p.id where p.id = $1`, [owner])
  assert.deepEqual(account, { access_status: 'active', billing_status: 'active', new_month: true, payments: 1 })
  assert.deepEqual(await notices(), ['payment_confirmed'], 'el pago borra recordatorios viejos y avisa la confirmación')
  const confirmed = await one("select id, due_at > now() + interval '27 days' as ok from public.account_commercial_notices where owner_id = $1 and notice_type = 'payment_confirmed'", [owner])
  assert.equal(confirmed.ok, true, 'el aviso trae la fecha del nuevo mes')

  // Solo el dueño puede cerrar su aviso.
  await as(other)
  await db.query('select public.dismiss_commercial_notice($1)', [confirmed.id])
  await asSuper()
  assert.deepEqual(await notices(), ['payment_confirmed'])
  await as(owner)
  await db.query('select public.dismiss_commercial_notice($1)', [confirmed.id])
  await asSuper()
  assert.deepEqual(await notices(), [])

  // Una referencia ya aprobada no se puede volver a usar.
  await as(owner)
  await assert.rejects(db.query('select public.submit_payment_report($1, $2::date)', ['def456', today]), /ya fue usado/)

  // Quien no inició sesión no puede nada.
  await db.exec('reset role; set role anon')
  await assert.rejects(db.query('select public.get_my_payment_status()'), /permission denied/)
  await assert.rejects(db.query("select public.submit_payment_report('ABC', current_date)"), /permission denied/)
})
