import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFollowUp, followUpMessage } from './followUp.js'

const now = Date.parse('2026-12-07T12:00:00Z')
const day = 24 * 60 * 60 * 1000
const iso = (offsetDays) => new Date(now + offsetDays * day).toISOString()

test('ordena a cada interesado en una sola etapa del embudo', () => {
  const invitations = [
    { invitation_id: 'i1', owner_name: 'Ana Pérez', username: 'ana.perez', contact_phone: '8888-1111', status: 'pending', created_at: iso(-1), expires_at: iso(6) },
    { invitation_id: 'i2', owner_name: 'Luis Ruiz', username: 'luis.ruiz', contact_phone: '', status: 'expired', created_at: iso(-10), expires_at: iso(-3) },
    { invitation_id: 'i3', owner_name: 'Marta Gómez', username: 'marta.gomez', contact_phone: '8888-3333', status: 'redeemed', created_at: iso(-5), expires_at: iso(2) },
    { invitation_id: 'i4', owner_name: 'Rosa Díaz', username: 'rosa.diaz', contact_phone: '8888-4444', status: 'redeemed', created_at: iso(-20), expires_at: iso(-13) },
    { invitation_id: 'i5', owner_name: 'Juan Soto', username: 'juan.soto', contact_phone: '8888-5555', status: 'redeemed', created_at: iso(-14), expires_at: iso(-7) },
  ]
  const accounts = [
    { userId: 'a3', email: 'marta.gomez@x.supabase.co', displayName: 'Tienda Marta', accessStatus: 'active', servicePlan: 'pilot_free', trialEndsAt: iso(10), salesCount: 0, createdAt: iso(-5) },
    { userId: 'a4', email: 'rosa.diaz@x.supabase.co', displayName: 'Rosa Modas', accessStatus: 'active', servicePlan: 'pilot_free', trialEndsAt: iso(-2), salesCount: 9, createdAt: iso(-20) },
    { userId: 'a5', email: 'juan.soto@x.supabase.co', displayName: 'Zapatos Juan', accessStatus: 'active', servicePlan: 'pilot_free', trialEndsAt: iso(2), salesCount: 4, createdAt: iso(-14) },
    { userId: 'a6', email: 'pago.mensual@x.supabase.co', displayName: 'Ya paga', accessStatus: 'active', servicePlan: 'paid_monthly', trialEndsAt: null, salesCount: 30, createdAt: iso(-60) },
    { userId: 'a7', email: 'cerrada.uno@x.supabase.co', displayName: 'Cerrada', accessStatus: 'closed', servicePlan: 'pilot_free', trialEndsAt: iso(-30), salesCount: 0, createdAt: iso(-60) },
  ]
  const groups = buildFollowUp(accounts, invitations, now)
  assert.deepEqual(groups.invited.map((item) => item.username), ['ana.perez'])
  assert.deepEqual(groups.expired.map((item) => item.username), ['luis.ruiz'])
  assert.deepEqual(groups.noSales.map((item) => item.username), ['marta.gomez'])
  assert.deepEqual(groups.trialEnding.map((item) => item.username), ['juan.soto'])
  assert.deepEqual(groups.trialEnded.map((item) => item.username), ['rosa.diaz'])
  assert.equal(groups.noSales[0].phone, '8888-3333')
  assert.equal(groups.noSales[0].name, 'Marta Gómez')
})

test('una invitación vencida no aparece si la persona ya tiene cuenta', () => {
  const groups = buildFollowUp(
    [{ userId: 'a1', email: 'ana.perez@x.supabase.co', displayName: 'Ana', accessStatus: 'active', servicePlan: 'paid_monthly', salesCount: 3, createdAt: iso(-3) }],
    [{ invitation_id: 'old', owner_name: 'Ana Pérez', username: 'ana.perez', status: 'expired', created_at: iso(-9), expires_at: iso(-2) }],
    now,
  )
  assert.equal(groups.expired.length, 0)
})

test('los mensajes usan el primer nombre, la fecha y el precio', () => {
  assert.match(followUpMessage('trialEnding', { name: 'Juan Soto', date: '9 dic' }), /^Hola, Juan\. .*9 dic.*C\$750 al mes/)
  assert.match(followUpMessage('expired', { name: '' }), /^Hola\. .*uno nuevo/)
})
