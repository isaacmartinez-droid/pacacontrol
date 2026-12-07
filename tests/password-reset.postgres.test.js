import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('enlaces de nueva contraseña: un solo uso, solo administradores y sin guardar el secreto', async (t) => {
  const db = new PGlite()
  const admin = '11111111-1111-4111-8111-111111111111'
  const owner = '22222222-2222-4222-8222-222222222222'
  const otherAdmin = '33333333-3333-4333-8333-333333333333'
  const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0]
  const login = async (id, role = 'authenticated') => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ''])
    await db.exec('set role ' + role)
  }
  const digestOf = async (token) => (await scalar("select encode(sha256(convert_to($1, 'UTF8')), 'hex') as d", [token])).d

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
      ($1, 'admin.sistema@staging.supabase.co'), ($2, 'ana.perez@staging.supabase.co'),
      ($3, 'otro.admin@staging.supabase.co')`, [admin, owner, otherAdmin])
    await db.query("update public.profiles set access_status='active', service_plan='internal', account_role='admin' where id in ($1, $2)", [admin, otherAdmin])
    await db.query("update public.profiles set access_status='active', service_plan='paid_monthly', account_role='owner' where id=$1", [owner])

    await t.test('un propietario no puede crear enlaces ni usar las RPC del backend', async () => {
      await login(owner)
      await assert.rejects(db.query('select * from public.admin_create_password_reset_link($1, 24)', [owner]), /administrador/)
      await assert.rejects(db.query("select * from public.claim_password_reset('x', gen_random_uuid())"), /permission denied/)
      await assert.rejects(db.query("select * from public.preview_password_reset('x')"), /permission denied/)
      await login(null, 'anon')
      await assert.rejects(db.query('select * from public.admin_create_password_reset_link($1, 24)', [owner]), /permission denied/)
      await assert.rejects(db.query('select * from public.password_reset_links'), /permission denied/)
    })

    await t.test('no se restablecen cuentas administrativas ni vigencias fuera de rango', async () => {
      await login(admin)
      await assert.rejects(db.query('select * from public.admin_create_password_reset_link($1, 24)', [otherAdmin]), /administrativas/)
      await assert.rejects(db.query('select * from public.admin_create_password_reset_link($1, 0)', [owner]), /1 y 72/)
      await assert.rejects(db.query('select * from public.admin_create_password_reset_link($1, 73)', [owner]), /1 y 72/)
      await assert.rejects(db.query('select * from public.admin_create_password_reset_link(gen_random_uuid(), 24)'), /no existe/)
    })

    let firstToken
    let token
    await t.test('crear un enlace nuevo revoca el anterior y solo guarda la huella', async () => {
      await login(admin)
      firstToken = (await scalar('select * from public.admin_create_password_reset_link($1, 24)', [owner])).reset_token
      const created = await scalar('select * from public.admin_create_password_reset_link($1, 24)', [owner])
      token = created.reset_token
      assert.match(token, /^[A-Za-z0-9_-]{22}$/)
      assert.equal(created.username, 'ana.perez')
      await db.exec('reset role')
      const rows = (await db.query('select code_digest, code_hint, status from public.password_reset_links order by created_at, status')).rows
      assert.equal(rows.length, 2)
      assert.deepEqual(rows.map((row) => row.status).sort(), ['pending', 'revoked'])
      assert.ok(rows.every((row) => row.code_digest !== token && row.code_digest !== firstToken))
      const events = (await db.query("select action from public.admin_account_events where target_user_id=$1 and action='password_reset_link_created'", [owner])).rows
      assert.equal(events.length, 2)
    })

    await t.test('el enlace revocado ya no sirve y el vigente se usa una sola vez', async () => {
      await login(null, 'service_role')
      assert.equal((await db.query('select * from public.preview_password_reset($1)', [await digestOf(firstToken)])).rows.length, 0)
      const digest = await digestOf(token)
      const preview = await scalar('select username from public.preview_password_reset($1)', [digest])
      assert.equal(preview.username, 'ana.perez')

      const abandoned = '55555555-5555-4555-8555-555555555555'
      assert.equal((await scalar('select user_id from public.claim_password_reset($1, $2)', [digest, abandoned])).user_id, owner)
      assert.equal((await db.query('select * from public.claim_password_reset($1, gen_random_uuid())', [digest])).rows.length, 0)
      assert.equal(await scalar('select public.release_password_reset($1) as released', [abandoned]).then((row) => row.released), true)

      const attempt = '44444444-4444-4444-8444-444444444444'
      const claimed = await scalar('select user_id, username from public.claim_password_reset($1, $2)', [digest, attempt])
      assert.deepEqual(claimed, { user_id: owner, username: 'ana.perez' })
      assert.equal((await scalar('select public.complete_password_reset($1) as done', [attempt])).done, true)
      assert.equal((await db.query('select * from public.preview_password_reset($1)', [digest])).rows.length, 0)
      assert.equal((await db.query('select * from public.claim_password_reset($1, gen_random_uuid())', [digest])).rows.length, 0)
      await assert.rejects(db.query('select public.complete_password_reset($1)', [attempt]), /ya no está disponible/)

      await db.exec('reset role')
      assert.equal((await scalar("select count(*)::int as n from public.password_reset_links where status='used' and used_at is not null")).n, 1)
      assert.equal((await scalar("select count(*)::int as n from public.admin_account_events where target_user_id=$1 and action='password_reset_completed'", [owner])).n, 1)
    })

    await t.test('un enlace vencido no se puede ver ni reclamar', async () => {
      await login(admin)
      const expiring = (await scalar('select * from public.admin_create_password_reset_link($1, 1)', [owner])).reset_token
      await db.exec('reset role')
      await db.exec("update public.password_reset_links set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' where status = 'pending'")
      await login(null, 'service_role')
      const digest = await digestOf(expiring)
      assert.equal((await db.query('select * from public.preview_password_reset($1)', [digest])).rows.length, 0)
      assert.equal((await db.query('select * from public.claim_password_reset($1, gen_random_uuid())', [digest])).rows.length, 0)
    })

    await t.test('las cuentas cerradas no reciben enlaces', async () => {
      await db.exec('reset role')
      await db.query("update public.profiles set access_status='closed' where id=$1", [owner])
      await login(admin)
      await assert.rejects(db.query('select * from public.admin_create_password_reset_link($1, 24)', [owner]), /cerrada/)
    })
  } finally {
    await db.close()
  }
})
