// Contacto de soporte y ventas de ControlShop (WhatsApp, Nicaragua).
export const SUPPORT_WHATSAPP_DISPLAY = '8201 8900'
const SUPPORT_WHATSAPP_NUMBER = '50582018900'
export const MONTHLY_PRICE_LABEL = 'C$750 al mes'

// Abre WhatsApp con un mensaje ya escrito. Sin número, abre el de soporte.
export function whatsappUrl(text = '', phone = SUPPORT_WHATSAPP_NUMBER) {
  const digits = normalizeWhatsappNumber(phone)
  const query = text ? `?text=${encodeURIComponent(text)}` : ''
  return `https://wa.me/${digits}${query}`
}

// Acepta "8888-8888", "+505 8888 8888" o "50588888888". Los números de 8
// dígitos se toman como de Nicaragua. Devuelve '' si no parece un teléfono.
export function normalizeWhatsappNumber(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  if (digits.length === 8) return `505${digits}`
  if (digits.length >= 10 && digits.length <= 15) return digits
  return ''
}
