package httpapi_test

import (
	"context"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/db"
	"github.com/isaacmartinez-droid/pacacontrol/backend/internal/finance"
)

// Cuentas propias de estas pruebas, para no alterar los datos de otras.
const (
	dashOwner     = "44444444-4444-4444-8444-444444444444"
	dashOther     = "55555555-5555-4555-8555-555555555555"
	dashSuspended = "66666666-6666-4666-8666-666666666666"
)

// seedDashboard crea, con las funciones SQL reales, una compra de 10 piezas
// por 1000, una venta pagada de 300 para recoger, una venta a domicilio de 200
// con 50 abonados y un gasto de 40, todo hoy.
func seedDashboard(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	if _, err := database.Pool.Exec(ctx, `insert into auth.users (id) values ($1), ($2), ($3)`, dashOwner, dashOther, dashSuspended); err != nil {
		t.Fatal(err)
	}
	// Las cuentas nuevas nacen suspendidas; dashSuspended se queda así.
	if _, err := database.Pool.Exec(ctx, `update public.profiles set access_status = 'active' where id in ($1, $2)`, dashOwner, dashOther); err != nil {
		t.Fatal(err)
	}
	err := database.AsUser(ctx, dashOwner, db.ReadWrite, func(tx pgx.Tx) error {
		steps := []string{
			`select public.complete_business_onboarding('Tienda del dashboard', 'manual', 'batches', false, 'both',
			   array['pickup','delivery'], array['Pantalones'], null)`,
			// Dos sentencias: la política RLS de bale_inventory no ve una paca
			// insertada en la misma sentencia.
			`insert into public.bales (purchase_cost, received_pieces, target_profit_amount) values (1000, 10, 0)`,
			`insert into public.bale_inventory (bale_id, category_id, received_quantity)
			 select b.id, c.id, 10 from public.bales b, public.categories c where c.name = 'Pantalones'`,
			// Un pago parcial exige cliente.
			`insert into public.customers (name) values ('Clienta del dashboard')`,
			`select public.register_sale_with_items(
			   (select jsonb_build_array(jsonb_build_object('category_id', bi.category_id, 'bale_inventory_id', bi.id,
			      'price_lines', jsonb_build_array(jsonb_build_object('quantity', 2, 'unit_price', 150))))
			    from public.bale_inventory bi), 'cash')`,
			`select public.register_sale_with_items(
			   (select jsonb_build_array(jsonb_build_object('category_id', bi.category_id, 'bale_inventory_id', bi.id,
			      'price_lines', jsonb_build_array(jsonb_build_object('quantity', 1, 'unit_price', 200))))
			    from public.bale_inventory bi), 'cash',
			   p_customer_id => (select id from public.customers limit 1),
			   p_fulfillment_method => 'delivery', p_payment_status => 'partial', p_paid_amount => 50,
			   p_delivery_cost => 30)`,
			`insert into public.expenses (concept, amount) values ('Bolsas', 40)`,
		}
		for _, sql := range steps {
			if _, err := tx.Exec(ctx, sql); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestDashboard(t *testing.T) {
	seedDashboardOnce(t)
	ctx := context.Background()

	// Ganancia estimada según la base, para no duplicar aquí su fórmula de costo.
	var grossProfit string
	if err := database.Pool.QueryRow(ctx, `select sum(total - estimated_merchandise_cost - delivery_cost)::text
		from public.sales where owner_id = $1`, dashOwner).Scan(&grossProfit); err != nil {
		t.Fatal(err)
	}
	wantNet := finance.MustMoney(grossProfit).Sub(finance.MustMoney("40")).String()

	t.Run("indicadores de hoy", func(t *testing.T) {
		rec, body := do(t, http.MethodGet, "/v1/dashboard?period=today", token(t, dashOwner, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		f := body["financials"].(map[string]any)
		want := map[string]any{
			"ordersTotal": "500.00", "collected": "350.00", "cashCollected": "350.00", "transferCollected": "0.00",
			"receivables": "150.00", "operatingExpenses": "40.00", "netResult": wantNet,
			"baleInvestment": "1000.00", "inventoryValue": "700.00", "monthlyExpenseReserve": "0.00",
			"pendingDeliveries": float64(1),
		}
		for k, v := range want {
			if f[k] != v {
				t.Errorf("%s = %v, esperaba %v", k, f[k], v)
			}
		}
		today := finance.BusinessDateKey(time.Now(), finance.Managua)
		if body["date"] != string(today) || body["startDate"] != string(today) || body["period"] != "today" {
			t.Errorf("fechas inesperadas: %v %v %v", body["date"], body["startDate"], body["period"])
		}
		if body["availablePieces"] != float64(7) || body["damagedPieces"] != float64(0) {
			t.Errorf("piezas: %v disponibles, %v dañadas", body["availablePieces"], body["damagedPieces"])
		}
		if body["automaticBaleId"] == nil {
			t.Error("falta automaticBaleId")
		}
	})

	t.Run("compra activa y sus últimos pedidos", func(t *testing.T) {
		_, body := do(t, http.MethodGet, "/v1/dashboard?period=today", token(t, dashOwner, nil))
		active, ok := body["activeBale"].(map[string]any)
		if !ok {
			t.Fatalf("falta activeBale: %v", body["activeBale"])
		}
		if active["id"] != body["automaticBaleId"] {
			t.Errorf("sin baleId, la compra activa debe ser la automática: %v vs %v", active["id"], body["automaticBaleId"])
		}
		f := active["financials"].(map[string]any)
		// 2×150 + 1×200 vendidos; lo cobrado de la compra es 300 + 50 × 200/200.
		if f["investment"] != "1000.00" || f["revenue"] != "500.00" || f["collected"] != "350.00" || f["investmentRemaining"] != "650.00" {
			t.Errorf("finanzas de la compra: %v", f)
		}
		sales := body["recentSales"].([]any)
		if len(sales) != 2 {
			t.Fatalf("esperaba 2 pedidos recientes, hay %d", len(sales))
		}
	})

	t.Run("sin compras no hay compra activa", func(t *testing.T) {
		_, body := do(t, http.MethodGet, "/v1/dashboard", token(t, dashOther, nil))
		if body["activeBale"] != nil || body["automaticBaleId"] != nil {
			t.Errorf("no debía haber compra activa: %v", body["activeBale"])
		}
		if sales, ok := body["recentSales"].([]any); !ok || len(sales) != 0 {
			t.Errorf("recentSales debe ser una lista vacía, no %v", body["recentSales"])
		}
	})

	t.Run("período por defecto de las preferencias", func(t *testing.T) {
		_, body := do(t, http.MethodGet, "/v1/dashboard", token(t, dashOwner, nil))
		if body["period"] != "month" {
			t.Fatalf("period = %v", body["period"])
		}
	})

	t.Run("un día pasado conserva los indicadores de estado", func(t *testing.T) {
		yesterday := time.Now().In(finance.Managua).AddDate(0, 0, -1).Format(time.DateOnly)
		_, body := do(t, http.MethodGet, "/v1/dashboard?period=today&date="+yesterday, token(t, dashOwner, nil))
		f := body["financials"].(map[string]any)
		if f["ordersTotal"] != "0.00" || f["collected"] != "0.00" {
			t.Errorf("ayer no hubo ventas: %v", f)
		}
		if f["receivables"] != "150.00" || f["pendingDeliveries"] != float64(1) {
			t.Errorf("el estado debe ser el actual: %v", f)
		}
	})

	t.Run("otro negocio no ve estos datos", func(t *testing.T) {
		_, body := do(t, http.MethodGet, "/v1/dashboard?period=today", token(t, dashOther, nil))
		f := body["financials"].(map[string]any)
		if f["ordersTotal"] != "0.00" || f["receivables"] != "0.00" || body["availablePieces"] != float64(0) {
			t.Fatalf("filtró datos de otro negocio: %v", body)
		}
	})

	t.Run("cuenta suspendida", func(t *testing.T) {
		rec, body := do(t, http.MethodGet, "/v1/dashboard", token(t, dashSuspended, nil))
		if rec.Code != http.StatusForbidden || body["error"].(map[string]any)["code"] != "account_inactive" {
			t.Fatalf("esperaba 403 account_inactive, obtuve %d %v", rec.Code, body)
		}
	})

	for name, query := range map[string]string{
		"período inválido":  "?period=year",
		"fecha futura":      "?date=2999-01-01",
		"fecha mal escrita": "?date=17-09-2026",
		"baleId inválido":   "?baleId=abc",
	} {
		t.Run(name, func(t *testing.T) {
			rec, _ := do(t, http.MethodGet, "/v1/dashboard"+query, token(t, dashOwner, nil))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("esperaba 400, obtuve %d", rec.Code)
			}
		})
	}
}

var dashboardSeed sync.Once

// seedDashboardOnce comparte los datos entre pruebas: solo se crean una vez.
func seedDashboardOnce(t *testing.T) {
	t.Helper()
	dashboardSeed.Do(func() { seedDashboard(t) })
}
