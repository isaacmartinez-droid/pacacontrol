package httpapi_test

import (
	"context"
	"fmt"
	"net/http"
	"reflect"
	"testing"
)

func cashBody(start, end, opening, income, outflows, counted string) string {
	return fmt.Sprintf(`{"startDate":%q,"endDate":%q,"opening":%q,"otherIncome":%q,"otherOutflows":%q,"counted":%q,"notes":" ok "}`,
		start, end, opening, income, outflows, counted)
}

func TestCreateCashReconciliation(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)
	ctx := context.Background()
	// Gastos de 2024, fuera de los períodos que usan las demás pruebas.
	if _, err := database.Pool.Exec(ctx, `insert into public.expenses (owner_id, concept, amount, expense_date, category, payment_method) values
		($1, 'Efectivo', 30, '2024-03-10', 'supplies', 'cash'),
		($1, 'Transferencia', 20, '2024-03-11', 'supplies', 'transfer'),
		($1, 'Sin medio', 5, '2024-04-10', 'supplies', 'unknown')`, purchaseOwner); err != nil {
		t.Fatal(err)
	}

	t.Run("guarda el arqueo con lo calculado en el servidor", func(t *testing.T) {
		body := cashBody("2024-03-01", "2024-03-31", "100", "10.5", "5", "80")
		rec, out := doWrite(t, http.MethodPost, "/v1/cash-reconciliations", tok, purchaseKey(700), body)
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		// Esperado: 100 + 0 + 10.50 - 30 - 5 = 75.50; diferencia: 80 - 75.50.
		expectFields(t, "arqueo", out, map[string]any{
			"startDate": "2024-03-01", "endDate": "2024-03-31", "openingAmount": "100.00", "cashCollected": "0.00",
			"cashExpenses": "30.00", "otherIncome": "10.50", "otherOutflows": "5.00", "countedAmount": "80.00",
			"expectedAmount": "75.50", "difference": "4.50", "notes": "ok",
		})
		list := getOK(t, purchaseOwner, "/v1/cash-reconciliations")
		if items := purchaseList(t, list["items"]); len(items) != 1 || !reflect.DeepEqual(items[0], out) {
			t.Fatalf("la respuesta no coincide con la lista: %v", items)
		}

		again, replay := doWrite(t, http.MethodPost, "/v1/cash-reconciliations", tok, purchaseKey(700), body)
		if again.Code != http.StatusCreated || again.Header().Get("Idempotency-Replayed") != "true" || !reflect.DeepEqual(out, replay) {
			t.Fatal("esperaba la respuesta repetida")
		}
		if n := purchaseCount(t, `select count(*) from public.cash_reconciliations where owner_id = $1`, purchaseOwner); n != 1 {
			t.Fatalf("hay %d arqueos; debía haber 1", n)
		}
	})

	t.Run("gastos sin medio de pago", func(t *testing.T) {
		key := purchaseKey(701)
		rec, out := doWrite(t, http.MethodPost, "/v1/cash-reconciliations", tok, key, cashBody("2024-04-01", "2024-04-30", "0", "0", "0", "0"))
		purchaseExpectError(t, rec, out, 409, "unknown_expense_methods", "")
		if d := purchaseMap(t, purchaseMap(t, out["error"])["details"]); d["count"] != 1.0 {
			t.Fatalf("details: %v", d)
		}
		if purchaseKeyStored(t, purchaseOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	for name, tc := range map[string]struct {
		body, code, field string
	}{
		"fecha futura":         {cashBody("2024-01-01", "2999-01-01", "0", "0", "0", "0"), "invalid_period", "endDate"},
		"fin antes del inicio": {cashBody("2024-02-10", "2024-02-01", "0", "0", "0", "0"), "invalid_period", "endDate"},
		"inicio inválido":      {cashBody("2024-02-30", "2024-03-01", "0", "0", "0", "0"), "invalid_period", "startDate"},
		"monto negativo":       {cashBody("2024-02-01", "2024-02-02", "-1", "0", "0", "0"), "invalid_amount", "opening"},
		"tres decimales":       {cashBody("2024-02-01", "2024-02-02", "0", "0", "0", "1.005"), "invalid_amount", "counted"},
		"sin contado":          {`{"startDate":"2024-02-01","endDate":"2024-02-02","opening":"0","otherIncome":"0","otherOutflows":"0"}`, "invalid_cash_amount", "counted"},
	} {
		t.Run(name, func(t *testing.T) {
			rec, out := doWrite(t, http.MethodPost, "/v1/cash-reconciliations", tok, purchaseKey(702), tc.body)
			purchaseExpectError(t, rec, out, 422, tc.code, tc.field)
		})
	}

	t.Run("cada negocio ve solo sus arqueos", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPost, "/v1/cash-reconciliations", token(t, purchaseOther, nil), purchaseKey(700),
			cashBody("2024-03-01", "2024-03-31", "1", "0", "0", "1"))
		if rec.Code != http.StatusCreated || rec.Header().Get("Idempotency-Replayed") != "" {
			t.Fatalf("B debía guardar el suyo: %d %v", rec.Code, out)
		}
		// Los gastos de A no cuentan para B.
		expectFields(t, "arqueo de B", out, map[string]any{"cashExpenses": "0.00", "difference": "0.00"})
		if n := purchaseCount(t, `select count(*) from public.cash_reconciliations where owner_id = $1`, purchaseOwner); n != 1 {
			t.Fatalf("A tiene %d arqueos", n)
		}
	})
}
