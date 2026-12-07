import test from 'node:test'
import assert from 'node:assert/strict'
import { clearDrafts, DRAFT_MAX_AGE_MS, isPurchaseDraft, isSaleDraft, purchaseHasContent, readDraft, saleHasContent, writeDraft } from './formDrafts.js'

function fakeStorage() {
  const values = new Map()
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) }
}
const sale = (changes) => ({ items: [{ id: 'i', baleInventoryId: '', priceLines: [{ id: 'l' }] }], customerId: 'walk-in', fulfillmentMethod: 'pickup', ...changes })

test('el borrador vuelve solo para su cuenta y caduca', () => {
  const storage = fakeStorage()
  writeDraft('a', 'sale', { form: sale(), submittedAt: 5 }, { storage, now: 100 })
  assert.equal(readDraft('b', 'sale', isSaleDraft, { storage, now: 101 }), null)
  assert.equal(readDraft('a', 'sale', isSaleDraft, { storage, now: 101 }).submittedAt, 5)
  assert.equal(readDraft('a', 'sale', isSaleDraft, { storage, now: 100 + DRAFT_MAX_AGE_MS }), null)
  assert.equal(storage.values.size, 0)
})

test('un borrador dañado o de otra versión se descarta', () => {
  const storage = fakeStorage()
  for (const form of [null, {}, { items: [] }, { items: [{ id: 'i' }], customerId: 'walk-in' }]) {
    writeDraft('a', 'sale', { form }, { storage })
    assert.equal(readDraft('a', 'sale', isSaleDraft, { storage }), null)
  }
  assert.equal(isPurchaseDraft({ entries: [] }), false)
})

test('cerrar sesión borra los borradores de esa cuenta', () => {
  const storage = fakeStorage()
  writeDraft('a', 'sale', { form: sale() }, { storage })
  writeDraft('a', 'purchase', { form: {} }, { storage })
  writeDraft('b', 'sale', { form: sale() }, { storage })
  clearDrafts('a', { storage })
  assert.equal(storage.values.size, 1)
})

test('un formulario sin tocar no cuenta como borrador', () => {
  assert.equal(saleHasContent(sale()), false)
  assert.equal(saleHasContent(sale({ customerId: 'c' })), true)
  const purchase = { purchaseCost: '', otherExpenseItems: [], entries: [{ id: 'e', name: '', quantity: '' }] }
  assert.equal(purchaseHasContent(purchase), false)
  assert.equal(purchaseHasContent({ ...purchase, purchaseCost: '10' }), true)
})
