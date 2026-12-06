package httpapi_test

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// Cuentas propias de las pruebas de alertas, caja y reportes.
const (
	repOwner     = "77777777-7777-4777-8777-777777777777"
	repOther     = "88888888-8888-4888-8888-888888888888"
	repSuspended = "99999999-9999-4999-8999-999999999999"
)

func repExec(t *testing.T, owner string, steps ...string) {
	t.Helper()
	ctx := context.Background()
	err := database.AsUser(ctx, owner, db.ReadWrite, func(tx pgx.Tx) error {
		for _, sql := range steps {
			if _, err := tx.Exec(ctx, sql); err != nil {
				t.Logf("falló: %s", sql)
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

// repSale arma register_sale_with_items de una pieza o más del único lote.
func repSale(quantity, price int, extra string) string {
	return `select public.register_sale_with_items(
		(select jsonb_build_array(jsonb_build_object('category_id', bi.category_id, 'bale_inventory_id', bi.id,
		   'price_lines', jsonb_build_array(jsonb_build_object('quantity', ` + strconv.Itoa(quantity) + `, 'unit_price', ` + strconv.Itoa(price) + `))))
		 from public.bale_inventory bi), 'cash'` + extra + `)`
}

var repSeedOnce sync.Once

// seedReports crea dos negocios con datos distintos. repOwner: 10 piezas, 3
// dañadas en tres registros, una venta de mostrador hoy (300), un envío pagado
// y una deuda de 150 de hace 30 horas, un gasto corregido tres veces y tres
// arqueos. repOther: 20 piezas, 1 dañada y un gasto sin medio de pago.
func seedReports(t *testing.T) {
	t.Helper()
	repSeedOnce.Do(func() {
		ctx := context.Background()
		if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1), ($2), ($3)`, repOwner, repOther, repSuspended); err != nil {
			t.Fatal(err)
		}
		if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id in ($1, $2)`, repOwner, repOther); err != nil {
			t.Fatal(err)
		}
		const damage = `select public.register_damaged_product((select id from public.bale_inventory), 1, 'Mancha')`
		const editExpense = `select public.update_business_expense((select id from public.expenses), 'Bolsas', 40,
			(select expense_date from public.expenses), 'supplies', null, null, 'cash')`
		const saveCash = `select public.save_cash_reconciliation((now() at time zone 'America/Managua')::date,
			(now() at time zone 'America/Managua')::date, 100, 0, 0, 355, 'Cierre')`
		customer := `, p_customer_id => (select id from public.customers)`

		repExec(t, repOwner,
			`select public.complete_business_onboarding('Reportes A', 'manual', 'batches', false, 'both', array['pickup','delivery'], array['Camisas A'], null)`,
			`insert into public.bales (purchase_cost, received_pieces, target_profit_amount) values (1000, 10, 0)`,
			`insert into public.bale_inventory (bale_id, category_id, received_quantity)
			 select b.id, c.id, 10 from public.bales b, public.categories c where c.name = 'Camisas A'`,
			damage, damage, damage,
			`insert into public.customers (name) values ('Clienta A')`,
			repSale(2, 150, ""),
			repSale(1, 120, customer+`, p_fulfillment_method => 'delivery', p_delivery_cost => 30`),
			repSale(1, 200, customer+`, p_payment_status => 'partial', p_paid_amount => 50`),
			`insert into public.expenses (concept, amount, payment_method) values ('Bolsas', 35, 'cash')`,
			editExpense, editExpense, editExpense,
			`insert into public.monthly_expense_commitments (concept, monthly_amount) values ('Luz', 500)`,
			`insert into public.monthly_expense_commitments (concept, monthly_amount, is_active) values ('Pausada', 900, false)`,
		)
		// Solo el propietario de la base puede envejecer ventas.
		if _, err := database.Pool.Exec(ctx, `update public.sales set sold_at = sold_at - interval '30 hours',
			first_payment_at = first_payment_at - interval '30 hours' where owner_id = $1 and customer_id is not null`, repOwner); err != nil {
			t.Fatal(err)
		}
		repExec(t, repOwner, saveCash, saveCash, saveCash)

		repExec(t, repOther,
			`select public.complete_business_onboarding('Reportes B', 'manual', 'batches', false, 'both', array['pickup'], array['Zapatos B'], null)`,
			`insert into public.bales (purchase_cost, received_pieces, target_profit_amount) values (500, 20, 0)`,
			`insert into public.bale_inventory (bale_id, category_id, received_quantity)
			 select b.id, c.id, 20 from public.bales b, public.categories c where c.name = 'Zapatos B'`,
			damage,
			`insert into public.expenses (concept, amount) values ('Sin medio', 7)`,
			`select public.update_business_expense((select id from public.expenses), 'Sin medio', 8,
			   (select expense_date from public.expenses), 'other', null, null, 'unknown')`,
		)
		if _, err := database.Pool.Exec(ctx, `select public.refresh_daily_summaries((now() at time zone 'America/Managua')::date)`); err != nil {
			t.Fatal(err)
		}
	})
}

func repGet(t *testing.T, owner, path string) map[string]any {
	t.Helper()
	rec, body := do(t, http.MethodGet, path, token(t, owner, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("%s: status %d: %s", path, rec.Code, rec.Body)
	}
	return body
}

func repItems(t *testing.T, body map[string]any) []map[string]any {
	t.Helper()
	raw, ok := body["items"].([]any)
	if !ok {
		t.Fatalf("items debe ser un arreglo: %v", body)
	}
	out := []map[string]any{}
	for _, item := range raw {
		out = append(out, item.(map[string]any))
	}
	return out
}

func repWant(t *testing.T, got map[string]any, want map[string]any) {
	t.Helper()
	for key, value := range want {
		if got[key] != value {
			t.Errorf("%s = %v, esperaba %v", key, got[key], value)
		}
	}
}

func TestAlerts(t *testing.T) {
	seedReports(t)
	types := func(owner, query string) []string {
		out := []string{}
		for _, a := range repItems(t, repGet(t, owner, "/v1/alerts"+query)) {
			out = append(out, a["type"].(string))
		}
		return out
	}
	if got := types(repOwner, ""); !slices.Equal(got, []string{"debt", "delivery", "damage", "stock"}) {
		t.Fatalf("alertas de A: %v", got)
	}
	debt := repItems(t, repGet(t, repOwner, "/v1/alerts"))[0]
	repWant(t, debt, map[string]any{"revision": "overdue-1", "title": "Cobro pendiente: Clienta A", "description": "Tiene un saldo pendiente de C$150,00."})

	if got := types(repOwner, "?stockLimit=0&deliveryHours=48&damagePercent=50&debtEnabled=false"); len(got) != 0 {
		t.Errorf("los límites propios no se respetan: %v", got)
	}
	if got := types(repOther, ""); len(got) != 0 {
		t.Errorf("B recibió alertas ajenas: %v", got)
	}
	// Control: con su propio límite, B sí ve su inventario y nada más.
	own := repItems(t, repGet(t, repOther, "/v1/alerts?stockLimit=19"))
	if len(own) != 1 || own[0]["title"] != "Poco inventario: Zapatos B" {
		t.Errorf("alertas de B: %v", own)
	}
}

func TestCashPreviewMatchesSaved(t *testing.T) {
	seedReports(t)
	today := string(finance.BusinessDateKey(time.Now(), finance.Managua))
	query := "/v1/cash-reconciliations/preview?startDate=" + today + "&endDate=" + today
	repWant(t, repGet(t, repOwner, query), map[string]any{
		"startDate": today, "endDate": today, "collected": "300.00", "cashExpenses": "40.00", "unknownExpenseCount": float64(0)})
	repWant(t, repGet(t, repOther, query), map[string]any{"collected": "0.00", "cashExpenses": "0.00", "unknownExpenseCount": float64(1)})

	saved := repItems(t, repGet(t, repOwner, "/v1/cash-reconciliations"))
	if len(saved) != 3 {
		t.Fatalf("esperaba 3 arqueos, obtuve %d", len(saved))
	}
	repWant(t, saved[0], map[string]any{"startDate": today, "openingAmount": "100.00", "cashCollected": "300.00", "cashExpenses": "40.00",
		"expectedAmount": "360.00", "countedAmount": "355.00", "difference": "-5.00", "notes": "Cierre"})
	if got := repItems(t, repGet(t, repOther, "/v1/cash-reconciliations")); len(got) != 0 {
		t.Errorf("B ve arqueos ajenos: %v", got)
	}
}

func TestExpenseSummary(t *testing.T) {
	seedReports(t)
	var profit string
	if err := database.Pool.QueryRow(context.Background(), `select coalesce(sum(total - estimated_merchandise_cost - delivery_cost), 0)::text
		from public.sales where owner_id = $1
		  and date_trunc('month', sold_at at time zone 'America/Managua') = date_trunc('month', now() at time zone 'America/Managua')`, repOwner).Scan(&profit); err != nil {
		t.Fatal(err)
	}
	body := repGet(t, repOwner, "/v1/expenses/summary")
	repWant(t, body, map[string]any{
		"month": time.Now().In(finance.Managua).Format("2006-01"), "spent": "40.00", "reserve": "500.00", "reserveRemaining": "460.00",
		"salesProfit": finance.MustMoney(profit).String(), "netResult": finance.MustMoney(profit).Sub(finance.MustMoney("40")).String(),
		"movementCount": float64(1)})
	if n := len(body["monthlyExpenses"].([]any)); n != 2 {
		t.Errorf("esperaba 2 metas, obtuve %d", n)
	}
	repWant(t, repGet(t, repOwner, "/v1/expenses/summary?month=2020-02"), map[string]any{"month": "2020-02", "spent": "0.00", "salesProfit": "0.00", "reserve": "500.00"})
	repWant(t, repGet(t, repOther, "/v1/expenses/summary"), map[string]any{"spent": "8.00", "reserve": "0.00", "movementCount": float64(1)})
}

func TestDailySummaries(t *testing.T) {
	seedReports(t)
	today := string(finance.BusinessDateKey(time.Now(), finance.Managua))
	own := repItems(t, repGet(t, repOwner, "/v1/daily-summaries?limit=1"))
	if len(own) != 1 {
		t.Fatalf("esperaba 1 cierre, obtuve %d", len(own))
	}
	repWant(t, own[0], map[string]any{"date": today, "salesTotal": "300.00", "cashTotal": "300.00", "ordersTotal": "300.00",
		"expensesTotal": "40.00", "piecesSold": float64(2), "damagedPieces": float64(3), "pendingDeliveries": float64(1), "pendingReceivables": "150.00"})
	repWant(t, repItems(t, repGet(t, repOther, "/v1/daily-summaries"))[0], map[string]any{"salesTotal": "0.00", "expensesTotal": "8.00", "damagedPieces": float64(1)})
}

func TestDamagedProductsAndHistory(t *testing.T) {
	seedReports(t)
	damaged := repGet(t, repOwner, "/v1/damaged-products?archived=false")
	repWant(t, damaged, map[string]any{"totalQuantity": float64(3), "nextCursor": nil})
	repWant(t, repItems(t, damaged)[0], map[string]any{"category": "Camisas A", "quantity": float64(1), "reason": "Mancha", "isArchived": false})
	repWant(t, repGet(t, repOwner, "/v1/damaged-products?archived=true"), map[string]any{"totalQuantity": float64(0)})
	other := repGet(t, repOther, "/v1/damaged-products")
	repWant(t, other, map[string]any{"totalQuantity": float64(1)})
	repWant(t, repItems(t, other)[0], map[string]any{"category": "Zapatos B"})

	history := repItems(t, repGet(t, repOwner, "/v1/history?entityType=expense"))
	if len(history) != 3 {
		t.Fatalf("esperaba 3 cambios, obtuve %d", len(history))
	}
	repWant(t, history[0], map[string]any{"entityType": "expense", "action": "expense_corrected"})
	if state := history[0]["afterState"].(map[string]any); state["concept"] != "Bolsas" {
		t.Errorf("afterState inesperado: %v", state)
	}
	if got := repItems(t, repGet(t, repOwner, "/v1/history?entityType=customer")); len(got) != 0 {
		t.Errorf("el filtro no se aplica: %v", got)
	}
	if got := repItems(t, repGet(t, repOther, "/v1/history")); len(got) != 1 || got[0]["afterState"].(map[string]any)["concept"] != "Sin medio" {
		t.Errorf("historial de B: %v", got)
	}
}

// Los tres registros de cada lista comparten instante (misma transacción), así
// que recorrerlos de uno en uno comprueba también el desempate por id.
func TestReportsPagination(t *testing.T) {
	seedReports(t)
	for _, path := range []string{"/v1/cash-reconciliations?limit=", "/v1/damaged-products?limit=", "/v1/history?entityType=expense&limit="} {
		t.Run(path, func(t *testing.T) {
			var want, got []string
			for _, item := range repItems(t, repGet(t, repOwner, path+"100")) {
				want = append(want, item["id"].(string))
			}
			for next, pages := "", 0; pages < 5; pages++ {
				body := repGet(t, repOwner, path+"1"+next)
				for _, item := range repItems(t, body) {
					got = append(got, item["id"].(string))
				}
				cursor, ok := body["nextCursor"].(string)
				if !ok {
					break
				}
				next = "&cursor=" + cursor
			}
			if len(want) != 3 || !slices.Equal(got, want) {
				t.Fatalf("recorrido %v, esperaba %v", got, want)
			}
		})
	}
	// Un cursor no sirve con otros filtros.
	cursor := repGet(t, repOwner, "/v1/damaged-products?limit=1")["nextCursor"].(string)
	if rec, _ := do(t, http.MethodGet, "/v1/damaged-products?archived=false&cursor="+cursor, token(t, repOwner, nil)); rec.Code != http.StatusBadRequest {
		t.Errorf("esperaba 400, obtuve %d", rec.Code)
	}
}

func TestReportsRejectInactiveAccounts(t *testing.T) {
	seedReports(t)
	for _, path := range []string{"/v1/alerts", "/v1/cash-reconciliations", "/v1/cash-reconciliations/preview?startDate=2026-01-01&endDate=2026-01-01",
		"/v1/expenses/summary", "/v1/daily-summaries", "/v1/damaged-products", "/v1/history"} {
		rec, body := do(t, http.MethodGet, path, token(t, repSuspended, nil))
		if rec.Code != http.StatusForbidden || body["error"].(map[string]any)["code"] != "account_inactive" {
			t.Errorf("%s: esperaba 403 account_inactive, obtuve %d %v", path, rec.Code, body)
		}
	}
}

func TestReportsRejectInvalidParameters(t *testing.T) {
	seedReports(t)
	for _, path := range []string{
		"/v1/alerts?stockLimit=-1", "/v1/alerts?stockLimit=1.5", "/v1/alerts?stockLimit=", "/v1/alerts?deliveryHours=0",
		"/v1/alerts?damagePercent=101", "/v1/alerts?debtEnabled=si",
		"/v1/cash-reconciliations?limit=0", "/v1/cash-reconciliations?cursor=abc",
		"/v1/cash-reconciliations/preview", "/v1/cash-reconciliations/preview?startDate=2026-01-02&endDate=2026-01-01",
		"/v1/cash-reconciliations/preview?startDate=2026-01-01&endDate=2999-01-01",
		"/v1/expenses/summary?month=2026-13", "/v1/expenses/summary?month=2026-1", "/v1/daily-summaries?limit=61",
		"/v1/damaged-products?archived=1", "/v1/history?entityType=user",
	} {
		rec, body := do(t, http.MethodGet, path, token(t, repOwner, nil))
		if rec.Code != http.StatusBadRequest || body["error"] == nil {
			t.Errorf("%s: esperaba 400, obtuve %d %v", path, rec.Code, body)
		}
	}
}
