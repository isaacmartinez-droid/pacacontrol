import test from 'node:test'
import assert from 'node:assert/strict'
import { receiptWhatsappText, statementWhatsappText, summarizeStatement, whatsappPhone, whatsappUrl } from './accountStatement.js'

test('el estado de cuenta suma comprado, pagado y saldo', () => {
  const summary = summarizeStatement([
    { total: 300, paidAmount: 130, balance: 170 },
    { total: 200.5, paidAmount: 200.5, balance: 0 },
  ])
  assert.deepEqual(summary, { purchased: 500.5, paid: 330.5, balance: 170, pendingOrders: 1, orders: 2 })
  assert.deepEqual(summarizeStatement([]), { purchased: 0, paid: 0, balance: 0, pendingOrders: 0, orders: 0 })
})

test('el teléfono de 8 dígitos recibe el 505', () => {
  assert.equal(whatsappPhone('8888-1234'), '50588881234')
  assert.equal(whatsappPhone('+505 8888 1234'), '50588881234')
  assert.equal(whatsappPhone(''), '')
  assert.equal(whatsappPhone(null), '')
  assert.equal(whatsappUrl('', 'Hola'), 'https://wa.me/?text=Hola')
})

test('los textos de WhatsApp dicen cuánto debe sin centavos', () => {
  const text = statementWhatsappText({ customerName: 'Ana López', businessName: 'Variedades X', summary: { purchased: 500.5, paid: 330.5, balance: 170.2, pendingOrders: 1 } })
  assert.equal(text, 'Hola Ana, este es tu estado de cuenta en Variedades X: debes C$170 de 1 pedido. Has comprado C$501 y pagado C$331. ¡Gracias!')
  assert.match(statementWhatsappText({ customerName: '', businessName: '', summary: { purchased: 0, paid: 0, balance: 0, pendingOrders: 0 } }), /^Hola, .*estás al día/)
  assert.match(receiptWhatsappText({ customerName: 'Ana', businessName: 'Variedades X', sale: { dateLabel: '8 dic', total: 300, paidAmount: 100, balance: 200 } }), /total C\$300, pagaste C\$100 y quedan C\$200/)
})
