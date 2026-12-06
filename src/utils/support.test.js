import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeWhatsappNumber, whatsappUrl } from './support.js'

test('arma enlaces de WhatsApp con números de Nicaragua y mensaje escrito', () => {
  assert.equal(normalizeWhatsappNumber('8888-8888'), '50588888888')
  assert.equal(normalizeWhatsappNumber('+505 8888 8888'), '50588888888')
  assert.equal(normalizeWhatsappNumber('123'), '')
  assert.equal(whatsappUrl(), 'https://wa.me/50582018900')
  assert.equal(whatsappUrl('Hola, ¿cómo pago?'), 'https://wa.me/50582018900?text=Hola%2C%20%C2%BFc%C3%B3mo%20pago%3F')
  assert.equal(whatsappUrl('Hola', '8777 6666'), 'https://wa.me/50587776666?text=Hola')
})
