import test from 'node:test'
import assert from 'node:assert/strict'
import { planAlertBanners, rememberShown } from './alertBanners.js'

const debt = { id: 'debt:1', type: 'debt', revision: 'overdue-0', read: false }
const expiry = { id: 'expiry:1', type: 'expiry', revision: 'soon', read: false, urgent: true }
const delivery = { id: 'delivery:1', type: 'delivery', revision: 'pending', read: false }

test('una alerta nueva emerge una vez; al día siguiente ya no por ser vieja', () => {
  const first = planAlertBanners([delivery], {}, { today: '2026-12-07' })
  assert.deepEqual(first.eligible, [delivery])
  const shown = rememberShown(first.memory, [delivery.id], '2026-12-07')
  assert.deepEqual(planAlertBanners([delivery], shown, { today: '2026-12-07' }).eligible, [])
  assert.deepEqual(planAlertBanners([delivery], shown, { today: '2026-12-08' }).eligible, [])
})

test('lo urgente vuelve cada día, pero no dos veces el mismo día', () => {
  const memory = rememberShown(planAlertBanners([expiry], {}, { today: 'd1' }).memory, [expiry.id], 'd1')
  assert.deepEqual(planAlertBanners([expiry], memory, { today: 'd1' }).eligible, [])
  assert.deepEqual(planAlertBanners([expiry], memory, { today: 'd2' }).eligible, [expiry])
})

test('en Inicio no emerge lo que ya está en "Requiere tu atención"', () => {
  assert.deepEqual(planAlertBanners([debt, delivery, expiry], {}, { today: 'd1', onHome: true }).eligible, [expiry])
  assert.deepEqual(planAlertBanners([debt], {}, { today: 'd1' }).eligible, [debt])
})

test('lo leído no emerge y una alerta resuelta que vuelve cuenta como nueva', () => {
  assert.deepEqual(planAlertBanners([{ ...delivery, read: true }], {}, { today: 'd1' }).eligible, [])
  const seen = planAlertBanners([delivery], {}, { today: 'd1' }).memory
  const gone = planAlertBanners([], seen, { today: 'd2' }).memory
  assert.deepEqual(planAlertBanners([delivery], gone, { today: 'd3' }).eligible, [delivery])
})
