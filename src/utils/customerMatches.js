// Clientes ya registrados que podrían ser la misma persona: mismo nombre
// (sin importar mayúsculas, tildes ni espacios) o mismo teléfono.
// No bloquea: dos personas pueden llamarse igual.

export function normalizeCustomerName(value) {
  return String(value ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es').replace(/\s+/g, ' ').trim()
}

// Número de Nicaragua de 8 dígitos, con o sin 505 delante: "+505 8888-1234" y
// "88881234" son el mismo. Mientras se escribe (incompleto) no hay clave, para
// no avisar por error con otra persona.
export function phoneKey(value) {
  const raw = String(value ?? '').trim()
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('505')) return digits.slice(3)
  // Con "+" se está escribiendo el código de país: solo vale el número completo.
  if (raw.startsWith('+')) return ''
  return digits.length === 8 ? digits : ''
}

export function findCustomerMatches(customers, { name, phone }, limit = 3) {
  const wantedName = normalizeCustomerName(name)
  const wantedPhone = phoneKey(phone)
  if (!wantedName && !wantedPhone) return []
  const matches = []
  const seen = new Set()
  for (const customer of customers ?? []) {
    if (!customer?.id || seen.has(customer.id)) continue
    const sameName = wantedName && normalizeCustomerName(customer.name) === wantedName
    const samePhone = wantedPhone && phoneKey(customer.phone) === wantedPhone
    if (sameName || samePhone) {
      seen.add(customer.id)
      matches.push({ ...customer, reason: samePhone ? 'phone' : 'name' })
    }
  }
  // Primero el teléfono: es la señal más fuerte.
  return matches.sort((a, b) => (a.reason === 'phone' ? 0 : 1) - (b.reason === 'phone' ? 0 : 1)).slice(0, limit)
}
