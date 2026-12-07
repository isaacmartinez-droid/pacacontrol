package httpapi_test

import (
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
)

func expenseBody(concept, amount, date, method, bale, notes string) string {
	baleJSON := "null"
	if bale != "" {
		baleJSON = fmt.Sprintf("%q", bale)
	}
	return fmt.Sprintf(`{"concept":%q,"amount":%q,"expenseDate":%q,"category":"utilities","paymentMethod":%q,"baleId":%s,"notes":%q}`,
		concept, amount, date, method, baleJSON, notes)
}

func TestCreateExpense(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)
	baleID, _ := purchaseFixture(t, purchaseOwner, 400, "2025-03-01")

	t.Run("crea el gasto y lo asigna a la compra", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPost, "/v1/expenses", tok, purchaseKey(401), expenseBody(" Luz ", "70.5", "2025-03-10", "cash", baleID, " pagado "))
		if rec.Code != http.StatusCreated {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		expectFields(t, "gasto", out, map[string]any{
			"concept": "Luz", "amount": "70.50", "expenseDate": "2025-03-10", "category": "utilities",
			"paymentMethod": "cash", "baleId": baleID, "notes": "pagado",
		})
		if p := getOK(t, purchaseOwner, "/v1/purchases/"+baleID); purchaseMap(t, p["financials"])["operatingExpenses"] != "70.50" {
			t.Fatalf("la compra debía sumar el gasto: %v", p["financials"])
		}

		again, replay := doWrite(t, http.MethodPost, "/v1/expenses", tok, purchaseKey(401), expenseBody(" Luz ", "70.5", "2025-03-10", "cash", baleID, " pagado "))
		if again.Code != http.StatusCreated || again.Header().Get("Idempotency-Replayed") != "true" || !reflect.DeepEqual(out, replay) {
			t.Fatal("esperaba la respuesta repetida")
		}
		if n := purchaseCount(t, `select count(*) from public.expenses where owner_id = $1 and concept = 'Luz'`, purchaseOwner); n != 1 {
			t.Fatalf("hay %d gastos; debía haber 1", n)
		}
	})

	t.Run("compra de otro negocio", func(t *testing.T) {
		otherID, _ := purchaseFixture(t, purchaseOther, 402, "2025-03-01")
		key := purchaseKey(403)
		rec, out := doWrite(t, http.MethodPost, "/v1/expenses", tok, key, expenseBody("Ajeno", "10", "2025-03-10", "cash", otherID, ""))
		purchaseExpectError(t, rec, out, 422, "related_record_not_found", "")
		if purchaseKeyStored(t, purchaseOwner, key) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
	})

	for name, tc := range map[string]struct {
		body, code, field string
	}{
		"más de dos decimales": {expenseBody("Luz", "1.234", "2025-03-10", "cash", "", ""), "invalid_amount", "amount"},
		"monto cero":           {expenseBody("Luz", "0", "2025-03-10", "cash", "", ""), "invalid_expense", "amount"},
		"sin concepto":         {expenseBody("  ", "10", "2025-03-10", "cash", "", ""), "invalid_expense", "concept"},
		"fecha inválida":       {expenseBody("Luz", "10", "10/03/2025", "cash", "", ""), "invalid_expense", "expenseDate"},
		"medio inválido":       {expenseBody("Luz", "10", "2025-03-10", "bitcoin", "", ""), "invalid_expense", "paymentMethod"},
		"categoría inválida":   {strings.Replace(expenseBody("Luz", "10", "2025-03-10", "cash", "", ""), "utilities", "food", 1), "invalid_expense", "category"},
		"compra inválida":      {expenseBody("Luz", "10", "2025-03-10", "cash", "123", ""), "related_record_not_found", "baleId"},
		"notas largas":         {expenseBody("Luz", "10", "2025-03-10", "cash", "", strings.Repeat("n", 1001)), "invalid_notes", "notes"},
	} {
		t.Run(name, func(t *testing.T) {
			rec, out := doWrite(t, http.MethodPost, "/v1/expenses", tok, purchaseKey(404), tc.body)
			purchaseExpectError(t, rec, out, 422, tc.code, tc.field)
		})
	}
}

func TestReplaceExpense(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)
	rec, created := doWrite(t, http.MethodPost, "/v1/expenses", tok, purchaseKey(500), expenseBody("Agua", "20", "2025-05-02", "unknown", "", ""))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	id := created["id"].(string)
	path := "/v1/expenses/" + id

	t.Run("corrige el gasto", func(t *testing.T) {
		body := expenseBody("Agua potable", "80", "2025-05-03", "transfer", "", "corregido")
		a, out := doWrite(t, http.MethodPut, path, tok, purchaseKey(501), body)
		if a.Code != http.StatusOK {
			t.Fatalf("status %d: %s", a.Code, a.Body)
		}
		expectFields(t, "gasto", out, map[string]any{
			"id": id, "concept": "Agua potable", "amount": "80.00", "expenseDate": "2025-05-03",
			"paymentMethod": "transfer", "baleId": nil, "notes": "corregido",
		})
		b, replay := doWrite(t, http.MethodPut, path, tok, purchaseKey(501), body)
		if b.Header().Get("Idempotency-Replayed") != "true" || !reflect.DeepEqual(out, replay) {
			t.Fatal("esperaba la respuesta repetida")
		}
		if n := purchaseHistory(t, id, "expense_corrected"); n != 1 {
			t.Fatalf("historial: %d", n)
		}
	})

	t.Run("validación", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPut, path, tok, "", expenseBody("Agua", "-1", "2025-05-03", "cash", "", ""))
		purchaseExpectError(t, rec, out, 422, "invalid_amount", "amount")
	})

	t.Run("gasto de otro negocio o inexistente", func(t *testing.T) {
		_, otherOut := doWrite(t, http.MethodPost, "/v1/expenses", token(t, purchaseOther, nil), purchaseKey(502), expenseBody("De B", "20", "2025-05-02", "cash", "", ""))
		otherID := otherOut["id"].(string)
		rec, out := doWrite(t, http.MethodPut, "/v1/expenses/"+otherID, tok, "", expenseBody("Mío", "1", "2025-05-02", "cash", "", ""))
		purchaseExpectError(t, rec, out, 404, "expense_not_found", "")
		rec, out = doWrite(t, http.MethodPut, "/v1/expenses/"+purchaseMissing, tok, "", expenseBody("Mío", "1", "2025-05-02", "cash", "", ""))
		purchaseExpectError(t, rec, out, 404, "expense_not_found", "")
		if n := purchaseCount(t, `select count(*) from public.expenses where id = $1 and concept = 'De B'`, otherID); n != 1 {
			t.Fatal("el gasto de B cambió")
		}
	})
}

func TestMonthlyExpenseWrites(t *testing.T) {
	purchaseSeed(t)
	tok := token(t, purchaseOwner, nil)
	body := `{"concept":" Alquiler ","category":"rent","monthlyAmount":"1500"}`

	rec, out := doWrite(t, http.MethodPost, "/v1/monthly-expenses", tok, purchaseKey(600), body)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	expectFields(t, "meta", out, map[string]any{"concept": "Alquiler", "category": "rent", "monthlyAmount": "1500.00", "isActive": true})
	id := out["id"].(string)

	t.Run("reintento con la misma clave no duplica", func(t *testing.T) {
		again, replay := doWrite(t, http.MethodPost, "/v1/monthly-expenses", tok, purchaseKey(600), body)
		if again.Code != http.StatusCreated || again.Header().Get("Idempotency-Replayed") != "true" || !reflect.DeepEqual(out, replay) {
			t.Fatal("esperaba la respuesta repetida")
		}
		if n := purchaseCount(t, `select count(*) from public.monthly_expense_commitments where owner_id = $1`, purchaseOwner); n != 1 {
			t.Fatalf("hay %d metas; debía haber 1", n)
		}
	})

	t.Run("editar y pausar", func(t *testing.T) {
		rec, out := doWrite(t, http.MethodPut, "/v1/monthly-expenses/"+id, tok, "",
			`{"concept":"Alquiler local","category":"rent","monthlyAmount":"1600.50","isActive":false}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status %d: %s", rec.Code, rec.Body)
		}
		expectFields(t, "meta", out, map[string]any{"id": id, "concept": "Alquiler local", "monthlyAmount": "1600.50", "isActive": false})
		summary := getOK(t, purchaseOwner, "/v1/expenses/summary?month=2025-01")
		if list := purchaseList(t, summary["monthlyExpenses"]); len(list) != 1 || list[0]["isActive"] != false {
			t.Fatalf("el resumen debía mostrar la meta pausada: %v", list)
		}
	})

	t.Run("errores", func(t *testing.T) {
		for name, tc := range map[string]struct{ body, code, field string }{
			"monto cero":      {`{"concept":"X","category":"rent","monthlyAmount":"0"}`, "invalid_monthly_expense", "monthlyAmount"},
			"tres decimales":  {`{"concept":"X","category":"rent","monthlyAmount":"1.001"}`, "invalid_amount", "monthlyAmount"},
			"sin concepto":    {`{"concept":"","category":"rent","monthlyAmount":"1"}`, "invalid_monthly_expense", "concept"},
			"categoría ajena": {`{"concept":"X","category":"food","monthlyAmount":"1"}`, "invalid_monthly_expense", "category"},
		} {
			t.Run(name, func(t *testing.T) {
				rec, out := doWrite(t, http.MethodPost, "/v1/monthly-expenses", tok, purchaseKey(601), tc.body)
				purchaseExpectError(t, rec, out, 422, tc.code, tc.field)
			})
		}
		if purchaseKeyStored(t, purchaseOwner, purchaseKey(601)) {
			t.Fatal("un rechazo no debe guardar la clave")
		}
		rec, out := doWrite(t, http.MethodPut, "/v1/monthly-expenses/"+id, token(t, purchaseOther, nil), "", body)
		purchaseExpectError(t, rec, out, 404, "not_found", "")
		rec, out = doWrite(t, http.MethodPut, "/v1/monthly-expenses/"+purchaseMissing, tok, "", body)
		purchaseExpectError(t, rec, out, 404, "not_found", "")
	})
}
