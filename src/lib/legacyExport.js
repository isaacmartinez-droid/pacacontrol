import { createClient } from '@supabase/supabase-js'

// Base de la versión anterior (sin acceso de dueño). La clave es pública: ya estaba
// publicada en la app anterior y solo permite ver los datos de quien inicia sesión.
export const LEGACY_PROJECT_HOST = 'nqwnvxjnkprwwkxtczgm.supabase.co'
const LEGACY_PUBLISHABLE_KEY = 'sb_publishable_i4uaMJgB-vvGndgRBH8XxQ_8qIlzOmc'

export const LEGACY_TABLES = [
  'profiles', 'business_profiles', 'business_settings', 'categories', 'customers',
  'bales', 'bale_inventory', 'bale_other_expense_items', 'damaged_products',
  'sales', 'sale_items', 'sale_item_allocations', 'sale_additional_payments',
  'expenses', 'monthly_expense_commitments', 'cash_reconciliations', 'business_history',
]

export function legacyLoginEmail(username) {
  const value = username.trim().toLowerCase()
  return value.includes('@') ? value : `${value}@${LEGACY_PROJECT_HOST}`
}

async function fetchAll(client, table) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client.from(table).select('*').range(from, from + 999)
    if (error) {
      // Una tabla que no existía en la versión anterior no impide el respaldo.
      if (error.code === '42P01' || error.code === 'PGRST205') return null
      throw error
    }
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

export async function exportLegacyData({ username, password }, onProgress = () => {}) {
  const client = createClient(`https://${LEGACY_PROJECT_HOST}`, LEGACY_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, storageKey: 'controlshop-legacy-export' },
  })
  const { data: auth, error } = await client.auth.signInWithPassword({ email: legacyLoginEmail(username), password })
  if (error) throw error
  try {
    const tables = {}
    for (const [index, table] of LEGACY_TABLES.entries()) {
      onProgress({ table, index, total: LEGACY_TABLES.length })
      const rows = await fetchAll(client, table)
      if (rows) tables[table] = rows
    }
    return {
      format: 'controlshop-legacy-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      source: LEGACY_PROJECT_HOST,
      legacyUserId: auth.user.id,
      legacyEmail: auth.user.email,
      tables,
    }
  } finally {
    await client.auth.signOut().catch(() => {})
  }
}
