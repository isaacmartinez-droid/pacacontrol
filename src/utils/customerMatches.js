// Clientes ya registrados que podrían ser la misma persona: mismo nombre
// (sin importar mayúsculas, tildes ni espacios) o mismo teléfono.
// No bloquea: dos personas pueden llamarse igual.

export function normalizeCustomerName(value) {
  return String(value ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es').replace(/\s+/g, ' ').trim()
}

// Compara los últimos 8 dígitos: "+505 8888-1234" y "88881234" son el mismo.
export function phoneKey(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.length >= 7 ? digits.slice(-8) : ''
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
