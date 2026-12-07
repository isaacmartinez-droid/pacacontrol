import test from 'node:test'
import assert from 'node:assert/strict'
import { NETWORK_MESSAGE, SESSION_MESSAGE, friendlyErrorMessage } from './errorMessages.js'

const fallback = 'No fue posible guardar el gasto.'

test('traduce fallas de red y de sesión', () => {
  assert.equal(friendlyErrorMessage(new TypeError('Failed to fetch'), fallback), NETWORK_MESSAGE)
  assert.equal(friendlyErrorMessage({ message: 'TypeError: Failed to fetch' }, fallback), NETWORK_MESSAGE)
  assert.equal(friendlyErrorMessage({ message: 'Load failed' }, fallback), NETWORK_MESSAGE)
  assert.equal(friendlyErrorMessage({ message: 'JWT expired', code: 'PGRST303' }, fallback), SESSION_MESSAGE)
})

test('traduce errores de PostgreSQL por texto o código', () => {
  assert.match(friendlyErrorMessage({ message: 'numeric field overflow', code: '22003' }, fallback), /demasiado grande/)
  assert.match(friendlyErrorMessage({ message: 'value out of range', code: '' }, fallback), /demasiado grande/)
  assert.match(friendlyErrorMessage({ message: 'new row for relation "expenses" violates check constraint "x"', code: '23514' }, fallback), /no es válido/)
  assert.match(friendlyErrorMessage({ message: 'duplicate key value violates unique constraint', code: '23505' }, fallback), /ya existe/)
  assert.match(friendlyErrorMessage({ message: 'new row violates row-level security policy for table "sales"', code: '42501' }, fallback), /permiso/)
})

test('respeta los mensajes propios en español', () => {
  assert.equal(friendlyErrorMessage({ message: 'No tienes permisos de administrador.', code: '42501' }, fallback), 'No tienes permisos de administrador.')
  assert.equal(friendlyErrorMessage(new Error('La cantidad supera las piezas disponibles.'), fallback), 'La cantidad supera las piezas disponibles.')
  assert.equal(friendlyErrorMessage(new Error('Escribe el nombre del cliente'), fallback), 'Escribe el nombre del cliente')
})

test('oculta mensajes técnicos desconocidos detrás del mensaje de la pantalla', () => {
  assert.equal(friendlyErrorMessage({ message: 'Could not find the function public.x in the schema cache', code: 'PGRST202' }, fallback), fallback)
  assert.equal(friendlyErrorMessage({ message: 'JSON object requested, multiple (or no) rows returned' }, fallback), fallback)
  assert.equal(friendlyErrorMessage(null, fallback), fallback)
  assert.equal(friendlyErrorMessage({ message: '' }, fallback), fallback)
})
