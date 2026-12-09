import { formatCurrency } from './currency.js'

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100

// Totales del estado de cuenta a partir de los pedidos del cliente.
export function summarizeStatement(sales = []) {
  const totals = sales.reduce((sum, sale) => ({
    purchased: sum.purchased + (Number(sale.total) || 0),
    paid: sum.paid + (Number(sale.paidAmount) || 0),
    balance: sum.balance + (Number(sale.balance) || 0),
    pendingOrders: sum.pendingOrders + ((Number(sale.balance) || 0) > 0 ? 1 : 0),
  }), { purchased: 0, paid: 0, balance: 0, pendingOrders: 0 })
  return { ...totals, purchased: round2(totals.purchased), paid: round2(totals.paid), balance: round2(totals.balance), orders: sales.length }
}

// Número para wa.me: solo dígitos; si tiene 8 dígitos (Nicaragua) se antepone 505.
export function whatsappPhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '')
  if (!digits) return ''
  return digits.length === 8 ? `505${digits}` : digits
}

export function whatsappUrl(phone, text) {
  return `https://wa.me/${whatsappPhone(phone)}?text=${encodeURIComponent(text)}`
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] || ''
const greeting = (name) => (firstName(name) ? `Hola ${firstName(name)}` : 'Hola')

export function statementWhatsappText({ customerName, businessName, summary }) {
  const where = businessName ? ` en ${businessName}` : ''
  const state = summary.balance > 0
    ? `debes ${formatCurrency(summary.balance)} de ${summary.pendingOrders} ${summary.pendingOrders === 1 ? 'pedido' : 'pedidos'}`
    : 'estás al día, no debes nada'
  return `${greeting(customerName)}, este es tu estado de cuenta${where}: ${state}. Has comprado ${formatCurrency(summary.purchased)} y pagado ${formatCurrency(summary.paid)}. ¡Gracias!`
}

export function receiptWhatsappText({ customerName, businessName, sale }) {
  const where = businessName ? ` de ${businessName}` : ''
  const state = sale.balance > 0 ? `pagaste ${formatCurrency(sale.paidAmount)} y quedan ${formatCurrency(sale.balance)} pendientes` : 'está pagado completo'
  return `${greeting(customerName)}, este es tu recibo${where} del ${sale.dateLabel}: total ${formatCurrency(sale.total)}, ${state}. ¡Gracias por tu compra!`
}
