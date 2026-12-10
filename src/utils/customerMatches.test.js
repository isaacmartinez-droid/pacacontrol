import test from 'node:test'
import assert from 'node:assert/strict'
import { findCustomerMatches, normalizeCustomerName, phoneKey } from './customerMatches.js'

const customers = [
  { id: '1', name: 'María López', phone: '8888-1234' },
  { id: '2', name: 'Ana Rodríguez 🛍️', phone: null },
  { id: '3', name: 'Otra Persona', phone: '+505 7777 0000' },
]

test('normaliza nombre y teléfono', () => {
  assert.equal(normalizeCustomerName('  MARIA   lópez '), 'maria lopez')
  assert.equal(phoneKey('+505 8888-1234'), '88881234')
  assert.equal(phoneKey('123'), '')
  // Incompleto mientras se escribe: '+505 8888 1' no debe parecerse a '5058-8881'.
  assert.equal(phoneKey('+505 8888 1'), '')
  assert.equal(phoneKey('5058-8881'), '50588881')
})

test('encuentra por nombre sin tildes ni mayúsculas, y por teléfono', () => {
  assert.deepEqual(findCustomerMatches(customers, { name: 'maria  LOPEZ', phone: '' }).map((c) => [c.id, c.reason]), [['1', 'name']])
  assert.deepEqual(findCustomerMatches(customers, { name: 'Nueva', phone: '50577770000' }).map((c) => [c.id, c.reason]), [['3', 'phone']])
  assert.deepEqual(findCustomerMatches(customers, { name: 'Ana Rodríguez 🛍️', phone: '' }).map((c) => c.id), ['2'])
})

test('el teléfono va primero y no repite clientes', () => {
  const result = findCustomerMatches(customers, { name: 'Otra Persona', phone: '8888 1234' })
  assert.deepEqual(result.map((c) => [c.id, c.reason]), [['1', 'phone'], ['3', 'name']])
  assert.deepEqual(findCustomerMatches(customers, { name: 'María López', phone: '88881234' }).map((c) => [c.id, c.reason]), [['1', 'phone']])
})

test('sin datos no avisa y nombres parecidos no cuentan', () => {
  assert.deepEqual(findCustomerMatches(customers, { name: '', phone: '' }), [])
  assert.deepEqual(findCustomerMatches(customers, { name: 'María', phone: '' }), [])
})
