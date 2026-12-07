import { useMemo } from 'react'
import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import { fetchBusinessTemplates, fetchLatestPurchase, fetchSales, settingsBody } from '../lib/apiResources'
import { businessOnboardingSubmission, onboardingDraftForStorage } from '../utils/businessOnboarding'
import { lastRecordedOperations, recordedCategories } from '../utils/recordedPreferences'
import { useApiQuery } from './useApiQuery'
import { useApiWrite } from './useApiWrite'
import { useInventoryData } from './useInventoryData'

const EMPTY = []

// ---- Plantillas de negocio ----

function useContextTemplates() {
  const { data } = usePacaData()
  return { templates: data.businessTemplates, isLoading: false }
}

function useApiTemplates() {
  const query = useApiQuery('businessTemplates', {}, fetchBusinessTemplates)
  return { templates: query.data ?? EMPTY, isLoading: query.isLoading, error: query.data ? '' : query.error?.message, refetch: query.refetch }
}

export const useBusinessTemplates = isApiConfigured ? useApiTemplates : useContextTemplates

// ---- Datos de Preferencias: categorías propias y últimos valores usados ----

function useContextPreferences() {
  const { data, isLoading } = usePacaData()
  return {
    isReady: true,
    isLoading,
    categories: useMemo(() => recordedCategories(data), [data.categories, data.bales, data.baleInventory]),
    last: useMemo(() => lastRecordedOperations(data), [data.sales, data.bales]),
  }
}

// Los últimos valores salen de las 100 ventas más recientes.
function useApiPreferences() {
  const { categories, baleInventory, isReady, error, refetch } = useInventoryData()
  const sales = useApiQuery('recentSales', {}, (api) => fetchSales(api, { count: 100 }))
  const purchase = useApiQuery('latestPurchase', {}, fetchLatestPurchase)
  return {
    isReady,
    isLoading: false,
    error,
    refetch,
    categories: useMemo(() => recordedCategories({ categories, baleInventory, bales: [] }), [categories, baleInventory]),
    last: useMemo(() => lastRecordedOperations({ sales: sales.data?.items ?? [], bales: purchase.data ? [purchase.data] : [] }), [sales.data, purchase.data]),
  }
}

export const usePreferencesData = isApiConfigured ? useApiPreferences : useContextPreferences

// ---- Guardar configuración ----

function useContextSetup() {
  const { saveBusinessSettings, saveCategoryPrices, createCategory, saveBusinessProfile, saveBusinessOnboardingDraft, completeBusinessOnboarding } = usePacaData()
  return { saveBusinessSettings, saveCategoryPrices, createCategory, saveBusinessProfile, saveBusinessOnboardingDraft, completeBusinessOnboarding }
}

function useApiSetup() {
  const write = useApiWrite()
  return useMemo(() => ({
    saveBusinessSettings: (settings) => write('PUT', '/v1/settings', settingsBody(settings)),
    saveCategoryPrices: (rules) => write('PUT', '/v1/categories/prices', {
      rules: rules.map((rule) => ({ categoryId: rule.categoryId, economicPrice: String(rule.economicPrice || 0), standardPrice: String(rule.standardPrice || 0), premiumPrice: String(rule.premiumPrice || 0) })),
    }),
    createCategory: (name) => write('POST', '/v1/categories', { name: name.trim().replace(/\s+/g, ' ') }),
    saveBusinessProfile: ({ businessName, activityDescription, vocabulary }) => write('PUT', '/v1/business-profile', { businessName, activityDescription, vocabulary }),
    saveBusinessOnboardingDraft: (step, draft) => write('PUT', '/v1/onboarding/draft', { step, draft: onboardingDraftForStorage(draft) }),
    completeBusinessOnboarding: (draft) => write('POST', '/v1/onboarding/complete', businessOnboardingSubmission(draft)),
  }), [write])
}

export const useBusinessSetup = isApiConfigured ? useApiSetup : useContextSetup
