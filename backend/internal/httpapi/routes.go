package httpapi

import "net/http"

// registerRoutes declara todas las rutas autenticadas /v1. Cada grupo agrega
// sus líneas en su bloque para que varias personas puedan trabajar a la vez.
func (s *Server) registerRoutes(mux *http.ServeMux) {
	// Cuenta (no exige access_status activo).
	mux.HandleFunc("GET /v1/me", s.getMe)
	mux.HandleFunc("POST /v1/me/legal-acceptance", s.acceptLegalTerms)
	mux.HandleFunc("GET /v1/business-templates", s.listBusinessTemplates)

	// Dashboard y reportes.
	mux.HandleFunc("GET /v1/dashboard", s.getDashboard)

	// Listas y detalles.
	mux.HandleFunc("GET /v1/settings", s.getSettings)
	mux.HandleFunc("GET /v1/sales", s.listSales)
	mux.HandleFunc("GET /v1/sales/{id}", s.getSale)
	mux.HandleFunc("GET /v1/customers", s.listCustomers)
	mux.HandleFunc("GET /v1/customers/{id}", s.getCustomer)
	mux.HandleFunc("GET /v1/purchases", s.listPurchases)
	mux.HandleFunc("GET /v1/purchases/options", s.listPurchaseOptions)
	mux.HandleFunc("GET /v1/purchases/{id}", s.getPurchase)
	mux.HandleFunc("GET /v1/inventory", s.getInventory)
	mux.HandleFunc("GET /v1/expenses", s.listExpenses)

	// Alertas, caja y otros.
	mux.HandleFunc("GET /v1/alerts", s.listAlerts)
	mux.HandleFunc("GET /v1/cash-reconciliations", s.listCashReconciliations)
	mux.HandleFunc("GET /v1/cash-reconciliations/preview", s.previewCashReconciliation)
	mux.HandleFunc("GET /v1/expenses/summary", s.getExpenseSummary)
	mux.HandleFunc("GET /v1/daily-summaries", s.listDailySummaries)
	mux.HandleFunc("GET /v1/damaged-products", s.listDamagedProducts)
	mux.HandleFunc("GET /v1/history", s.listHistory)

	// Escrituras (Fase 2). Todas pasan por idempotentWrite.
	mux.HandleFunc("POST /v1/customers", s.createCustomer)

	// Escrituras: ventas y clientes.
	mux.HandleFunc("POST /v1/sales", s.createSale)
	mux.HandleFunc("PUT /v1/sales/{id}", s.replaceSale)
	mux.HandleFunc("POST /v1/sales/{id}/payments", s.paySaleBalance)
	mux.HandleFunc("PUT /v1/sales/{id}/delivery-status", s.setSaleDeliveryStatus)
	mux.HandleFunc("PUT /v1/customers/{id}", s.replaceCustomer)

	// Escrituras: compras, mermas, gastos y caja.
	mux.HandleFunc("POST /v1/purchases", s.createPurchase)
	mux.HandleFunc("PUT /v1/purchases/{id}", s.replacePurchase)
	mux.HandleFunc("PUT /v1/purchases/{id}/archive", s.setPurchaseArchived)
	mux.HandleFunc("POST /v1/damaged-products", s.createDamagedProduct)
	mux.HandleFunc("POST /v1/expenses", s.createExpense)
	mux.HandleFunc("PUT /v1/expenses/{id}", s.replaceExpense)
	mux.HandleFunc("POST /v1/monthly-expenses", s.createMonthlyExpense)
	mux.HandleFunc("PUT /v1/monthly-expenses/{id}", s.replaceMonthlyExpense)
	mux.HandleFunc("POST /v1/cash-reconciliations", s.createCashReconciliation)

	// Escrituras: configuración, categorías y onboarding.
	mux.HandleFunc("PUT /v1/settings", s.replaceSettings)
	mux.HandleFunc("POST /v1/categories", s.createCategory)
	mux.HandleFunc("PUT /v1/categories/prices", s.setCategoryPrices)
	mux.HandleFunc("PUT /v1/business-profile", s.updateBusinessProfile)
	mux.HandleFunc("PUT /v1/onboarding/draft", s.saveOnboardingDraft)
	mux.HandleFunc("POST /v1/onboarding/complete", s.completeOnboarding)
}
