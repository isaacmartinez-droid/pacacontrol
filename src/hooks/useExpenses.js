import { usePacaData } from '../context/PacaDataContext'
import { isApiConfigured } from '../lib/api'
import { expenseBody, fetchExpenses, fetchExpenseSummary, fetchMore, PAGE_SIZE } from '../lib/apiResources'
import { getBusinessDateKey } from '../utils/dashboardFinancials'
import { summarizeExpenses } from '../utils/expensePlanning'
import { useApiQuery } from './useApiQuery'
import { useApiWrite } from './useApiWrite'

const loadExpenses = (api, filters, current) => fetchExpenses(api, { ...filters, count: Math.max(PAGE_SIZE, current?.items.length ?? 0) })

// Gastos, metas y totales de un mes, con sus acciones.
function useContextExpenses(month) {
  const { data, createExpense, updateExpense, saveMonthlyExpense, setMonthlyExpenseActive, isLoading } = usePacaData()
  const { movements, spent, reserve } = summarizeExpenses(data.expenses, data.monthlyExpenses, month)
  const salesProfit = data.sales.filter((sale) => getBusinessDateKey(sale.soldAt).slice(0, 7) === month)
    .reduce((sum, sale) => sum + sale.estimatedProfit, 0)
  return {
    isReady: true,
    isLoading,
    summary: { spent, reserve, netResult: salesProfit - spent, movementCount: movements.length },
    movements,
    monthlyExpenses: data.monthlyExpenses,
    list: {},
    createExpense,
    updateExpense,
    saveMonthlyExpense,
    setMonthlyExpenseActive: (item, isActive) => setMonthlyExpenseActive(item.id, isActive),
  }
}

function useApiExpenses(month) {
  const summary = useApiQuery('expenseSummary', { month }, fetchExpenseSummary, { keepPrevious: true })
  const list = useApiQuery('expenses', { month }, loadExpenses)
  const writeExpense = useApiWrite()
  const writeGoal = useApiWrite()
  const monthlyExpenses = summary.data?.monthlyExpenses ?? []
  const goalBody = ({ concept, category, monthlyAmount, isActive }) => ({ concept: concept.trim(), category, monthlyAmount: String(monthlyAmount), isActive })
  const updateGoal = (item) => writeGoal('PUT', `/v1/monthly-expenses/${encodeURIComponent(item.id)}`, goalBody(item))
  return {
    isReady: Boolean(summary.data),
    isLoading: false,
    error: summary.error ?? list.error,
    refetch: () => Promise.all([summary.refetch(), list.refetch()]),
    summary: summary.data,
    movements: list.data?.items ?? [],
    isLoadingMovements: list.isLoading,
    monthlyExpenses,
    list: {
      hasMore: Boolean(list.data?.nextCursor),
      isFetching: list.isFetching,
      loadMore: () => list.loadWith((api, filters, current) => fetchMore(fetchExpenses, api, filters, current)),
    },
    createExpense: (values) => writeExpense('POST', '/v1/expenses', expenseBody(values)),
    updateExpense: (id, values) => writeExpense('PUT', `/v1/expenses/${encodeURIComponent(id)}`, expenseBody(values)),
    // Editar una meta pausada no la reactiva.
    saveMonthlyExpense: (goal) => goal.id
      ? updateGoal({ ...goal, isActive: monthlyExpenses.find((item) => item.id === goal.id)?.isActive ?? true })
      : writeGoal('POST', '/v1/monthly-expenses', goalBody({ ...goal, isActive: true })),
    setMonthlyExpenseActive: (item, isActive) => updateGoal({ ...item, isActive }),
  }
}

export const useExpenses = isApiConfigured ? useApiExpenses : useContextExpenses
