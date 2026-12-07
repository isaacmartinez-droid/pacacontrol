// Borradores de formularios largos en este dispositivo, separados por cuenta.
// Pueden incluir el nombre y teléfono de un cliente nuevo: caducan a las 12
// horas y se borran al cerrar sesión desde el botón.
const PREFIX = 'pacacontrol:draft:v1:'
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000

const keyFor = (userId, name) => `${PREFIX}${userId}:${name}`
const defaultStorage = () => {
  try { return globalThis.localStorage ?? null } catch { return null }
}

export function readDraft(userId, name, isValid, { storage = defaultStorage(), now = Date.now() } = {}) {
  if (!userId || !storage) return null
  try {
    const draft = JSON.parse(storage.getItem(keyFor(userId, name)))
    if (draft && now - draft.savedAt < DRAFT_MAX_AGE_MS && isValid(draft.form)) return draft
  } catch { /* Borrador dañado: se descarta. */ }
  removeDraft(userId, name, { storage })
  return null
}

// submittedAt indica que se envió sin recibir respuesta: pudo haberse guardado.
export function writeDraft(userId, name, { form, submittedAt = 0, request }, { storage = defaultStorage(), now = Date.now() } = {}) {
  if (!userId || !storage) return
  try { storage.setItem(keyFor(userId, name), JSON.stringify({ form, submittedAt, request, savedAt: now })) } catch { /* Sin espacio o almacenamiento bloqueado. */ }
}

export function removeDraft(userId, name, { storage = defaultStorage() } = {}) {
  try { storage?.removeItem(keyFor(userId, name)) } catch { /* Almacenamiento bloqueado. */ }
}

export function clearDrafts(userId, { storage = defaultStorage() } = {}) {
  if (!userId) return
  for (const name of ['sale', 'purchase']) removeDraft(userId, name, { storage })
}

const isList = (value) => Array.isArray(value) && value.length > 0 && value.every((item) => item && typeof item === 'object' && item.id)

export function isSaleDraft(form) {
  return Boolean(form) && isList(form.items) && form.items.every((item) => isList(item.priceLines)) && typeof form.customerId === 'string'
}

export function saleHasContent(form) {
  return form.items.length > 1 || form.items.some((item) => item.baleInventoryId || item.variantId) || form.customerId !== 'walk-in' || form.fulfillmentMethod === 'delivery'
}

export function isPurchaseDraft(form) {
  return Boolean(form) && isList(form.entries) && Array.isArray(form.otherExpenseItems) && typeof form.purchaseDate === 'string'
}

export function purchaseHasContent(form) {
  return Boolean(form.purchaseCost) || form.otherExpenseItems.length > 0 || form.entries.length > 1 || form.entries.some((entry) => entry.name || entry.quantity)
}
