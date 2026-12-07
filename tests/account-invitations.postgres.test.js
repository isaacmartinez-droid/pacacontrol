import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('invitaciones crean propietarios activos sin exponer privilegios administrativos', async (t) => {
  const db = new PGlite()
  const admin = '11111111-1111-4111-8111-111111111111'
  const customer = '22222222-2222-4222-8222-222222222222'
  const activated = '33333333-3333-4333-8333-333333333333'
  const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  const login = async (id, role = 'authenticated') => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ''])
    await db.exec('set role ' + role)
  }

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
    await db.query(`insert into auth.users(id, email) values
      ($1, 'admin.sistema@staging.supabase.co'), ($2, 'cliente.normal@staging.supabase.co')`, [admin, customer])
    await db.query("update public.profiles set access_status='active', service_plan='internal', account_role='admin' where id=$1", [admin])
    await db.query("update public.profiles set access_status='active' where id=$1", [customer])

    await t.test('un propietario normal no puede crear ni listar invitaciones', async () => {
      await login(customer)
      await assert.rejects(db.query(`select * from public.admin_create_account_invitation(
        'Tienda', 'Cliente', 'cliente.nuevo', null, null, 'pilot_free', 30, 7, '2026-09-11', '2026-09-11')`), /administrador/)
      await assert.rejects(db.exec('select * from public.admin_list_account_invitations()'), /administrador/)
      await assert.rejects(db.exec("select * from public.claim_account_invitation('digest', gen_random_uuid())"), /permission denied/)
    })

    let token
    let digest
    let attempt
    await t.test('el administrador recibe el secreto una vez y la base conserva solo su huella', async () => {
      await login(admin)
      const invitation = await scalar(`select * from public.admin_create_account_invitation(
        null, 'Ana Pérez', 'ana.perez', 'ana@example.com', '8888-8888',
        'paid_monthly', 0, 7, '2026-09-11', '2026-09-11')`)
      token = invitation.invitation_token
      assert.match(token, /^[A-Za-z0-9_-]{22}$/)
      await db.exec('reset role')
      const stored = await scalar('select code_digest, code_hint, status, business_name from public.account_invitations')
      digest = stored.code_digest
      assert.match(digest, /^[0-9a-f]{64}$/)
      assert.notEqual(stored.code_digest, token)
      assert.equal(stored.code_hint, token.slice(-8))
      assert.equal(stored.status, 'pending')
      assert.equal(stored.business_name, null)
      await login(admin)
      const listed = await scalar('select username, status from public.admin_list_account_invitations()')
      assert.deepEqual(listed, { username: 'ana.perez', status: 'pending' })
    })

    await t.test('service_role reclama una vez y completa una cuenta de negocio pendiente', async () => {
      await login(null, 'service_role')
      assert.equal((await scalar('select username from public.preview_account_invitation($1)', [digest])).username, 'ana.perez')
      const abandonedAttempt = '55555555-5555-4555-8555-555555555555'
      assert.equal((await scalar('select username from public.claim_account_invitation($1, $2)', [digest, abandonedAttempt])).username, 'ana.perez')
      await db.exec('reset role')
      await db.exec("update public.account_invitations set processing_started_at = now() - interval '16 minutes'")
      await login(null, 'service_role')
      assert.equal((await scalar('select username from public.preview_account_invitation($1)', [digest])).username, 'ana.perez')
      attempt = '44444444-4444-4444-8444-444444444444'
      const claimed = await scalar('select username, service_plan from public.claim_account_invitation($1, $2)', [digest, attempt])
      assert.deepEqual(claimed, { username: 'ana.perez', service_plan: 'paid_monthly' })
      assert.equal((await db.query('select * from public.claim_account_invitation($1, gen_random_uuid())', [digest])).rows.length, 0)

      await db.exec('reset role')
      await db.query("insert into auth.users(id, email, raw_user_meta_data) values ($1, 'ana.perez@staging.supabase.co', $2::jsonb)", [activated, JSON.stringify({ display_name: 'Ana Pérez' })])
      await login(null, 'service_role')
      assert.equal((await scalar('select public.complete_account_invitation_activation($1, $2) as completed', [attempt, activated])).completed, true)
      await db.exec('reset role')
      const profile = await scalar('select display_name, access_status, service_plan, account_role from public.profiles where id=$1', [activated])
      assert.deepEqual(profile, { display_name: 'Ana Pérez', access_status: 'active', service_plan: 'paid_monthly', account_role: 'owner' })
      const commercialTerm = await scalar('select plan_code, billing_status, currency_code, monthly_amount_cents, current_period_ends_at from public.account_commercial_terms where owner_id=$1', [activated])
      assert.deepEqual({
        plan_code: commercialTerm.plan_code,
        billing_status: commercialTerm.billing_status,
        currency_code: commercialTerm.currency_code,
        monthly_amount_cents: commercialTerm.monthly_amount_cents,
      }, { plan_code: 'standard_monthly', billing_status: 'active', currency_code: 'NIO', monthly_amount_cents: 75000 })
      assert.ok(commercialTerm.current_period_ends_at)
      const business = await scalar('select business_name, onboarding_status, onboarding_step from public.business_profiles where owner_id=$1', [activated])
      assert.deepEqual(business, { business_name: null, onboarding_status: 'pending', onboarding_step: 0 })
      assert.equal((await scalar('select status from public.account_invitations')).status, 'redeemed')
      assert.equal((await db.query('select * from public.preview_account_invitation($1)', [digest])).rows.length, 0)

      await db.exec('reset role')
      await db.query("update public.business_profiles set business_name='Variedades Sol' where owner_id=$1", [activated])
      assert.equal((await scalar('select display_name from public.profiles where id=$1', [activated])).display_name, 'Variedades Sol')
    })

    await t.test('una segunda activación no puede reclamar el mismo token', async () => {
      await login(null, 'service_role')
      assert.equal((await db.query('select * from public.claim_account_invitation($1, gen_random_uuid())', [digest])).rows.length, 0)
    })

    await t.test('los cobros manuales son idempotentes, renuevan el periodo y no se pueden editar', async () => {
      const paymentRequest = '66666666-6666-4666-8666-666666666666'
      const creditRequest = '77777777-7777-4777-8777-777777777777'
      const extensionRequest = '88888888-8888-4888-8888-888888888888'
      await login(customer)
      await assert.rejects(db.query(
        "select * from public.admin_confirm_account_payment($1, 'transfer', 'REC-001', null, $2, null)",
        [activated, paymentRequest],
      ), /administrador/)
      await assert.rejects(db.query('select * from public.admin_list_account_billing_entries($1)', [activated]), /administrador/)

      await login(admin)
      await db.exec('reset role')
      const before = await scalar('select current_period_ends_at from public.account_commercial_terms where owner_id = $1', [activated])
      await login(admin)
      const payment = await scalar(
        "select * from public.admin_confirm_account_payment($1, 'transfer', 'REC-001', 'Comprobante verificado', $2, null)",
        [activated, paymentRequest],
      )
      assert.equal(payment.pricing_plan_code, 'standard_monthly')
      assert.equal(payment.amount_cents, 75000)
      assert.equal(payment.currency_code, 'NIO')
      assert.ok(new Date(payment.covered_period_started_at).getTime() >= new Date(before.current_period_ends_at).getTime())
      assert.ok(new Date(payment.covered_period_ends_at).getTime() > new Date(payment.covered_period_started_at).getTime())

      const replay = await scalar(
        "select * from public.admin_confirm_account_payment($1, 'transfer', 'REC-001', 'Comprobante verificado', $2, null)",
        [activated, paymentRequest],
      )
      assert.equal(replay.entry_id, payment.entry_id)
      await db.exec('reset role')
      assert.equal(Number((await scalar("select count(*) as count from public.account_billing_entries where entry_type = 'payment_confirmed' and owner_id = $1", [activated])).count), 1)
      await login(admin)
      await assert.rejects(db.query(
        "select * from public.admin_confirm_account_payment($1, 'transfer', 'REC-001', null, $2, null)",
        [activated, '99999999-9999-4999-8999-999999999999'],
      ), /duplicate key|unique/)

      await db.exec('reset role')
      const profileAfterPayment = await scalar('select access_status, service_plan, next_payment_due_at from public.profiles where id = $1', [activated])
      await login(admin)
      assert.equal(profileAfterPayment.access_status, 'active')
      assert.equal(profileAfterPayment.service_plan, 'paid_monthly')
      assert.equal(new Date(profileAfterPayment.next_payment_due_at).getTime(), new Date(payment.covered_period_ends_at).getTime())

      const credit = await scalar(
        "select * from public.admin_apply_account_month_credit($1, 'Referido completo su primer periodo pagado', 'Credito aprobado', $2)",
        [activated, creditRequest],
      )
      assert.equal(credit.amount_cents, 75000)
      assert.ok(new Date(credit.covered_period_started_at).getTime() >= new Date(payment.covered_period_ends_at).getTime())

      const extension = await scalar(
        "select * from public.admin_extend_account_period($1, 3, 'Soporte por incidencia', null, $2)",
        [activated, extensionRequest],
      )
      assert.equal(extension.billing_status, 'active')
      assert.ok(new Date(extension.covered_period_ends_at).getTime() > new Date(credit.covered_period_ends_at).getTime())

      const entries = await db.query('select entry_type, amount_cents from public.admin_list_account_billing_entries($1)', [activated])
      assert.deepEqual(entries.rows.map((entry) => ({ entry_type: entry.entry_type, amount_cents: entry.amount_cents })), [
        { entry_type: 'period_extended', amount_cents: 0 },
        { entry_type: 'credit_applied', amount_cents: 75000 },
        { entry_type: 'payment_confirmed', amount_cents: 75000 },
      ])

      await db.exec('reset role')
      await assert.rejects(db.query('update public.account_billing_entries set internal_note = $2 where id = $1', [payment.entry_id, 'No permitido']), /inmutable/)
      await assert.rejects(db.query('delete from public.account_billing_entries where id = $1', [payment.entry_id]), /inmutable/)
    })

    await t.test('el ciclo comercial avisa una vez, concede gracia y suspende al terminarla', async () => {
      const dueAt = '2030-01-10T12:00:00.000Z'
      await db.exec('reset role')
      await db.query(`update public.account_commercial_terms
        set billing_status = 'active', trial_ends_at = null, grace_ends_at = null,
          current_period_started_at = $2::timestamptz - interval '1 month', current_period_ends_at = $2
        where owner_id = $1`, [activated, dueAt])
      await db.query("update public.profiles set access_status = 'active', suspension_reason = null where id = $1", [activated])
      await login(customer)
      await assert.rejects(db.query("select * from public.reconcile_commercial_account_lifecycle('2030-01-07T12:00:00.000Z')"), /permission denied/)

      await login(null, 'service_role')
      const reminder = await scalar("select * from public.reconcile_commercial_account_lifecycle('2030-01-07T12:00:00.000Z')")
      assert.equal(Number(reminder.notices_created), 1)
      await scalar("select * from public.reconcile_commercial_account_lifecycle('2030-01-07T12:30:00.000Z')")
      await db.exec('reset role')
      assert.equal(Number((await scalar("select count(*) as count from public.account_commercial_notices where owner_id=$1 and notice_type='payment_3_days'", [activated])).count), 1)

      await login(null, 'service_role')
      const grace = await scalar("select * from public.reconcile_commercial_account_lifecycle('2030-01-10T12:00:01.000Z')")
      assert.equal(Number(grace.grace_started), 1)
      await db.exec('reset role')
      assert.equal((await scalar('select billing_status from public.account_commercial_terms where owner_id=$1', [activated])).billing_status, 'grace')

      await login(null, 'service_role')
      const suspended = await scalar("select * from public.reconcile_commercial_account_lifecycle('2030-01-13T12:00:01.000Z')")
      assert.equal(Number(suspended.accounts_suspended), 1)
      await db.exec('reset role')
      assert.equal((await scalar('select access_status from public.profiles where id=$1', [activated])).access_status, 'suspended')
    })
  } finally {
    await db.close()
  }
})
