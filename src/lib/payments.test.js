import test from 'node:test'
import assert from 'node:assert/strict'
import { managuaToday, mapPaymentStatus, paymentHeadline, validatePaymentReport } from './payments.js'

test('managuaToday usa la hora de Nicaragua', () => {
  // 3:00 UTC del 9 es todavía el 8 en Managua (UTC-6).
  assert.equal(managuaToday(new Date('2026-12-09T03:00:00Z')), '2026-12-08')
})

test('validatePaymentReport revisa referencia y fecha', () => {
  const today = '2026-12-08'
  assert.match(validatePaymentReport({ reference: 'ab', paidOn: today }, today), /al menos 3/)
  assert.match(validatePaymentReport({ reference: 'x'.repeat(61), paidOn: today }, today), /muy larga/)
  assert.match(validatePaymentReport({ reference: 'ABC123', paidOn: '' }, today), /Elige la fecha/)
  assert.match(validatePaymentReport({ reference: 'ABC123', paidOn: '2026-12-09' }, today), /futura/)
  assert.match(validatePaymentReport({ reference: 'ABC123', paidOn: '2026-10-01' }, today), /60 días/)
  assert.equal(validatePaymentReport({ reference: ' ABC123 ', paidOn: '2026-10-09' }, today), '')
  assert.equal(validatePaymentReport({ reference: 'ABC123', paidOn: today }, today), '')
})

test('mapPaymentStatus tolera respuesta vacía y lee datos bancarios', () => {
  const empty = mapPaymentStatus(null)
  assert.equal(empty.canReport, false)
  assert.equal(empty.bank, null)
  const full = mapPaymentStatus({
    amount_cents: 75000, can_report: true, billing_status: 'grace',
    bank: { bank_name: 'Banco', account_holder: 'Titular', account_number: '123', account_currency: 'USD' },
    last_report: { id: 'r', status: 'rejected', review_note: 'No aparece', amount_cents: 75000 },
  })
  assert.equal(full.amountCents, 75000)
  assert.equal(full.bank.accountCurrency, 'USD')
  assert.equal(full.lastReport.reviewNote, 'No aparece')
})

test('paymentHeadline según el estado', () => {
  const base = mapPaymentStatus({})
  assert.equal(paymentHeadline({ ...base, lastReport: { status: 'pending' }, billingStatus: 'suspended' }), 'Estamos revisando tu pago')
  assert.equal(paymentHeadline({ ...base, billingStatus: 'suspended' }), 'Paga para volver a usar tu cuenta')
  assert.equal(paymentHeadline({ ...base, billingStatus: 'grace' }), 'Tu pago está vencido')
  assert.equal(paymentHeadline({ ...base, billingStatus: 'trial' }), 'Sigue después de tu prueba')
  assert.equal(paymentHeadline({ ...base, billingStatus: 'active', dueAt: '2027-01-01T00:00:00Z' }, Date.parse('2026-12-08')), 'Paga tu próximo mes')
})
