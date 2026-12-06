import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { getSupabaseClient } from '../../src/lib/supabaseClient'
import { fromDateTimeInput, isInternalAccount, mapAccount } from './adminAccounts'

const AdminDataContext = createContext(null)

export function AdminDataProvider({ children }) {
  const [accounts, setAccounts] = useState([])
  const [commercialAccounts, setCommercialAccounts] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [commercialError, setCommercialError] = useState('')

  const reload = useCallback(async () => {
    setIsLoading(true)
    setError('')
    try {
      const client = getSupabaseClient()
      const [{ data, error: nextError }, commercialResult] = await Promise.all([
        client.rpc('admin_list_accounts'),
        client.rpc('admin_list_commercial_accounts'),
      ])
      if (nextError) throw nextError
      setAccounts((data ?? []).map(mapAccount))
      if (commercialResult.error) {
        // La consola sigue siendo útil mientras se despliega la migración
        // comercial. No ocultamos el error: Cobros explica cómo corregirlo.
        setCommercialAccounts([])
        setCommercialError(commercialResult.error.message || 'No pudimos cargar los datos comerciales.')
      } else {
        setCommercialAccounts((commercialResult.data ?? []).map(mapCommercialAccount))
        setCommercialError('')
      }
    } catch (nextError) {
      setError(nextError?.message || 'No pudimos cargar las cuentas.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  const listBillingEntries = useCallback(async (ownerId) => {
    const { data, error: nextError } = await getSupabaseClient().rpc('admin_list_account_billing_entries', { p_owner_id: ownerId })
    if (nextError) throw nextError
    return (data ?? []).map(mapBillingEntry)
  }, [])

  const confirmPayment = useCallback(async ({ ownerId, paymentMethod, paymentReference, internalNote, requestId }) => {
    const { data, error: nextError } = await getSupabaseClient().rpc('admin_confirm_account_payment', {
      p_owner_id: ownerId,
      p_payment_method: paymentMethod,
      p_payment_reference: paymentReference,
      p_internal_note: internalNote || null,
      p_request_id: requestId,
      p_received_at: null,
    })
    if (nextError) throw nextError
    await reload()
    return data?.[0]
  }, [reload])

  const applyCredit = useCallback(async ({ ownerId, reason, internalNote, requestId }) => {
    const { data, error: nextError } = await getSupabaseClient().rpc('admin_apply_account_month_credit', {
      p_owner_id: ownerId,
      p_credit_reason: reason,
      p_internal_note: internalNote || null,
      p_request_id: requestId,
    })
    if (nextError) throw nextError
    await reload()
    return data?.[0]
  }, [reload])

  const extendPeriod = useCallback(async ({ ownerId, days, reason, internalNote, requestId }) => {
    const { data, error: nextError } = await getSupabaseClient().rpc('admin_extend_account_period', {
      p_owner_id: ownerId,
      p_extension_days: Number(days),
      p_reason: reason,
      p_internal_note: internalNote || null,
      p_request_id: requestId,
    })
    if (nextError) throw nextError
    await reload()
    return data?.[0]
  }, [reload])

  useEffect(() => {
    reload()
  }, [reload])

  const updateAccount = useCallback(async (account, draft) => {
    const client = getSupabaseClient()
    let { data, error: nextError } = await client.rpc('admin_update_account', {
      p_user_id: account.userId,
      p_access_status: draft.accessStatus,
      p_service_plan: draft.servicePlan,
      p_account_role: draft.accountRole,
      p_suspension_reason: draft.suspensionReason || null,
      p_admin_notes: draft.adminNotes || null,
      p_trial_ends_at: fromDateTimeInput(draft.trialEndsAt),
      p_next_payment_due_at: fromDateTimeInput(draft.nextPaymentDueAt),
    })

    if (isLegacyAdminRpcError(nextError)) {
      ;({ data, error: nextError } = await client.rpc('admin_update_account', {
        p_user_id: account.userId,
        p_access_status: draft.accessStatus,
        p_service_plan: draft.servicePlan,
      }))
    }
    if (nextError) throw nextError

    const updated = mapAccount(data?.[0] ?? account)
    setAccounts((current) => current.map((item) => item.userId === updated.userId ? updated : item))
    return updated
  }, [])

  const value = useMemo(() => ({
    accounts,
    customerAccounts: accounts.filter((account) => !isInternalAccount(account)),
    internalAccounts: accounts.filter(isInternalAccount),
    commercialAccounts,
    commercialError,
    isLoading,
    error,
    reload,
    updateAccount,
    listBillingEntries,
    confirmPayment,
    applyCredit,
    extendPeriod,
  }), [accounts, applyCredit, commercialAccounts, commercialError, confirmPayment, error, extendPeriod, isLoading, listBillingEntries, reload, updateAccount])

  return <AdminDataContext.Provider value={value}>{children}</AdminDataContext.Provider>
}

function mapCommercialAccount(row) {
  return {
    ownerId: row.owner_id,
    displayName: row.display_name || 'Cuenta sin nombre',
    email: row.email || '',
    accessStatus: row.access_status,
    planCode: row.plan_code,
    billingStatus: row.billing_status,
    currencyCode: row.currency_code || 'NIO',
    monthlyAmountCents: Number(row.monthly_amount_cents || 0),
    trialEndsAt: row.trial_ends_at || null,
    currentPeriodEndsAt: row.current_period_ends_at || null,
    founderEndsAt: row.founder_ends_at || null,
    lastEntryType: row.last_entry_type || '',
    lastEntryAt: row.last_entry_at || null,
  }
}

function mapBillingEntry(row) {
  return {
    id: row.entry_id,
    type: row.entry_type,
    requestId: row.request_id,
    planCode: row.pricing_plan_code || '',
    amountCents: Number(row.amount_cents || 0),
    currencyCode: row.currency_code || 'NIO',
    paymentMethod: row.payment_method || '',
    paymentReference: row.payment_reference || '',
    receivedAt: row.received_at || null,
    effectiveAt: row.effective_at || null,
    periodStartsAt: row.covered_period_started_at || null,
    periodEndsAt: row.covered_period_ends_at || null,
    internalNote: row.internal_note || '',
    createdByName: row.created_by_name || '',
    createdAt: row.created_at || null,
  }
}

export function useAdminData() {
  const context = useContext(AdminDataContext)
  if (!context) throw new Error('useAdminData debe utilizarse dentro de AdminDataProvider.')
  return context
}

function isLegacyAdminRpcError(error) {
  if (!error) return false
  const message = String(error.message ?? '')
  return error.code === 'PGRST202'
    || message.includes('p_account_role')
    || message.includes('admin_update_account')
}
